/**
 * 剧集选择决策（纯函数，供 store 与单测共用）。
 *
 * 历史 bug：reloadEpisodes 在「localStorage 记住的 episodeId 仍然有效」时提前 return，
 * 没有把该 id 写回 episodeId state → 启动后顶栏显示「第1集」，页面却显示「未选剧集」，
 * 必须手动重选一次才有内容。
 *
 * 这里把「最终该选哪一集」收敛成一个函数，保证三条分支都会返回一个确定值：
 * - 记忆值仍有效 → 用记忆值（必须写回 state）
 * - 记忆值失效 / 没有记忆 → 用第一个有效集
 * - 一集都没有 → 空串
 */
export interface EpisodePick {
  /** 最终要选中的剧集 id（空串表示没有集） */
  id: string;
  /** 记忆值是否命中 */
  rememberedValid: boolean;
  /** 是否属于「记忆值失效需要提示」的情况 */
  lost: boolean;
}

export function pickEpisodeId(remembered: string, ids: string[]): EpisodePick {
  const ids2 = ids.filter((x) => !!x);
  const rememberedValid = !!remembered && ids2.includes(remembered);
  if (rememberedValid) {
    return { id: remembered, rememberedValid: true, lost: false };
  }
  const id = ids2[0] ?? "";
  return { id, rememberedValid: false, lost: !!remembered && ids2.length >= 0 };
}