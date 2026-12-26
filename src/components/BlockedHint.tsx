/**
 * 禁用原因内联（阶段 4 · P0-3）。
 *
 * 以前所有「为什么这个按钮是灰的」都塞在 `title` 里：鼠标不悬停就看不见，
 * 而恰恰是新手不知道要悬停——于是界面看起来只是「坏了」。
 *
 * 这个组件把 `scope.ts::blockedReason` 返回的那句话直接印在灰按钮旁边，
 * 一条 11px 的浅色小字，不抢主信息，但一定看得见。
 *
 * 用法：
 *   const blocked = blockedReason([...]);
 *   <Button disabled={!!blocked}>批量出图</Button>
 *   <BlockedHint reason={blocked} />
 *
 * 只做展示，不参与 disabled 计算——是否禁用仍由调用方决定，避免两处口径打架。
 */
import { AlertCircle } from "lucide-react";
import { cn } from "../lib/utils";

export function BlockedHint({
  reason,
  className,
  /** 单行截断（默认 false：完整换行显示，禁用原因一般很短） */
  truncate = false,
}: {
  reason: string | null | undefined;
  className?: string;
  truncate?: boolean;
}) {
  if (!reason) return null;
  return (
    <span
      className={cn(
        "inline-flex min-w-0 items-start gap-1 text-micro leading-4 text-amber-400/85",
        truncate && "items-center",
        className,
      )}
    >
      <AlertCircle size={11} className="mt-0.5 shrink-0" />
      <span className={truncate ? "truncate" : undefined}>{reason}</span>
    </span>
  );
}
