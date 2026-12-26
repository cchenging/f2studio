/**
 * 按钮：variant / size 两档，其余属性透传给原生 button。
 * 从 src/components/ui.tsx 拆出（2026-12-22 P3 巨文件拆分），逻辑未改动。
 */
import React from "react";
import { cn } from "../../lib/utils";

type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "ghost" | "outline" | "danger";
  size?: "sm" | "md";
};

export function Button({ className, variant = "outline", size = "md", ...props }: ButtonProps) {
  return (
    <button
      {...props}
      className={cn(
        "f2-focus inline-flex items-center justify-center gap-1 rounded-md font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-45",
        size === "sm" ? "h-7 px-2 text-micro" : "h-9 px-3 text-body",
        variant === "primary" && "bg-ember-500 text-ink-950 hover:bg-ember-400",
        variant === "outline" && "bg-ink-850 text-ink-200 hover:bg-ink-800",
        variant === "ghost" && "text-ink-300 hover:bg-ink-800 hover:text-ink-100",
        variant === "danger" && "bg-red-950/50 text-red-300 hover:bg-red-950/80",
        className,
      )}
    />
  );
}
