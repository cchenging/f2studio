// 造型资料完整度状态位（G-17 六项必填闸门仍由后端 look.rs 执行；不再分设下装/鞋/配饰细节表单）。
import { cn } from "../../../lib/utils";
import { LOOK_REQUIRED_TOTAL, lookFilled, lookGaps, type Look } from "../../../lib/look";

export function LookCard({ look }: { look: Look }) {
  const filled = lookFilled(look);
  const gaps = lookGaps(look);
  return (
    <span
      className={cn(
        "rounded px-1.5 py-0.5 text-micro tabular-nums",
        gaps.length === 0 ? "bg-emerald-950/70 text-emerald-300" : "bg-amber-500/10 text-amber-300",
      )}
      title={gaps.length ? `造型资料还缺：${gaps.join("、")}` : "造型资料齐全"}
    >
      必填 {filled}/{LOOK_REQUIRED_TOTAL}
    </span>
  );
}
