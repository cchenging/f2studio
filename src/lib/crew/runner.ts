/** 剧组动作执行器：串行链与停止位在 runner/state，动作目录在 runner/chips，对外入口在这里聚合。 */
export type { RunnerDeps } from "./runner/types";
export { NEED_TEXT, CHIPS, chipHint } from "./runner/chips";
export { isAborted, resetAbort } from "./runner/state";
export { fire } from "./runner/exec";
export { confirmMsg, retryMsg, skipMsg } from "./runner/msg";
export { handle } from "./runner/parse";
export { stopAll, act } from "./runner/control";
export { undoMsg } from "./undo";
