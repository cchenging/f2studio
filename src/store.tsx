import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { api, type Episode, type Project } from "./lib/api";
import { pickEpisodeId } from "./lib/episodePick";
import type { FlowTabKey } from "./lib/flow/tabStates";

export type WorkspaceKey =
  | "projects"
  /** 2026-12-29 导航重构：项目独立菜单（项目墙 + 回收站 + 样片卡 + 0 项目空态），与首页分开 */
  | "projects-list"
  /** 编剧部：选题 / 世界观设定 / 分集规划 / 全季剧本（旧 prep + script 合并） */
  | "writing"
  /** 角色与场景：角色卡墙 + 定妆工作台 */
  | "casting"
  /** 美术组：场景 / 道具（旧 assets 收窄） */
  | "art"
  | "storyboard"
  | "shoot"
  | "jobs"
  | "compose"
  | "skills"
  | "settings";

/**
 * 旧工作区 key → 新 key 的兼容映射（部门制重设计 · 导航改名）。
 * 全部旧页面外链（f2-goto detail）与 localStorage 记忆都从这里归一，
 * 不需要逐个旧派发点去改；未知 key 一律回落「项目」页。
 */
export const LEGACY_KEY_MAP: Record<string, WorkspaceKey> = {
  prep: "writing",
  script: "writing",
  assets: "art",
};

/** 把任意来历不明的 key（旧外链 / 存盘记忆 / 手滑）归一成当前合法工作区。 */
export function normalizeWorkspaceKey(raw: unknown): WorkspaceKey {
  const key = String(raw ?? "");
  if (LEGACY_KEY_MAP[key]) return LEGACY_KEY_MAP[key];
  const legal: WorkspaceKey[] = ["projects", "projects-list", "writing", "casting", "art", "storyboard", "shoot", "jobs", "compose", "skills", "settings"];
  return (legal as string[]).includes(key) ? (key as WorkspaceKey) : "projects";
}

interface AppCtx {
  projects: Project[];
  projectId: string;
  project: Project | null;
  episodes: Episode[];
  episodeId: string;
  episode: Episode | null;
  ready: boolean;
  error: string;
  /** 选择状态被自动修复时的提示（例如当前剧集已被删除） */
  notice: string;
  clearNotice: () => void;
  setProjectId: (id: string) => void;
  setEpisodeId: (id: string) => void;
  reloadProjects: () => Promise<void>;
  reloadEpisodes: (projectId?: string) => Promise<void>;
  /** 便捷方法：从磁盘重读项目与当前剧集（用 ref 取最新 id，避免闭包陈旧） */
  reloadAll: () => Promise<void>;
  /**
   * 2026-12-29 导航重构：全局「项目工作区上下文」——任何项目工作区内都要有，用于
   * 隐藏全局侧栏 + 顶部一行「首页 + 项目名」+ 右上角常驻「⚙ 设置 / ⋯ 菜单」。
   * 切换项目改 projectId；「回到项目」恢复同一项目的同一步骤（防丢项目）。
   */
  inProject: {
    /** 进入某个项目工作区（点项目卡 / 首页建项目） */
    enter: (pid: string, ws: WorkspaceKey, focus: FlowTabKey | null) => void;
    /** 记下当前项目 + 当前步骤（进任务/技能包/完整设置前调用） */
    remember: (pid: string, ws: WorkspaceKey, focus: FlowTabKey | null) => void;
    /** 返回记录：回到同一项目的同一步骤；没有记录返回 false，由外壳按智能落脚兜底 */
    back: () => boolean;
    /** 收起重启上下文（在全局页直接点其它项目时） */
    clear: () => void;
    /** 当前活动记录（null = 没有可回的项目） */
    sess: { pid: string; ws: WorkspaceKey; focus: FlowTabKey | null } | null;
  };
}

const Ctx = createContext<AppCtx | null>(null);

/** 上次选中的项目 id。重启后没有它就只能猜，猜错就表现为"数据没了"。 */
const LAST_PROJECT_KEY = "f2studio.lastProjectId";
/** 上次选中的剧集 id：按项目分别记，避免切项目后串台。 */
const LAST_EPISODE_KEY = (projectId: string) => `f2studio.lastEpisodeId.${projectId}`;

function readLastProjectId(): string {
  try {
    return localStorage.getItem(LAST_PROJECT_KEY) ?? "";
  } catch {
    return "";
  }
}

function writeLastProjectId(id: string) {
  try {
    if (id) localStorage.setItem(LAST_PROJECT_KEY, id);
    else localStorage.removeItem(LAST_PROJECT_KEY);
  } catch {
    /* localStorage 不可用时静默降级：只是少一层记忆，不影响数据本身 */
  }
}

/** updated_at 倒序：最近编辑的项目排第一（后端 db_list 已排序，这里兜住浏览器预览模式）。 */
function byUpdatedDesc(a: Project, b: Project) {
  const ka = String(a.updated_at ?? a.created_at ?? "");
  const kb = String(b.updated_at ?? b.created_at ?? "");
  return kb.localeCompare(ka);
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectId, setProjectIdState] = useState("");
  const [episodes, setEpisodes] = useState<Episode[]>([]);
  const [episodeId, setEpisodeIdState] = useState("");
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const clearNotice = useCallback(() => setNotice(""), []);
  // 供 reloadEpisodes 读取「上一次选中的是哪集」，避免在 setState 更新器里做副作用
  const episodeRef = useRef("");
  /**
   * 2026-12-29 导航重构：项目工作区上下文（防丢项目）。
   * 任何项目工作区内都有它——隐藏全局侧栏、顶部一行「首页 + 项目名」、右上角「⚙ 设置 / ⋯ 菜单」。
   * 从项目内进任务/技能包/完整设置前记下「项目 + 步骤」，返回即回到同一项目同一步骤。
   */
  const [sess, setSess] = useState<{ pid: string; ws: WorkspaceKey; focus: FlowTabKey | null } | null>(null);
  useEffect(() => {
    episodeRef.current = episodeId;
  }, [episodeId]);
  // 供 reloadAll / focus 自动重载读取最新 projectId，避免闭包捕获到旧值
  const projectIdRef = useRef(projectId);
  useEffect(() => {
    projectIdRef.current = projectId;
  }, [projectId]);

  const reloadProjects = useCallback(async () => {
    try {
      const rows = await api.list<Project>("project");
      // 按 updated_at 倒序（最近改过的在最前），不再按标题排——标题排序会把刚建的空项目排到末尾
      rows.sort(byUpdatedDesc);
      setProjects(rows);
      setProjectIdState((cur) => {
        // 恢复优先级：当前会话选中的 > 上次记住的 > 列表第一个（即最近编辑的）
        const remembered = cur || readLastProjectId();
        const next = remembered && rows.some((r) => r.id === remembered) ? remembered : (rows[0]?.id ?? "");
        writeLastProjectId(next);
        return next;
      });
      setError("");
    } catch (e) {
      setError(String(e));
    }
  }, []);

  const reloadEpisodes = useCallback(async (pid?: string) => {
    const id = pid ?? "";
    if (!id) {
      setEpisodes([]);
      setEpisodeIdState("");
      return;
    }
    try {
      const rows = await api.list<Episode>("episode", "project_id", id);
      rows.sort((a, b) => Number(a.index_no) - Number(b.index_no));
      setEpisodes(rows);
      let remembered = episodeRef.current;
      if (!remembered) {
        try {
          remembered = localStorage.getItem(LAST_EPISODE_KEY(id)) ?? "";
        } catch {
          remembered = "";
        }
      }
      // 决策收敛到纯函数：命中记忆也要写回 state（历史 bug 就是在这里提前 return）
      const picked = pickEpisodeId(remembered, rows.map((r) => r.id));
      const next = picked.id;
      // 之前有选中集但现在不在了 → 说明被删了。不再静默回落，要明确告诉用户。
      if (picked.lost) {
        setNotice(
          rows.length > 0
            ? `当前剧集已不存在（可能已被删除），已自动切到第 ${Number(rows[0]?.index_no ?? 1)} 集`
            : "当前项目的剧集已全部删除，请到「项目」页或「项目配置 · ② 分集规划」重新建集",
        );
      }
      setEpisodeIdState(next);
      // 同步 ref：同一轮里后续依赖 episodeRef 的逻辑（如 notice 判断）拿到的是新值
      episodeRef.current = next;
      try {
        if (next) localStorage.setItem(LAST_EPISODE_KEY(id), next);
      } catch {
        /* localStorage 不可用时只少一层记忆 */
      }
    } catch (e) {
      setError(String(e));
    }
  }, []);

  // 便捷整库重载：先后重读项目与剧集。projectId 从 ref 取最新值，
  // 避免 reloadAll 被记忆化时闭包捕获到旧 id；当前剧集的保留由 reloadEpisodes
  // 内部读 episodeRef 完成，这里不需要（也不能）把 episodeId 当 projectId 传。
  const reloadAll = useCallback(async () => {
    await reloadProjects();
    await reloadEpisodes(projectIdRef.current);
  }, [reloadProjects, reloadEpisodes]);

  const setProjectId = useCallback(
    (id: string) => {
      // 重复选中同一项目（典型：在首页点「当前」项目卡）：只重读剧集，不能清空。
      // 清空后 projectId 没有变化，[projectId] 的 effect 不会重跑，项目会一直停在 0 集。
      if (id && id === projectIdRef.current) {
        void reloadEpisodes(id);
        return;
      }
      setProjectIdState(id);
      projectIdRef.current = id;
      // 记住选择：下次启动直接回到这个项目，而不是落到"最近的空项目"上
      writeLastProjectId(id);
      setEpisodeIdState("");
      setEpisodes([]);
    },
    [reloadEpisodes],
  );

  const setEpisodeId = useCallback((id: string) => {
    setEpisodeIdState(id);
    try {
      if (id && projectId) localStorage.setItem(LAST_EPISODE_KEY(projectId), id);
    } catch {
      /* 同上 */
    }
  }, [projectId]);

  useEffect(() => {
    void (async () => {
      await reloadProjects();
      setReady(true);
    })();
  }, [reloadProjects]);

  useEffect(() => {
    void reloadEpisodes(projectId);
  }, [projectId, reloadEpisodes]);

  const inProject = useMemo(
    () => ({
      enter: (pid: string, w: WorkspaceKey, f: FlowTabKey | null) => {
        setSess({ pid, ws: w, focus: f });
      },
      remember: (pid: string, w: WorkspaceKey, f: FlowTabKey | null) => {
        setSess({ pid, ws: w, focus: f });
      },
      back: () => {
        if (!sess) return false;
        setSess(null);
        if (sess.pid && sess.pid !== projectIdRef.current) {
          setProjectIdState(sess.pid);
          projectIdRef.current = sess.pid;
          writeLastProjectId(sess.pid);
          setEpisodeIdState("");
          setEpisodes([]);
        }
        // 回到记录里的工作区：直接派发 f2-goto，由外壳统一落到同一项目 + 同一步骤
        window.dispatchEvent(new CustomEvent("f2-goto", { detail: { ws: sess.ws, focus: sess.focus, projectId: sess.pid } }));
        return true;
      },
      clear: () => setSess(null),
      sess,
    }),
    [sess],
  );

  const value = useMemo<AppCtx>(
    () => ({
      projects,
      projectId,
      project: projects.find((p) => p.id === projectId) ?? null,
      episodes,
      episodeId,
      episode: episodes.find((e) => e.id === episodeId) ?? null,
      ready,
      error,
      notice,
      clearNotice,
      setProjectId,
      setEpisodeId,
      reloadProjects,
      reloadEpisodes,
      reloadAll,
      inProject,
    }),
    [projects, projectId, episodes, episodeId, ready, error, notice, clearNotice, setProjectId, setEpisodeId, reloadProjects, reloadEpisodes, reloadAll, inProject],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useApp() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useApp must be used inside AppProvider");
  return ctx;
}