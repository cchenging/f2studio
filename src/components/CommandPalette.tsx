import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { Clapperboard, FolderKanban, Layers, ListVideo, MapPin, Package, Search, Users, type LucideIcon } from "lucide-react";
import { WORKSPACES } from "./Sidebar";
import { FLOW_TABS } from "./FlowTabs";
import type { FlowTabKey } from "../lib/flow/tabStates";
import { useApp, type WorkspaceKey } from "../store";
import { searchContent, type ContentGroup, type ContentHit, type ContentIndex } from "../lib/search/content";
import { loadContentIndex } from "../lib/search/loadContentIndex";
import { focusShot } from "../lib/focusShot";
import { cn } from "../lib/utils";

/**
 * Cmd/Ctrl+K 命令面板（T5-3 + G-12 内容级检索扩展）。
 *
 * 数据全部来自已加载的本地状态：WORKSPACES（全部工作区）、useApp().projects、useApp().episodes。
 * G-12 追加：打开面板时用已有 db_list 拉一次当前项目的分镜 / 角色 / 场景 / 道具（见 loadContentIndex.ts），
 * 输入关键词即可搜角色名、台词片段、画面描述、镜号、资产名；命中项按类型分组并深链到镜（FR-6.18）。
 * 命令项仍不发任何新请求；内容索引拉取失败或未就绪时静默降级为纯命令面板。
 *
 * 键盘约定：
 * - App.tsx 全局监听 Cmd/Ctrl+K 负责开关；Esc 由本组件关闭；
 * - ↑ / ↓ 移动高亮（循环），Enter 执行，鼠标 hover 同步高亮，点击直接执行。
 * - 过滤是大小写不敏感的子串匹配（label + hint），不引第三方库。
 */

/** 一次最多显示 16 条：内容命中 + 命令同屏，再多就没法用键盘在两三眼内扫完 */
const MAX_RESULTS = 16;
/** 内容检索每组最多 3 条，给命令项留位置 */
const PER_GROUP = 3;

type GroupKey = "shot" | "character" | "asset" | "workspace" | "project" | "episode";

interface Command {
  id: string;
  label: string;
  hint: string;
  group: GroupKey;
  icon: LucideIcon;
  /** 是当前所在的工作区 / 项目 / 剧集，用于右侧「当前」标记 */
  current: boolean;
  run: () => void;
}

const GROUP_LABEL: Record<GroupKey, string> = {
  shot: "镜头内容",
  character: "角色",
  asset: "场景与道具",
  workspace: "跳转工作区",
  project: "切换项目",
  episode: "切换剧集",
};

const CONTENT_ICON: Record<ContentHit["kind"], LucideIcon> = {
  shot: Clapperboard,
  character: Users,
  location: MapPin,
  prop: Package,
};

export function CommandPalette({
  open,
  onClose,
  onGoto,
  onGotoFlow,
  currentWs,
}: {
  open: boolean;
  onClose: () => void;
  /** 跳转工作区：由 App 提供 setWs，比走 window 事件少一层间接 */
  onGoto: (key: WorkspaceKey) => void;
  /** 跳流程阶段（项目内的七段标签），带二级焦点 */
  onGotoFlow?: (key: WorkspaceKey, focus?: FlowTabKey | null) => void;
  /** 当前所在工作区：只用于给对应命令打「当前」标记 */
  currentWs?: WorkspaceKey;
}) {
  const { projects, projectId, episodes, episodeId, setProjectId, setEpisodeId } = useApp();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  /** 记录按下鼠标时是否落在遮罩上：避免「在输入框里拖选文字、松手落到遮罩」被当成点击关闭 */
  const overlayDownRef = useRef(false);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);

  /** 记录已载入内容索引所属的项目：切项目瞬间旧索引不参与检索 */
  const [contentState, setContentState] = useState<{ projectId: string; index: ContentIndex } | null>(null);
  const [contentBusy, setContentBusy] = useState(false);
  const content = contentState && contentState.projectId === projectId ? contentState.index : null;
  const gotoFlow = (key: WorkspaceKey, focus?: FlowTabKey | null) => {
    if (focus && onGotoFlow) onGotoFlow(key, focus);
    else onGoto(key);
  };

  // G-12：打开面板时拉一次当前项目的内容索引（各集分镜 + 角色/场景/道具名）。失败静默降级。
  useEffect(() => {
    if (!open || !projectId) return;
    let alive = true;
    setContentBusy(true);
    void loadContentIndex(projectId, episodes)
      .then((idx) => {
        if (alive) setContentState({ projectId, index: idx });
      })
      .catch(() => {
        /* 内容索引不可用时保留纯命令面板能力 */
      })
      .finally(() => {
        if (alive) setContentBusy(false);
      });
    return () => {
      alive = false;
    };
  }, [open, projectId, episodes]);

  /** 内容命中项：镜头深链到那一集那一镜；角色进角色与场景；场景/道具进美术（资产库） */
  const gotoContent = (h: ContentHit) => {
    if (h.kind === "shot" && h.episodeId) {
      if (h.episodeId !== episodeId) setEpisodeId(h.episodeId);
      // 先挂起定位请求再跳页：切集后镜头异步加载，到位后由分镜页消费（FR-6.18）
      focusShot({ episodeId: h.episodeId, shotId: h.shotId, indexNo: h.indexNo });
      gotoFlow("storyboard", "storyboard");
    } else if (h.kind === "character") {
      gotoFlow("casting", "assets");
    } else {
      gotoFlow("art", null);
    }
  };

  const contentCommands = useMemo<Command[]>(() => {
    if (!content || !query.trim()) return [];
    return searchContent(content, query, PER_GROUP).map((h) => ({
      id: h.key,
      label: h.label,
      hint: h.hint,
      group: h.group as ContentGroup,
      icon: CONTENT_ICON[h.kind],
      current: false,
      run: () => gotoContent(h),
    }));
    // gotoContent 闭包只读 episodeId / setEpisodeId / onGoto / onGotoFlow
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [content, query, episodeId, setEpisodeId, onGoto, onGotoFlow]);

  // 全工作区跳转 + 项目 + 剧集，全部拍平成一条命令流（顺序 = 分组顺序）
  const commands = useMemo<Command[]>(() => {
    const out: Command[] = [];
    for (const w of WORKSPACES) {
      out.push({
        id: `ws-${w.key}`,
        label: w.label,
        hint: w.hint,
        group: "workspace",
        icon: w.icon,
        current: w.key === currentWs,
        run: () => onGoto(w.key),
      });
    }
    if (onGotoFlow && projectId) {
      for (const t of FLOW_TABS) {
        out.push({
          id: `flow-${t.key}`,
          label: t.label,
          hint: "项目流程",
          group: "workspace",
          icon: Layers,
          current: false,
          run: () => onGotoFlow(t.ws, t.key),
        });
      }
    }
    for (const p of projects) {
      out.push({
        id: `project-${p.id}`,
        label: String(p.title ?? "").trim() || "未命名项目",
        hint: String(p.logline ?? "").trim() || "切换到该工程",
        group: "project",
        icon: FolderKanban,
        current: p.id === projectId,
        run: () => setProjectId(p.id),
      });
    }
    for (const e of episodes) {
      out.push({
        id: `episode-${e.id}`,
        label: `第${Number(e.index_no)}集 · ${String(e.title ?? "")}`,
        hint: "切换到该集",
        group: "episode",
        icon: ListVideo,
        current: e.id === episodeId,
        run: () => setEpisodeId(e.id),
      });
    }
    return out;
  }, [projects, projectId, episodes, episodeId, onGoto, onGotoFlow, currentWs, setProjectId, setEpisodeId]);

  // 空查询只显示命令（截断到上限）；有查询时内容命中在前、命令在后。
  // 匹配前去掉空白：「第 2 集」也能命中「第2集 · 标题」，中文输入法下空格很常见。
  const results = useMemo<Command[]>(() => {
    const norm = (s: string) => s.toLowerCase().replace(/\s+/g, "");
    const q = norm(query);
    if (!q) return commands.slice(0, MAX_RESULTS);
    const cmdHits = commands.filter((c) => norm(`${c.label} ${c.hint}`).includes(q));
    return [...contentCommands, ...cmdHits].slice(0, MAX_RESULTS);
  }, [commands, contentCommands, query]);

  // 结果变短时（数据刷新 / 过滤）把高亮夹回有效范围，避免 Enter 落到不存在的下标
  const activeIndex = results.length === 0 ? 0 : Math.min(active, results.length - 1);

  // 打开时清空输入、重置高亮并把焦点交给输入框（面板是条件渲染，effect 里 ref 已挂上）
  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActive(0);
    inputRef.current?.focus();
  }, [open]);

  // 每次输入变化都从第一条重新开始，符合「边打边看」的直觉
  useEffect(() => {
    setActive(0);
  }, [query]);

  // 键盘移动高亮时把当前项滚进可视区（用 nearest，避免整列表跳动）
  useEffect(() => {
    if (!open) return;
    itemRefs.current[activeIndex]?.scrollIntoView({ block: "nearest" });
  }, [open, activeIndex, results.length]);

  // 焦点不在输入框时（例如点过高亮项）也能用 Esc 关闭
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const move = (delta: number) => {
    if (results.length === 0) return;
    setActive((i) => (Math.min(i, results.length - 1) + delta + results.length) % results.length);
  };

  const runAndClose = (cmd: Command) => {
    cmd.run();
    onClose();
  };

  const onInputKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      move(1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      move(-1);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const picked = results[activeIndex];
      if (picked) runAndClose(picked);
    } else if (e.key === "Escape") {
      // stopPropagation：面板叠在普通 Modal 之上时，Esc 只关面板，别把下层弹窗一起关掉
      e.preventDefault();
      e.stopPropagation();
      onClose();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/55"
      onMouseDown={(e) => {
        overlayDownRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        const fromOverlay = overlayDownRef.current;
        overlayDownRef.current = false;
        if (fromOverlay && e.target === e.currentTarget) onClose();
      }}
    >
      {/* 定位到视口上方 18vh：比常规居中弹窗更靠上，视线不用离开键盘/列表太久 */}
      <div
        role="dialog"
        aria-modal="true"
        aria-label="命令面板"
        className="absolute left-1/2 top-[18vh] flex max-h-[60vh] w-[520px] max-w-[92vw] -translate-x-1/2 flex-col overflow-hidden rounded-card bg-ink-900 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 输入行：图标 + 无边框输入框（融合进面板，避免 ui.Input 的边框把顶部切成两块） */}
        <div className="flex shrink-0 items-center gap-2 px-3 py-2.5">
          <Search size={14} className="shrink-0 text-ink-500" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onInputKeyDown}
            placeholder="搜索命令 / 角色 / 台词 / 镜号…"
            aria-label="搜索命令"
            className="f2-focus h-7 w-full min-w-0 bg-transparent text-body text-ink-100 outline-none placeholder:text-ink-500"
          />
          <kbd className="shrink-0 rounded bg-ink-850 px-1.5 py-0.5 text-micro leading-4 text-ink-500">
            Esc
          </kbd>
        </div>

        {/* 结果列表：内部滚动，分组标题随第一条出现 */}
        <div className="min-h-0 flex-1 overflow-y-auto px-1.5 py-1.5">
          {results.length === 0 ? (
            <div className="px-3 py-8 text-center text-micro text-ink-500">
              没有匹配的命令或内容
              <div className="mt-1 text-ink-600">换个关键词试试，比如「剧本」「第 3 镜」「台词片段」</div>
            </div>
          ) : (
            results.map((c, i) => {
              const Icon = c.icon;
              const isActive = i === activeIndex;
              const showGroup = i === 0 || results[i - 1].group !== c.group;
              return (
                <div key={c.id}>
                  {showGroup ? (
                    <div className="px-2.5 pb-0.5 pt-2 text-micro font-semibold uppercase tracking-[0.1em] text-ink-500">
                      {GROUP_LABEL[c.group]}
                    </div>
                  ) : null}
                  <button
                    ref={(el) => {
                      itemRefs.current[i] = el;
                    }}
                    type="button"
                    onMouseEnter={() => setActive(i)}
                    onClick={() => runAndClose(c)}
                    className={cn(
                      "f2-focus flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left transition-colors",
                      isActive ? "bg-ink-800 text-ink-100" : "text-ink-300 hover:bg-ink-850",
                    )}
                  >
                    <Icon
                      size={14}
                      strokeWidth={1.8}
                      className={cn("shrink-0", isActive ? "text-ember-400" : "text-ink-500")}
                    />
                    <span className="min-w-0 flex-1 truncate text-body font-medium">{c.label}</span>
                    {c.current ? (
                      <span className="shrink-0 rounded bg-ember-500/15 px-1.5 py-0.5 text-micro leading-4 text-ember-300">
                        当前
                      </span>
                    ) : null}
                    <span className="max-w-[190px] shrink-0 truncate text-micro text-ink-500">{c.hint}</span>
                  </button>
                </div>
              );
            })
          )}
        </div>

        {/* 底部提示：同时给出「命中了多少」的反馈 */}
        <div className="flex shrink-0 items-center justify-between gap-2 px-3 py-1.5 text-micro text-ink-500">
          <span className="min-w-0 truncate">
            {query.trim() && contentBusy && !content
              ? "正在检索角色 / 台词 / 镜号…"
              : results.length === 0
                ? `共 ${commands.length} 条命令`
                : query.trim()
                  ? `${results.length} 条结果`
                  : `共 ${commands.length} 条命令`}
          </span>
          <span className="shrink-0">↑↓ 移动 · Enter 执行 · Esc 关闭</span>
        </div>
      </div>
    </div>
  );
}
