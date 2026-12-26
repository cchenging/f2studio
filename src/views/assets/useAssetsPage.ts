/** 美术组页面装配：状态 → 数据加载 → 派生 → 动作（原 AssetsView 内联逻辑，逻辑零改动）。 */
import { useAssetsState } from "./useAssetsState";
import { useAssetsData } from "./useAssetsData";
import { useAssetsDerived } from "./useAssetsDerived";
import { useAssetsActions } from "./useAssetsActions";

export function useAssetsPage() {
  const state = useAssetsState();
  useAssetsData(state);
  const derived = useAssetsDerived(state);
  const actions = useAssetsActions(state, derived);
  return { ...state, ...derived, ...actions };
}

export type AssetsPage = ReturnType<typeof useAssetsPage>;
