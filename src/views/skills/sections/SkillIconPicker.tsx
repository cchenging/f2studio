/**
 * 技能中心 · 头像选择：15 个本地彩色圆角方形 logo + 自定义 emoji 覆盖。
 */
import { useState } from "react";
import { Input } from "../../../components/ui";
import { SKILL_ICON_KEYS, SKILL_ICON_LABELS } from "../../../lib/skills/skillIcons";
import { cn } from "../../../lib/utils";
import { SkillAvatar } from "./SkillIcon";

export function SkillIconPicker({
  value,
  onChange,
}: {
  value: string;
  onChange: (icon: string) => void;
}) {
  const [emoji, setEmoji] = useState(value.startsWith("emoji:") ? value.slice(6) : "");

  return (
    <div className="space-y-1.5">
      <div className="grid grid-cols-5 gap-1.5 rounded-md bg-ink-850/60 p-2">
        {SKILL_ICON_KEYS.map((key) => (
          <button
            key={key}
            type="button"
            title={SKILL_ICON_LABELS[key]}
            aria-pressed={value === key}
            onClick={() => {
              setEmoji("");
              onChange(key);
            }}
            className={cn(
              "flex h-9 items-center justify-center rounded-md border transition-colors",
              value === key
                ? "border-emerald-500 bg-ink-800"
                : "border-transparent hover:bg-ink-800",
            )}
          >
            <SkillAvatar icon={key} size="sm" />
          </button>
        ))}
      </div>
      <div className="flex items-center gap-2">
        <Input
          className="h-7 w-28 text-micro"
          value={emoji}
          maxLength={8}
          placeholder="自定义 emoji"
          onChange={(e) => {
            const v = e.target.value;
            setEmoji(v);
            if (v.trim()) onChange(`emoji:${v.trim()}`);
          }}
        />
        {value.startsWith("emoji:") ? (
          <SkillAvatar icon={value} size="sm" />
        ) : null}
      </div>
    </div>
  );
}
