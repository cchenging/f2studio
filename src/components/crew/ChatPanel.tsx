/**
 * 侧栏外壳：宽度可拖（240–720，默认 380，落 localStorage）、双击表头切浮层、Esc 退出。
 * 只负责"壳"，里面放什么由 ChatPanel 的使用方决定。
 */
import { hasOverlayOpen } from "../../lib/overlay";
import React, { useCallback, useEffect, useRef, useState } from "react";

const W_KEY = "f2studio.crew.width";
const MIN = 240;
const MAX = 720;
const DEFAULT = 380;

const readW = () => {
  try {
    const n = Number(localStorage.getItem(W_KEY));
    return Number.isFinite(n) && n >= MIN && n <= MAX ? n : DEFAULT;
  } catch {
    return DEFAULT;
  }
};

export function useCrewWidth() {
  const [w, setW] = useState(readW);
  const [narrow, setNarrow] = useState(false);

  useEffect(() => {
    const onResize = () => setNarrow(window.innerWidth < 1100);
    onResize();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const commit = useCallback((next: number) => {
    const v = Math.round(Math.min(MAX, Math.max(MIN, next)));
    setW(v);
    try {
      localStorage.setItem(W_KEY, String(v));
    } catch {
      /* 存不住就只影响下次启动的宽度，不影响功能 */
    }
  }, []);

  return { width: narrow ? Math.min(w, 300) : w, commit, narrow };
}

export function CrewShell({
  children,
  header,
}: {
  children: React.ReactNode;
  header: React.ReactNode;
}) {
  const { width, commit, narrow } = useCrewWidth();
  const [float, setFloat] = useState(false);
  const drag = useRef<{ x: number; w: number } | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !hasOverlayOpen() && float) setFloat(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [float]);

  const onDown = (e: React.PointerEvent) => {
    drag.current = { x: e.clientX, w: width };
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onMove = (e: React.PointerEvent) => {
    if (!drag.current) return;
    commit(drag.current.w + (drag.current.x - e.clientX));
  };
  const onUp = (e: React.PointerEvent) => {
    drag.current = null;
    (e.target as HTMLElement).releasePointerCapture(e.pointerId);
  };

  /** 浮层形态：大屏覆盖主工作区（留 16px 呼吸位），窄屏真全屏 */
  const floatCls = narrow ? "fixed inset-0" : "fixed left-4 right-4 top-4 bottom-4";

  return (
    <>
      {float ? (
        // 遮罩：点一下就退出，Esc 同理；遮罩在下层，点面板本身不会误关
        <div className="fixed inset-0 z-30 bg-black/50" onClick={() => setFloat(false)} aria-hidden="true" />
      ) : null}
      <aside
        className={
          float
            ? `${floatCls} z-40 flex flex-col rounded-tag border border-[var(--f2-glass-line)] bg-[var(--f2-s2)] shadow-2xl`
            : "relative flex shrink-0 flex-col border-l border-[var(--f2-glass-line)] bg-[var(--f2-s1)]"
        }
        // 浮层宽度由 inset 决定；侧栏宽度仍由拖拽值（localStorage）决定
        style={float ? undefined : { width }}
      >
        {float ? null : (
          <div
            role="separator"
            aria-orientation="vertical"
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            className="absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize hover:bg-[var(--f2-glass-line)]"
            title="拖动调整宽度"
          />
        )}
        <div
          className="flex items-center justify-between gap-2 px-3 py-2 border-b border-[var(--f2-glass-line)] select-none"
          onDoubleClick={() => setFloat((v) => !v)}
          title="双击表头也可切换浮层"
        >
          <div className="flex min-w-0 flex-1 items-center justify-between gap-2">{header}</div>
          <button
            onClick={(e) => {
              e.stopPropagation();
              setFloat((v) => !v);
            }}
            aria-label={float ? "收起浮层" : "展开为浮层"}
            title={float ? "收起浮层（Esc）" : "展开为浮层"}
            className="shrink-0 rounded-tag border border-[var(--f2-glass-line)] px-2 py-1 text-micro text-[var(--f2-t3)] hover:border-[var(--f2-t3)] hover:text-[var(--f2-t1)]"
          >
            {float ? "收起" : "展开"}
          </button>
        </div>
        {children}
      </aside>
    </>
  );
}