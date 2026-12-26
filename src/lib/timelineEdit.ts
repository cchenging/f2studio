/**
 * G-21 时间轴编辑：纯函数层（不 import React / Tauri）。
 * 与后端 timeline.rs 的 0.5~30s 口径一致。
 */
export const MIN_SHOT_DUR = 0.5;
export const MAX_SHOT_DUR = 30;

export function moveShot(ids: string[], from: number, to: number): string[] {
  if (from < 0 || from >= ids.length || to < 0 || to >= ids.length || from === to) return ids.slice();
  const out = ids.slice();
  const [id] = out.splice(from, 1);
  out.splice(to, 0, id);
  return out;
}

export function shiftShot(ids: string[], from: number, delta: number): string[] {
  return moveShot(ids, from, from + delta);
}

export function sanitizeDuration(raw: string | number, fallback = 3): number {
  if (typeof raw === "string" && !raw.trim()) return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.round(Math.min(MAX_SHOT_DUR, Math.max(MIN_SHOT_DUR, n)) * 100) / 100;
}

export function durationNote(hasAudio: boolean, durationSec: number, effectiveSec?: number): string {
  return hasAudio
    ? `本镜有配音：成片实际 ${Number(effectiveSec ?? durationSec).toFixed(2)}s（按配音 +0.15s），设定值在无配音时生效`
    : `按设定 ${durationSec.toFixed(2)}s 参与合成`;
}

export function timelineSummary(ids: string[], durations: Record<string, number>): string {
  const total = ids.reduce((n, id) => n + sanitizeDuration(durations[id] ?? 3), 0);
  return `${ids.length} 镜 · 设定合计 ${total.toFixed(2)}s（拖拽重排或改单镜时长后，整片合成按最新顺序与时长生效）`;
}
