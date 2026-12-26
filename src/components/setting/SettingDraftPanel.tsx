import { Card, Field, Textarea } from "../ui";

/** 世界观 / 模型原始输出：手改入口，入库以这里的内容为准。 */
export function SettingDraftPanel({ draft, onChange }: { draft: string; onChange: (next: string) => void }) {
  return (
        <Card className="p-3">
          <Field label="世界观 / 模型原始输出" hint="结构化内容入库后，这里仍可手工修订">
            <Textarea rows={16} className="text-micro leading-6" value={draft} onChange={(e) => onChange(e.target.value)} />
          </Field>
        </Card>
  );
}
