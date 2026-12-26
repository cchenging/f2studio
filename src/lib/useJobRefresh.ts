/**
 * 页面级刷新钩子：订阅任务事件，任务一落库就重取本页数据。
 *
 * 用法：在已持有 load() 的页面 / 数据 hook 里调用一次 `useJobRefresh(load)`。
 * refresh 必须是稳定引用（useCallback），否则会反复重订阅。
 */
import { useEffect } from "react";
import { onJobEvent } from "./jobEvents";

export function useJobRefresh(refresh: () => void | Promise<void>) {
  useEffect(() => onJobEvent(() => void refresh()), [refresh]);
}