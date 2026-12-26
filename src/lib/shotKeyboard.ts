/**
 * 分镜页镜头快捷键（G-13）：纯逻辑，不碰 DOM 读写与 IO，方便单测。
 *
 * 键位：
 * - J / K：下一镜 / 上一镜（按当前视图镜头顺序移动，到边界停住不绕回）
 * - 1–4：采用当前选中镜的第 N 张画面候选（按「产物候选」列表顺序，最新在前）
 * - Space：预览当前镜（有视频播视频，否则看静帧大图）
 * - D：把当前采用画面标为草案 / 取消草案（合成时跳过草案；无画面不可标）
 * - ?：打开快捷键帮助
 *
 * 避让：输入框 / 文本域 / 下拉框 / contenteditable、输入法组合中、带 Ctrl/⌘/Alt 的组合键、
 * 以及任何浮层（Modal / Lightbox / CommandPalette）打开时一律不触发。
 */

export interface KeyLike {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  repeat?: boolean;
  isComposing?: boolean;
  target?: unknown;
}

export type ShotShortcut =
  | { type: "next" }
  | { type: "prev" }
  | { type: "preview" }
  | { type: "draft" }
  | { type: "help" }
  | { type: "adopt"; index: number };

/** 输入型目标：这些元素里按键属于「打字」，绝不触发镜头快捷键 */
export function isTypingTarget(target: unknown): boolean {
  if (!target || typeof target !== "object") return false;
  const el = target as {
    tagName?: unknown;
    isContentEditable?: unknown;
    closest?: (sel: string) => unknown;
  };
  const tag = String(el.tagName ?? "").toUpperCase();
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (el.isContentEditable === true) return true;
  // 有的浏览器里内部文本节点的 target 是子元素，用 closest 兜底找可编辑祖先
  if (typeof el.closest === "function") {
    try {
      if (el.closest('[contenteditable]:not([contenteditable="false"])')) return true;
    } catch {
      /* 非 Element 时 closest 可能抛错，忽略即可 */
    }
  }
  return false;
}

/** 浮层级判断：任何 Modal / Lightbox / 命令面板打开时都不抢键 */
export function anyOverlayOpen(doc?: Pick<Document, "querySelector"> | null): boolean {
  if (!doc) return false;
  try {
    return !!doc.querySelector('[data-f2-overlay="1"], [role="dialog"][aria-modal="true"]');
  } catch {
    return false;
  }
}

/**
 * 把一次 keydown 解析成镜头动作；返回 null 表示不归镜头快捷键管（放行给浏览器/上层）。
 *
 * 注意：只有 J/K 允许「按住连发」，D / 1–4 / Space / ? 的 repeat 一律忽略，
 * 避免按住 D 把草案来回翻转、按住数字反复采用。
 */
export function resolveShotShortcut(
  e: KeyLike,
  opts: { overlayOpen?: boolean } = {},
): ShotShortcut | null {
  if (opts.overlayOpen) return null;
  if (e.isComposing) return null;
  if (e.ctrlKey || e.metaKey || e.altKey) return null;
  if (isTypingTarget(e.target)) return null;

  const key = String(e.key ?? "");
  const lower = key.toLowerCase();
  let action: ShotShortcut | null = null;
  if (lower === "j") action = { type: "next" };
  else if (lower === "k") action = { type: "prev" };
  else if (key === " " || key === "Spacebar") action = { type: "preview" };
  else if (lower === "d") action = { type: "draft" };
  else if (key === "?" || (key === "/" && e.shiftKey === true)) action = { type: "help" };
  else if (key >= "1" && key <= "4" && key.length === 1) action = { type: "adopt", index: Number(key) };

  if (!action) return null;
  if (e.repeat && action.type !== "next" && action.type !== "prev") return null;
  return action;
}

/** 在镜头顺序里移动：无选中时向下从第一镜开始、向上从最后一镜开始；到边界停在原地 */
export function nextShotId(
  shots: readonly { id?: unknown }[],
  selId: string,
  dir: 1 | -1,
): string {
  if (!shots.length) return "";
  const at = shots.findIndex((s) => String(s.id ?? "") === selId);
  if (at < 0) return String(shots[dir > 0 ? 0 : shots.length - 1].id ?? "");
  const target = Math.min(shots.length - 1, Math.max(0, at + dir));
  return String(shots[target].id ?? "");
}

export type DraftToggle = { ok: true; next: 0 | 1 } | { ok: false; reason: "no_image" };

/** D 键标草案：只有已有采用画面才允许；返回下一状态（1 = 草案，0 = 正式） */
export function toggleDraft(shot: { image_path?: unknown; image_draft?: unknown }): DraftToggle {
  if (!String(shot.image_path ?? "").trim()) return { ok: false, reason: "no_image" };
  return { ok: true, next: Number(shot.image_draft ?? 0) === 1 ? 0 : 1 };
}

/** 画面候选：只看未删除且 kind 为空或 image 的候选，保持后端顺序（最新在前） */
export function imageCandidates<T extends { kind?: unknown; deleted_at?: unknown }>(rows: readonly T[]): T[] {
  return rows.filter((r) => {
    if (String(r.deleted_at ?? "").trim()) return false;
    const kind = String(r.kind ?? "").trim().toLowerCase();
    return kind === "" || kind === "image";
  });
}

export interface ShortcutHint {
  keys: string;
  label: string;
  hint?: string;
}

/** 帮助面板内容（单一事实来源，界面与测试共用） */
export const SHOT_SHORTCUT_ROWS: ShortcutHint[] = [
  { keys: "J", label: "下一镜", hint: "按当前视图顺序往下选；到最后一镜停住" },
  { keys: "K", label: "上一镜", hint: "与 J 相反，往上选；到第一镜停住" },
  {
    keys: "1 – 4",
    label: "采用候选",
    hint: "采用当前选中镜的第 1–4 张画面候选（顺序 = 产物候选列表，最新在前）",
  },
  {
    keys: "Space",
    label: "预览当前镜",
    hint: "有视频播视频；没有视频看静帧大图，灯箱里可用 ← → 翻看相邻镜头",
  },
  {
    keys: "D",
    label: "标 / 取消草案",
    hint: "把当前采用画面标为草案（合成时跳过，不进成片）；再按一次取消。没有画面不能标",
  },
  { keys: "?", label: "快捷键帮助", hint: "再按 Esc 或点遮罩关闭" },
];

export const GLOBAL_SHORTCUT_ROWS: ShortcutHint[] = [
  { keys: "Ctrl / ⌘ + K", label: "命令面板", hint: "跳工作区 / 项目 / 剧集，或搜索角色、台词、镜号" },
  { keys: "Esc", label: "关闭浮层", hint: "关闭弹窗 / 灯箱 / 抽屉；弹窗打开时镜头快捷键自动让位" },
];
