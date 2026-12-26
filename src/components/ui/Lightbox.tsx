/**
 * 全屏看图：单张或列表连续浏览，支持方向键 / 拖动翻页。
 * 从 src/components/ui.tsx 拆出（2026-12-22 P3 巨文件拆分），逻辑未改动。
 */
import React from "react";
import { api, assetUrl, isTauri } from "../../lib/api";
import { cn } from "../../lib/utils";

/** 全屏看图的一张图：路径 + 图注 */
export type LightboxItem = { src: string; caption?: string };

/** 缩略图地址缓存：来回翻不重复请求同一张的缩略图 */
const lightboxThumbCache = new Map<string, string>();

/**
 * 全屏看图：支持一组图片连续浏览——左右箭头点按、← → 方向键、左右拖动/触摸滑动，
 * 不用关掉一张再点开下一张。只给 src 时退化成单张（老调用不变）。
 * 不直接解码原图，先取 ≤1600px 的缩略图再放大。
 */
export function Lightbox({
  src,
  items,
  index = 0,
  onIndexChange,
  onClose,
  caption,
}: {
  src?: string | null;
  /** 可连续浏览的图片列表；给了就按列表翻页 */
  items?: LightboxItem[];
  /** 当前是列表里的第几张 */
  index?: number;
  /** 翻页回调：父组件更新 index，列表模式必需 */
  onIndexChange?: (next: number) => void;
  onClose: () => void;
  caption?: string;
}) {
  const list = React.useMemo<LightboxItem[]>(() => {
    const given = (items ?? []).filter((it) => String(it?.src ?? "").trim());
    if (given.length) return given;
    return String(src ?? "").trim() ? [{ src: String(src), caption }] : [];
  }, [items, src, caption]);
  const total = list.length;
  const at = total ? Math.min(Math.max(Math.round(index), 0), total - 1) : 0;
  const curSrc = total ? String(list[at].src) : null;
  const curCaption = total ? list[at].caption : undefined;

  /** 预览图：先占位，取到缩略图后替换；取不到才退回原图 */
  const [viewSrc, setViewSrc] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (!curSrc) return;
    const cached = lightboxThumbCache.get(curSrc);
    if (cached) {
      setViewSrc(cached);
      return;
    }
    setViewSrc(null);
    if (!isTauri()) {
      setViewSrc(curSrc);
      return;
    }
    let alive = true;
    void (async () => {
      let url = curSrc;
      try {
        const r = await api.imageThumb(curSrc, 1600);
        if (r) url = r.url || assetUrl(r.path);
      } catch {
        /* 取不到缩略图就退回原图 */
      }
      lightboxThumbCache.set(curSrc, url);
      if (alive) setViewSrc(url);
    })();
    return () => {
      alive = false;
    };
  }, [curSrc]);

  /** 翻页：到头接回另一头，连续看不用反复关 */
  const go = React.useCallback(
    (delta: number) => {
      if (total < 2 || !onIndexChange) return;
      onIndexChange((at + delta + total) % total);
    },
    [total, at, onIndexChange],
  );

  React.useEffect(() => {
    if (!curSrc) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
        return;
      }
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        go(-1);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        go(1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [curSrc, onClose, go]);

  /** 拖动滑动：松手位移超过 60px 且横向为主才算翻页 */
  const dragRef = React.useRef<{ x: number; y: number } | null>(null);
  const [dragX, setDragX] = React.useState(0);
  const [dragging, setDragging] = React.useState(false);
  const endDrag = (e: React.PointerEvent<HTMLImageElement>) => {
    const from = dragRef.current;
    dragRef.current = null;
    setDragging(false);
    setDragX(0);
    if (!from) return;
    const dx = e.clientX - from.x;
    const dy = e.clientY - from.y;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy)) go(dx > 0 ? -1 : 1);
  };

  if (!curSrc) return null;
  return (
    <div data-f2-overlay="1" className="fixed inset-0 z-[60] flex select-none flex-col items-center justify-center gap-3 bg-black/85 p-8" onClick={onClose}>
      {total > 1 ? (
        <button
          type="button"
          aria-label="上一张"
          className="f2-focus absolute left-4 top-1/2 z-10 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/10 text-white/75 transition hover:bg-white/20 hover:text-white"
          onClick={(e) => {
            e.stopPropagation();
            go(-1);
          }}
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M15 18l-6-6 6-6" />
          </svg>
        </button>
      ) : null}
      {viewSrc ? (
        <img
          src={viewSrc}
          alt=""
          decoding="async"
          draggable={false}
          className="max-h-[84vh] max-w-[92vw] cursor-grab touch-none rounded-md object-contain active:cursor-grabbing"
          style={{
            transform: dragX ? `translateX(${dragX}px)` : undefined,
            transition: dragging ? "none" : "transform 160ms ease",
            opacity: dragging ? 0.88 : undefined,
          }}
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => {
            dragRef.current = { x: e.clientX, y: e.clientY };
            setDragging(true);
            e.currentTarget.setPointerCapture?.(e.pointerId);
          }}
          onPointerMove={(e) => {
            const from = dragRef.current;
            if (!from) return;
            setDragX(e.clientX - from.x);
          }}
          onPointerUp={endDrag}
          onPointerCancel={() => {
            dragRef.current = null;
            setDragging(false);
            setDragX(0);
          }}
        />
      ) : (
        <div className="text-micro text-ink-400">正在生成预览缩略图…</div>
      )}
      {total > 1 ? (
        <button
          type="button"
          aria-label="下一张"
          className="f2-focus absolute right-4 top-1/2 z-10 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/10 text-white/75 transition hover:bg-white/20 hover:text-white"
          onClick={(e) => {
            e.stopPropagation();
            go(1);
          }}
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M9 18l6-6-6-6" />
          </svg>
        </button>
      ) : null}
      {curCaption ? <p className="max-w-[80vw] truncate text-micro text-ink-400">{curCaption}</p> : null}
      <p className="text-micro text-ink-400">
        {total > 1 ? `${at + 1} / ${total} · 左右点箭号、按 ← → 或拖动切换 · Esc 关闭` : "点击任意处或按 Esc 关闭"}
      </p>
    </div>
  );
}
