/**
 * 不可用原因面板的派发/订阅（G-14）。
 *
 * 用 window 自定义事件做单点沟通：任何组件调 `openReason(...)`，
 * 挂在 App 根部的 `ReasonLayer` 收到后展开同一个解释面板。
 * 不引入全局 store，也不要求把回调一层层透传。
 */
import type { ReasonRequest } from "./reason";

export const REASON_EVENT = "f2-reason";

export function openReason(req: ReasonRequest): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<ReasonRequest>(REASON_EVENT, { detail: req }));
}

export function onReason(handler: (req: ReasonRequest) => void): () => void {
  if (typeof window === "undefined") return () => {};
  const fn = (e: Event) => handler((e as CustomEvent<ReasonRequest>).detail);
  window.addEventListener(REASON_EVENT, fn);
  return () => window.removeEventListener(REASON_EVENT, fn);
}
