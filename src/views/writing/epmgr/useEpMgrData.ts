/**
 * 剧集管理抽屉 · 数据层：剧集排序与资产行拉取（切 tab 才拉，打开抽屉重拉）。
 */
import { useEffect, useMemo } from "react";
import { api, type Episode } from "../../../lib/api";
import { EP_MGR_ASSET, type EpMgrTab, type MgrAssetRow } from "../../../lib/writing/shared";
import type { EpMgrState } from "./useEpMgrState";

export function useEpMgrData({
  open,
  tab,
  projectId,
  episodes,
  state,
}: {
  open: boolean;
  tab: EpMgrTab;
  projectId: string;
  episodes: Episode[];
  state: EpMgrState;
}) {
  const { setAssets, setAssetsLoading, setMsg, setErr } = state;

  /** 剧集按集号升序：aid 剧集列表也是 01/02/03 顺排 */
  const rows = useMemo(
    () => episodes.slice().sort((a, b) => Number(a.index_no) - Number(b.index_no)),
    [episodes],
  );

  /** 切到资产 tab 才拉那一张表的行；每次打开抽屉都重拉，避免看到旧资产 */
  useEffect(() => {
    if (!open || tab === "episodes" || !projectId) {
      setAssets([]);
      return;
    }
    let alive = true;
    setAssetsLoading(true);
    api
      .assetList<MgrAssetRow>(EP_MGR_ASSET[tab].table, projectId)
      .then((list) => {
        if (alive) setAssets(list);
      })
      .catch((e) => {
        if (alive) setErr(`拉取${EP_MGR_ASSET[tab].noun}失败：${String(e)}`);
      })
      .finally(() => {
        if (alive) setAssetsLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [open, tab, projectId, setAssets, setAssetsLoading, setErr]);

  /** 打开抽屉时清掉上一次的提示，别把旧结果当成新操作的回执 */
  useEffect(() => {
    if (open) {
      setMsg("");
      setErr("");
    }
  }, [open, setMsg, setErr]);

  return { rows };
}