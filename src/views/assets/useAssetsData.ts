/** 美术组数据加载：资产 / 角色 / 配乐列表、候选图、跨集引用（从 AssetsView 抽出，逻辑零改动）。 */
import { useCallback, useEffect } from "react";
import { api, type Episode, type Shot } from "../../lib/api";
import { useJobRefresh } from "../../lib/useJobRefresh";
import { settingOf, type AssetRow, type CharRow } from "./shared";
import type { AssetsState } from "./useAssetsState";

export function useAssetsData(s: AssetsState) {
  const { projectId, episodes, kind, setLocRows, setPropRows, setCharRows, setBgmRows, setLoading, setErr, selectedId, setSelectedId, setDraft, setPhotos, setUsage, tick, setTick, rows, selected, fail } = s;

  /** 任务落库后把 tick 推一格，列表与候选图一起重取 */
  const bumpTick = useCallback(() => setTick((n) => n + 1), [setTick]);
  useJobRefresh(bumpTick);
  useEffect(() => {
    if (!projectId) {
      setLocRows([]);
      setPropRows([]);
      setCharRows([]);
      return;
    }
    let alive = true;
    setLoading(true);
    (async () => {
      try {
        const [a, b, c, d] = await Promise.all([
          api.assetList<AssetRow>("location", projectId),
          api.assetList<AssetRow>("prop", projectId),
          api.assetList<CharRow>("character", projectId),
          api.mediaList("bgm").catch(() => []),
        ]);
        if (!alive) return;
        setLocRows(a);
        setPropRows(b);
        setCharRows(c);
        setBgmRows(
          (d ?? []).map((m) => ({ id: String(m.id), name: m.name, path: m.path, note: m.note })),
        );
        setErr("");
      } catch (e) {
        if (alive) fail(e);
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [projectId, tick]);

  /** 选中行不在列表里（被删 / 刚切 tab）→ 自动落到第一条 */
  useEffect(() => {
    if (!rows.length) {
      if (selectedId) setSelectedId("");
      return;
    }
    if (!rows.some((r) => r.id === selectedId)) setSelectedId(rows[0].id);
  }, [rows, selectedId]);

  /** 中部草稿跟随选中条目（只在切换条目时重置，保存后不覆盖正在编辑的草稿） */
  useEffect(() => {
    if (!selected) return;
    setDraft({
      name: selected.name ?? "",
      appearance: selected.appearance ?? "",
      extra: settingOf(selected, kind),
      sheet_prompt: selected.sheet_prompt ?? "",
    });
  }, [selected?.id, kind]); // eslint-disable-line react-hooks/exhaustive-deps

  /** 候选图：asset_photos，adopted 在前 */
  useEffect(() => {
    if (!selected) {
      setPhotos([]);
      return;
    }
    let alive = true;
    (async () => {
      try {
        // 先补默认：已有图但没采用时自动挑一张，进来就是「已选好」，看着不对再换
        let filled = 0;
        try {
          filled = (await api.assetPhotoEnsureAdopted(kind, selected.id)).adopted;
        } catch {
          filled = 0; // 补位失败不影响看图
        }
        const list = await api.assetPhotos(kind, selected.id);
        if (alive) setPhotos(list);
        if (alive && filled > 0) setTick((n) => n + 1);
      } catch {
        if (alive) setPhotos([]);
      }
    })();
    return () => {
      alive = false;
    };
  }, [kind, selected?.id, tick]); // eslint-disable-line react-hooks/exhaustive-deps

  /** 跨集复用：场景按 shot.scene_id 反查各集引用；道具没有结构化引用，走 updated_at 兜底 */
  useEffect(() => {
    if (!selected || kind !== "location" || !episodes.length) {
      setUsage(null);
      return;
    }
    let alive = true;
    (async () => {
      const out: { ep: Episode; shots: number[] }[] = [];
      try {
        for (const ep of episodes) {
          const shots = await api.list<Shot>("shot", "episode_id", ep.id);
          const hit = shots
            .filter((s) => !s.deleted_at && String(s.scene_id ?? "") === String(selected.id))
            .map((s) => s.index_no)
            .sort((a, b) => a - b);
          if (hit.length) out.push({ ep, shots: hit });
        }
      } catch {
        /* 反查失败就当没有引用，显示更新时间兜底 */
      }
      if (alive) setUsage(out);
    })();
    return () => {
      alive = false;
    };
  }, [kind, selected?.id, episodes]); // eslint-disable-line react-hooks/exhaustive-deps
}
