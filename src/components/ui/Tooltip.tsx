/**
 * 轻量提示气泡：替代裸 title，四向定位。
 * 从 src/components/ui.tsx 拆出（2026-12-22 P3 巨文件拆分），逻辑未改动。
 */
import React from "react";
import { cn } from "../../lib/utils";

/**
 * 轻量提示：替代裸 title 属性（等不及浏览器 500ms 延迟、样式不可控）。
 * 只做「看得见但说不清」的补充说明；必须能被读屏拿到的信息不要只放这里。
 */
export function Tooltip({
  label,
  side = "top",
  className,
  children,
}: {
  label: React.ReactNode;
  side?: "top" | "bottom" | "left" | "right";
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <span className={cn("group/tt relative inline-flex", className)}>
      {children}
      <span
        role="tooltip"
        className={cn(
          "pointer-events-none invisible absolute z-50 max-w-[280px] whitespace-pre-line rounded-ctl bg-ink-950 px-2 py-1 text-micro leading-4 text-ink-200 opacity-0 shadow-lg ring-1 ring-ink-700 transition-opacity group-hover/tt:visible group-hover/tt:opacity-100 group-focus-within/tt:visible group-focus-within/tt:opacity-100",
          side === "top" && "bottom-full left-1/2 mb-1.5 -translate-x-1/2",
          side === "bottom" && "top-full left-1/2 mt-1.5 -translate-x-1/2",
          side === "left" && "right-full top-1/2 mr-1.5 -translate-y-1/2",
          side === "right" && "left-full top-1/2 ml-1.5 -translate-y-1/2",
        )}
      >
        {label}
      </span>
    </span>
  );
}
