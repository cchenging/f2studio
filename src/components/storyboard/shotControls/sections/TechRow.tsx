/** 拍摄技巧：景别 / 机位视角 / 运镜 / 单镜时长 四个下拉，全部走 onPatch 落库 */
import type { Shot } from "../../../../lib/api";
import { CAMERAS, CAMERA_POSITIONS, SIZES } from "../../../../lib/shots";
import { Select } from "../../../ui";
import { Row } from "../Row";
import { DURATIONS, SEL } from "../shared";

export function TechRow({ shot, onPatch }: { shot: Shot; onPatch: (patch: Partial<Shot>) => void }) {
  return (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-note text-ink-500">景别</span>
          <Select
            className={SEL}
            value={String(shot.shot_size ?? "")}
            onChange={(e) => onPatch({ shot_size: e.target.value })}
            title="景别"
          >
            <option value="">景别 —</option>
            {SIZES.map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </Select>
          <span className="text-note text-ink-500">机位</span>
          <Select
            className={SEL}
            value={String(shot.camera_position ?? "")}
            onChange={(e) => onPatch({ camera_position: e.target.value })}
            title="机位视角"
          >
            <option value="">机位 —</option>
            {CAMERA_POSITIONS.map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </Select>
          <span className="text-note text-ink-500">运镜</span>
          <Select
            className={SEL}
            value={String(shot.camera ?? "")}
            onChange={(e) => onPatch({ camera: e.target.value })}
            title="运镜方式"
          >
            <option value="">运镜 —</option>
            {CAMERAS.map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </Select>
          <span className="text-note text-ink-500">时长</span>
          <Select
            className={SEL}
            value={String(Number(shot.duration_sec ?? 0))}
            onChange={(e) => onPatch({ duration_sec: Number(e.target.value) })}
            title="单镜时长"
          >
            {DURATIONS.map((v) => (
              <option key={v} value={v}>
                {v}s
              </option>
            ))}
          </Select>
        </div>
  );
}
