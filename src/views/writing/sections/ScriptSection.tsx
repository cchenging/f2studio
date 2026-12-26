/**
 * Tab B「剧本正文」：选集、大纲、正文编辑、剧本体检、AI 修改台账、定稿锁、批量执行。
 *
 * P3 拆分后本文件只做装配：状态 / 数据 / 派生 / 动作在 ../script/useScript*.ts，
 * 渲染区在 ../script/sections/*.tsx。行为与拆分前一致。
 */
import { useScriptPage } from "../script/useScriptPage";
import { ScriptEditorPanel } from "../script/sections/ScriptEditorPanel";
import { ScriptHeader } from "../script/sections/ScriptHeader";
import { ScriptHistoryModal } from "../script/sections/ScriptHistoryModal";
import { ScriptPipelineModal } from "../script/sections/ScriptPipelineModal";
import { ScriptShotConfirmModal } from "../script/sections/ScriptShotConfirmModal";
import { AudiencePreviewCard } from "../script/sections/AudiencePreviewCard";

export function ScriptSection({ onGotoPrep, onLockChange }: { onGotoPrep: () => void; onLockChange?: (locked: boolean) => void }) {
  const { project, episode, episodes, setEpisodeId, reloadEpisodes, state, data, derived, actions } = useScriptPage({ onLockChange });

  return (
    <div className="space-y-3">
      <ScriptHeader
        project={project}
        episode={episode}
        episodes={episodes}
        setEpisodeId={setEpisodeId}
        script={state.script}
        pipeRunning={state.pipeRunning}
        startPipeline={actions.startPipeline}
        err={state.err}
        info={state.info}
        epMgrOpen={state.epMgrOpen}
        setEpMgrOpen={state.setEpMgrOpen}
        reloadEpisodes={reloadEpisodes}
      />

      <AudiencePreviewCard episodeId={episode?.id} script={state.script} />

      <ScriptEditorPanel
        episode={episode}
        epText={derived.epText}
        script={state.script}
        setScript={state.setScript}
        outline={state.outline}
        setOutline={state.setOutline}
        dirty={state.dirty}
        setDirty={state.setDirty}
        savedAt={state.savedAt}
        locked={derived.locked}
        lockable={derived.lockable}
        busy={state.busy}
        scriptBlocked={derived.scriptBlocked}
        scriptView={state.scriptView}
        setScriptView={state.setScriptView}
        scriptScenes={derived.scriptScenes}
        staleState={derived.staleState}
        staleText={derived.staleText}
        staleDetail={derived.staleNode?.detail ?? ""}
        changes={state.changes}
        outlineOpen={state.outlineOpen}
        setOutlineOpen={state.setOutlineOpen}
        totalEps={derived.totalEps}
        withScript={derived.withScript}
        lockedEps={derived.lockedEps}
        histTotal={state.histTotal}
        pipeRunning={state.pipeRunning}
        onGotoPrep={onGotoPrep}
        onGenerateScript={actions.generateScript}
        onRevise={actions.reviseScript}
        onSetLock={actions.setLock}
        onSave={actions.saveEpisode}
        onOpenEpMgr={() => state.setEpMgrOpen(true)}
        onOpenPipe={() => state.setPipeOpen(true)}
        onOpenHistory={data.openHistory}
        onAcceptChange={actions.acceptChange}
        onRollbackChange={actions.rollback}
      />

      <ScriptPipelineModal
        open={state.pipeOpen}
        onClose={() => state.setPipeOpen(false)}
        episodes={episodes}
        episode={episode}
        epText={derived.epText}
        pipeSteps={state.pipeSteps}
        setPipeSteps={state.setPipeSteps}
        pipeRange={state.pipeRange}
        setPipeRange={state.setPipeRange}
        pipeRedo={state.pipeRedo}
        setPipeRedo={state.setPipeRedo}
        pipeRunning={state.pipeRunning}
        pipeMsg={state.pipeMsg}
        pipeResults={state.pipeResults}
        paused={state.paused}
        batchBlocked={derived.batchBlocked}
        pickedCount={derived.pickedCount}
        onStart={() => void actions.startPipeline()}
        onTogglePause={() => state.setPaused(!state.paused)}
        onAbort={() => {
          state.stopRef.current = true;
          state.setPipeMsg("正在中止…");
        }}
      />

      <ScriptHistoryModal
        open={state.histOpen}
        onClose={() => state.setHistOpen(false)}
        epText={derived.epText}
        episodeId={episode?.id ?? ""}
        script={state.script}
        outline={state.outline}
        locked={derived.locked}
        histItems={state.histItems}
        histTotal={state.histTotal}
        histLoading={state.histLoading}
        histBusyId={state.histBusyId}
        histCreating={state.histCreating}
        onCreateSnapshot={actions.createSnapshot}
        onRestore={actions.restoreVersion}
        onDelete={actions.deleteVersion}
        onLoadMore={() => void data.loadHistory({ more: true })}
      />

      <ScriptShotConfirmModal info={state.shotConfirm} onAnswer={actions.answerShotConfirm} />
    </div>
  );
}