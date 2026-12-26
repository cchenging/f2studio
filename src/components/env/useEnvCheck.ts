import { useSyncExternalStore } from "react";
import { getEnvCheckState, subscribeEnvCheck, type EnvCheckState } from "../../lib/envcheckRuntime";

/** 订阅共享的环境体检状态（启动时后台体检一次，设置页可重新体检） */
export function useEnvCheck(): EnvCheckState {
  return useSyncExternalStore(subscribeEnvCheck, getEnvCheckState, getEnvCheckState);
}
