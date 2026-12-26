// NF-05 角色 / 道具「已用 / 未用」标记 · 前端纯函数
// （与 src-tauri/src/asset_usage.rs 同口径：扫 shot.character_ids / prop_ids，纯本地统计）
// 不调外部模型、不新增依赖、不写业务表。

export type AssetUsageKind = "character" | "prop";

export interface AssetUsageItem {
  asset_id: string;
  name: string;
  used: boolean;
  episodes: number;
  shots: number;
  shot_ids: string[];
  episode_ids: string[];
}

export interface AssetUsageGroup {
  kind: AssetUsageKind;
  items: AssetUsageItem[];
  used: AssetUsageItem[];
  unused: AssetUsageItem[];
  total: number;
  used_count: number;
  unused_count: number;
  note?: string;
}

export interface AssetUsageOverview {
  ok: boolean;
  project_id: string;
  characters: AssetUsageGroup;
  props: AssetUsageGroup;
  note?: string;
}

export const USAGE_KIND_LABEL: Record<AssetUsageKind, string> = {
  character: "角色",
  prop: "道具",
};

/** 引用计数文案：「3 镜 · 2 集」；未用明确写「未用」。 */
export function usageSummary(it: AssetUsageItem): string {
  if (!it.used || it.shots <= 0) return "未用";
  return `${it.shots} 镜 · ${it.episodes} 集`;
}

/** 一类的分组计数：`{used, unused, total}`；入参可为空。 */
export function usageCounts(g: AssetUsageGroup | null | undefined): { used: number; unused: number; total: number } {
  if (!g) return { used: 0, unused: 0, total: 0 };
  const used = g.used_count ?? g.used?.length ?? 0;
  const unused = g.unused_count ?? g.unused?.length ?? 0;
  return { used, unused, total: g.total ?? used + unused };
}

/** 一类台账的分组视图：已用（按镜数降序）/ 未用（按名称升序）。 */
export function splitByUsage(items: AssetUsageItem[]): { used: AssetUsageItem[]; unused: AssetUsageItem[] } {
  const used: AssetUsageItem[] = [];
  const unused: AssetUsageItem[] = [];
  for (const it of items ?? []) {
    if (it.used && it.shots > 0) used.push(it);
    else unused.push(it);
  }
  used.sort((a, b) => b.shots - a.shots || a.name.localeCompare(b.name));
  unused.sort((a, b) => a.name.localeCompare(b.name));
  return { used, unused };
}

/** 摘要文案：角色 8 已用 / 3 未用；道具 8 已用 / 1 未用。 */
export function overviewSummary(o: AssetUsageOverview | null | undefined): string {
  if (!o) return "";
  const c = usageCounts(o.characters);
  const p = usageCounts(o.props);
  return `角色 ${c.used} 已用 / ${c.unused} 未用；道具 ${p.used} 已用 / ${p.unused} 未用`;
}

/** 未用项总数（两类合计）。 */
export function unusedTotal(o: AssetUsageOverview | null | undefined): number {
  if (!o) return 0;
  return usageCounts(o.characters).unused + usageCounts(o.props).unused;
}
