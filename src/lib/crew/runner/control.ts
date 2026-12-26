import type { RunnerDeps } from "./types";
import { rstate } from "./state";
import { fire } from "./exec";

export async function stopAll(deps: RunnerDeps) {
  rstate.aborted = true;
  await fire(deps, "run.stop");
}

/** 统一动作入口：停止走 stopAll（置停止位 + 停后端），其余走 fire —— 界面上点哪个都同一个闸门 */
export function act(deps: RunnerDeps, actionId: string) {
  return actionId === "run.stop" ? stopAll(deps) : fire(deps, actionId);
}

/** 撤销入口：实现在 ./undo（只认 actions.undoable 的可逆动作） */
