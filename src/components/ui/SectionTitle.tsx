/**
 * 区块标题：可选色带形态，extra 放右侧操作区。
 * 从 src/components/ui.tsx 拆出（2026-12-22 P3 巨文件拆分），逻辑未改动。
 */
import React from "react";
import { cn } from "../../lib/utils";

export function SectionTitle({
  children,
  extra,
  band = false,
}: {
  /** 区块标题；不传则只渲染 extra。页面级页名一律由顶栏流程条承担，页内不得再写一遍 */
  children?: React.ReactNode;
  extra?: React.ReactNode;
  /** 页面主标题：包一层 s1 色带（f2-band）作为页面顶部分区，靠背景明度而非线框分区 */
  band?: boolean;
}) {
  return (
    // extra 可能是几十个按钮的 flex-wrap 区（如分镜页），标题必须 shrink-0 + nowrap，
    // 否则会被挤成每行一两个字的竖排（分镜页实测「镜头表」被压到 18px 宽）。
    <div
      className={cn(
        "mb-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-2",
        band && "f2-band mb-0 px-3 py-2",
      )}
    >
      {children ? (
        <h2 className="shrink-0 whitespace-nowrap text-title font-semibold tracking-tight text-ink-100">{children}</h2>
      ) : null}
      {extra}
    </div>
  );
}
