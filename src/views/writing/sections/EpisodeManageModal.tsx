/**
 * 剧集管理抽屉：剧集管理 / 角色 / 道具 / 场景四 tab。
 *
 * 从 src/views/WritingView.tsx 外提（P3 拆分，只搬不改）。
 *
 * 页面逻辑已拆到 `src/views/writing/epmgr/` 下（state / data / actions / page + sections），本文件只做装配。
 */
import type { Episode } from "../../../lib/api";
import { Modal } from "../../../components/ui";
import { useEpMgrPage } from "../epmgr/useEpMgrPage";
import { EpMgrTabs } from "../epmgr/sections/EpMgrTabs";
import { EpMgrEpisodeTable } from "../epmgr/sections/EpMgrEpisodeTable";
import { EpMgrAssetGrid } from "../epmgr/sections/EpMgrAssetGrid";

export function EpisodeManageModal({
  open,
  onClose,
  projectId,
  episodes,
  episodeId,
  onOpenEpisode,
  onReload,
}: {
  open: boolean;
  onClose: () => void;
  projectId: string;
  episodes: Episode[];
  episodeId: string;
  onOpenEpisode: (id: string) => void;
  /** 必须带上 projectId：store.reloadEpisodes 无参时会清空剧集表（设计如此），漏传会把整页集表打空 */
  onReload: (pid?: string) => Promise<void>;
}) {
  const page = useEpMgrPage({ open, projectId, episodes, onClose, onOpenEpisode, onReload });
  const { state, data, actions, assetMeta } = page;

  return (
    <Modal open={open} size="xl" title="剧集管理" onClose={onClose}>
      <div className="space-y-3">
        <p className="text-micro leading-5 text-ink-500">单集增删与切换在这里；需要按规划批量建集：去「项目设定 → 分集规划」。</p>
        <EpMgrTabs
          tab={state.tab}
          busy={state.busy}
          projectId={projectId}
          assetNoun={assetMeta?.noun}
          onTab={state.setTab}
          onAdd={() => void actions.addEpisode()}
          onGotoAssets={actions.gotoAssets}
        />

        {state.err ? (
          <div className="rounded-md bg-ink-900/70 px-3 py-2 text-micro leading-5 text-ink-100">{state.err}</div>
        ) : null}
        {state.msg ? (
          <div className="rounded-md bg-ink-850/60 px-3 py-2 text-micro leading-5 text-ink-300">{state.msg}</div>
        ) : null}

        {state.tab === "episodes" ? (
          <EpMgrEpisodeTable
            projectId={projectId}
            rows={data.rows}
            episodeId={episodeId}
            busy={state.busy}
            onOpen={actions.openEpisode}
            onRemove={(ep) => void actions.removeEpisode(ep)}
          />
        ) : (
          <EpMgrAssetGrid
            noun={assetMeta?.noun}
            assets={state.assets}
            loading={state.assetsLoading}
            onGotoAssets={actions.gotoAssets}
          />
        )}
      </div>
    </Modal>
  );
}

/* ============================================================
 * 根组件：双 tab 工作台
 * ============================================================ */

/** 剧本 tab 里每定稿一集就亮一次「下一步：角色与场景」；解锁或关闭后收起 */