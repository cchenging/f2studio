// NF-06 台词-字幕-配音三方对齐表 · 前端纯函数（与 src-tauri/src/dialogue_tri_check.rs 同口径）。
// 纯本地比对：不调外部模型、不新增依赖。

export interface TriDiff {
  code: string;
  label: string;
}

export interface TriRow {
  shot_id: string;
  line_no: number;
  dialogue: string;
  subtitle: string;
  voice: string;
  mismatch: boolean;
  diffs: TriDiff[];
  label: string;
}

export interface TriSummary {
  total: number;
  synced: number;
  mismatch: number;
  by_code: { code: string; label: string; count: number }[];
}

export interface TriCheckResult {
  ok: boolean;
  episode_id: string;
  subtitle_source: string;
  rows: TriRow[];
  summary: TriSummary;
  format: string;
  version: number;
}

/** 差异类型可读名（与后端 DIFF_LABEL 同口径）。 */
export const TRI_DIFF_LABEL: Record<string, string> = {
  dialogue_stale: "台词改了，字幕 / 配音没跟上",
  subtitle_stale: "字幕改了，台词 / 配音没跟上",
  voice_stale: "配音改了，台词 / 字幕没跟上",
  missing_subtitle: "台词有，字幕还没出",
  missing_voice: "台词有，配音还没录",
};

export function diffLabel(code: string | undefined | null): string {
  const c = String(code ?? "").trim();
  return TRI_DIFF_LABEL[c] ?? (c || "三列不一致");
}

/** 一行摘要：「台词 / 字幕 / 配音 三列一致」或「⚠ 台词改了，字幕 / 配音没跟上」。 */
export function rowLabel(r: TriRow | null | undefined): string {
  if (!r) return "";
  if (!r.mismatch) return "三列一致";
  const parts = (r.diffs ?? []).map((d) => String(d.label ?? diffLabel(d.code)).trim()).filter((x) => !!x);
  const uniq = parts.filter((p, i) => parts.indexOf(p) === i);
  const s = uniq.join("；");
  return s ? `⚠ ${s}` : "⚠ 三列不一致";
}

/** 一列是否该标红（该行不一致且该列是差异来源列）。 */
export function isColumnDirty(r: TriRow | null | undefined, col: "dialogue" | "subtitle" | "voice"): boolean {
  if (!r || !r.mismatch) return false;
  const codes = (r.diffs ?? []).map((d) => String(d.code ?? ""));
  if (col === "dialogue") return codes.some((c) => c === "dialogue_stale");
  if (col === "subtitle") return codes.some((c) => c === "subtitle_stale" || c === "missing_subtitle");
  return codes.some((c) => c === "voice_stale" || c === "missing_voice");
}

/** 一行里某列在缺失时显示的占位符。 */
export function cellText(v: string | undefined | null, col: "dialogue" | "subtitle" | "voice"): string {
  const t = String(v ?? "").trim();
  if (t) return t;
  if (col === "dialogue") return "（无台词）";
  if (col === "subtitle") return "（无字幕）";
  return "（无配音）";
}

/** 汇总文案：「共 12 句 · 一致 9 · 待同步 3」。 */
export function summaryLine(s: TriSummary | null | undefined): string {
  if (!s) return "";
  const total = Math.max(0, Number(s.total) || 0);
  const synced = Math.max(0, Number(s.synced) || 0);
  const mismatch = Math.max(0, Number(s.mismatch) || 0);
  if (total === 0) return "本集还没有台词/字幕/配音可比对";
  return `共 ${total} 句 · 一致 ${synced} · 待同步 ${mismatch}`;
}

/** 按差异类型统计的短文案列表：「台词改了 2 · 缺配音 1」。 */
export function summaryCounts(s: TriSummary | null | undefined): string[] {
  if (!s || !Array.isArray(s.by_code)) return [];
  return s.by_code
    .filter((x) => (Number(x.count) || 0) > 0)
    .map((x) => `${String(x.label ?? diffLabel(x.code))} · ${Number(x.count) || 0}`);
}

/** 只挑出不一致的行（界面默认高亮区）。 */
export function mismatchRows(rows: TriRow[] | undefined | null): TriRow[] {
  return (Array.isArray(rows) ? rows : []).filter((r) => r && r.mismatch === true);
}
