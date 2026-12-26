/**
 * 分镜制作页 · 动作层（P3 拆分：只做代码移动）
 *
 * 出图 / 生视频 / 配音 / 重试 / 取消 等提交动作，逻辑原样搬运。
 * 2026-12-22：按单镜 / 批量 / 资产与任务拆到 shotOneActions / batchActions / assetActions，本文件只做装配。
 */
import type { ShootData } from "./useShootData";
import { useAssetActions } from "./assetActions";
import { useBatchActions } from "./batchActions";
import { useShotOneActions } from "./shotOneActions";

export function useShootActions(s: ShootData) {
  const one = useShotOneActions(s);
  const batch = useBatchActions(s, one);
  const assets = useAssetActions(s);

  return {
    adoptAsset: assets.adoptAsset,
    cancelTask: assets.cancelTask,
    genAllImages: batch.genAllImages,
    genAllVideos: batch.genAllVideos,
    genAllVoices: batch.genAllVoices,
    openAssets: assets.openAssets,
    probeVoice: one.probeVoice,
    reloadAssets: assets.reloadAssets,
    retryTask: assets.retryTask,
    submitImage: one.submitImage,
    submitVideo: one.submitVideo,
    submitVoice: one.submitVoice,
  };
}

export type ShootActions = ReturnType<typeof useShootActions>;
