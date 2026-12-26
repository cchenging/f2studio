/**
 * 剧本正文页 · AI 变更台账：逐条接受 / 回滚（回滚会校验基线版本）。
 */
import type { WorkingChange } from "../../../../../lib/api";
import { Button } from "../../../../../components/ui";

export function ChangeLedger({
  changes,
  onAcceptChange,
  onRollbackChange,
}: {
  changes: WorkingChange[];
  onAcceptChange: (c: WorkingChange) => void;
  onRollbackChange: (c: WorkingChange) => void;
}) {
  if (changes.length === 0) return null;

  return (
    <div className="rounded-md bg-ink-900/50 px-3 py-2 text-micro leading-5 text-ink-300">
      <div className="flex items-center gap-2">
        <span className="font-medium">AI 修改过 {changes.length} 处</span>
        <span className="text-ink-500">回滚会校验基线版本：内容被你改过就拒绝覆盖</span>
      </div>
      <ul className="mt-1 space-y-1">
        {changes.map((c) => (
          <li key={String(c.id)} className="flex flex-wrap items-center gap-2">
            <span className="rounded px-1 py-0.5 text-micro bg-ink-850">{c.field === "script" ? "正文" : "大纲"}</span>
            <span className="min-w-0 flex-1 truncate text-ink-300">
              {String(c.summary ?? "")}（旧 {(String(c.old_text ?? "").match(/\S/g) ?? []).length} 字 → 新{" "}
              {(String(c.new_text ?? "").match(/\S/g) ?? []).length} 字）
            </span>
            <Button size="sm" variant="ghost" title="确认保留 AI 改后的版本" onClick={() => onAcceptChange(c)}>
              接受
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="text-ember-300 hover:text-ember-200"
              title="回滚到 AI 改之前的版本（若你已改动内容则不覆盖）"
              onClick={() => onRollbackChange(c)}
            >
              回滚
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}