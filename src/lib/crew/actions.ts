/** 剧组动作表：类型在 actions/types，公共小工具在 actions/helpers，动作按域分片后在此合并（顺序与原先一致）。 */
export { stationOf } from "./roles";
export type { Risk, NeedKey, ArgSpec, CrewCtx, ActionResult, ActionArgs, CrewAction } from "./actions/types";
export { ACTIONS_STATUS } from "./actions/status";
export { ACTIONS_TASK } from "./actions/task";
export { ACTIONS_SHOT } from "./actions/shot";
export { ACTIONS_LEDGER } from "./actions/ledger";
export { ACTIONS_EPISODE } from "./actions/episode";

import { ACTIONS_STATUS } from "./actions/status";
import { ACTIONS_TASK } from "./actions/task";
import { ACTIONS_SHOT } from "./actions/shot";
import { ACTIONS_LEDGER } from "./actions/ledger";
import { ACTIONS_EPISODE } from "./actions/episode";
import type { CrewAction } from "./actions/types";

export const ACTIONS: Record<string, CrewAction> = {
  ...ACTIONS_STATUS,
  ...ACTIONS_TASK,
  ...ACTIONS_SHOT,
  ...ACTIONS_LEDGER,
  ...ACTIONS_EPISODE,
};
