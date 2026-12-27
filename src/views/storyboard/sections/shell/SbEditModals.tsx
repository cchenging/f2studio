/**
 * 分镜页 · 镜头相关弹窗：提示词体检、素材候选、拆镜预览、镜头编辑、重组预览。
 *
 * 纯展示：props 进 props 出，无 api 调用。
 */
import { assetUrl } from "../../../../lib/api";
import { PromptAuditModal } from "../../../../components/storyboard/PromptAuditModal";
import { AssetCandidatesModal } from "../../../../components/storyboard/AssetCandidatesModal";
import { ScriptSplitPreviewModal } from "../../../../components/storyboard/ScriptSplitPreviewModal";
import { ShotEditModal } from "../../../../components/storyboard/ShotEditModal";
import { PromptBuildPreviewModal } from "../../../../components/storyboard/PromptBuildPreviewModal";
import { ShotShortcutsModal } from "../../../../components/storyboard/ShotShortcutsModal";
import type { ShellProps } from "./types";

export function SbEditModals(props: ShellProps) {
  const {
    adoptAsset, assetsPanel, auditBad, auditNote, auditOk, auditOpen, audits,
    busy, charWarn, commitShotPrompt, commitPromptAndSubmit, editing, editShot, fillMissingAnchors,
    fixBusy, fixNote, genImage, genVoice, genVideo, helpOpen, isSubmitted, load, no,
    openCast, pbBusy, pbErr, pbOpen, pbPreview, preview,
    previewShotPrompt, previewSrc, project, regenShotPrompt, saveShot,
    setAssetsPanel, setAuditOpen, setEditing, setHelpOpen, setPbErr, setPbOpen,
    setPreview, setVideoOpen, setZoom, shots, withAssetsCount, applyPreview,
  } = props;

  return (
    <>
      <ShotShortcutsModal open={helpOpen} onClose={() => setHelpOpen(false)} />

      <PromptAuditModal
        auditOpen={auditOpen}
        audits={audits}
        auditBad={auditBad}
        auditNote={auditNote}
        fixBusy={fixBusy}
        fixNote={fixNote}
        busy={busy}
        charWarn={charWarn}
        setAuditOpen={setAuditOpen}
        fillMissingAnchors={fillMissingAnchors}
        regenShotPrompt={regenShotPrompt}
        setEditing={setEditing}
        no={no}
      />

      <AssetCandidatesModal
        assetsPanel={assetsPanel}
        setAssetsPanel={setAssetsPanel}
        adoptAsset={adoptAsset}
        assetUrl={assetUrl}
      />

      <ScriptSplitPreviewModal
        preview={preview}
        setPreview={setPreview}
        applyPreview={applyPreview}
        busy={busy}
        withAssetsCount={withAssetsCount}
        previewSrc={previewSrc}
      />

      <ShotEditModal
        editing={editing}
        setEditing={setEditing}
        editShot={editShot}
        shots={shots}
        project={project}
        busy={busy}
        pbBusy={pbBusy}
        onClose={() => setEditing(null)}
        onSave={saveShot}
        openCast={openCast}
        setZoom={setZoom}
        setVideoOpen={setVideoOpen}
        isSubmitted={isSubmitted}
        genImage={genImage}
        genVideo={genVideo}
        genVoice={genVoice}
        previewShotPrompt={previewShotPrompt}
        onReload={load}
      />

      {/* P7-2 重组预览：dry_run 结果（七段结构 / 字数 / 被截断的段 / 体检告警），确认后才 write */}
      <PromptBuildPreviewModal
        pbOpen={pbOpen}
        pbPreview={pbPreview}
        pbBusy={pbBusy}
        pbErr={pbErr}
        editing={editing}
        setPbOpen={setPbOpen}
        setPbErr={setPbErr}
        commitShotPrompt={commitPromptAndSubmit ?? commitShotPrompt}
      />
    </>
  );
}
