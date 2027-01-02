/**
 * 首页（2026-12-29 导航重构 · 瘦身版）
 *
 * 项目墙 / 回收站 / 新手样片卡已迁到「项目」页；首页只保留标题 + 一句话输入条 + 热门案例。
 */
import { useRef, useState } from "react";
import { useApp } from "../store";
import type { WorkspaceKey } from "../store";
import type { FlowTabKey } from "../lib/flow/tabStates";
import { PageHead } from "../components/ui";
import { ComposerPanel } from "./home/ComposerPanel";
import { HomeRail } from "./home/HomeRail";

export function ProjectsView({
  onEnterProject,
  backHint,
}: {
  /** 首页建完项目：进入该项目「项目设定」（writing + focus config） */
  onEnterProject?: (pid: string, ws: WorkspaceKey, focus: FlowTabKey | null) => void;
  /** 离开首页时的工位（2026-12-28 首页闭环）：非空时页顶显示「回到工位」直达条 */
  backHint?: { ws: WorkspaceKey; focus: FlowTabKey | null } | null;
}) {
  const { error } = useApp();
  const [draft, setDraft] = useState("");
  const [advOpen, setAdvOpen] = useState(false);
  const topRef = useRef<HTMLDivElement | null>(null);

  /** 案例卡：滚回输入条并聚焦 */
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
    <div className="pb-20">
      {error ? (
        <div className="mb-3 rounded-card bg-white/[0.04] px-3 py-2 text-note text-ink-200">
          {error}
        </div>
      ) : null}

      {/* 1. 标题 + 输入条（2027-01-01：去 hero 留白，统一 PageHead 20/600 + 标题下 14px） */}
      <PageHead title="从一句话到成片" />
      <div ref={topRef}>
        <ComposerPanel
          draft={draft}
          setDraft={setDraft}
          advOpen={advOpen}
          setAdvOpen={setAdvOpen}
          onEnterProject={onEnterProject}
        />

      </div>

      {/* 热门案例（项目墙 / 回收站 / 新手样片卡已迁到项目页 ProjectsListView） */}
      <div className="mt-10">
        <HomeRail onQuote={quote} />
      </div>
    </div>
  );
}
