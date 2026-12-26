/**
 * 合成页数据层：镜头表 / BGM 素材 / 脏标记快照 / 引擎生产快照，全部只读拉取。
 */
import { useCallback, useEffect } from "react";
import type { Dispatch, SetStateAction } from "react";
import { api, type ComposeResult, type EpisodeProductionPlan, type EpisodeStalenessReport, type Shot } from "../../lib/api";
import { useApp } from "../../store";
import { useJobRefresh } from "../../lib/useJobRefresh";
import { numOr } from "./shared";
import type { BgmAsset } from "./useComposeState";

type AppEpisode = ReturnType<typeof useApp>["episode"];

export interface ComposeDataParams {
  episode: AppEpisode;
  shots: Shot[];
  result: ComposeResult | null;
  setShots: Dispatch<SetStateAction<Shot[]>>;
  setBgmAssets: Dispatch<SetStateAction<BgmAsset[]>>;
  setHealth: Dispatch<SetStateAction<EpisodeStalenessReport | null>>;
  setPlan: Dispatch<SetStateAction<EpisodeProductionPlan | null>>;
}

export function useComposeData({
  episode,
  shots,
  result,
  setShots,
  setBgmAssets,
  setHealth,
  setPlan,
}: ComposeDataParams) {
  const load = useCallback(async () => {
    if (!episode) {
      setShots([]);
      return;
    }
    const rows = await api.list<Shot>("shot", "episode_id", episode.id);
    rows.sort((a, b) => numOr(a.index_no) - numOr(b.index_no));
    setShots(rows);
  }, [episode?.id]);

  useEffect(() => {
    void load();
  }, [load]);

  // 任务落库（合成 / 配音 / 出图）后重取本页快照，不用手动刷新
  useJobRefresh(load);

  /** T4-1 脏标记：合成链的三跳（静帧 → 视频 → 成片）版本关系；合成完成 / 素材刷新后重算 */
  useEffect(() => {
    if (!episode) {
      setHealth(null);
      return;
    }
    let alive = true;
    void api
      .episodeStalenessReport(String(episode.id))
      .then((r) => {
        if (alive) setHealth(r);
      })
      .catch(() => {
        if (alive) setHealth(null);
      });
    return () => {
      alive = false;
    };
  }, [episode?.id, shots.length, result?.path]);

  /** 统一视图：拉取引擎快照，合成完成 / 素材刷新后重算，与分镜生产向导同源 */
  useEffect(() => {
    if (!episode) {
      setPlan(null);
      return;
    }
    let alive = true;
    void api
      .episodeProductionPlan(String(episode.id))
      .then((r) => {
        if (alive) setPlan(r);
      })
      .catch(() => {
        if (alive) setPlan(null);
      });
    return () => {
      alive = false;
    };
  }, [episode?.id, shots.length, result?.path]);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const rows = (await api.mediaList("bgm")) as never;
        if (alive) setBgmAssets(rows);
      } catch {
        if (alive) setBgmAssets([]);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  return { load };
}