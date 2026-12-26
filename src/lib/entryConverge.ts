/**
 * PRD 7.5 入口收敛 · 纯前端跳转兜底（最小可用版）
 *
 * 背景：出图 / 配音 / 合成原先各在 2~4 个工作区重复做同一件事。
 * 按 PRD「先补后合再砍」：先补跳转兜底（旧按钮 → 主入口），本轮只动低/中风险重复入口，
 * 剧组自动派发（crew/actions、crew/dispatch）保持原样，等入口收敛二期再处理。
 *
 * 约定：
 * - detail 用传入的工作区 key（如 "storyboard" / "shoot" / "compose"），
 *   统一经 App 侧 normalizeWorkspaceKey 归一（LEGACY_KEY_MAP: prep/script→writing、assets→art）。
 * - focus 只能是 FlowTabKey（"config" | "script" | "assets" | "storyboard" | "final"）。
 *   r185 的写法（{ ws: "writing", focus: "script" }）与 WorkBuddy 笔记里的
 *   "shoot → storyboard" / "compose → final" 就是现成口径：给工作区表达「这一趟去干什么」。
 * - 纯函数 + 一个 dispatch 封装，不调外部模型、不新增依赖。
 */

export type GotoDetail = string | { ws: string; focus?: string | null };

/** 三个主入口的工作区 key（与 WorkspaceKey 一致：storyboard / shoot / compose） */
export const ENTRY_MAIN = {
  image: "storyboard",
  voice: "shoot",
  compose: "compose",
} as const;

/**
 * 单镜出图只认分镜页（storyboard）：分镜页是「出图主入口」。
 * 传 focus: null 表示不额外指定焦点，交给 defaultFocusOf(ws) 回落。
 */
export function gotoImageMain(): void {
  gotoWorkspace(ENTRY_MAIN.image);
}

/** 单镜配音只认分镜制作页（shoot）：该页承载「视频队列 / 配音产线」。 */
export function gotoVoiceMain(): void {
  gotoWorkspace(ENTRY_MAIN.voice);
}

/** 整集合成只认合成页（compose）。 */
export function gotoComposeMain(): void {
  gotoWorkspace(ENTRY_MAIN.compose);
}

/** 通用跳转：detail 可传工作区 key，也可传 { ws, focus }。 */
export function gotoWorkspace(detail: GotoDetail): void {
  if (typeof window === "undefined" || typeof window.dispatchEvent !== "function") return;
  window.dispatchEvent(new CustomEvent("f2-goto", { detail }));
}

/** 给测试/其它模块用的 dispatch 探测：是否在浏览器/桌面壳里跑 */
export function hasWindow(): boolean {
  return typeof window !== "undefined" && typeof window.dispatchEvent === "function";
}
