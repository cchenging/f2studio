import { api } from "../../lib/api";
import { contentHash } from "../../lib/hash";
import { planShotRebuild } from "../../lib/shotRebuild";
import { llmShotsToRows, splitScriptToShots } from "../../lib/shots";
import { confirmAction, notify, toast } from "../../components/ui";
import type { UseShotAssetsDeps } from "./useShotAssetsTypes";
import type { Shot, ShotAsset } from "../../lib/api";

/** panel 段：从 useShotAssets 拆出，逻辑原样搬运 */
export function useShotAssetsPanel(deps: UseShotAssetsDeps) {
  const {
    shots,
    load,
    setAssetsPanel,
    setImgErr
  } = deps;

async function openAssetsPanel() {
  try {
    const groups: { shot: Shot; rows: ShotAsset[] }[] = [];
    for (const s of shots) {
      const rows = await api.shotAssetsList(String(s.id));
      if (rows.length > 0) groups.push({ shot: s, rows });
    }
    setAssetsPanel(groups);
  } catch (e) {
    setImgErr(`读取候选产物失败：${String(e)}`);
  }
}

/** 采用某个候选：更新 shot.image_path 与 adopted_from_task_id */
async function adoptAsset(shotId: string, assetId: string) {
  try {
    await api.shotAssetAdopt(assetId);
    setImgErr("");
    await load();
    // 面板里同步刷新这一镜的候选
    const rows = await api.shotAssetsList(shotId);
    setAssetsPanel((prev: any) => prev?.map((g: any) => (String(g.shot.id) === shotId ? { ...g, rows } : g)) ?? null);
  } catch (e) {
    setImgErr(`采用失败：${String(e)}`);
  }
}

  return { openAssetsPanel, adoptAsset };
}
