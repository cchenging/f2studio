/**
 * 首页（2026-12-29 导航重构 · 瘦身版）
 *
 * 项目墙（ProjectShelf）、回收站入口、新手样片卡（DemoStarterCard）已迁到「项目」页
 * （src/views/ProjectsListView.tsx，侧栏独立菜单）；首页只保留：
 *   1. 标题 + 一句话输入条（ComposerPanel：含一句话建项目 / 灵感卡 / 点菜器 / 高级选项）
 *   2. 模板 4 等分横排（TemplateStrip）
 *   3. 热门案例 5 等分横排（HomeRail）
 *
 * 「新建」仍属于顶部输入条（ComposerPanel）；首页建完项目自动进该项目项目设定（onEnterProject，
 * 由 App 的 enterProjectWriting 落到 writing/config）。
 */
import { useRef, useState } from "react";
import { useApp } from "../store";
import type { WorkspaceKey } from "../store";
import type { FlowTabKey } from "../lib/flow/tabStates";
import { ComposerPanel } from "./home/ComposerPanel";
import { HomeRail, TemplateStrip } from "./home/HomeRail";

export function ProjectsView({
  onEnterProject,
  backHint,
  onBackToProject,
}: {
  /** 首页建完项目：进入该项目「项目设定」（writing + focus config） */
  onEnterProject?: (pid: string, ws: WorkspaceKey, focus: FlowTabKey | null) => void;
  /** 离开首页时的工位（2026-12-28 首页闭环）：非空时页顶显示「回到工位」直达条 */
  backHint?: { ws: WorkspaceKey; focus: FlowTabKey | null } | null;
  onBackToProject?: (fallback?: WorkspaceKey) => void;
}) {
  const { error } = useApp();
  const [draft, setDraft] = useState("");
  const [advOpen, setAdvOpen] = useState(false);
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
      {error ? (
        <div className="mb-6 rounded-card bg-white/[0.04] px-3 py-2 text-note text-ink-200">
          {error}
        </div>
      ) : null}

      {/* 1. 标题 + 输入条（一句话建项目 / 灵感卡 / 点菜器 / 高级选项都在 ComposerPanel 内） */}
      <div ref={topRef}>
        <div className="mb-5">
          <h1 className="text-display font-medium tracking-tight text-ink-100">从一句话到成片</h1>
        </div>
        <ComposerPanel
          draft={draft}
          setDraft={setDraft}
          advOpen={advOpen}
          setAdvOpen={setAdvOpen}
          onEnterProject={onEnterProject}
        />

        {/* 2. 模板：4 等分横排，贴着输入条下方 */}
        <div className="mt-3">
          <TemplateStrip onQuote={quote} />
        </div>
      </div>

      {/* 3. 热门案例（项目墙 / 回收站 / 新手样片卡已迁到项目页 ProjectsListView） */}
      <div className="mt-10">
        <HomeRail onQuote={quote} />
      </div>
    </div>
  );
}
