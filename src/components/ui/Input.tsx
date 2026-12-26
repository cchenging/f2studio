/**
 * 基础输入控件：Input / Textarea / Select（统一样式，属性透传）。
 * 从 src/components/ui.tsx 拆出（2026-12-22 P3 巨文件拆分），逻辑未改动。
 */
import React from "react";
import { cn } from "../../lib/utils";

export function Input({ className, ...props }: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      {...props}
      className={cn(
        "f2-focus h-9 w-full rounded-md bg-ink-800 px-2 text-ink-100 placeholder:text-ink-500 focus:bg-ink-700",
        className,
      )}
    />
  );
}

export function Textarea({ className, ...props }: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      {...props}
      className={cn(
        "f2-focus w-full rounded-md bg-ink-800 px-2 py-2 leading-relaxed text-ink-100 placeholder:text-ink-500 focus:bg-ink-700",
        className,
      )}
    />
  );
}

export function Select({ className, children, ...props }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      {...props}
      className={cn(
        "f2-focus h-9 w-full rounded-md bg-ink-800 px-2 text-ink-100 focus:bg-ink-700",
        className,
      )}
    >
      {children}
    </select>
  );
}
