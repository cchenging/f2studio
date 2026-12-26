/**
 * 分镜页 · 角色/任务相关弹窗：本集生产向导、定妆抽屉、按角色名重绑、视频预览、任务面板、灯箱。
 *
 * 纯展示：props 进 props 出，无 api 调用。
 */
import { assetUrl } from "../../../../lib/api";
import { Lightbox } from "../../../../components/ui";
import { CastDrawerModal } from "../../../../components/storyboard/CastDrawerModal";
import { EpisodeProductionPlanModal } from "../../../../components/storyboard/EpisodeProductionPlanModal";
import { RebindByCharacterNameModal } from "../../../../components/storyboard/RebindByCharacterNameModal";
import { VideoPreviewModal } from "../../../../components/storyboard/VideoPreviewModal";
import { TaskPanelModal } from "../../../../components/storyboard/TaskPanelModal";
import type { ShellProps } from "./types";

export function SbCastModals(props: ShellProps) {
  const {
    activeTaskCount, applyRebind, cancelTask, castAct, castAdopt,
    castAnchor, castAnchorAI, castAnchorSave, castBusy, castErr,
    castExtraImage, castFocus, castNote, castOpen, castPhotos, castPick,
    castRows, castSheet, closeCast, curHash, episode, expandCastRow,
    loadCastAgg, loadPlan, plan, planBusy, planErr, planOpen, rebind,
    rebindBusy, rebindWithHash, refPrev, refreshTasks, retryTask,
    runStep, setCastAnchor, setCastNote, setCastPick, setPlanOpen,
    setRebind, setRebindWithHash, setTaskOpen, setVideoOpen, setZoom,
    shots, submittedCount, taskAct, taskElapsed, taskErr, taskLoading,
    taskOpen, taskRows, videoOpen, zoom,
  } = props;

  return (
    <>
      {/* P7-5 本集生产向导：状态总览 / 按 steps 的待办（每步跳到本页现有操作）/ 合成前检查 */}
      <EpisodeProductionPlanModal
        planOpen={planOpen}
        planBusy={planBusy}
        planErr={planErr}
        plan={plan}
        episode={episode}
        setPlanOpen={setPlanOpen}
        loadPlan={loadPlan}
        runStep={runStep}
      />

      {/* P7-3 定妆抽屉（T2-1 按角色聚合）：同一角色只出现一次，列出引用它的镜号 */}
      <CastDrawerModal
        castOpen={castOpen}
        castRows={castRows}
        castAct={castAct}
        castBusy={castBusy}
        castFocus={castFocus}
        castErr={castErr}
        castPick={castPick}
        castNote={castNote}
        castAnchor={castAnchor}
        castPhotos={castPhotos}
        refPrev={refPrev}
        closeCast={closeCast}
        loadCastAgg={loadCastAgg}
        castAdopt={castAdopt}
        castAnchorAI={castAnchorAI}
        castAnchorSave={castAnchorSave}
        castExtraImage={castExtraImage}
        castSheet={castSheet}
        expandCastRow={expandCastRow}
        setCastAnchor={setCastAnchor}
        setCastNote={setCastNote}
        setCastPick={setCastPick}
        setZoom={setZoom}
      />

      <RebindByCharacterNameModal
        rebind={rebind}
        rebindBusy={rebindBusy}
        rebindWithHash={rebindWithHash}
        setRebind={setRebind}
        setRebindWithHash={setRebindWithHash}
        applyRebind={applyRebind}
        curHash={curHash}
      />

      {/* 视频播放预览：原生控件（播放/暂停、进度、时长、音量），卡片上是首帧封面 */}
      <VideoPreviewModal
        videoOpen={videoOpen}
        setVideoOpen={setVideoOpen}
        refreshTasks={refreshTasks}
        setTaskOpen={setTaskOpen}
        assetUrl={assetUrl}
        shots={shots}
      />

      {/* 任务面板：提交即返回后的进度、失败原因与重试都在这里（job 表为唯一真源） */}
      <TaskPanelModal
        taskOpen={taskOpen}
        taskRows={taskRows}
        taskLoading={taskLoading}
        taskErr={taskErr}
        taskAct={taskAct}
        shots={shots}
        activeTaskCount={activeTaskCount}
        submittedCount={submittedCount}
        setTaskOpen={setTaskOpen}
        refreshTasks={refreshTasks}
        taskElapsed={taskElapsed}
        cancelTask={cancelTask}
        retryTask={retryTask}
      />

      <Lightbox
        items={zoom?.items}
        index={zoom?.index ?? 0}
        onIndexChange={(next) => setZoom((z) => (z ? { ...z, index: next } : z))}
        onClose={() => setZoom(null)}
      />
    </>
  );
}