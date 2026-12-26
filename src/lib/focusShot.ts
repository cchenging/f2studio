/**
 * 镜头深链定位（FR-6.18 / G-12 复用）。
 *
 * 统一「跳到第 N 集第 M 镜」的请求：命令面板内容检索命中台词后要跨集定位，
 * 而切集后镜头列表是异步加载的 —— 事件会先于目标镜到达。
 * 因此请求会先挂起（rememberShotFocus），分镜页在镜头列表到位后消费（pendingShotFocus）；
 * 30 秒过期，避免很久以前的目标在后续切集时突然跳走。
 */

export interface ShotFocus {
  episodeId?: string;
  shotId?: string;
  indexNo?: number;
}

const TTL_MS = 30_000;
let pending: (ShotFocus & { at: number }) | null = null;

/** 把关事件/调用方传来的形态归一（兼容资产页旧口径 { index_no }） */
export function normalizeShotFocus(raw: unknown): ShotFocus | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const shotId = String(r.shotId ?? r.shot_id ?? "").trim();
  const episodeId = String(r.episodeId ?? r.episode_id ?? "").trim();
  const indexNo = Number(r.indexNo ?? r.index_no ?? 0);
  if (!shotId && !(indexNo > 0)) return null;
  return {
    ...(episodeId ? { episodeId } : {}),
    ...(shotId ? { shotId } : {}),
    ...(indexNo > 0 ? { indexNo } : {}),
  };
}

export function rememberShotFocus(target: ShotFocus) {
  pending = { ...target, at: Date.now() };
}

/** 立即派发一次定位请求（分镜页已挂载时马上生效；未挂载/未加载完时由挂起机制兜底） */
export function focusShot(target: ShotFocus) {
  rememberShotFocus(target);
  window.dispatchEvent(new CustomEvent("f2-focus-shot", { detail: target }));
}

/** 取当前挂起的定位目标；不属于指定集或已过期则返回 null */
export function pendingShotFocus(episodeId?: string, now: number = Date.now()): ShotFocus | null {
  if (!pending) return null;
  if (now - pending.at > TTL_MS) {
    pending = null;
    return null;
  }
  if (pending.episodeId && episodeId && pending.episodeId !== episodeId) return null;
  const { at: _at, ...rest } = pending;
  return rest;
}

export function clearShotFocus() {
  pending = null;
}
