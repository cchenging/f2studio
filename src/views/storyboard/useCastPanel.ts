/**
 * 定妆抽屉（P7-3 / T2-1：**按角色聚合**）：同一角色在本集多镜出现时只出现一次。
 *
 * 2026-12-22 P3 拆分：骨架（加载/展开/开关）在 castPanelCore，角色动作在 castPanelActions，
 * 本文件只做装配（返回形状不变）。
 */
import type { UseCastPanelDeps } from "./useCastPanelTypes";
import { useCastPanelActions } from "./castPanelActions";
import { useCastPanelCore } from "./castPanelCore";

export function useCastPanel(deps: UseCastPanelDeps) {
  const core = useCastPanelCore(deps);
  const actions = useCastPanelActions(deps, core);

  return {
    ...core,
    ...actions,
  };
}
