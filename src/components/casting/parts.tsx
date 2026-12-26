// CastingView 展示小组件：状态点。
import { cn } from "../../lib/utils";

/* ---- 状态色点：绿=就绪/已采用参考图，白=进行中，空心=缺项，灰=未开始 ---- */

export function Dot({ tone, className }: { tone: "ok" | "run" | "miss" | "off"; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "inline-block h-1.5 w-1.5 shrink-0 rounded-full",
        tone === "ok" && "bg-emerald-400",
        tone === "run" && "bg-ink-100",
        tone === "miss" && "bg-transparent",
        tone === "off" && "bg-ink-600",
        className,
      )}
    />
  );
}
