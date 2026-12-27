/**
 * 视频驱动方式（可选）：默认收起，只留「驱动方式 + 参考视频」。
 * 2026-12-27 用户拍板：视频都是按「已配参考」的资产参考图生成的；
 * 首/尾帧不再是默认路径——那是「上一镜成片出来之后」接下一镜连戏用的，
 * 已挪进「高级分镜信息：站位与轴线」里（见 ShotControls）。
 */
import { Plus, X } from "lucide-react";
import type { Shot } from "../../../../lib/api";
import { Button, Select } from "../../../ui";
import { Row } from "../Row";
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
      <summary className="cursor-pointer select-none text-note text-ink-400">视频驱动方式（可选）</summary>
      <div className="mt-1.5 flex flex-col gap-1.5">
        <Row label="驱动方式" hint="默认按「已配参考」的资产参考图生成视频；首/尾帧只在连戏时使用">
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
        <div className="text-micro leading-4 text-ink-500">
          默认按「已配参考」的资产参考图生成视频；只有做连戏过渡时才需要选「首帧图 / 首尾帧」（在高级分镜信息里设置）。
        </div>
      </div>
    </details>
  );
}
