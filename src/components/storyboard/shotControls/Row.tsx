/** Row：控件行（左标签 + 右侧控件簇），hint 走 title 提示 */
import type { ReactNode } from "react";

export function Row({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <div className="flex items-center gap-2">
      <span className="w-14 shrink-0 text-note text-ink-500" title={hint}>
        {label}
      </span>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">{children}</div>
    </div>
  );
}
