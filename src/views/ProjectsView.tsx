/**
 * 首页（aid 版式）
 *
 * 版式口径 = aid-studio app/(home)/page.tsx + assets/css/home-ui-v4.css：
 *   页宽 .f2-home-wrap = min(1640px, 100% - clamp(32,5vw,96))，居中；页面自身不再加左右 padding；
 *   顶部留白 .f2-home-hero = clamp(40,9vh,96)（对应 .home-composer-stage 的上留白）；
 *   区块之间不再用固定 mt-8/mt-10，统一走 .f2-home-section / .f2-home-gallery 的间距；
 *   每个区块头都是「16px 标题 + 右置工具条」一行（.f2-sect-head），
 *   区块内的卡栅格 5 等分左对齐（.f2-home-grid），标题左线与卡片左线严格重合。
 *
 * 一屏四段：
 *   1. 标题 + 一句输入条（ComposerPanel）
 *   2. 模板 4 等分横排（TemplateStrip）
 *   3. 项目墙（ProjectShelf，无新建卡）
 *   4. 热门案例 5 等分横排（HomeRail，无题材热度）
 *
 * 「新建」不再出现在区块头：aid 的区块头右侧只有工具条，新建动作属于顶部输入条。
 */
import { useRef, useState } from "react";
import { useApp } from "../store";
import { FLOW_LABEL } from "../lib/flow";
import type { FlowTabKey } from "../lib/flow/tabStates";
import type { WorkspaceKey } from "../store";
import { ComposerPanel } from "./home/ComposerPanel";
import { DemoStarterCard } from "./home/DemoStarterCard";
import { HomeRail, TemplateStrip } from "./home/HomeRail";
import { ProjectShelf } from "./home/ProjectShelf";
import { ProjectTrash } from "./home/ProjectTrash";

export function ProjectsView({
  onDemoSeeded,
  backHint,
  onBackToProject,
}: {
  onDemoSeeded?: (r: import("../lib/demoStarter").DemoSeedResult) => void;
  /** 离开首页时的工位（2026-12-28 首页闭环）：非空时页顶显示「回到工位」直达条 */
  backHint?: { ws: WorkspaceKey; focus: FlowTabKey | null } | null;
  onBackToProject?: (fallback?: WorkspaceKey) => void;
}) {
  const { error, projects } = useApp();
  const [draft, setDraft] = useState("");
  const [advOpen, setAdvOpen] = useState(false);
  const [trashOpen, setTrashOpen] = useState(false);
  const topRef = useRef<HTMLDivElement | null>(null);

  /** 模板卡 / 案例卡：滚回输入条并聚焦 */
  const focusComposer = () => {
    const main = document.querySelector("main");
    main?.scrollTo({ top: 0, behavior: "smooth" });
    topRef.current?.querySelector("textarea")?.focus();
  };

  const quote = (text: string) => {
    setDraft(text);
    focusComposer();
  };

  return (
    <div className="f2-home-wrap f2-home-hero">
      {/* 首页项目闭环（2026-12-28）：从项目里切回首页看一眼时，顶部给一条「回到刚才工位」的直达 */}
      {backHint && onBackToProject ? (
        <div className="mb-4 flex items-center justify-between gap-3 rounded-card bg-white/[0.05] px-3 py-2">
          <p className="text-note text-ink-300">
            你刚才在工位
            <span className="mx-1 font-medium text-ink-100">
              {(FLOW_LABEL as Partial<Record<WorkspaceKey, string>>)[backHint.ws] ?? String(backHint.ws)}
            </span>
            ，项目还开着，不用重新点项目卡。
          </p>
          <button
            type="button"
            onClick={() => onBackToProject()}
            className="f2-focus shrink-0 rounded-ctl bg-ink-800 px-2.5 py-1 text-note text-ink-100 hover:bg-ink-700"
          >
            回到工位 →
          </button>
        </div>
      ) : null}
      {error ? (
        <div className="mb-6 rounded-card bg-white/[0.04] px-3 py-2 text-note text-ink-200">
          {error}
        </div>
      ) : null}

      {/* 1. 标题 + 输入条 */}
      <div ref={topRef}>
        <div className="mb-5">
          <h1 className="text-display font-medium tracking-tight text-ink-100">从一句话到成片</h1>
        </div>
        {/* NF-12 新手三分钟样片：内置 1 集 3 镜迷你案例，一键载入跟着点就能跑完 */}
        <DemoStarterCard onSeeded={onDemoSeeded} />
        <ComposerPanel draft={draft} setDraft={setDraft} advOpen={advOpen} setAdvOpen={setAdvOpen} />

        {/* 2. 模板：4 等分横排，贴着输入条下方 */}
        <div className="mt-3">
          <TemplateStrip onQuote={quote} />
        </div>
      </div>

      {/* 3. 项目墙 */}
      <div className="mt-[60px]">
        <div className="f2-sect-head">
          <h2 className="f2-sect-title">项目</h2>
          {/* G-04：回收站入口常驻在区块头右侧，被删的项目不再无路可走 */}
          <div className="flex items-center gap-3">
            <span className="f2-mono text-note text-ink-600">
              {projects.length > 0 ? `${projects.length} 部` : "空"}
            </span>
            <button
              type="button"
              onClick={() => setTrashOpen(true)}
              className="f2-focus inline-flex h-7 items-center rounded-ctl px-2 text-note text-ink-400 transition-colors hover:bg-white/[0.06] hover:text-ink-200"
            >
              回收站
            </button>
          </div>
        </div>
        <ProjectShelf />
      </div>

      {/* 4. 热门案例 */}
      <div className="mt-10">
        <HomeRail onQuote={quote} />
      </div>

      <ProjectTrash open={trashOpen} onClose={() => setTrashOpen(false)} />
    </div>
  );
}
