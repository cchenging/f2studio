/**
 * 剧集管理抽屉 · 装配层：state + data + actions 合成一份视图模型。
 */
import type { Episode } from "../../../lib/api";
import { EP_MGR_ASSET } from "../../../lib/writing/shared";
import { useEpMgrState } from "./useEpMgrState";
import { useEpMgrData } from "./useEpMgrData";
import { useEpMgrActions } from "./useEpMgrActions";

export function useEpMgrPage({
  open,
  projectId,
  episodes,
  onClose,
  onOpenEpisode,
  onReload,
}: {
  open: boolean;
  projectId: string;
  episodes: Episode[];
  onClose: () => void;
  onOpenEpisode: (id: string) => void;
  onReload: (pid?: string) => Promise<void>;
}) {
  const state = useEpMgrState();
  const { tab } = state;
  const data = useEpMgrData({ open, tab, projectId, episodes, state });
  const actions = useEpMgrActions({
    tab,
    projectId,
    rows: data.rows,
    state,
    onClose,
    onOpenEpisode,
    onReload,
  });
  const assetMeta = tab === "episodes" ? null : EP_MGR_ASSET[tab];

  return { state, data, actions, assetMeta };
}

export type EpMgrPage = ReturnType<typeof useEpMgrPage>;