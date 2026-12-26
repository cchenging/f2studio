/**
 * 首页输入条 · 模式条：四枚模式胶囊 + 右侧「无想法？点菜生成故事」入口。
 */
import { Sparkles } from "lucide-react";
import { cn } from "../../../../lib/utils";
import { MODES } from "../shared";

export function ComposerModeBar({
  mode,
  onMode,
  onPickOpen,
}: {
  mode: string;
  onMode: (key: string, epCount?: number) => void;
  onPickOpen: () => void;
}) {
  return (
    <div className="mb-2 flex flex-wrap items-center gap-1.5">
      {MODES.map((m) => (
        <button
          key={m.key}
          type="button"
          onClick={() => onMode(m.key, m.epCount)}
          className={cn(
            "f2-focus inline-flex h-7 items-center rounded-full px-3 text-note transition-colors",
            mode === m.key ? "bg-white/[0.10] text-ink-100" : "text-ink-500 hover:bg-white/[0.05] hover:text-ink-200",
          )}
        >
          {m.label}
        </button>
      ))}
      <span className="min-w-2 flex-1" />
      <button
        type="button"
        onClick={onPickOpen}
        className="f2-focus inline-flex h-7 shrink-0 items-center gap-1 rounded-full px-2.5 text-note text-ember-300 transition-colors hover:bg-ember-500/10"
      >
        <Sparkles size={12} /> 无想法？点菜生成故事
      </button>
    </div>
  );
}