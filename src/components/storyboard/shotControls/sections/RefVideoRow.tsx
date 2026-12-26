/** 生视频参考：驱动方式下拉 + 参考视频胶囊（选/换/清除） */
import { Plus, X } from "lucide-react";
import type { Shot } from "../../../../lib/api";
import { Button, Select } from "../../../ui";
import { Row } from "../Row";
import { RefStrip } from "../../RefStrip";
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
    <>
        <Row label="生视频参考">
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
        {/* 实际取材：与后端 video_generate 同源，能看到真正送进模型的是哪几张 */}
        <Row label="参考图" hint="本镜静帧 → 角色已采用的参考图正面，上限 6 张">
          <RefStrip shotId={String(shot.id)} />
        </Row>
        {/* G-19：本地素材作首/尾帧（本镜/下一镜静帧或本地选图；只认公网 URL 的通道自动走本地代理） */}
        <Row label="首/尾帧" hint="送进视频通道的首/尾帧本地素材（本镜/下一镜静帧或本机选图）；只认公网 URL 的通道自动走本地代理">
          <VideoFramesRow shot={shot} onPatch={onPatch} />
        </Row>
    </>
  );
}
