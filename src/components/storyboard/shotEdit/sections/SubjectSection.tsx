/** ② 主体与台词 */
import type React from "react";
import { Field, Textarea } from "../../../ui";
import type { Shot } from "../../../../lib/api";

export function SubjectSection({
  editing,
  setEditing,
}: {
  editing: Partial<Shot> | null;
  setEditing: React.Dispatch<React.SetStateAction<Partial<Shot> | null>>;
}) {
  return (
        <section className="space-y-2">
          <h4 className="text-micro font-medium tracking-wider text-ink-500">主体与台词</h4>
          <Field label="画面描述">
            <Textarea rows={3} value={String(editing?.description ?? "")} onChange={(e) => setEditing((s) => ({ ...(s ?? {}), description: e.target.value }))} />
          </Field>
          <Field label="台词" hint="同一镜头多人台词用 —— 分隔">
            <Textarea rows={2} value={String(editing?.dialogue ?? "")} onChange={(e) => setEditing((s) => ({ ...(s ?? {}), dialogue: e.target.value }))} />
          </Field>
        </section>
  );
}
