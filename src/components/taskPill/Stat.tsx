/** Stat：头部计数小点（运行 / 待处理 / 失败），0 时不渲染 */
import { cn } from "../../lib/utils";
import { TONE_TEXT, type Tone } from "./shared";

export function Stat({ n, tone, spin, label }: { n: number; tone: Tone; spin?: boolean; label: string }) {
  if (n <= 0) return null;
  const dot: Record<string, string> = {
    run: "bg-ink-200",
    wait: "bg-ink-500",
    err: "bg-signal-err",
    ok: "bg-signal-ok",
    idle: "bg-ink-600",
  };
  return (
    <span title={`${label} ${n}`} className="inline-flex items-center gap-1 tabular-nums">
      <span className={cn("h-1.5 w-1.5 rounded-full", dot[tone], spin && "opacity-70")} />
      <span className="text-ink-500">{label}</span>
      <span className={cn(TONE_TEXT[tone], tone === "run" && "text-ink-200")}>{n}</span>
    </span>
  );
}
