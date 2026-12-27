/** 内容区主视图分发：按 ws 渲染对应页面，无项目时给统一空态。纯渲染。 */
import { cn } from "../../lib/utils";
import { ProjectsView } from "../../views/ProjectsView";
import { WritingView } from "../../views/WritingView";
import { CastingView } from "../../views/CastingView";
import { StoryboardView } from "../../views/StoryboardView";
import { AssetsView } from "../../views/AssetsView";
import { JobsView } from "../../views/JobsView";
import { ShootView } from "../../views/ShootView";
import { ComposeView } from "../../views/ComposeView";
import { SkillsView } from "../../views/SkillsView";
import type { AppShell } from "../useAppShell";

type Props = Pick<AppShell, "needProject" | "projectId" | "ws" | "activeTab" | "onDemoSeeded"> & {
  /** 首页项目闭环（2026-12-28）：离开首页时的工位记录；null = 没有可回的工位 */
  homeReturn: { ws: AppShell["ws"]; focus: import("../../lib/flow/tabStates").FlowTabKey | null } | null;
  onBackToProject: (fallback?: AppShell["ws"]) => void;
};

export function WorkspaceMain({ needProject, projectId, ws, activeTab, onDemoSeeded, homeReturn, onBackToProject }: Props) {
  return (
    <main
      id="ws-scroll"
      className={cn(
        "min-h-0 flex-1 overflow-y-auto px-1 [scrollbar-gutter:stable]",
        ws === "projects" ? "pt-1 pb-2" : "pt-2 pb-2",
      )}
    >
      {needProject && !projectId ? (
        <div className="rounded-card px-6 py-14 text-center bg-ink-850">
          <p className="text-body font-medium text-ink-200">先创建一个项目</p>
          <p className="mt-1 text-micro text-ink-500">回「首页」新建工程后，这里才会有内容。</p>
        </div>
      ) : (
        <>
          {ws === "projects" && (
            <ProjectsView
              onDemoSeeded={onDemoSeeded}
              backHint={homeReturn}
              onBackToProject={onBackToProject}
            />
          )}
          {ws === "writing" && <WritingView initialTab={activeTab === "config" ? "setup" : "script"} />}
          {ws === "casting" && <CastingView />}
          {ws === "art" && <AssetsView />}
          {ws === "storyboard" && <StoryboardView />}
          {ws === "shoot" && <ShootView />}
          {ws === "compose" && <ComposeView focus="final" />}
          {ws === "jobs" && <JobsView />}
          {ws === "skills" && <SkillsView />}
        </>
      )}
    </main>
  );
}
