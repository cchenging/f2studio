/**
 * 视频驱动与首尾帧（可选）：默认收起。
 * 2026-12-27：参考图改由「已配参考」单独维护（可增删改），这里只留驱动方式、
 * 参考视频和首/尾帧——首/尾帧要和已配参考保持一致，否则人物/场景会漂。
 */
import { Plus, X } from "lucide-react";
import type { Shot } from "../../../../lib/api";
import { Button, Select } from "../../../ui";
import { Row } from "../Row";
import { VideoFramesRow } from "./VideoFramesRow";
import { DRIVE_LABEL, driveOf, type DriveKind } from "../../shotView";
import { SEL } from "../shared";

export function RefVideoRow({
  shot,
  onPatch,
  onPickReference,
}: {
  shot: Shot;
  onPatch: (patch: Partial<Shot>) => void;
  onPickReference?: () => void;
}) {
  const drive = driveOf(shot);
  const refName = String(shot.reference_video ?? "").trim().split(/[\\/]/).pop() ?? "";
  return (
    <details className="rounded-md border border-ink-800/70 bg-ink-950/30 px-2 py-1.5">
      <summary className="cursor-pointer select-none text-note text-ink-400">视频驱动与首尾帧（可选）</summary>
      <div className="mt-1.5 flex flex-col gap-1.5">
        <Row label="驱动方式" hint="决定视频怎么生成：首帧图 / 首尾帧 / 参考视频 / 多资产">
          <Select
            className={SEL}
            value={drive}
            onChange={(e) => onPatch({ video_drive: e.target.value as DriveKind })}
            title="驱动方式"
          >
            {(Object.keys(DRIVE_LABEL) as DriveKind[]).map((k) => (
              <option key={k} value={k}>
                {DRIVE_LABEL[k]}
              </option>
            ))}
          </Select>

          {refName ? (
            <span className="inline-flex items-center gap-1 rounded bg-ink-950/60 px-1.5 py-0.5 text-note text-ink-300">
              <span className="max-w-[120px] truncate" title={String(shot.reference_video ?? "")}>
                {refName}
              </span>
              <button
                type="button"
                className="f2-focus text-ink-500 hover:text-ink-200"
                onClick={() => onPickReference?.()}
              >
                更换
              </button>
              <button
                type="button"
                className="f2-focus text-ink-600 hover:text-red-300"
                title="清除参考视频"
                onClick={() => onPatch({ reference_video: "" })}
              >
                <X size={10} />
              </button>
            </span>
          ) : (
            <Button variant="outline" className="h-6 px-1.5 text-note" onClick={() => onPickReference?.()}>
              <Plus size={10} /> 添加参考视频
            </Button>
          )}

          {drive === "ref_video" && !refName ? (
            <span className="text-note text-amber-400">选了参考视频驱动但还没选视频</span>
          ) : null}
        </Row>
        {/* G-19：本地素材作首/尾帧（本镜/下一镜静帧或本地选图）——可选能力，默认收起 */}
        <Row
          label="首/尾帧"
          hint="可选：首帧默认取本镜画面（该画面是按『已配参考』生成的）；手动换图要和已配参考一致，否则人物/场景容易漂"
        >
          <VideoFramesRow shot={shot} onPatch={onPatch} />
        </Row>
        <div className="text-micro leading-4 text-ink-500">
          首帧默认用本镜画面（它已按上方的「已配参考」生成）；如果手动换成别的图，请确认与已配参考一致，避免人物/场景不一致。
        </div>
      </div>
    </details>
  );
}
