/**
 * 角色信息卡（社区角色卡格式）：一个文本框、固定行「字段名：值」（全角冒号）。
 * 第 9 行「身份锁」指向左侧唯一起源的 sheet_prompt，不重复展示提示词全文。
 */
import { useEffect, useState } from "react";
import { Check, Loader2 } from "lucide-react";
import { Button, Card, SaveBadge, Textarea } from "../../../../components/ui";
import { CHARACTER_CARD_FIELDS } from "../../characterCard";

export function CharacterCardBox({
  statusKey,
  text,
  busy,
  onSave,
}: {
  statusKey?: string;
  text: string;
  busy?: boolean;
  onSave: (text: string) => void;
}) {
  const [draft, setDraft] = useState(text);
  useEffect(() => {
    setDraft(text);
  }, [text]);
  const dirty = draft !== text;
  return (
    <Card className="space-y-2 p-3">
      <div className="flex items-center gap-2">
        <span className="text-body font-semibold text-ink-100">角色信息</span>
        <span className="text-micro text-ink-600">每行「字段名：值」</span>
        <span className="min-w-4 flex-1" />
        <SaveBadge statusKey={statusKey} />
      </div>
      <Textarea
        id="cast-character-card"
        rows={13}
        className="font-mono text-note leading-6"
        value={draft}
        placeholder={CHARACTER_CARD_FIELDS.map((k) => `${k}：`).join("\n")}
        onChange={(e) => setDraft(e.target.value)}
      />
      <div className="flex items-center gap-2">
        <Button size="sm" variant="primary" disabled={busy || !dirty} onClick={() => onSave(draft)}>
          {busy ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />}
          {busy ? "保存中…" : "保存角色信息"}
        </Button>
        {dirty ? <span className="text-micro text-ink-500">有未保存改动</span> : null}
      </div>
    </Card>
  );
}
