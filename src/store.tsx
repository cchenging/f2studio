import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { api, type Episode, type Project } from "./lib/api";
import { pickEpisodeId } from "./lib/episodePick";

export type WorkspaceKey =
  | "projects"
  | "prep"
  | "script"
  | "storyboard"
  | "assets"
  | "jobs"
  | "compose"
  | "skills"
  | "settings";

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
  useEffect(() => {
    episodeRef.current = episodeId;
  }, [episodeId]);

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
            : "当前项目的剧集已全部删除，请到「项目」页或「筹备 · ③ 分集规划」重新建集",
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

  const setProjectId = useCallback((id: string) => {
    setProjectIdState(id);
    // 记住选择：下次启动直接回到这个项目，而不是落到"最近的空项目"上
    writeLastProjectId(id);
    setEpisodeIdState("");
    setEpisodes([]);
  }, []);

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
    }),
    [projects, projectId, episodes, episodeId, ready, error, notice, clearNotice, setProjectId, setEpisodeId, reloadProjects, reloadEpisodes],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useApp() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useApp must be used inside AppProvider");
  return ctx;
}