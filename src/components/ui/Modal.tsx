/**
 * 弹窗：尺寸档位 + 遮罩误关防护（按下与松开都在遮罩上才关闭）。
 * 从 src/components/ui.tsx 拆出（2026-12-22 P3 巨文件拆分），逻辑未改动。
 */
import React from "react";
import { cn } from "../../lib/utils";

const MODAL_WIDTH = {
  md: "max-w-lg",
  lg: "max-w-3xl",
  xl: "max-w-5xl",
  full: "max-w-[min(1280px,94vw)]",
  /** 影院模式：占满整个视口（视频审片用） */
  screen: "max-w-none",
} as const;

export function Modal({
  open,
  title,
  onClose,
  children,
  footer,
  size = "md",
  bodyClassName,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
  size?: keyof typeof MODAL_WIDTH;
  bodyClassName?: string;
}) {
  /** 遮罩上是否发生过 mousedown：用于区分"点遮罩"与"从弹窗内拖选到遮罩松手" */
  const overlayDownRef = React.useRef(false);
  React.useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  if (!open) return null;
  // 点遮罩关闭必须同时满足「按下与松开都在遮罩上」。
  // 以前是无条件 onClick={onClose}：浏览器会把 click 派发给 mousedown / mouseup 的
  // 最近共同祖先，用户在输入框里按下鼠标拖选文字、松开时指针落到输入框外的遮罩上，
  // 遮罩就收到 click，弹窗凭空消失（表现为"全选一下窗口就没了"）。
  return (
    <div
      data-f2-overlay="1"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-6"
      onMouseDown={(e) => {
        overlayDownRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        const fromOverlay = overlayDownRef.current;
        overlayDownRef.current = false;
        if (fromOverlay && e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={cn(
          "flex w-full flex-col overflow-hidden rounded-card bg-ink-900 shadow-2xl",
          size === "screen" ? "h-[96vh]" : "max-h-[88vh]",
          MODAL_WIDTH[size],
        )}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 items-center justify-between bg-ink-850 px-4 py-3">
          <h3 className="min-w-0 truncate text-body font-semibold text-ink-100">{title}</h3>
          <button
            className="ml-3 shrink-0 rounded-tag px-1 text-micro text-ink-500 transition-colors hover:text-ink-200"
            onClick={onClose}
            aria-label="关闭"
          >
            关闭
          </button>
        </div>
        <div className={cn("min-h-0 flex-1 space-y-3 overflow-auto px-4 py-4", bodyClassName)}>{children}</div>
        {footer ? <div className="flex shrink-0 justify-end gap-2 bg-ink-850 px-4 py-3">{footer}</div> : null}
      </div>
    </div>
  );
}
