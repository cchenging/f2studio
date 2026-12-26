/**
 * 分镜制作页 · 展示零件（P3 拆分：只做代码移动）
 *
 * StatCard 纯展示，props 进 props 出，无 api 调用。
 */
import { cn } from "../../lib/utils";
import { Card } from "../../components/ui";

export function StatCard({
  label,
  value,
  note,
  tone = "neutral",
  title,
  onClick,
  active = false,
}: {
  label: string;
  value: string;
  note: string;
  tone?: "neutral" | "ok" | "warn";
  title?: string;
  /** 可点的卡：点了切到对应产线（出图 → 静帧 / 视频 → 视频 / 配音 → 配音） */
  onClick?: () => void;
  active?: boolean;
}) {
  const clickable = typeof onClick === "function";
  return (
    <Card
      className={cn(
        "px-3 py-2",
        clickable && "cursor-pointer transition-colors hover:bg-ink-850",
        clickable && "f2-focus",
        active && "bg-ink-800",
      )}
      title={title}
      onClick={onClick}
      role={clickable ? "button" : undefined}
      tabIndex={clickable ? 0 : undefined}
      aria-pressed={clickable ? active : undefined}
      onKeyDown={
        clickable
          ? (e) => {
              // 回车 / 空格 等同点击：卡片是 div，不是 button
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onClick?.();
              }
            }
          : undefined
      }
    >
      <div className="flex items-center gap-1 text-micro text-ink-500">
        {label}
        {active ? <span className="text-ember-400">·当前</span> : null}
      </div>
      <div
        className={cn(
          "text-title font-semibold tabular-nums",
          tone === "ok" ? "text-emerald-400" : tone === "warn" ? "text-amber-400" : "text-ink-100",
        )}
      >
        {value}
      </div>
      <div className="text-micro text-ink-600">{note}</div>
    </Card>
  );
}

