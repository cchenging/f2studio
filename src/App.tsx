import { Sidebar } from "./components/Sidebar";
import { useEffect, useState } from "react";
import { CommandPalette } from "./components/CommandPalette";
import { EpisodeRail } from "./components/EpisodeRail";
import { TitleBar } from "./components/TitleBar";
import { CrewPanel } from "./components/CrewPanel";
import { MoreHorizontal, Settings as SettingsIcon } from "lucide-react";

import { ConfirmHost, ToastHost, ReadOnlyBanner } from "./components/ui";
import { ReasonLayer } from "./components/health/ReasonLayer";
import { EnvCheckBanner } from "./components/env/EnvCheckBanner";
import { useAppShell } from "./app/useAppShell";
import { AppNotices } from "./app/sections/AppNotices";
import { FlowBarArea } from "./app/sections/FlowBarArea";
import { HeaderControls } from "./app/sections/HeaderControls";
import { WorkspaceMain } from "./app/sections/WorkspaceMain";
import { SettingsView } from "./views/SettingsView";
import { ProjectMenu } from "./components/ProjectMenu";
import { ModelSelector } from "./components/ModelSelector";
import { setCurrentProjectId } from "./lib/modelSelector";

export default function App() {
  const shell = useAppShell();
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
    project,
    episodes,
    episodeId,
    setEpisodeId,
    notice,
    error,
    clearNotice,
    flowFacts,
    flow,
    scriptChars,
    roHint,
    paletteOpen,
    closePalette,
    rolePref,
    demoSeed,
    onDemoSeeded,
    homeReturn,
    backToProject,
    // 2026-12-29 导航重构
    inProject,
    PROJECT_WORKSPACES,
    settingsOverlayOpen,
    openSettingsOverlay,
    closeSettingsOverlay,
    openProjectMenu,
    openProjectAt,
  } = shell;

  /** 内容区右上角控件：随流程条 / 独立细行两种位置复用同一份 */
  const [crewOpen, setCrewOpen] = useState(false);

  /** 2026-12-30 模型选择器：把当前打开的项目同步给 API 层，生成入口未显式传 provider_id 时按项目选择注入 */
  useEffect(() => {
    setCurrentProjectId(projectId ?? "");
  }, [projectId]);

  /**
   * 2026-12-29 导航重构：项目工作区。
   * 2026-12-30 用户拍板：进入项目后不再隐藏全局侧栏菜单（侧栏常驻）；
   * 2026-12-30 用户拍板：左上角「首页 + 项目名」条也去掉（侧栏常驻后冗余），
   * 右上角常驻「⚙ 设置 + ⋯ 菜单」，顶部流程条（FlowTabs）保留。
   */
  const inProjectWs = (PROJECT_WORKSPACES as string[]).includes(ws) && Boolean(projectId);

  const headerControls = (
    <div className="flex items-center gap-1.5">
      {/* 2026-12-30 模型选择器：流程条右侧紧凑显示当前生效 通道·模型，点开按当前页类型切换（按项目+类型记忆） */}
      {hasFlowBar && projectId ? <ModelSelector projectId={projectId} ws={ws} /> : null}
      {inProjectWs ? (
        <>
          {/* 2026-12-29 补充：⚙ 设置 = 以全屏浮层直接打开 PG-10 设置页（复用 SettingsShell，关闭回原项目原步骤） */}
          <button
            type="button"
            onClick={openSettingsOverlay}
            aria-haspopup="dialog"
            aria-expanded={settingsOverlayOpen}
            title="打开设置页（全屏浮层，关闭后回到当前项目原步骤）"
            className="f2-focus inline-flex h-7 items-center gap-1 rounded-tag border border-[var(--f2-glass-line)] px-2 text-micro text-[var(--f2-t3)] transition-colors hover:border-[var(--f2-t3)] hover:text-[var(--f2-t1)]"
          >
            <SettingsIcon size={13} strokeWidth={1.5} />
            设置
          </button>
          {/* ⋯ 菜单：任务 / 技能包 / 切换项目（回项目列表） */}
          <ProjectMenu onPick={(what) => openProjectMenu(what)} />
        </>
      ) : null}
      {hasFlowBar && projectId ? (
        <button
          type="button"
          onClick={() => setCrewOpen((v) => !v)}
          aria-pressed={crewOpen}
          title={crewOpen ? "收起剧组工作群" : "打开剧组工作群（全自动 / 与剧组对话）"}
          className="rounded-tag border border-[var(--f2-glass-line)] px-2 py-1 text-micro text-[var(--f2-t3)] hover:border-[var(--f2-t3)] hover:text-[var(--f2-t1)]"
        >
          剧组
        </button>
      ) : null}
      <HeaderControls
        showSelectors={showSelectors}
        episodeScoped={episodeScoped}
        episodeId={episodeId}
        setEpisodeId={setEpisodeId}
        episodes={episodes}
      />
    </div>
  );

  /**
   * 2026-12-29 导航重构（防丢项目）：未铺开时（首页 / 项目 / 技能 / 设置）有 inProject 记录就显示
   * 侧栏顶部「← 项目」直达按钮，回到同一项目同一步骤；首页不再落回「首页」。
   */
  const backToProjectBtn = inProject.sess ? () => backToProject() : undefined;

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
        {/* 2026-12-30 用户拍板：进入项目/资产库/任务等任何页面都不隐藏全局侧栏菜单，侧栏常驻 */}
        <Sidebar
          active={ws}
          onChange={(k) => gotoWorkspace(k)}
          locks={flow.locks}
          rolePref={rolePref}
          backToProject={backToProjectBtn}
        />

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
            <WorkspaceMain
              needProject={needProject}
              projectId={projectId}
              ws={ws}
              activeTab={activeTab}
              onDemoSeeded={onDemoSeeded}
              homeReturn={ws === "projects" && homeReturn && projectId ? homeReturn : null}
              onBackToProject={backToProject}
              onEnterProject={openProjectAt}
              onEnterProjectAt={openProjectAt}
            />
          </div>
        </div>
        {/* 剧组工作群（PRD §5.1）：项目内右侧 300px，可收起 */}
        <CrewPanel
          visible={
            crewOpen &&
            Boolean(projectId) &&
            (["writing", "casting", "storyboard", "shoot", "compose"] as typeof ws[]).includes(ws)
          }
        />
      </div>

      {/* 设置：覆盖式全屏面板（盖住侧栏与流程条），关闭后回到进入前的页面 */}
      {ws === "settings" ? <SettingsView onClose={closeSettings} /> : null}

      {/* 2026-12-29 补充：项目内右上角 ⚙ 设置 = 全屏浮层直接复用 PG-10 设置页（SettingsShell）；
          不改 ws、不卸载当前工作区，关闭后回到原项目原步骤，滚动 / 选中镜头 / 草稿不丢 */}
      {settingsOverlayOpen ? <SettingsView onClose={closeSettingsOverlay} /> : null}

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
