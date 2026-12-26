// NF-14 成片质量自检报告 · 前端纯函数（与 src-tauri/src/compose_qa.rs 同口径）。
// 纯本地：复用 ffprobe / ffmpeg 与字幕对轴口径，不调外部模型、不新增依赖。

export interface QaIssue {
  code: string;
  category: "duration" | "black" | "audio" | "subtitle" | string;
  label: string;
  start_sec: number;
  end_sec?: number | null;
  detail: string;
  goto: string;
  shot_no?: number | null;
}

export interface QaSummary {
  total: number;
  duration: number;
  black: number;
  audio: number;
  subtitle: number;
}

export interface ComposeQaReport {
  ok: boolean;
  format: string;
  version: number;
  episode_id: string;
  project_id: string;
  path: string;
  duration_sec: number;
  expected_duration_sec: number;
  duration_diff_sec: number;
  duration_ok: boolean;
  black_min_sec: number;
  silence_min_sec: number;
  silence_noise_db: string;
  subtitle_tolerance_sec: number;
  issues: QaIssue[];
  summary: QaSummary;
  checked_at?: string;
  [k: string]: unknown;
}

/** 四类检查的中文名与展示顺序。 */
export const QA_CATEGORY_LABEL: Record<string, string> = {
  duration: "时长",
  black: "黑帧",
  audio: "静音段",
  subtitle: "字幕越界",
};

export const QA_CATEGORY_ORDER = ["duration", "black", "audio", "subtitle"] as const;

/** 分钟:秒（两位）：把秒数格式化成 1:05 / 0:03。 */
export function clockOf(sec: number | null | undefined): string {
  const s = Number(sec ?? 0);
  if (!Number.isFinite(s) || s < 0) return "0:00";
  const m = Math.floor(s / 60);
  const r = Math.floor(s % 60);
  return `${m}:${String(r).padStart(2, "0")}`;
}

/** 问题的时间段文案：12.0s ~ 15.5s（持续 3.5s）/ 单点 2.0s。 */
export function issueSpan(i: QaIssue | null | undefined): string {
  if (!i) return "";
  const a = Number(i.start_sec ?? 0);
  const b = i.end_sec;
  if (b == null || !Number.isFinite(Number(b))) return `${clockOf(a)}（${a.toFixed(1)}s）`;
  const d = Math.max(0, Number(b) - a);
  return `${clockOf(a)} ~ ${clockOf(Number(b))}（持续 ${d.toFixed(1)}s）`;
}

/** 一条问题的一句话（含时间 + 描述）。 */
export function issueLine(i: QaIssue | null | undefined): string {
  if (!i) return "";
  return `${String(i.detail ?? "").trim()}`;
}

/** 分类计数（按固定顺序，只给有问题的类）。 */
export function categoryCounts(r: ComposeQaReport | null | undefined): { category: string; label: string; count: number }[] {
  if (!r) return [];
  const s = r.summary;
  if (!s) return [];
  const out: { category: string; label: string; count: number }[] = [];
  for (const c of QA_CATEGORY_ORDER) {
    const n = Number((s as unknown as Record<string, number>)[c] ?? 0) || 0;
    if (n > 0) out.push({ category: c, label: QA_CATEGORY_LABEL[c] ?? c, count: n });
  }
  return out;
}

/** 汇总一句话：「共 5 项问题：黑帧 1 · 静音段 2 · 字幕越界 2」或「4 项检查全部通过」。 */
export function reportSummary(r: ComposeQaReport | null | undefined): string {
  if (!r) return "";
  const s = r.summary;
  const total = Number(s?.total ?? 0) || 0;
  if (total <= 0) return "时长 / 黑帧 / 静音段 / 字幕越界 4 项检查全部通过";
  const parts = categoryCounts(r).map((c) => `${c.label} ${c.count}`);
  return `共 ${total} 项问题：${parts.join(" · ")}`;
}

/** 时长对比文案：「实测 12.5s / 预期 12.0s，差 0.5s」或「时长一致」。 */
export function durationLine(r: ComposeQaReport | null | undefined): string {
  if (!r) return "";
  const d = Number(r.duration_sec ?? 0);
  const e = Number(r.expected_duration_sec ?? 0);
  const diff = Math.abs(Number(r.duration_diff_sec ?? 0));
  if (d <= 0) return "成片时长读不出来（ffprobe 没返回时长）";
  if (e <= 0) return `实测 ${d.toFixed(1)}s（没有可对照的时间轴）`;
  if (r.duration_ok) return `时长一致：实测 ${d.toFixed(1)}s / 预期 ${e.toFixed(1)}s`;
  return `实测 ${d.toFixed(1)}s / 预期 ${e.toFixed(1)}s，差 ${diff.toFixed(1)}s`;
}

/** 问题按时间升序排列（后端已排，这里再兜一层）。 */
export function sortedIssues(r: ComposeQaReport | null | undefined): QaIssue[] {
  const arr = Array.isArray(r?.issues) ? r!.issues : [];
  return [...arr].filter((i) => i && String(i.category ?? "").trim()).sort(
    (a, b) => Number(a.start_sec ?? 0) - Number(b.start_sec ?? 0),
  );
}

/** 是否无问题（4 项全过）。 */
export function allClean(r: ComposeQaReport | null | undefined): boolean {
  if (!r || r.ok !== true) return false;
  return Number(r.summary?.total ?? 0) <= 0;
}

/** 问题跳转目标：成片时间点 + 工作区。 */
export function issueJumpTarget(i: QaIssue | null | undefined): { goto: string; atSec: number } | null {
  if (!i) return null;
  const g = String(i.goto ?? "").trim();
  if (!g) return null;
  return { goto: g, atSec: Number(i.start_sec ?? 0) || 0 };
}
