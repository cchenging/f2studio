/**
 * 首页输入条 · 模式条：四枚模式胶囊（只影响提示语与默认集数）。
 */
import { cn } from "../../../../lib/utils";
import { MODES } from "../shared";

export function ComposerModeBar({
  mode,
  onMode,
}: {
  mode: string;
  onMode: (key: string, epCount?: number) => void;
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
    </div>
  );
}
