/**
 * NF-11 版本对比视图（PRD 7.4，最小可用版）：剧本 / 分镜任两个版本并排 diff，镜头级高亮增删改。
 * 纯本地比对、不调外部模型、不新增依赖；口径复用已有 `script_version`（每集脚本快照）。
 */

/** 分镜 diff 单行状态：同号同文 / 同号异文 / 只在旧版 / 只在新版 */
export type ShotDiffStatus = "same" | "changed" | "removed" | "added";

/** 行级 diff 一行：same 保留、added 新增、removed 删除 */
export type LineDiffStatus = "same" | "added" | "removed";

export interface ShotBrief {
  index: number;
  text: string;
  raw?: Record<string, unknown> | null;
}

export interface ShotDiffRow {
  status: ShotDiffStatus;
  a: ShotBrief | null;
  b: ShotBrief | null;
}

export interface LineDiffRow {
  op: LineDiffStatus;
  text: string;
  /** 是否配对镜像位（删一段 + 加一段在原地左右并排） */
  mirror?: boolean;
  /** 挂到的镜头号（剧本 diff 行级 -> 镜头级高亮用） */
  shot_index?: number | null;
}

export interface DiffStats {
  added: number;
  removed: number;
  same: number;
  changed?: number;
}

export interface VersionBrief {
  id: string;
  title?: string;
  kind?: string;
  source?: string;
  note?: string;
  created_at?: string;
  char_count?: number;
}

export interface ShotDiffResult {
  ok?: boolean;
  mode?: string;
  episode_id?: string;
  a?: VersionBrief;
  b?: VersionBrief;
  shots?: ShotDiffRow[];
  shot_diff?: { shots?: ShotDiffRow[]; stats?: DiffStats };
  script_diff?: { rows?: LineDiffRow[]; stats?: DiffStats };
}

export const SHOT_STATUS_LABEL: Record<string, string> = {
  same: "未变",
  changed: "改动",
  removed: "删除",
  added: "新增",
};

export const LINE_STATUS_LABEL: Record<string, string> = {
  same: "未变",
  added: "新增",
  removed: "删除",
};

/** 行级 diff 汇总一行文字：+3 −1（留空显示「无改动」） */
export function diffSummary(stats?: DiffStats | null): string {
  const add = Number(stats?.added ?? 0);
  const rem = Number(stats?.removed ?? 0);
  const chg = Number(stats?.changed ?? 0);
  if (!add && !rem && !chg) return "无改动";
  const parts: string[] = [];
  if (chg) parts.push(`改 ${chg} 镜`);
  if (add) parts.push(`+${add}`);
  if (rem) parts.push(`−${rem}`);
  return parts.join(" · ");
}

/** 镜头级 diff 汇总一行文字：新增 X / 删除 Y / 改动 Z / 未变 W */
export function shotSummary(stats?: DiffStats | null): string {
  const add = Number(stats?.added ?? 0);
  const rem = Number(stats?.removed ?? 0);
  const chg = Number(stats?.changed ?? 0);
  const same = Number(stats?.same ?? 0);
  if (!add && !rem && !chg && !same) return "（无镜头）";
  return `新增 ${add} · 删除 ${rem} · 改动 ${chg} · 未变 ${same}`;
}

/** 镜头 diff 的状态 → 语义色调 CSS 变量（供内联 style 使用） */
export function statusColor(status: string): string {
  switch (status) {
    case "added":
      return "var(--color-signal-ok)";
    case "removed":
      return "var(--color-signal-err)";
    case "changed":
      return "var(--color-signal-warn)";
    default:
      return "var(--color-ink-500)";
  }
}

/** 这一镜的改动落在正文哪一行（正文行级 diff 挂到镜头号的最大改动行） */
export function changedShotIndexes(shotDiff?: { shots?: ShotDiffRow[] } | null): number[] {
  const shots = shotDiff?.shots ?? [];
  const set = new Set<number>();
  for (const r of shots) {
    if (r.status === "same") continue;
    const idx = r.b?.index ?? r.a?.index ?? 0;
    if (idx > 0) set.add(idx);
  }
  return [...set].sort((a, b) => a - b);
}

/** 镜头级 diff 里按状态计数（没有 stats 时前端自己算） */
export function countStatus(status: ShotDiffStatus, rows: ShotDiffRow[]): number {
  return rows.filter((r) => r.status === status).length;
}

/** 摘要标题：A → B 两版后挂上统计 */
export function pairLabel(a?: VersionBrief | null, b?: VersionBrief | null): string {
  const na = String(a?.title ?? a?.id ?? "版本 A").trim();
  const nb = String(b?.title ?? b?.id ?? "版本 B").trim();
  return `${na} → ${nb}`;
}

/** 是否有任何可见改动（用于决定顶部是否提示「两版一致」） */
export function hasChanges(stats?: DiffStats | null): boolean {
  return Boolean(Number(stats?.added ?? 0) || Number(stats?.removed ?? 0) || Number(stats?.changed ?? 0));
}
