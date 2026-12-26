/**
 * G-07 字段级保存状态：按 `key`（如 `episode:<id>:script`、`project:<id>:world`）记录
 * 正在保存 / 已保存 / 保存失败，供编辑区常驻状态位读取。
 *
 * 不依赖 React 上下文：任何动作层都可调用 markSaving/markSaved/markError，
 * UI 用 useSaveStatus(key) 订阅对应字段，避免整页重渲染。
 */
import { useSyncExternalStore } from "react";

export type SavePhase = "saving" | "saved" | "error";

export interface SaveStatus {
  key: string;
  phase: SavePhase;
  /** 成功落库时间戳（毫秒） */
  at?: number;
  /** 失败原因 */
  error?: string;
}

const states: Record<string, SaveStatus> = Object.create(null);
const listeners = new Set<() => void>();

function publish(next: SaveStatus) {
  states[next.key] = next;
  for (const fn of listeners) fn();
}

export function markSaving(key: string) {
  publish({ key, phase: "saving" });
}

export function markSaved(key: string, at = Date.now()) {
  publish({ key, phase: "saved", at });
}

export function markError(key: string, error: string) {
  publish({ key, phase: "error", error });
}

export function getSaveStatus(key: string | null | undefined): SaveStatus | undefined {
  if (!key) return undefined;
  return states[key];
}

export function subscribeSaveStatus(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function useSaveStatus(key: string | null | undefined): SaveStatus | undefined {
  return useSyncExternalStore(
    subscribeSaveStatus,
    () => getSaveStatus(key),
    () => undefined,
  );
}

/** 统一的错误文案提取，供 markError 与动作层复用 */
export function errText(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e ?? "");
  return raw.trim() || "未知错误";
}
