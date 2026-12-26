/**
 * 分镜页 · 顶部区：工具栏 + 通知条。
 *
 * 纯展示：props 进 props 出，无 api 调用。
 */
import { isTauri } from "../../../../lib/api";
import { SbToolbar } from "../../../../components/storyboard/SbToolbar";
import { SbMoreActions } from "../../../../components/storyboard/SbMoreActions";
import { StoryboardNotices } from "../../../../components/storyboard/StoryboardNotices";
import { blankShot } from "../../../../lib/shots";
import type { ShellProps } from "./types";

/**
 * 镜头操作条（P7-5c 可见性修复）：**文案始终显示**，不再用「紧凑模式」把标签藏成纯图标。
 * 布局方案：容器 `flex flex-wrap` + 每个按钮 `shrink-0 whitespace-nowrap`，
 * 文案短的用 11px、表格里用 10.5px；宽度不够时整体换行而不是挤压/截断。
 */
export function SbTopArea(props: ShellProps) {
  const {
    activeTaskCount, auditBad, auditNote, auditOk, audits,
    batch, batchGenVideos, batchVideoBusy, batchVideoNote,
    buildPreview, castMissing, epBuild, epBuildBusy, epBuildErr,
    epBuildOnly, epBuildTarget, episode, gate, gateAnchorEdit,
    gateBlocked, gateOpen, genAllImages, genAllVoices, health,
    healthBusy, healthOpen, healthSegments, healthStateText, healthItems,
    imgErr, isSubmitted, load, missingImg, missingName,
    missingVoice, openAssetsPanel, openCastForCharacter, openPlan,
    openRebind, orphans, pbBusy, refreshTasks, runEpisodeBuild,
    saveGateAnchor, setAuditNote, setAuditOpen, setEditing,
    setEpBuild, setEpBuildOnly, setEpBuildTarget, setGateAnchorEdit,
    setGateNonce, setGateOpen, setHealthOpen, setHelpOpen, setOrphans,
    setTaskOpen, setView, shots, shotsNoCasting, splitBusy,
    splitNote, stale, staleShots, submittedCount, ttsNote,
    unboundCount, unreadyDetail, unreadyNames, videoPending, view,
  } = props;

  return (
    <>
      <SbToolbar
        episode={episode}
        shots={shots}
        view={view}
        onView={setView}
        canAutoSplit={!!String(episode?.script ?? "").trim()}
        onAutoSplit={() => void buildPreview()}
        splitBusy={splitBusy}
        splitNote={splitNote}
        onAddShot={() => setEditing(blankShot(episode.id, shots.length + 1))}
        onBatchVideo={() => void batchGenVideos()}
        batchBusy={batchVideoBusy}
        batchNote={batchVideoNote}
        videoPending={videoPending}
        onGoReview={() => window.dispatchEvent(new CustomEvent("f2-goto", { detail: "compose" }))}
        onGotoVideos={() => window.dispatchEvent(new CustomEvent("f2-goto", { detail: "shoot" }))}
        onOpenShortcuts={() => setHelpOpen(true)}
moreActions={
          <SbMoreActions
            shots={shots}
            auditBad={auditBad}
            audits={audits}
            auditOk={auditOk}
            setAuditNote={setAuditNote}
            setAuditOpen={setAuditOpen}
            setTaskOpen={setTaskOpen}
            refreshTasks={refreshTasks}
            activeTaskCount={activeTaskCount}
            submittedCount={submittedCount}
            openPlan={openPlan}
            openAssetsPanel={openAssetsPanel}
            epBuildTarget={epBuildTarget}
            setEpBuildTarget={setEpBuildTarget}
            epBuildOnly={epBuildOnly}
            setEpBuildOnly={setEpBuildOnly}
            epBuildBusy={epBuildBusy}
            pbBusy={pbBusy}
            runEpisodeBuild={runEpisodeBuild}
            batch={batch}
            missingImg={missingImg}
            isTauri={isTauri}
            genAllImages={genAllImages}
            castMissing={castMissing}
            gate={gate}
            missingVoice={missingVoice}
            genAllVoices={genAllVoices}
            episode={episode}
            onRebind={openRebind}
            onReload={load}
          />
        }
      />

      <StoryboardNotices
        shots={shots}
        health={health}
        healthBusy={healthBusy}
        healthOpen={healthOpen}
        setHealthOpen={setHealthOpen}
        setGateNonce={setGateNonce}
        splitBusy={splitBusy}
        healthSegments={healthSegments}
        healthStateText={healthStateText}
        healthItems={healthItems}
        epBuild={epBuild}
        epBuildErr={epBuildErr}
        setEpBuild={setEpBuild}
        gate={gate}
        gateBlocked={gateBlocked}
        gateOpen={gateOpen}
        setGateOpen={setGateOpen}
        gateAnchorEdit={gateAnchorEdit}
        setGateAnchorEdit={setGateAnchorEdit}
        saveGateAnchor={saveGateAnchor}
        openCastForCharacter={openCastForCharacter}
        missingName={missingName}
        unboundCount={unboundCount}
        shotsNoCasting={shotsNoCasting}
        unreadyDetail={unreadyDetail}
        unreadyNames={unreadyNames}
        castMissing={castMissing}
        stale={stale}
        staleShots={staleShots}
        batch={batch}
        buildPreview={buildPreview}
        orphans={orphans}
        setOrphans={setOrphans}
        imgErr={imgErr}
        ttsNote={ttsNote}
        openRebind={openRebind}
      />
    </>
  );
}