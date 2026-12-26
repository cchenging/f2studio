import { Sidebar } from "./components/Sidebar";
import { CommandPalette } from "./components/CommandPalette";
import { EpisodeRail } from "./components/EpisodeRail";
import { TitleBar } from "./components/TitleBar";
import { CrewPanel } from "./components/CrewPanel";

import { ConfirmHost, ToastHost, ReadOnlyBanner } from "./components/ui";
import { ReasonLayer } from "./components/health/ReasonLayer";
import { EnvCheckBanner } from "./components/env/EnvCheckBanner";
import { useAppShell } from "./app/useAppShell";
import { AppNotices } from "./app/sections/AppNotices";
import { FlowBarArea } from "./app/sections/FlowBarArea";
import { HeaderControls } from "./app/sections/HeaderControls";
import { WorkspaceMain } from "./app/sections/WorkspaceMain";
import { SettingsView } from "./views/SettingsView";

export default function App() {
  const {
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
    projectId,
    episodes,
    episodeId,
    setEpisodeId,
    notice,
    error,
    clearNotice,
    flowFacts,
    flow,
    scriptChars,
    refreshing,
    onRefresh,
    roHint,
    paletteOpen,
    closePalette,
    rolePref,
    demoSeed,
    onDemoSeeded,
  } = useAppShell();

  /** 内容区右上角控件：随流程条 / 独立细行两种位置复用同一份 */
  const headerControls = (
    <HeaderControls
      showSelectors={showSelectors}
      episodeScoped={episodeScoped}
      episodeId={episodeId}
      setEpisodeId={setEpisodeId}
      episodes={episodes}
      refreshing={refreshing}
      onRefresh={onRefresh}
    />
  );

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden">
      {/* 顶部自定义窗口栏（PRD §2.1-1）：应用标识 / 任务胶囊 / 窗口控制 */}
      <TitleBar onGotoJobs={() => gotoWorkspace("jobs")} onGotoReview={() => gotoWorkspace("compose")} />
      {roHint ? <ReadOnlyBanner hint={roHint} /> : null}
      {/* G-15 环境提醒：失败/告警/待确认时显示，点击直达「设置 → 关于」的体检卡 */}
      <EnvCheckBanner
        onOpen={() => {
          try {
            localStorage.setItem("f2studio.settings.tab", "about");
          } catch {
            /* 存不住只影响落在哪个分组；体检卡仍在设置里 */
          }
          gotoWorkspace("settings");
        }}
      />
      <div className="relative z-10 flex min-h-0 w-full flex-1 overflow-hidden">
        <Sidebar active={ws} onChange={(k) => gotoWorkspace(k)} locks={flow.locks} rolePref={rolePref} />

        <div className="flex min-w-0 flex-1 flex-col pb-3 pr-3 pt-2">
          <FlowBarArea
            hasFlowBar={hasFlowBar}
            episodeScoped={episodeScoped}
            projectId={projectId}
            ws={ws}
            focus={focus}
            facts={flowFacts}
            flow={flow}
            scriptChars={scriptChars}
            gotoWorkspace={gotoWorkspace}
            headerControls={headerControls}
            rolePref={rolePref}
            demoSeed={demoSeed}
          />

          <AppNotices notice={notice} error={error} clearNotice={clearNotice} />

          {/* 剧集目录与正文区并排：剧集栏从流程条下方开始，不再和流程条左对齐（2026-12-17 按反馈下移） */}
          <div className="flex min-h-0 flex-1 gap-2">
            <EpisodeRail active={railActive} />
            <WorkspaceMain needProject={needProject} projectId={projectId} ws={ws} activeTab={activeTab} onDemoSeeded={onDemoSeeded} />
          </div>
        </div>
        {/* 剧组工作群（PRD §5.1）：项目内右侧 300px，可收起 */}
        <CrewPanel
          visible={
            Boolean(projectId) &&
            (["writing", "casting", "storyboard", "shoot", "compose"] as typeof ws[]).includes(ws)
          }
        />
      </div>

      {/* 设置：覆盖式全屏面板（盖住侧栏与流程条），关闭后回到进入前的页面 */}
      {ws === "settings" ? <SettingsView onClose={closeSettings} /> : null}

      <CommandPalette
        open={paletteOpen}
        onClose={closePalette}
        onGoto={(k) => gotoWorkspace(k)}
        onGotoFlow={(k, f) => gotoWorkspace(k, f)}
        currentWs={ws}
      />
      <ToastHost />
      <ConfirmHost />
      {/* 不可用原因统一解释面板（G-14）：任何位置点状态词都在这里展开同一张面板 */}
      <ReasonLayer />
    </div>
  );
}