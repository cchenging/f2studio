/**
 * 区块标题与全站统一页头（从 src/components/ui.tsx 拆出，2026-12-22 P3 巨文件拆分）。
 * 2027-01-01 全站风格统一：新增 PageHead（全局页 20/600 + f2-sect-head 14px 下间距）
 * 与 pageBand（流程页固定 44px 工具带），原有 band 默认行为留给弹窗/设置内区块不变。
 */
import React from "react";
import { cn } from "../../lib/utils";

/** 全局页统一页头：项目页基准（20px/600 tracking-tight，距内容区顶部 8px，标题下 14px，无 band） */
export function PageHead({
  title,
  tools,
}: {
  title: React.ReactNode;
  tools?: React.ReactNode;
}) {
  return (
    <div className="f2-sect-head">
      <h1 className="text-display font-semibold tracking-tight text-ink-100">{title}</h1>
      {tools ? <div className="f2-sect-tools justify-end">{tools}</div> : null}
    </div>
  );
}

export function SectionTitle({
  children,
  extra,
  band = false,
  pageBand = false,
}: {
  /** 区块标题；不传则只渲染 extra。页面级页名一律由顶栏流程条承担，页内不得再写一遍 */
  children?: React.ReactNode;
  extra?: React.ReactNode;
  /** 页面主标题：包一层 s1 色带（f2-band）作为页面顶部分区，靠背景明度而非线框分区 */
  band?: boolean;
  /** 流程页首条工具带：f2-band + min-h-44px + 单行横向收敛，按钮多少不改变页头高度 */
  pageBand?: boolean;
}) {
  return (
    // extra 可能是几十个按钮的 flex-wrap 区（如分镜页），标题必须 shrink-0 + nowrap，
    // 否则会被挤成每行一两个字的竖排（分镜页实测「镜头表」被压到 18px 宽）。
    <div
      className={cn(
        "flex items-center justify-between gap-x-3 gap-y-2",
        band && "f2-band mb-0 px-3 py-2",
        pageBand && "f2-band f2-band-page mb-0 px-3 py-2",
        !band && !pageBand && "mb-3 flex-wrap",
      )}
    >
      {children ? (
        <h2 className="shrink-0 whitespace-nowrap text-title font-semibold tracking-tight text-ink-100">{children}</h2>
      ) : null}
      {extra}
    </div>
  );
}
