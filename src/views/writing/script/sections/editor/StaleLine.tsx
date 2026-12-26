/**
 * 剧本正文页 · 脏标记一行：与分镜页同一套语义（fresh/stale/unknown），只占一行小字。
 */
import { cn } from "../../../../../lib/utils";
import type { ScriptEditorProps } from "./types";

export function StaleLine({
  staleState,
  staleText,
  staleDetail,
}: Pick<ScriptEditorProps, "staleState" | "staleText" | "staleDetail">) {
  return (
    <div
      className={cn(
        "flex items-center gap-1 text-micro",
        staleState === "fresh" ? "text-ink-500" : staleState === "stale" ? "text-ember-300" : "text-ink-500",
      )}
      title={staleDetail}
    >
      <span
        className={cn(
          "h-1.5 w-1.5 rounded-full",
          staleState === "fresh" ? "bg-emerald-400" : staleState === "stale" ? "bg-ember-400" : "bg-ink-500",
        )}
      />
      {staleText}
    </div>
  );
}