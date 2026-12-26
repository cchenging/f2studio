/**
 * 9:16 竖屏缩略图：带加载失败兜底与点击放大。
 * 从 src/components/ui.tsx 拆出（2026-12-22 P3 巨文件拆分），逻辑未改动。
 */
import React from "react";
import { api, assetUrl, isTauri } from "../../lib/api";
import { cn } from "../../lib/utils";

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
  fill = false,
  objectPosition,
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
  /** 铺满父容器（宽高与比例交给父容器），用于 aid 风格的 16:9 媒体卡 */
  fill?: boolean;
  /** 裁剪焦点：人像卡传 "center 15%"，避免 16:10 横裁把人物头切掉（PRD 页面 4） */
  objectPosition?: string;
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
        "group relative shrink-0 overflow-hidden bg-ink-950",
        fill && "h-full w-full shrink",
        rounded,
        onExpand && hasSrc && !isMock ? "cursor-zoom-in" : "",
        className,
      )}
      style={fill ? undefined : { width, height }}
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
        <div className="flex h-full w-full flex-col items-center justify-center gap-1 bg-ink-850 px-1 text-center">
          <span className="text-micro font-medium text-ember-300/90">{mockLabel || mockKey || "占位"}</span>
          <span className="text-micro leading-3 text-ink-500">预览占位图</span>
        </div>
      ) : hasSrc ? (
        <>
          <img
            src={thumbSrc ?? src ?? ""}
            alt=""
            loading="lazy"
            decoding="async"
            className={cn("h-full w-full object-cover", state === "err" && "hidden")}
            style={objectPosition ? { objectPosition } : undefined}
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
            <div className="flex h-full w-full flex-col items-center justify-center gap-0.5 px-1 text-center text-micro leading-3 text-ink-400">
              <span>图片加载失败</span>
              <span className="text-ink-700">文件可能已移动</span>
            </div>
          ) : null}
          {state === "idle" ? (
            <div className="absolute inset-0 flex items-center justify-center bg-ink-950 text-micro text-ink-400">…</div>
          ) : null}
        </>
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-center gap-1 px-1 text-center text-micro leading-4 text-ink-400">
          {placeholder}
        </div>
      )}
    </div>
  );
}
