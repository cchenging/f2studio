import React from "react";
import { api, assetUrl, isTauri } from "../lib/api";
import { cn } from "../lib/utils";

type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "ghost" | "outline" | "danger";
  size?: "sm" | "md";
};

export function Button({ className, variant = "outline", size = "md", ...props }: ButtonProps) {
  return (
    <button
      {...props}
      className={cn(
        "f2-focus inline-flex items-center justify-center gap-1.5 rounded-md font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-45",
        size === "sm" ? "h-7 px-2.5 text-[12px]" : "h-9 px-3.5 text-[13px]",
        variant === "primary" && "bg-ember-500 text-ink-950 hover:bg-ember-400",
        variant === "outline" && "border border-ink-700 bg-ink-850 text-ink-200 hover:border-ink-600 hover:bg-ink-800",
        variant === "ghost" && "text-ink-300 hover:bg-ink-800 hover:text-ink-100",
        variant === "danger" && "border border-red-900/70 bg-red-950/40 text-red-300 hover:bg-red-950/70",
        className,
      )}
    />
  );
}

export function Input({ className, ...props }: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      {...props}
      className={cn(
        "f2-focus h-9 w-full rounded-md border border-ink-700 bg-ink-900 px-2.5 text-ink-100 placeholder:text-ink-500",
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
        "f2-focus w-full rounded-md border border-ink-700 bg-ink-900 px-2.5 py-2 leading-relaxed text-ink-100 placeholder:text-ink-500",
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
        "f2-focus h-9 w-full rounded-md border border-ink-700 bg-ink-900 px-2 text-ink-100",
        className,
      )}
    >
      {children}
    </select>
  );
}

export function Card({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div {...props} className={cn("rounded-lg border border-ink-800 bg-ink-900", className)} />;
}

export function Badge({ className, tone = "neutral", ...props }: React.HTMLAttributes<HTMLSpanElement> & { tone?: "neutral" | "ok" | "warn" | "err" | "accent" }) {
  return (
    <span
      {...props}
      className={cn(
        "inline-flex items-center rounded px-1.5 py-0.5 text-[12px] font-medium leading-4",
        tone === "neutral" && "bg-ink-800 text-ink-300",
        tone === "ok" && "bg-emerald-950/60 text-emerald-400",
        tone === "warn" && "bg-amber-950/60 text-amber-400",
        tone === "err" && "bg-red-950/60 text-red-400",
        tone === "accent" && "bg-ember-500/15 text-ember-400",
        className,
      )}
    />
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1.5">
      <span className="block text-[12px] font-medium text-ink-300">{label}</span>
      {children}
      {hint ? <span className="block text-[12px] text-ink-500">{hint}</span> : null}
    </label>
  );
}

export function EmptyState({ title, desc, action }: { title: string; desc?: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-ink-800 px-6 py-12 text-center">
      <p className="text-[13px] font-medium text-ink-200">{title}</p>
      {desc ? <p className="max-w-md text-[12px] leading-relaxed text-ink-500">{desc}</p> : null}
      {action}
    </div>
  );
}

const MODAL_WIDTH = {
  md: "max-w-lg",
  lg: "max-w-3xl",
  xl: "max-w-5xl",
  full: "max-w-[min(1280px,94vw)]",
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
        className={cn("flex max-h-[88vh] w-full flex-col overflow-hidden rounded-lg border border-ink-700 bg-ink-900 shadow-2xl", MODAL_WIDTH[size])}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 items-center justify-between border-b border-ink-800 px-4 py-3">
          <h3 className="min-w-0 truncate text-[13px] font-semibold text-ink-100">{title}</h3>
          <button className="ml-3 shrink-0 text-ink-500 hover:text-ink-200" onClick={onClose} aria-label="关闭">
            ✕
          </button>
        </div>
        <div className={cn("min-h-0 flex-1 space-y-3 overflow-auto px-4 py-4", bodyClassName)}>{children}</div>
        {footer ? <div className="flex shrink-0 justify-end gap-2 border-t border-ink-800 px-4 py-3">{footer}</div> : null}
      </div>
    </div>
  );
}

/** 9:16 竖屏缩略图：带加载失败兜底与点击放大 */
export function Thumb({
  src,
  width = 96,
  height = 171,
  placeholder = "无图",
  onExpand,
  className,
  rounded = "rounded-md",
  mockLabel,
}: {
  src?: string | null;
  width?: number;
  height?: number;
  placeholder?: string;
  onExpand?: () => void;
  className?: string;
  rounded?: string;
  /** 预览占位块上显示的文字，默认从 mock:// 路径里取视角键 */
  mockLabel?: string;
}) {
  const [state, setState] = React.useState<"idle" | "ok" | "err">("idle");
  /** 卡片/缩略图一律走后端生成的缩略图，避免一屏十几张原图把渲染进程顶爆 */
  const [thumbSrc, setThumbSrc] = React.useState<string | null>(null);
  React.useEffect(() => {
    setState("idle");
    setThumbSrc(null);
    const raw = String(src ?? "").trim();
    if (!raw || raw.startsWith("mock://") || !isTauri()) return;
    let alive = true;
    void (async () => {
      try {
        const r = await api.imageThumb(raw, 640);
        // 后端给的是磁盘路径，必须转成 asset 协议 URL 才能给 <img> 用（曾经直接塞 path → 全部破图）
        if (alive && r) setThumbSrc(r.url || assetUrl(r.path));
      } catch {
        /* 取不到缩略图就退回原图 */
      }
    })();
    return () => {
      alive = false;
    };
  }, [src]);
  const hasSrc = !!src && !!String(src).trim();
  // 浏览器预览模式的假出图返回 mock://名称/视角，这里画成占位块，避免 img 报错。
  const isMock = hasSrc && String(src).startsWith("mock://");
  const mockKey = (() => {
    if (!isMock) return "";
    const parts = String(src).slice(7).split("/");
    try {
      return decodeURIComponent(parts[1] ?? "");
    } catch {
      return parts[1] ?? "";
    }
  })();
  return (
    <div
      className={cn(
        "group relative shrink-0 overflow-hidden border border-ink-700 bg-ink-950",
        rounded,
        onExpand && hasSrc && !isMock ? "cursor-zoom-in" : "",
        className,
      )}
      style={{ width, height }}
      onClick={
        onExpand && hasSrc && !isMock
          ? (e) => {
              e.stopPropagation();
              onExpand();
            }
          : undefined
      }
      title={isMock ? "预览占位图" : hasSrc ? "点击放大查看" : placeholder}
    >
      {isMock ? (
        <div className="flex h-full w-full flex-col items-center justify-center gap-1 bg-gradient-to-br from-ink-800 via-ink-900 to-ink-950 px-1 text-center">
          <span className="text-[10px] font-medium text-ember-300/90">{mockLabel || mockKey || "占位"}</span>
          <span className="text-[9px] leading-3 text-ink-500">预览占位图</span>
        </div>
      ) : hasSrc ? (
        <>
          <img
            src={thumbSrc ?? src ?? ""}
            alt=""
            loading="lazy"
            decoding="async"
            className={cn("h-full w-full object-cover", state === "err" && "hidden")}
            onLoad={() => setState("ok")}
            onError={() => {
              // 缩略图失败 → 退回原始 src（asset 形态）再试一次；原图也失败才判定错误
              if (thumbSrc) {
                setThumbSrc(null);
                setState("idle");
              } else {
                setState("err");
              }
            }}
          />
          {state === "err" ? (
            <div className="flex h-full w-full flex-col items-center justify-center gap-0.5 px-1 text-center text-[9.5px] leading-3 text-ink-400">
              <span>图片加载失败</span>
              <span className="text-ink-700">文件可能已移动</span>
            </div>
          ) : null}
          {state === "idle" ? (
            <div className="absolute inset-0 flex items-center justify-center bg-ink-950 text-[9.5px] text-ink-400">…</div>
          ) : null}
        </>
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-center gap-1 px-1 text-center text-[10px] leading-4 text-ink-400">
          {placeholder}
        </div>
      )}
    </div>
  );
}

/** 全屏看图：不直接解码原图，先取 ≤1600px 的缩略图再放大 */
export function Lightbox({ src, onClose, caption }: { src: string | null; onClose: () => void; caption?: string }) {
  /** 预览图：先占位，取到缩略图后替换；取不到才退回原图 */
  const [viewSrc, setViewSrc] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (!src) return;
    setViewSrc(null);
    const raw = String(src).trim();
    if (!raw || !isTauri()) {
      setViewSrc(src);
      return;
    }
    let alive = true;
    void (async () => {
      try {
        const r = await api.imageThumb(raw, 1600);
        if (alive && r) setViewSrc(r.url || assetUrl(r.path));
        else if (alive) setViewSrc(src);
      } catch {
        if (alive) setViewSrc(src);
      }
    })();
    return () => {
      alive = false;
    };
  }, [src]);
  React.useEffect(() => {
    if (!src) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [src, onClose]);
  if (!src) return null;
  return (
    <div className="fixed inset-0 z-[60] flex flex-col items-center justify-center gap-3 bg-black/85 p-8" onClick={onClose}>
      {viewSrc ? (
        <img
          src={viewSrc}
          alt=""
          decoding="async"
          className="max-h-[84vh] max-w-[92vw] rounded-md border border-ink-700 object-contain"
          onClick={(e) => e.stopPropagation()}
        />
      ) : (
        <div className="text-[12px] text-ink-400">正在生成预览缩略图…</div>
      )}
      {caption ? <p className="max-w-[80vw] truncate text-[12px] text-ink-400">{caption}</p> : null}
      <p className="text-[12px] text-ink-400">点击任意处或按 Esc 关闭</p>
    </div>
  );
}

export function SectionTitle({ children, extra }: { children: React.ReactNode; extra?: React.ReactNode }) {
  return (
    <div className="mb-3 flex items-center justify-between">
      <h2 className="text-[15px] font-semibold tracking-tight text-ink-100">{children}</h2>
      {extra}
    </div>
  );
}

/* ------------------------------------------------------------------ Toast */

export type ToastTone = "ok" | "err" | "warn" | "info";

export interface ToastPayload {
  text: string;
  tone?: ToastTone;
  /** 可选动作按钮，例如「查看」「查看详情」 */
  action?: { label: string; onClick: () => void };
  /** 存活毫秒，默认 5000 */
  ttl?: number;
}

interface ToastItem extends ToastPayload {
  id: number;
}

let toastEmit: ((t: ToastItem) => void) | null = null;
let toastSeq = 0;

/** 全局轻量提示：右上角堆叠、默认 5 秒自动消失。 */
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

/** 挂在 App 根上的宿主；没挂时 toast() 静默丢弃（不报错）。 */
export function ToastHost() {
  const [items, setItems] = React.useState<ToastItem[]>([]);
  React.useEffect(() => {
    toastEmit = (t) => {
      setItems((prev) => [...prev.slice(-4), t]);
      window.setTimeout(() => {
        setItems((prev) => prev.filter((x) => x.id !== t.id));
      }, t.ttl ?? 5000);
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
            "pointer-events-auto flex items-start gap-2 rounded-md border px-3 py-2 text-[12px] leading-5 shadow-lg",
            t.tone === "ok"
              ? "border-emerald-800/80 bg-emerald-950/90 text-emerald-200"
              : t.tone === "err"
                ? "border-red-800/80 bg-red-950/90 text-red-200"
                : t.tone === "warn"
                  ? "border-amber-800/80 bg-amber-950/90 text-amber-200"
                  : "border-ink-700 bg-ink-900/95 text-ink-200",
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
            className="shrink-0 text-ink-500 hover:text-ink-200"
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
