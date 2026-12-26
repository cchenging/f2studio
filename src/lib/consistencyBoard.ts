// NF-02 镜头一致性看板 · 前端纯函数（与 src-tauri/src/consistency_board.rs 同口径）。
// 纯本地计算：不调外部模型、不新增依赖、不写业务表。

export type ConsistencyState = "ok" | "drift" | "info";

export interface ConsistencyDifference {
  code: string;
  label: string;
  severity: "drift" | "info" | string;
  evidence: string;
  shot_id: string;
  index_no: number;
}

export interface ConsistencyRow {
  shot_id: string;
  index_no: number;
  duration_sec: number;
  image_path: string;
  draft: boolean;
  state: ConsistencyState | string;
  differences: ConsistencyDifference[];
  can_compose: boolean;
  thumb?: string;
}

export interface ConsistencyThumb {
  shot_id: string;
  thumb: string;
  image_path: string;
}

export interface ConsistencyBoard {
  format: string;
  version: number;
  character_id: string;
  character_name: string;
  project_id: string;
  anchor_ready: boolean;
  has_reference: boolean;
  anchor_text: string;
  reference_path: string;
  style_clash: boolean;
  rows: ConsistencyRow[];
  total: number;
  drift_count: number;
  ok_count: number;
  flagged_count: number;
  drift_items: ConsistencyDifference[];
  thumbs: ConsistencyThumb[];
  thumbnail_root: string;
  note: string;
}

export interface ConsistencyCharacter {
  character_id: string;
  name: string;
  shot_count: number;
  has_reference: boolean;
  anchor_ready: boolean;
}

/** 差异码 -> 人读标签（兜底用后端 label）。 */
export const DIFF_LABEL: Record<string, string> = {
  no_reference: "无参考锚点",
  no_image: "缺出图",
  image_draft: "图为草案",
  not_composable: "不可进合成",
  anchor_rewritten: "角色锚点被改写",
  anchor_not_verbatim: "锚点未原样出现",
  style_clash: "画风冲突",
  same_as_reference: "与参考同源",
  prompt_outlier: "与同角色其他镜差异大",
};

/** 看板汇总计数（drift / ok / info 三态；与后端 rows 统计一致）。 */
export function boardCounts(rows: ConsistencyRow[]): { total: number; drift: number; ok: number; info: number } {
  let drift = 0;
  let ok = 0;
  let info = 0;
  for (const r of rows) {
    if (r.state === "drift") drift += 1;
    else if (r.state === "ok") ok += 1;
    else info += 1;
  }
  return { total: rows.length, drift, ok, info };
}

/** 取一镜的差异标签列表（只留 drift+info，按 severity 排序：drift 在前）。 */
export function differenceTags(row: ConsistencyRow): string[] {
  const items = [...(row.differences ?? [])].sort((a, b) => {
    const rank = (s: string) => (s === "drift" ? 0 : 1);
    return rank(a.severity) - rank(b.severity);
  });
  return items.map((d) => DIFF_LABEL[d.code] ?? d.label ?? d.code);
}

/** 一镜是否需要在看板上高亮（有 drift 差异）。 */
export function isHighlighted(row: ConsistencyRow): boolean {
  return row.state === "drift";
}

/** 看板卡片的一行摘要：例如「共 6 镜 · 2 镜需复核 · 4 镜一致」。 */
export function boardSummary(board: ConsistencyBoard): string {
  const c = boardCounts(board.rows);
  return `共 ${c.total} 镜 · ${c.drift} 镜需复核 · ${c.ok} 镜一致`;
}

/** 该镜是否可一键重出（有镜 id 且不是已完成状态即可）。 */
export function canRegenerate(row: ConsistencyRow): boolean {
  return !!row.shot_id;
}

/** 按差异严重度排序差异项（drift 优先）。 */
export function sortDifferences(items: ConsistencyDifference[]): ConsistencyDifference[] {
  const rank = (s: string) => (s === "drift" ? 0 : 1);
  return [...items].sort((a, b) => rank(a.severity) - rank(b.severity));
}
