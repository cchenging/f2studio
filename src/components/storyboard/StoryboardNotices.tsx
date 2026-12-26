/**
 * 分镜页提示区（从 StoryboardView 外提）：T2-1 体检条、本集重组统计、
 *  角色门禁缺口、未绑定角色、脚本过期、孤儿镜头、错误与配音提示。
 *
 * 2026-12-22 P3 拆分：四块渲染进 notices/ 目录，本文件只做装配与 props 透传。
 */
import { BuildPanel } from "./notices/BuildPanel";
import { GateBlocked } from "./notices/GateBlocked";
import { HealthBar } from "./notices/HealthBar";
import { NoticeStrip } from "./notices/NoticeStrip";

export interface StoryboardNoticesProps {
  shots: any;
  health: any;
  healthBusy: any;
  healthOpen: any;
  setHealthOpen: any;
  setGateNonce: any;
  splitBusy: any;
  healthSegments: any;
  healthStateText: any;
  /** 本集统一体检清单（B2-03：唯一口径，体检条展开区读它） */
  healthItems: any[];
  epBuild: any;
  epBuildErr: any;
  setEpBuild: any;
  gate: any;
  gateBlocked: any;
  gateOpen: any;
  setGateOpen: any;
  gateAnchorEdit: any;
  setGateAnchorEdit: any;
  saveGateAnchor: any;
  openCastForCharacter: any;
  missingName: any;
  unboundCount: any;
  shotsNoCasting: any;
  unreadyDetail: any;
  unreadyNames: any;
  castMissing: any;
  stale: any;
  staleShots: any;
  batch: any;
  buildPreview: any;
  orphans: any;
  setOrphans: any;
  imgErr: any;
  ttsNote: any;
  openRebind: any;
}

export function StoryboardNotices(props: StoryboardNoticesProps) {
  return (
    <>
      <HealthBar
        shots={props.shots}
        health={props.health}
        healthBusy={props.healthBusy}
        healthOpen={props.healthOpen}
        setHealthOpen={props.setHealthOpen}
        setGateNonce={props.setGateNonce}
        healthSegments={props.healthSegments}
        healthStateText={props.healthStateText}
        healthItems={props.healthItems}
        castMissing={props.castMissing}
        stale={props.stale}
      />
      <BuildPanel
        epBuild={props.epBuild}
        epBuildErr={props.epBuildErr}
        setEpBuild={props.setEpBuild}
        stale={props.stale}
      />
      <GateBlocked
        shots={props.shots}
        gate={props.gate}
        gateBlocked={props.gateBlocked}
        gateOpen={props.gateOpen}
        setGateOpen={props.setGateOpen}
        gateAnchorEdit={props.gateAnchorEdit}
        setGateAnchorEdit={props.setGateAnchorEdit}
        saveGateAnchor={props.saveGateAnchor}
        openCastForCharacter={props.openCastForCharacter}
        missingName={props.missingName}
        unboundCount={props.unboundCount}
        shotsNoCasting={props.shotsNoCasting}
        unreadyDetail={props.unreadyDetail}
        unreadyNames={props.unreadyNames}
        openRebind={props.openRebind}
        healthItems={props.healthItems}
      />
      <NoticeStrip
        shots={props.shots}
        splitBusy={props.splitBusy}
        unboundCount={props.unboundCount}
        stale={props.stale}
        staleShots={props.staleShots}
        batch={props.batch}
        buildPreview={props.buildPreview}
        orphans={props.orphans}
        setOrphans={props.setOrphans}
        imgErr={props.imgErr}
        ttsNote={props.ttsNote}
        openRebind={props.openRebind}
      />
    </>
  );
}
