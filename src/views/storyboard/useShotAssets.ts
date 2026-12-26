/**
 * 拆本集镜预览 / 资产候选 / 按角色名回填 / 镜头上下移：从 StoryboardView 外提。
 *
 * 2026-12-22 P3 拆分：预览重建 / 候选面板 / 角色回填分到 shotAssetsSplit、shotAssetsPanel、
 * shotAssetsRebind，本文件只做装配（返回形状不变）。
 */
import type { UseShotAssetsDeps } from "./useShotAssetsTypes";
import { useShotAssetsPanel } from "./shotAssetsPanel";
import { useShotAssetsRebind } from "./shotAssetsRebind";
import { useShotAssetsSplit } from "./shotAssetsSplit";

export function useShotAssets(deps: UseShotAssetsDeps) {
  const split = useShotAssetsSplit(deps);
  const panel = useShotAssetsPanel(deps);
  const rebind = useShotAssetsRebind(deps);

  return {
    ...split,
    ...panel,
    ...rebind,
  };
}
