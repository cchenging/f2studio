/**
 * 容器与静态展示基元：Card / Badge / Field / EmptyState。
 * 从 src/components/ui.tsx 拆出（2026-12-22 P3 巨文件拆分），逻辑未改动。
 */
import React from "react";
import { cn } from "../../lib/utils";

export function Card({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div {...props} className={cn("rounded-card bg-ink-900", className)} />;
}

export function Badge({ className, tone = "neutral", ...props }: React.HTMLAttributes<HTMLSpanElement> & { tone?: "neutral" | "ok" | "warn" | "err" | "accent" | "info" }) {
  return (
    <span
      {...props}
      className={cn(
        "inline-flex items-center rounded px-1 py-0.5 text-micro font-medium leading-4",
        tone === "neutral" && "bg-ink-800 text-ink-300",
        tone === "ok" && "bg-emerald-950/60 text-emerald-400",
        tone === "warn" && "bg-amber-950/60 text-amber-400",
        tone === "err" && "bg-red-950/60 text-red-400",
        tone === "accent" && "bg-ember-500/15 text-ember-400",
        tone === "info" && "bg-sky-950/60 text-sky-400",
        className,
      )}
    />
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1.5">
      <span className="block text-micro font-medium text-ink-300">{label}</span>
      {children}
      {hint ? <span className="block text-micro text-ink-500">{hint}</span> : null}
    </label>
  );
}

export function EmptyState({ title, desc, action }: { title: string; desc?: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-card bg-ink-850 px-6 py-12 text-center">
      <p className="text-body font-medium text-ink-200">{title}</p>
      {desc ? <p className="max-w-md text-micro leading-relaxed text-ink-500">{desc}</p> : null}
      {action}
    </div>
  );
}
