/**
 * 浮层层级判定：底层页面的全局快捷键（Esc 等）在更高层浮层打开时必须让位。
 *
 * 为什么需要：Modal / Lightbox / 抽屉都在 window 上挂 Esc 监听，
 * 打开灯箱按 Esc 会连带把底层镜头编辑器也关掉。这里用 DOM 标记做单点判断，
 * 不引入全局状态，也不改变各组件自己的关闭逻辑。
 */
export function hasOverlayOpen(): boolean {
  if (typeof document === "undefined") return false;
  return !!document.querySelector('[data-f2-overlay="1"]');
}
