/**
 * 危险确认的「先勾选再确认」守卫（回收站永久删除等）。
 *
 * 口径：只有明确要求勾选的确认才锁主按钮；普通确认保持原行为，不增加额外点击。
 * 判定拆成纯函数，避免埋在 React 组件里，便于增量单测。
 */

export interface CheckGuardOptions {
  /** 非空时显示 checkbox，未勾选前主按钮不可用；文案即勾选框标签 */
  requireCheck?: string;
}

export function needsCheck(opts: CheckGuardOptions | null | undefined): boolean {
  return typeof opts?.requireCheck === "string" && opts.requireCheck.trim().length > 0;
}

/** 未要求勾选 → 恒可确认；要求勾选 → 必须勾选后才可确认 */
export function canConfirm(opts: CheckGuardOptions | null | undefined, checked: boolean): boolean {
  return needsCheck(opts) ? checked : true;
}

/** 每次弹出新对话框都要重置勾选态，不能把上一次的勾选带进下一次删除 */
export function initialChecked(): boolean {
  return false;
}
