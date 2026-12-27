/** 流程条区域：项目内流程条 + 无流程条剧集页的独立控件行。纯渲染。 */
import type { ReactNode } from "react";
import { FlowBanner } from "../../components/FlowBanner";
import { FlowTabs, defaultFocusOf } from "../../components/FlowTabs";
import type { FlowState } from "../../lib/flow";
import type { AppShell } from "../useAppShell";

type Props = {
  hasFlowBar: boolean;
  episodeScoped: boolean;
  projectId: string | null;
  ws: AppShell["ws"];
  focus: AppShell["focus"];
  facts: AppShell["flowFacts"];
  flow: FlowState;
  scriptChars: number;
  gotoWorkspace: AppShell["gotoWorkspace"];
  headerControls: ReactNode;
  rolePref?: AppShell["rolePref"];
  demoSeed?: AppShell["demoSeed"];
};

export function FlowBarArea({
  hasFlowBar,
  episodeScoped,
  projectId,
  ws,
  focus,
  facts,
  flow,
  scriptChars,
  gotoWorkspace,
  headerControls,
  rolePref,
  demoSeed,
}: Props) {
  return (
    <>
      {/* 项目内流程条：只在创作流程页出现（资产库是纯查询页，不挂流程） */}
      {hasFlowBar ? (
        <div className="shrink-0">
          <FlowTabs
            ws={ws}
            focus={focus}
            facts={facts}
            locks={flow.locks}
            onPick={(t) => gotoWorkspace(t.ws, t.key)}
            onGoto={(k) => gotoWorkspace(k, defaultFocusOf(k))}
            right={headerControls}
            rolePref={rolePref ?? null}
            demoSeed={demoSeed ?? null}
          >
            <FlowBanner
              ws={ws}
              focus={focus}
              facts={facts}
              scriptChars={scriptChars}
              nextKey={flow.nextKey}
              staleNotes={flow.staleNotes}
              onGoto={(k) => gotoWorkspace(k)}
              embedded
            />
          </FlowTabs>
        </div>
      ) : null}

      {/* 无流程条的剧集级页（任务）：只留一条切集控件，不再顶「项目名 + 页面名」整行 */}
      {!hasFlowBar && episodeScoped && projectId ? (
        <div className="flex shrink-0 items-center justify-end gap-1.5 pb-1">{headerControls}</div>
      ) : null}
    </>
  );
}
