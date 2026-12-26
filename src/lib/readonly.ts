/**
 * G-07 并发写保护（前端侧）：主进程抢不到 project.db 独占锁时会以只读模式打开，
 * 这里同步该状态，前端可提前禁用编辑并给出常驻提示，避免"填了半天没保存"。
 *
 * 真正的强制力在后端（SQLITE_OPEN_READ_ONLY + db_upsert/db_delete 拦截），
 * 本模块只是体验层，不单独作为安全边界。
 */
export const READ_ONLY_MSG =
  "当前窗口为只读模式：同一工程已被另一窗口占用，编辑不会保存。请关闭另一窗口后重新打开本窗口。";

let readOnly = false;
let hint = "";

export function setReadOnlyMode(flag: boolean, serverHint = "") {
  readOnly = Boolean(flag);
  hint = serverHint || (readOnly ? READ_ONLY_MSG : "");
  return readOnly;
}

export function isReadOnlyMode(): boolean {
  return readOnly;
}

export function readOnlyHint(): string {
  return hint || READ_ONLY_MSG;
}

export function assertWritable(): void {
  if (readOnly) throw new Error(readOnlyHint());
}
