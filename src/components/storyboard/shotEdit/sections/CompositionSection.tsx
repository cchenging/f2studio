/** ① 构图与时长：景别 / 机位 / 运镜 三件事分开写，机位决定「从哪儿拍」，运镜决定「镜头怎么动」 */
import type React from "react";
import { Field, Input, Select } from "../../../ui";
import { CAMERAS, CAMERA_POSITIONS, CAMERA_POSITION_DEFAULT, SIZES } from "../../../../lib/shots";
import type { Shot } from "../../../../lib/api";

export function CompositionSection({
  editing,
  setEditing,
}: {
  editing: Partial<Shot> | null;
  setEditing: React.Dispatch<React.SetStateAction<Partial<Shot> | null>>;
}) {
  return (
        <section className="space-y-2">
          <h4 className="text-micro font-medium tracking-wider text-ink-500">构图</h4>
          <div className="grid grid-cols-3 gap-2">
            <Field label="序号">
              <Input type="number" value={Number(editing?.index_no ?? 1)} onChange={(e) => setEditing((s) => ({ ...(s ?? {}), index_no: Number(e.target.value) }))} />
            </Field>
            <Field label="景别">
              <Select value={String(editing?.shot_size ?? "中景")} onChange={(e) => setEditing((s) => ({ ...(s ?? {}), shot_size: e.target.value }))}>
                {SIZES.map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </Select>
            </Field>
            <Field label="机位">
              <Select
                value={String(editing?.camera_position ?? CAMERA_POSITION_DEFAULT)}
                onChange={(e) => setEditing((s) => ({ ...(s ?? {}), camera_position: e.target.value }))}
              >
                {CAMERA_POSITIONS.map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </Select>
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Field label="运镜" hint="只写镜头怎么动，别和机位混着写">
              <Select value={String(editing?.camera ?? "固定")} onChange={(e) => setEditing((s) => ({ ...(s ?? {}), camera: e.target.value }))}>
                {CAMERAS.map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </Select>
            </Field>
            <Field label="时长（秒）" hint="目标 1.5-8 秒，超过 8 秒请拆镜头">
              <Input type="number" step={0.5} min={0.5} max={12} value={Number(editing?.duration_sec ?? 5)} onChange={(e) => setEditing((s) => ({ ...(s ?? {}), duration_sec: Number(e.target.value) }))} />
            </Field>
          </div>
        </section>
  );
}
