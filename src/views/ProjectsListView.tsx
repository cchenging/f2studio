/**
 * 项目页（2026-12-29 导航重构：侧栏「项目」独立菜单）。
 *
 * 内容 = 首页原项目墙（ProjectShelf）+ 回收站入口 + 新手样片卡「雨夜便利店」（DemoStarterCard，从首页挪来）
 *       + 0 项目空态引导（ISS-005 位置随迁）。
 *
 * 首页（一句话建项目 / 模板 / 热门案例）不再包含这些；两边共用同一套 ProjectShelf 智能落脚逻辑。
 */
import { useState } from "react";
import { FolderKanban, Sparkles } from "lucide-react";
import { DemoStarterCard } from "./home/DemoStarterCard";
import { ProjectShelf } from "./home/ProjectShelf";
import { ProjectTrash } from "./home/ProjectTrash";
import { useApp } from "../store";
import type { WorkspaceKey } from "../store";
import type { FlowTabKey } from "../lib/flow/tabStates";

export function ProjectsListView({
  onDemoSeeded,
  onEnterProject,
}: {
  /** NF-12 新手样片：载入成功后交给外壳记进当前会话（流程条四步跟点） */
  onDemoSeeded?: (r: import("../lib/demoStarter").DemoSeedResult) => void;
  /** 点项目卡 → 由外壳统一落「项目 + 工作区」（走 store.inProject，防丢项目） */
  onEnterProject?: (pid: string, ws: WorkspaceKey, focus: FlowTabKey | null) => void;
}) {
  const { projects } = useApp();
  const [trashOpen, setTrashOpen] = useState(false);

  /** 空态主按钮：去首页（一句话建项目） */
  const goHome = () => {
    window.dispatchEvent(new CustomEvent("f2-goto", { detail: "projects" }));
  };

  return (
    <div className="f2-home-wrap f2-home-hero">
      {/* 顶部一行：标题 + 计数 + 回收站入口（G-04，常驻在区块头右侧） */}
      <div className="f2-sect-head">
        <h1 className="text-display font-medium tracking-tight text-ink-100">项目</h1>
        <span className="f2-mono text-note text-ink-600">
          {projects.length > 0 ? `${projects.length} 部` : "空"}
        </span>
        <div className="f2-sect-tools justify-end">
          <button
            type="button"
            onClick={() => setTrashOpen(true)}
            className="f2-focus inline-flex h-7 items-center rounded-ctl px-2 text-note text-ink-400 transition-colors hover:bg-white/[0.06] hover:text-ink-200"
          >
            回收站
          </button>
        </div>
      </div>

      {/* 新手三分钟样片（从首页挪来）：雨夜便利店一键载入，跟着四步点就能跑完 */}
      <div className="mt-3">
        <DemoStarterCard onSeeded={onDemoSeeded} />
      </div>

      {/* 项目墙（ProjectShelf，无新建卡；0 项目时内部渲染空态引导） */}
      <div className="mt-6">
        {projects.length > 0 ? (
          <ProjectShelf onEnterProject={onEnterProject} />
        ) : (
          <div className="rounded-card bg-ink-900/70 px-6 py-12 text-center">
            <FolderKanban size={28} strokeWidth={1.5} className="mx-auto text-ink-600" />
            <p className="mt-3 text-body font-medium text-ink-200">还没有项目</p>
            <p className="mx-auto mt-1 max-w-[420px] text-note leading-5 text-ink-500">
              在首页写一句话就能立项；也可以点上面的「载入示例项目」先用 1 集 3 镜的雨夜便利店跑一遍全流程。
            </p>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={goHome}
                className="f2-focus inline-flex h-8 items-center gap-1 rounded-ctl bg-ink-100 px-3 text-note font-medium text-ink-950 transition-colors hover:bg-white"
              >
                <Sparkles size={13} strokeWidth={1.5} />
                去首页，一句话建项目
              </button>
              <span className="text-note text-ink-500">或点上方「载入示例项目」</span>
            </div>
          </div>
        )}
      </div>

      {/* 回收站弹窗（恢复 / 永久删除） */}
      <ProjectTrash open={trashOpen} onClose={() => setTrashOpen(false)} />
    </div>
  );
}
