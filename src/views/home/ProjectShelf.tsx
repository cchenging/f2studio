/**
 * 首页 · 项目墙（aid 版式：home-recent-card）
 *
 * 版式口径 = aid-studio assets/css/home-ui-v4.css 的 .home-recent-section / .home-recent-card：
 *   栅格左对齐（不是居中留白，卡左边缘与区块标题同一条竖线）；
 *   卡片自己是一块底（16px 圆角），封面在卡内上方，文字在卡内下方 12px 内边距里。
 *
 * 三次改造：卡从「左 76px 竖缩略图 + 右两行 meta」的高 112 横条，改成
 * 「上方 16:10 大封面 + 下方文字区」的竖卡，栅格 5 列降到 4 列，卡整体放大；
 * 文字区补上集数、题材、平台、更新时间与五段进度条，信息密度比原来高一行。
 *
 * 没有「新建卡」：aid 的新建位是 --new 虚线块，本项目新建入口只有顶部输入条，
 * 项目墙只放项目。
 *
 * 数据全真实（projects + episode 全表）：
 * 封面 assets/home/proj-*.jpg 按题材散列，同一项目固定同一张；
 * 五段 = 剧本 / 角色与场景 / 分镜 / 分镜制作 / 成片，只有正文与成片有真实信号，
 * 其余三段标「未统计」，绝不假装有进度。
 */
import { useEffect, useMemo, useState } from "react";
import { api, type Episode, type Project } from "../../lib/api";
import { cn } from "../../lib/utils";
import { confirmAction, toast } from "../../components/ui";
import { useApp, type WorkspaceKey } from "../../store";
import { coverFor } from "./mockHome";

const SEGS = ["剧本", "角色与场景", "分镜", "分镜制作", "成片"] as const;
type SegState = "done" | "doing" | "todo" | "unknown";

function goWorkspace(ws: WorkspaceKey) {
  window.dispatchEvent(new CustomEvent("f2-goto", { detail: ws }));
}

/** 等宽时间码：月/日 时:分 */
function stamp(v?: string) {
  if (!v) return "——/——";
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return "——/——";
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function fmtTime(v?: string) {
  if (!v) return "—";
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return "—";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getMonth() + 1}月${d.getDate()}日 ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function labelOf(s: SegState) {
  return s === "done" ? "完成" : s === "doing" ? "进行中" : s === "unknown" ? "未统计" : "未开始";
}

function SegBar({ states }: { states: SegState[] }) {
  return (
    <div className="flex items-center gap-[4px]">
      {states.map((s, i) => (
        <span key={SEGS[i]} className="flex-1" title={`${SEGS[i]}：${labelOf(s)}`}>
          <span
            className={cn(
              "block h-[3px] rounded-tag",
              s === "done" && "bg-ink-200/70",
              s === "doing" && "bg-ink-400/70",
              s === "todo" && "bg-white/12",
              s === "unknown" && "bg-white/[0.06]",
            )}
          />
        </span>
      ))}
    </div>
  );
}

export function ProjectShelf() {
  const { projects, projectId, setProjectId, episodes, reloadProjects } = useApp();
  const [allEps, setAllEps] = useState<Episode[]>([]);
  const [known, setKnown] = useState(false);

  const sig = useMemo(
    () => projects.map((p) => p.id).join("|") + "#" + episodes.map((e) => e.id).join("|"),
    [projects, episodes],
  );

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const rows = await api.list<Episode>("episode");
        if (!cancelled) {
          setAllEps(rows);
          setKnown(true);
        }
      } catch {
        if (!cancelled) {
          setAllEps(episodes);
          setKnown(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);

  const epsOf = (pid: string) => allEps.filter((e) => String(e.project_id) === pid);

  /**
   * 智能落脚（PRD §2.3）：点项目卡不是永远进「项目设定」，而是落在它当前最该待的工位。
   * 判定只认已有字段，不猜：有成片 → 合成；有镜头 → 分镜；有正文 → 剧本；有集 → 分集大纲；否则项目设定。
   */
  function landingOf(p: Project): WorkspaceKey {
    const eps = epsOf(String(p.id));
    if (eps.some((e) => String(e.compose_path ?? "").trim())) return "compose";
    if (eps.some((e) => String(e.script ?? "").trim())) return "storyboard";
    if (eps.some((e) => String(e.outline ?? "").trim())) return "writing";
    return "writing";
  }

  function open(p: Project, ws?: WorkspaceKey) {
    setProjectId(String(p.id));
    goWorkspace(ws ?? landingOf(p));
  }

  /**
   * G-04：移入回收站。文案必须说清「不是删」，否则用户会以为内容没了；
   * 真正的永久删除只在回收站面板里，且要二次确认。
   */
  async function toTrash(p: Project) {
    const name = String(p.title ?? p.id);
    const eps = epsOf(String(p.id)).length;
    const ok = await confirmAction({
      title: `把「${name}」移入回收站？`,
      desc:
        `项目会从列表里消失，但 ${eps} 集内容、分镜与资产都还在，随时可以在回收站里恢复。\n` +
        "只有回收站里的「永久删除」才会真正清掉数据。",
      confirmText: "移入回收站",
    });
    if (!ok) return;
    try {
      const moved = await api.projectSoftDelete(String(p.id));
      if (!moved) {
        toast({ tone: "warn", text: "这个项目已经在回收站里了" });
      } else {
        toast({ tone: "ok", text: `「${name}」已移入回收站` });
      }
      await reloadProjects();
    } catch (e) {
      toast({ tone: "err", text: String(e) });
    }
  }

  return (
    <section>
      <div className="f2-home-grid">
        {projects.map((p) => {
          const eps = epsOf(String(p.id));
          return (
            <div key={p.id} className="group relative">
              <button
                type="button"
                onClick={() => open(p)}
                title={`${String(p.title)} · ${eps.length} 集 · 更新 ${fmtTime(p.updated_at)}（点开直接落到当前该待的工位）`}
                className="f2-focus flex w-full flex-col overflow-hidden rounded-card bg-ink-900 text-left transition-colors hover:bg-ink-850"
              >
              {/* 封面：卡内上方整幅大图（上文下图），16:10 横裁，人像居中 */}
              <span className="relative block aspect-[16/10] w-full overflow-hidden bg-ink-800">
                <img
                  src={coverFor(String(p.title ?? p.id), p.genre)}
                  alt=""
                  className="absolute inset-0 h-full w-full object-cover object-[center_35%] "
                />
                <span className="pointer-events-none absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-ink-950/80 via-ink-950/25 to-transparent" />
                <span className="f2-mono absolute bottom-2 left-2 rounded-tag bg-ink-950/70 px-1 text-note leading-[17px] text-ink-200">
                  {eps.length} 集
                </span>
              </span>

              {/* 下方文字区：只留标题（2026-12-16 按 PRD 页面 1 删掉题材占位、更新时间、五段进度与三个角标；
                  状态角标依赖 project 的活跃阶段字段，待 stage 落地后再加） */}
              <span className="flex min-w-0 flex-col p-3">
                <span className="truncate text-body font-medium text-ink-100">
                  {String(p.title)}
                </span>
              </span>
              </button>

              {/* G-04：移入回收站。放在卡外层（不与卡按钮嵌套），悬停或键盘聚焦时出现 */}
              <button
                type="button"
                onClick={() => void toTrash(p)}
                title={`把「${String(p.title)}」移入回收站（内容不会删，可恢复）`}
                aria-label={`把「${String(p.title)}」移入回收站`}
                className="f2-focus absolute right-2 top-2 inline-flex h-7 w-7 items-center justify-center rounded-tag bg-ink-950/70 text-ink-300 opacity-0 transition-opacity hover:bg-signal-err-deep hover:text-white focus-visible:opacity-100 group-hover:opacity-100"
              >
                <svg viewBox="0 0 16 16" aria-hidden="true" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.4">
                  <path d="M2.5 4.5h11M6 4.5V3h4v1.5M4 4.5l.7 8.2h6.6l.7-8.2M6.6 6.8v3.6M9.4 6.8v3.6" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
            </div>
          );
        })}
      </div>
    </section>
  );
}