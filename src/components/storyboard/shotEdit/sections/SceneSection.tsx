/** ④ 场景与光位 */
import type React from "react";
import { Field, Textarea } from "../../../ui";
import type { Shot } from "../../../../lib/api";

export function SceneSection({
  editing,
  setEditing,
}: {
  editing: Partial<Shot> | null;
  setEditing: React.Dispatch<React.SetStateAction<Partial<Shot> | null>>;
}) {
  return (
        <section className="space-y-2">
          <h4 className="text-micro font-medium tracking-wider text-ink-500">场景与光位</h4>
          <div className="grid grid-cols-2 gap-2">
            <Field label="本镜陈设" hint="补充物件与位置，≤40 字">
              <Textarea rows={2} value={String(editing?.scene_note ?? "")} onChange={(e) => setEditing((s) => ({ ...(s ?? {}), scene_note: e.target.value }))} />
            </Field>
            <Field label="光位与质感" hint="如「侧逆光，暖黄顶灯」，≤30 字">
              <Textarea rows={2} value={String(editing?.lighting ?? "")} onChange={(e) => setEditing((s) => ({ ...(s ?? {}), lighting: e.target.value }))} />
            </Field>
          </div>
          <Field label="造型状态" hint='JSON：[{"id":"ch_x","state":"雨衣淋湿"}]；只写本镜造型有变化的角色'>
            <Textarea rows={2} value={String(editing?.cast_state ?? "")} onChange={(e) => setEditing((s) => ({ ...(s ?? {}), cast_state: e.target.value }))} />
          </Field>
        </section>
  );
}
