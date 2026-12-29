/** 应用外壳逻辑层：视图形制常量、状态、副作用、派生与导航（从 App.tsx 抽出，逻辑零改动）。 */
import { useCallback, useEffect, useRef, useState } from "react";
import { api, type EpisodeProductionPlan, type EpisodeStalenessReport } from "../lib/api";
import { toast } from "../components/ui";
import { normalizeWorkspaceKey, useApp, type WorkspaceKey } from "../store";
import { deriveFlow, lockToastText, FLOW_LABEL, type FlowFacts } from "../lib/flow";
import { activeFlowTab, defaultFocusOf } from "../components/FlowTabs";
import type { FlowTabKey } from "../lib/flow/tabStates";
import { applyProxyPref } from "../lib/netProxy";
import { detachJobEventBridge } from "../lib/jobEvents";
import { readOnlyHint, setReadOnlyMode } from "../lib/readonly";
import { runEnvCheck } from "../lib/envcheckRuntime";
import {
  DEFAULT_ROLE_PREF,
  isFlowTabVisible,
  isWorkspaceVisible,
  normalizeRolePref,
  type TeamRoleOption,
  type TeamRolePref,
} from "../lib/teamRole";
import type { DemoSeedResult } from "../lib/demoStarter";

/** 需要项目上下文才渲染的视图（首页 / 项目 / 技能 / 设置是全局页） */
export const NEED_PROJECT: WorkspaceKey[] = ["writing", "casting", "art", "storyboard", "shoot", "compose", "jobs"];
/** 剧集级视图：启用剧集选择器 */
export const EPISODE_SCOPED: WorkspaceKey[] = ["storyboard", "shoot", "compose", "jobs"];
/**
 * 2026-12-29 导航重构：项目工作区（进项目后的全铺开工作区）。
 * 在这些工作区里：全局侧栏隐藏、顶部一行「首页 + 项目名」、右上角常驻「⚙ 设置 / ⋯ 菜单」。
 * 首页 / 项目 / 技能包 / 完整设置是全局页，不属于项目工作区。
 */
export const PROJECT_WORKSPACES: WorkspaceKey[] = ["writing", "casting", "art", "storyboard", "shoot", "compose", "jobs"];
/** 项目上下文菜单「切换项目」等场景：从项目工作区撤回全局页时记住的工位 */
export type NavRecord = { pid: string; ws: WorkspaceKey; focus: FlowTabKey | null };

/** asset_list 返回的资产行（含就绪字段） */
type AssetRow = { id: string; ready?: boolean };

export function useAppShell() {
  const [ws, setWs] = useState<WorkspaceKey>("projects");
  /** 侧栏「首页」的返回落脚点（2026-12-28 UX 修复）：
   *  在项目里点侧栏「首页」只是想切出去看一眼（项目上下文一直在 store 里没丢）；
   *  回到首页后项目卡上会有「回到《项目》」直达按钮，点了回刚才的工位。 */
  const [homeReturn, setHomeReturn] = useState<{ ws: WorkspaceKey; focus: FlowTabKey | null } | null>(null);
  /** 进设置前停在哪个页面：关闭覆盖面板后回到这里（设置是覆盖层，不占路由） */
  const [wsBeforeSettings, setWsBeforeSettings] = useState<WorkspaceKey>("projects");
  /**
   * 2026-12-29 导航重构：从项目工作区打开的「完整设置」（⚙ 抽屉 → 打开完整设置）记下的项目 + 步骤；
   * 关闭设置后回这里 → 防丢项目。
   */
  const [settingsFromProject, setSettingsFromProject] = useState<{ ws: WorkspaceKey; focus: FlowTabKey | null } | null>(null);
  /**
   * 2026-12-29 补充（用户拍板）：项目内右上角 ⚙ 设置不再用右侧抽屉，
   * 改为直接以全屏浮层复用 PG-10 设置页（SettingsView / SettingsShell，6 分组 + Esc/X 关闭）。
   * 打开浮层不改 ws、不卸载当前工作区；打开前记下「项目 + 步骤」，关闭时按记录恢复，
   * 工作区的滚动位置 / 选中镜头 / 草稿因此原样保留（复用防丢项目机制）。
   */
  const [settingsOverlayOpen, setSettingsOverlayOpen] = useState(false);
  /** 流程标签的二级焦点（同一工作区内的不同阶段：项目配置/剧本创作、音画同步/成品预览） */
  const [focus, setFocus] = useState<FlowTabKey | null>(null);
  const {
    projectId,
    project,
    episodes,
    episodeId,
    setEpisodeId,
    setProjectId,
    episode,
    error,
    notice,
    clearNotice,
    reloadAll,
    reloadEpisodes,
    inProject,
  } = useApp();

  // 启动时把已存的网络代理偏好推给后端（默认直连，不推也没问题）
  useEffect(() => {
    void applyProxyPref();
  }, []);

  // G-07 并发写保护：读取主进程的工程独占锁状态，第二个实例切只读并常驻提示
  const [roHint, setRoHint] = useState("");
  useEffect(() => {
    void api
      .info()
      .then((info) => {
        const ro = setReadOnlyMode(Boolean(info.read_only), info.hint ?? "");
        setRoHint(ro ? readOnlyHint() : "");
      })
      .catch(() => setReadOnlyMode(false));
  }, []);

  // G-15 环境体检：启动时后台检查一次（合成组件 / 磁盘空间 / 数据库完整性），
  // 异常项由顶部 EnvCheckBanner 提醒，完整结果在「设置 → 关于」
  useEffect(() => {
    void runEnvCheck();
  }, []);

  // G-06：退出 / 刷新时撤掉 job_event 底层监听与合并窗口，避免旧回调在重载后误触发
  useEffect(() => {
    const onPageHide = () => detachJobEventBridge();
    window.addEventListener("pagehide", onPageHide);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      detachJobEventBridge();
    };
  }, []);

  // NF-12 新手三分钟样片：本次会话里最近一次载入的结果（流程条据此显示四步跟点）
  const [demoSeed, setDemoSeed] = useState<DemoSeedResult | null>(null);

  // NF-13 团队角色视图：启动读一次本地偏好（纯本地 JSON，无账号体系）
  const [rolePref, setRolePref] = useState<TeamRolePref>(DEFAULT_ROLE_PREF);
  const [roleOptions, setRoleOptions] = useState<TeamRoleOption[]>([]);
  useEffect(() => {
    let alive = true;
    void api
      .teamRoleGet()
      .then((r) => {
        if (!alive) return;
        setRolePref(normalizeRolePref(r?.pref));
        setRoleOptions(Array.isArray(r?.roles) ? r.roles : []);
      })
      .catch(() => {
        /* 读不到偏好就按默认导演（全流程），不挡用户 */
      });
    const onRole = (ev: Event) => {
      const d = (ev as CustomEvent).detail;
      if (d?.pref) setRolePref(normalizeRolePref(d.pref));
    };
    window.addEventListener("f2-team-role", onRole);
    return () => {
      alive = false;
      window.removeEventListener("f2-team-role", onRole);
    };
  }, []);

  const needProject = NEED_PROJECT.includes(ws);
  const episodeScoped = EPISODE_SCOPED.includes(ws);
  // 合成出片页改用左侧剧集栏切集，右上角不再重复放选择器（2026-12-17 反馈）
  const showSelectors = ws !== "settings" && ws !== "skills" && ws !== "compose";
  const activeTab = activeFlowTab(ws, focus);
  // NF-13 角色过滤是否在生效：编剧只留写作步骤（流程条只渲染 config/script，侧栏以 `?` 兜底见 App）
  const roleFilterOn = rolePref.visible_flow_tabs.length > 0;
  const activeTabHidden = Boolean(activeTab) && !isFlowTabVisible(rolePref, activeTab as string);
  /**
   * 该页是否挂流程条：挂了就把右上角控件并进流程条那一行；不挂才落到独立细行。
   *
   * 判据只认 `activeTab`（ws → 阶段标签的映射），不再叠加 `FLOW_TABS.some(t => t.ws === ws)`：
   * 那个判据漏了跨工作区映射 —— `activeFlowTab("shoot")` 是 "storyboard"（生成视频属于第 4 步
   * 分镜制作），但 FLOW_TABS 里没有 ws 为 "shoot" 的项，于是「生成视频」页被判成"没有流程条"，
   * 右上角控件从流程条右侧掉到独立细行，肉眼看起来就像凭空多出一个集数下拉。
   */
  const hasFlowBar = Boolean(activeTab && projectId && !activeTabHidden);
  /** 剧集栏显隐：项目内、多集、且不在配置页与资产库这类非剧集页 */
  const railActive =
    Boolean(projectId) &&
    episodes.length > 1 &&
    activeTab !== "config" &&
    (["writing", "casting", "storyboard", "shoot", "compose"] as WorkspaceKey[]).includes(ws);

  const [plan, setPlan] = useState<EpisodeProductionPlan | null>(null);
  const [staleness, setStaleness] = useState<EpisodeStalenessReport | null>(null);
  const [planTick, setPlanTick] = useState(0);
  /** 角色 + 场景资产的自身就绪统计（项目级）：只给「角色与场景」完成态用 */
  const [assetStats, setAssetStats] = useState<{ total: number; ready: number }>({ total: 0, ready: 0 });

  useEffect(() => {
    if (!projectId) {
      setAssetStats({ total: 0, ready: 0 });
      return;
    }
    let alive = true;
    Promise.all([
      api.assetList<AssetRow>("character", projectId),
      api.assetList<AssetRow>("location", projectId),
    ])
      .then(([chars, locs]) => {
        if (!alive) return;
        const all = [...chars, ...locs];
        const ready = all.filter((r) => Boolean(r.ready)).length;
        setAssetStats({ total: all.length, ready });
      })
      .catch(() => {
        if (alive) setAssetStats({ total: 0, ready: 0 });
      });
    return () => {
      alive = false;
    };
  }, [projectId, planTick]);

  // focus 监听器只挂一次，用 ref 读最新 projectId，避免闭包捕获到旧项目 id。
  const projectIdRef = useRef(projectId);
  useEffect(() => {
    projectIdRef.current = projectId;
  }, [projectId]);

  /** 窗口重新获得焦点时静默重读一次剧集的防抖定时器 */
  const focusReloadTimer = useRef<number | undefined>(undefined);
  useEffect(() => {
    const bump = () => setPlanTick((v) => v + 1);
    const onGoto = () => window.setTimeout(bump, 350);
    const onFocus = () => {
      bump();
      if (focusReloadTimer.current) window.clearTimeout(focusReloadTimer.current);
      focusReloadTimer.current = window.setTimeout(() => {
        void reloadEpisodes(projectIdRef.current);
      }, 300);
    };
    window.addEventListener("f2-goto", onGoto);
    window.addEventListener("focus", onFocus);
    return () => {
      window.removeEventListener("f2-goto", onGoto);
      window.removeEventListener("focus", onFocus);
      if (focusReloadTimer.current) window.clearTimeout(focusReloadTimer.current);
    };
  }, [reloadEpisodes]);

  const [refreshing, setRefreshing] = useState(false);
  const onRefresh = useCallback(async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await reloadAll();
      setPlanTick((v) => v + 1);
      toast({ text: "已刷新数据", tone: "ok" });
    } catch (e) {
      toast({ text: `刷新失败：${String(e)}`, tone: "err" });
    } finally {
      setRefreshing(false);
    }
  }, [refreshing, reloadAll]);

  useEffect(() => {
    setPlan(null);
    setStaleness(null);
    if (!episodeId) return;
    let alive = true;
    api
      .episodeProductionPlan(episodeId)
      .then((p) => {
        if (alive) setPlan(p);
      })
      .catch(() => {
        if (alive) setPlan(null);
      });
    api
      .episodeStalenessReport(episodeId)
      .then((r) => {
        if (alive) setStaleness(r);
      })
      .catch(() => {
        if (alive) setStaleness(null);
      });
    return () => {
      alive = false;
    };
  }, [episodeId, planTick]);

  // 前端错误也落同一份日志
  useEffect(() => {
    const onErr = (e: ErrorEvent) => {
      void api.appLogAppend("error", `${e.message} @ ${e.filename ?? "?"}:${e.lineno ?? 0}`).catch(() => {});
    };
    const onRej = (e: PromiseRejectionEvent) => {
      void api.appLogAppend("error", `unhandledrejection: ${String(e.reason)}`).catch(() => {});
    };
    window.addEventListener("error", onErr);
    window.addEventListener("unhandledrejection", onRej);
    return () => {
      window.removeEventListener("error", onErr);
      window.removeEventListener("unhandledrejection", onRej);
    };
  }, []);

  // 任意页面可以 dispatchEvent(new CustomEvent("f2-goto", { detail: "jobs" })) 跳工作区；
  // 需要精确落到某个阶段时传对象：{ ws: "writing", focus: "config" }。
  // 2026-12-29 导航重构扩展：对象 detail 可带 projectId（切换项目 + 落同一步骤），
  // 由 store.inProject.back 派发回来时用；同时清掉「正在进设置」的标记。
  useEffect(() => {
    const onGoto = (e: Event) => {
      const detail = (e as CustomEvent).detail as
        | WorkspaceKey
        | { ws?: WorkspaceKey; focus?: FlowTabKey | null; projectId?: string }
        | null;
      if (!detail) return;
      const rawKey = typeof detail === "string" ? detail : detail.ws;
      if (!rawKey) return;
      const k = normalizeWorkspaceKey(rawKey);
      const wanted = typeof detail === "string" ? null : (detail.focus ?? null);
      const pid = typeof detail === "string" ? "" : String(detail.projectId ?? "");
      if (pid && pid !== projectIdRef.current) {
        setProjectId(pid);
        setSettingsFromProject(null);
      }
      // 任何程序化跳转发生都先收起项目内设置浮层，避免盖住新页面
      setSettingsOverlayOpen(false);
      setWs(k);
      setFocus(wanted ?? defaultFocusOf(k));
    };
    window.addEventListener("f2-goto", onGoto as EventListener);
    return () => window.removeEventListener("f2-goto", onGoto as EventListener);
  }, [setProjectId]);

  // ── Cmd/Ctrl+K 命令面板 ────────────────────────────────────────────────────
  const [paletteOpen, setPaletteOpen] = useState(false);
  const closePalette = useCallback(() => setPaletteOpen(false), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const episodeText = episode ? `第${Number(episode.index_no)}集 · ${String(episode.title ?? "")}` : "未选剧集";

  // ── 流程事实：全部复用同一份 plan.stats，不额外请求 ──────────────────────────
  const hasScript = Boolean(episode?.script && String(episode.script).trim() !== "");
  const stats = plan?.stats ?? null;
  const shotTotal = stats?.total ?? 0;
  const flowFacts: FlowFacts = {
    // 有集就算有剧集：原来只看 episodeId，落脚到合成页后 id 可能为空 → 全站误报「还没有剧集」
    hasEpisode: episodes.length > 0,
    hasScript,
    shotTotal,
    castReady: stats?.cast_ready ?? 0,
    unboundShots: stats?.unbound ?? 0,
    assetsTotal: assetStats.total,
    assetsReady: assetStats.ready,
    imageOk: stats?.image_ok ?? 0,
    videoOk: stats?.video_ok ?? 0,
    audioOk: stats?.audio_ok ?? 0,
    canCompose: stats?.can_compose ?? 0,
    hasCompose: Boolean(episode?.compose_path),
    staleKeys: staleness?.stale_keys ?? [],
    staleDetails: Object.fromEntries(
      (staleness?.nodes ?? []).filter((n) => n.state === "stale").map((n) => [n.key, n.detail]),
    ),
  };
  const flow = deriveFlow(flowFacts);
  const scriptChars = String(episode?.script ?? "").trim().length;

  /**
   * 所有跳转的唯一入口（侧栏 / 流程标签 / 回填条 / 命令面板 / 项目内菜单都走这里）。
   * 对锁定阶段不做静默拦截：先 toast 说清缺什么，再把用户送到该去的那一步。
   *
   * 2026-12-29 导航重构（防丢项目）：
   *   - 项目工作区 → 全局页（任务 / 技能包 / 设置）之前，把「当前项目 + 当前步骤」记进 store.inProject，
   *     返回（侧栏「← 项目」/ 关设置 / 项目内菜单）一律回到同一项目的同一步骤；
   *   - 从全局页直接点另一个项目时清掉记录；从项目内点「首页 / 切换项目」保留记录（可回）。
   */
  const stepLabel = (k: WorkspaceKey) => (FLOW_LABEL as Partial<Record<WorkspaceKey, string>>)[k] ?? String(k);
  const isProjectWs = (k: WorkspaceKey) => PROJECT_WORKSPACES.includes(k);

  const gotoWorkspace = (k: WorkspaceKey, f?: FlowTabKey | null, opts?: { keepRecord?: boolean }) => {
    const target = normalizeWorkspaceKey(k);
    const nextFocus = f ?? defaultFocusOf(target);
    // 「项目配置」是项目级入口（立项 / 设定 / 分集规划，在这里建集），不能因为还没有剧集就被锁回去，
    // 否则它与「剧本创作」会落在同一个子页、点了没区别。
    const reason = f === "config" ? "" : flow.locks[target];
    if (target === "settings" && ws !== "settings") setWsBeforeSettings(ws);
    if (!reason) {
      // 2026-12-29 导航重构：进入项目工作区 → 记下「项目 + 步骤」；离开项目去全局页 → 记下可回工位
      if (isProjectWs(target) && projectId) {
        inProject.enter(projectId, target, nextFocus);
        setSettingsFromProject(null);
      } else if (!isProjectWs(target)) {
        // 从项目工作区去全局页：保留记录（首页/项目/技能包都可一键回项目）；从全局页进全局页不覆盖
        if (target === "settings" && ws !== "settings" && settingsFromProject === null) {
          setSettingsFromProject(isProjectWs(ws) ? { ws, focus } : null);
        }
      }
      if (ws !== "projects" && target === "projects") setHomeReturn({ ws, focus });
      // 从全局页直接点项目工作区（例如首页建完项目）：用当前 projectId 记上下文
      setWs(target);
      setFocus(nextFocus);
      return;
    }
    const next = flow.nextKey && !flow.locks[flow.nextKey] ? flow.nextKey : null;
    const base = lockToastText(stepLabel(target), reason, flow.nextKey);
    const suffix = next && next !== target ? `已带你到「${stepLabel(next)}」。` : "";
    toast({ text: base + suffix, tone: "info" });
    if (next) {
      setWs(next);
      setFocus(defaultFocusOf(next));
    }
  };

  /**
   * 2026-12-29 导航重构：回到项目（防丢项目）。
   * 优先级：store.inProject 记录（项目 + 步骤）→ 首页离开时的工位 homeReturn → 智能落脚兜底。
   * 说明：inProject.back() 会切回记录里的项目并派发 f2-goto（{ws, focus, projectId}），
   * 由上面的 f2-goto 监听统一落回「同一项目 + 同一步骤」；这里不要再重复 setProjectId，
   * 否则会触发 reloadEpisodes 把刚恢复的剧集选择清掉。
   */
  const backToProject = (fallback: WorkspaceKey = "storyboard") => {
    // 1) 先按 inProject 记录回到同一项目的同一步骤（记录里含项目 id，切项目后也能回）
    if (inProject.sess) {
      inProject.back();
      return;
    }
    // 2) 旧逻辑兜底：首页离开时的工位
    const dest = homeReturn?.ws && homeReturn.ws !== "projects" ? homeReturn.ws : fallback;
    setWs(dest);
    setFocus(homeReturn?.ws === dest ? (homeReturn.focus ?? defaultFocusOf(dest)) : defaultFocusOf(dest));
    setHomeReturn(null);
  };

  /**
   * 2026-12-29 补充：项目内右上角「⚙ 设置」→ 全屏浮层直接打开 PG-10 设置页（SettingsShell）。
   * 不是新页面也不是抽屉：复用 SettingsView（useSettings + SettingsShell），6 分组 / Esc / X 关闭都沿用。
   * 打开前记下「项目 + 步骤」（inProject.remember + settingsFromProject），关闭后按记录回同一项目同一步骤。
   */
  const openSettingsOverlay = () => {
    if (projectId) {
      inProject.remember(projectId, ws, focus);
      setSettingsFromProject({ ws, focus });
    }
    try {
      // 项目内打开设置在「模型配置」分组最常用
      localStorage.setItem("f2studio.settings.tab", "model");
    } catch {
      /* 存不住只影响落在哪个分组，不影响设置页功能 */
    }
    setSettingsOverlayOpen(true);
  };

  const closeSettingsOverlay = () => {
    setSettingsOverlayOpen(false);
    const rec = settingsFromProject;
    setSettingsFromProject(null);
    if (!rec) return;
    // 复用防丢项目记录：回到打开设置前的同一项目 + 同一步骤（ws 未变时等价于原地关闭，工作区不重挂）
    if (projectId) inProject.enter(projectId, rec.ws, rec.focus);
    const dest = isProjectWs(rec.ws) ? rec.ws : ws;
    setWs(dest);
    setFocus(rec.focus ?? defaultFocusOf(dest));
  };

  /** 关闭覆盖式设置面板：回到进入前的页面（从项目内打开的开完整设置 → 回原项目同一步骤） */
  const closeSettings = () => {
    if (settingsFromProject) {
      const rec = settingsFromProject;
      setSettingsFromProject(null);
      inProject.enter(projectId, rec.ws, rec.focus);
      setWs(rec.ws);
      setFocus(rec.focus ?? defaultFocusOf(rec.ws));
      return;
    }
    setWs((cur) => (cur === "settings" ? wsBeforeSettings : cur));
  };

  /** 2026-12-29 导航重构：项目内「⋯ 菜单」：任务 / 技能包 / 切换项目（回项目列表） */
  const openProjectMenu = (what: "jobs" | "skills" | "switch") => {
    // 进全局页前把「项目 + 步骤」记下来（标题栏「任务」/侧栏也走 gotoWorkspace 的同一逻辑）
    if (projectId) inProject.remember(projectId, ws, focus);
    if (what === "switch") {
      // 切项目：回「项目」页（项目墙列表），记录保留，便于回来
      setWs("projects-list");
      setFocus(null);
      return;
    }
    gotoWorkspace(what);
  };

  /**
   * 2026-12-29 导航重构：点项目卡后由外壳统一落脚「项目 + 工作区」（首页建项目 / 项目页点卡共用）。
   * 先 setProjectId（内部会清 episodeId/episodes 并写 lastProjectId），再写 inProject 记录，再跳。
   */
  const openProjectAt = (pid: string, destWs: WorkspaceKey, destFocus?: FlowTabKey | null) => {
    if (pid && pid !== projectId) setProjectId(pid);
    const f = destFocus ?? defaultFocusOf(destWs);
    inProject.enter(pid, destWs, f);
    setSettingsFromProject(null);
    setWs(destWs);
    setFocus(f);
  };

  return {
    // 视图与导航
    ws,
    focus,
    activeTab,
    needProject,
    episodeScoped,
    showSelectors,
    hasFlowBar,
    railActive,
    gotoWorkspace,
    closeSettings,
    isProjectWs,
    PROJECT_WORKSPACES,
    // 2026-12-29 导航重构 + 补充：项目工作区上下文 + ⚙ 设置全屏浮层 + ⋯ 菜单
    inProject,
    settingsOverlayOpen,
    openSettingsOverlay,
    closeSettingsOverlay,
    openProjectMenu,
    openProjectAt,
    // 数据
    projectId,
    project,
    episodes,
    episodeId,
    setEpisodeId,
    episodeText,
    notice,
    error,
    clearNotice,
    // 流程
    flowFacts,
    flow,
    scriptChars,
    // 刷新 / 命令面板
    refreshing,
    onRefresh,
    roHint,
    paletteOpen,
    closePalette,
    // 首页项目闭环（2026-12-28）：首页项目卡「回到项目」直达按钮
    homeReturn,
    backToProject,
    // NF-12 新手三分钟样片
    demoSeed,
    onDemoSeeded: (r: DemoSeedResult) => setDemoSeed(r),
    // NF-13 团队角色视图
    rolePref,
    roleOptions,
    roleFilterOn,
    applyRolePref: (p: TeamRolePref) => {
      setRolePref(normalizeRolePref(p));
      // 同步给侧栏 / 其它组件：同一份偏好只在这里落
      window.dispatchEvent(new CustomEvent("f2-team-role", { detail: { pref: normalizeRolePref(p) } }));
    },
    canSeeWorkspace: (k: WorkspaceKey) => isWorkspaceVisible(rolePref, k),
  };
}

export type AppShell = ReturnType<typeof useAppShell>;
