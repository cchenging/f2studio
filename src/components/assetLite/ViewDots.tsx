import { cn } from "../../lib/utils";

/** 4px 方点：一排代表视角槽位，有图实心、缺的空心。仅角色与场景页使用（设计 §6 Signature） */
export function ViewDots({ count, total = 5, className }: { count: number; total?: number; className?: string }) {
  return (
    <span aria-hidden className={cn("inline-flex items-center gap-[3px]", className)}>
      {Array.from({ length: total }).map((_, i) => (
        <span
          key={i}
          className={cn("h-1 w-1 rounded-tag", i < count ? "bg-ink-100" : "bg-white/25 ring-1 ring-inset ring-white/25")}
        />
      ))}
    </span>
  );
}
