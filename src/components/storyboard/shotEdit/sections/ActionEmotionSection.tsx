/** ③ 动作与情绪：写「起手姿态 → 终态」，让模型知道这一镜里发生了什么变化 */
import type React from "react";
import { Field, Input, Textarea } from "../../../ui";
import type { Shot } from "../../../../lib/api";

export function ActionEmotionSection({
  editing,
  setEditing,
}: {
  editing: Partial<Shot> | null;
  setEditing: React.Dispatch<React.SetStateAction<Partial<Shot> | null>>;
}) {
  return (
        <section className="space-y-2">
          <h4 className="text-micro font-medium tracking-wider text-ink-500">动作与情绪</h4>
          <div className="grid grid-cols-2 gap-2">
            <Field label="连续动作" hint="起手姿态 → 终态，≤40 字">
              <Textarea rows={2} value={String(editing?.action ?? "")} onChange={(e) => setEditing((s) => ({ ...(s ?? {}), action: e.target.value }))} />
            </Field>
            <Field label="情绪" hint="起始 → 结束，≤20 字">
              <Input value={String(editing?.emotion ?? "")} onChange={(e) => setEditing((s) => ({ ...(s ?? {}), emotion: e.target.value }))} />
            </Field>
          </div>
        </section>
  );
}
