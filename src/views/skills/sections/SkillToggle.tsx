/**
 * 技能中心 · 统一启用开关：绿色轨道 + 白色圆点（启用），灰色轨道 + 浅灰圆点（禁用，不做整卡灰化）。
 * 卡片 / 详情 / 编辑弹窗共用同一控件。
 */
import { cn } from "../../../lib/utils";

export function SkillToggle({
  enabled,
  name,
  disabled,
  onToggle,
  title,
}: {
  enabled: boolean;
  name: string;
  disabled?: boolean;
  onToggle: (next: boolean) => void;
  title?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={enabled}
      aria-label={`${enabled ? "禁用" : "启用"} ${name}`}
      title={title ?? (enabled ? "点击禁用（下次生成生效）" : "点击重新启用")}
      disabled={disabled}
      onClick={() => onToggle(!enabled)}
      className={cn(
        "f2-focus relative h-5 w-9 shrink-0 rounded-full transition-colors disabled:cursor-not-allowed",
        enabled ? "bg-emerald-500" : "bg-ink-700",
      )}
    >
      <span
        className={cn(
          "absolute top-0.5 h-4 w-4 rounded-full shadow-sm transition-transform",
          enabled ? "left-[18px] bg-white" : "left-0.5 bg-ink-300",
        )}
      />
    </button>
  );
}
