/**
 * 分镜页提示区（从 StoryboardView 外提）：多类提示合并为一条可折叠摘要，避免同屏堆叠。
 * 关键错误（imgErr）单独一行常显；其余体检/门禁/重组/过期/孤儿/配音提示收进详情区按需展开。
 */
import { BuildPanel } from "./notices/BuildPanel";
import { GateBlocked } from "./notices/GateBlocked";
import { NoticeStrip } from "./notices/NoticeStrip";

export interface StoryboardNoticesProps {
  shots: any;
  splitBusy: any;
  /** 本集统一体检清单（B2-03：唯一口径，门禁展开区读它） */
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
  unreadyNames: any;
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
  const labels: string[] = [];
  if (props.epBuild) labels.push("重组统计");
  if (props.epBuildErr) labels.push("重组失败");
  if (props.gateBlocked) labels.push("角色门禁");
  if (props.stale) labels.push("正文已变更");
  if (props.orphans?.length > 0) labels.push(`未挂载产物 ${props.orphans.length}`);
  if (props.ttsNote) labels.push("配音提示");
  const imgErr = String(props.imgErr ?? "").trim();
  if (!labels.length && !imgErr) return null;

  return (
    <div className="space-y-1.5">
      {imgErr ? (
        <div className="rounded-tag border border-red-900/60 bg-red-950/20 px-3 py-1.5 text-note leading-5 text-red-300">
          {imgErr}
        </div>
      ) : null}
      {labels.length ? (
        <details className="rounded-md border border-ink-800 bg-ink-950/30">
          <summary className="cursor-pointer select-none px-3 py-1.5 text-note text-ink-300">
            分镜提示 {labels.length} 项 · {labels.join(" / ")}
          </summary>
          <div className="space-y-1.5 px-2 pb-2 pt-1.5">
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
              imgErr=""
              ttsNote={props.ttsNote}
              openRebind={props.openRebind}
            />
          </div>
        </details>
      ) : null}
    </div>
  );
}
