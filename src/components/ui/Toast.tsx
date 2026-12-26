/**
 * 全局轻量提示：toast / toastSticky + ToastHost 宿主。
 * 从 src/components/ui.tsx 拆出（2026-12-22 P3 巨文件拆分），逻辑未改动。
 */
import React from "react";
import { cn } from "../../lib/utils";

/* ------------------------------------------------------------------ Toast */

export type ToastTone = "ok" | "err" | "warn" | "info";

export interface ToastPayload {
  text: string;
  tone?: ToastTone;
  /** 可选动作按钮，例如「查看」「查看详情」 */
  action?: { label: string; onClick: () => void };
  /** 存活毫秒，默认 5000；传 0 = 常驻（不自动消失，只能点 × 或动作按钮关闭） */
  ttl?: number;
}

interface ToastItem extends ToastPayload {
  id: number;
}

let toastEmit: ((t: ToastItem) => void) | null = null;
let toastSeq = 0;

/** 堆叠上限：常驻项优先保留，超出时先淘汰最早的非常驻项。 */
const MAX_TOASTS = 5;

/** 是否为常驻项（ttl === 0）。 */
function isSticky(t: ToastItem) {
  return (t.ttl ?? 5000) === 0;
}

/** 裁剪到上限：先删最早的非常驻项；如果全是常驻项，才删最早的一条，避免无限堆积。 */
function trimToasts(list: ToastItem[]): ToastItem[] {
  const keep = [...list];
  while (keep.length > MAX_TOASTS) {
    const idx = keep.findIndex((x) => !isSticky(x));
    keep.splice(idx >= 0 ? idx : 0, 1);
  }
  return keep;
}

/** 全局轻量提示：右上角堆叠、默认 5 秒自动消失。传 `ttl: 0` 则常驻。 */
export function toast(payload: ToastPayload | string) {
  const p: ToastPayload = typeof payload === "string" ? { text: payload } : payload;
  toastEmit?.({
    id: (toastSeq += 1),
    tone: p.tone ?? "info",
    ttl: p.ttl ?? 5000,
    text: p.text,
    action: p.action,
  });
}

/** 常驻提示：失败 / 必须用户处理的场景用。不自动消失，只能点 × 或点动作按钮关闭。 */
export function toastSticky(payload: Omit<ToastPayload, "ttl"> | string) {
  const p = typeof payload === "string" ? { text: payload } : payload;
  toast({ ...p, ttl: 0 });
}

/** 挂在 App 根上的宿主；没挂时 toast() 静默丢弃（不报错）。 */
export function ToastHost() {
  const [items, setItems] = React.useState<ToastItem[]>([]);
  React.useEffect(() => {
    toastEmit = (t) => {
      setItems((prev) => trimToasts([...prev, t]));
      // ttl === 0 视为常驻：不挂定时器，靠 × / 动作按钮关闭。
      if (!isSticky(t)) {
        window.setTimeout(() => {
          setItems((prev) => prev.filter((x) => x.id !== t.id));
        }, t.ttl ?? 5000);
      }
    };
    return () => {
      toastEmit = null;
    };
  }, []);
  if (items.length === 0) return null;
  return (
    <div className="pointer-events-none fixed right-4 top-4 z-[80] flex w-[360px] flex-col gap-2">
      {items.map((t) => (
        <div
          key={t.id}
          className={cn(
            // 无线框口径：状态只靠底色区分；常驻项用整块提亮而不是左侧色条
            "pointer-events-auto flex items-start gap-2 rounded-md px-3 py-2 text-micro leading-5 shadow-lg",
            t.tone === "ok"
              ? "bg-emerald-950 text-emerald-200"
              : t.tone === "err"
                ? "bg-red-950 text-red-200"
                : t.tone === "warn"
                  ? "bg-amber-950 text-amber-200"
                  : "bg-ink-850 text-ink-200",
            // 用 filter 提亮（不与 bg-* 抢同一属性），常驻项视觉更"重"
            isSticky(t) && "brightness-125",
          )}
        >
          <span className="min-w-0 flex-1 break-words">{t.text}</span>
          {t.action ? (
            <button
              className="shrink-0 underline decoration-dotted"
              onClick={() => {
                t.action?.onClick();
                setItems((prev) => prev.filter((x) => x.id !== t.id));
              }}
            >
              {t.action.label}
            </button>
          ) : null}
          <button
            className={cn("shrink-0 hover:text-ink-100", isSticky(t) ? "text-ink-300" : "text-ink-500 hover:text-ink-200")}
            aria-label="关闭"
            onClick={() => setItems((prev) => prev.filter((x) => x.id !== t.id))}
          >
            ×
          </button>
        </div>
      ))}
    </div>
  );
}
