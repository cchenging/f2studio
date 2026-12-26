/**
 * G-11 进度与 ETA 的统一估算口径（纯函数，无 React 依赖，可单测）。
 *
 * 诚实边界：
 *  - job 表没有上游进度字段，**单任务的进度与剩余时间只能是按同类历史均值的估算**；
 *    界面展示时必须标注「约 / 预计」，执行中封顶 95%，只有真正 completed 才是 100%。
 *  - 没有任何同类历史时不编数字，返回 null，由调用方显示「—」或不定量状态。
 */

export interface JobEtaLike {
  status?: unknown;
  kind?: unknown;
  started_at?: unknown;
  created_at?: unknown;
  finished_at?: unknown;
}

export interface JobEta {
  /** 预计剩余秒：running = 同类均值 - 已用；queued = 同类均值本身；估算不出为 null */
  sec: number | null;
  /** 已用时长超过同类均值（剩余时间不再给负数） */
  over: boolean;
  /** 估算百分比：running 按「已用/均值」折算，封顶 95；无均值或非运行态为 null */
  pct: number | null;
}

const iso = (v: unknown) => {
  const t = Date.parse(String(v ?? ""));
  return Number.isFinite(t) ? t : 0;
};

/** 秒 → 「38s」「1m04s」「12m」 */
export function fmtDur(sec: number): string {
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  if (m < 60) return s ? `${m}m${String(s).padStart(2, "0")}s` : `${m}m`;
  return `${Math.floor(m / 60)}h${String(m % 60).padStart(2, "0")}m`;
}

/** 估算百分比：只给 running/queued 用；running 封顶 95%，避免没跑完就显示 100% */
export function estimatePct(usedSec: number, avgSec: number | null | undefined): number | null {
  if (avgSec == null || !Number.isFinite(avgSec) || avgSec <= 0) return null;
  if (!Number.isFinite(usedSec) || usedSec < 0) return null;
  if (usedSec <= 0) return 0;
  return Math.min(95, Math.max(1, Math.round((usedSec / avgSec) * 100)));
}

/** 剩余时间估算：均值减已用；已超出均值返回 over=true 且不给负数 */
export function etaSec(
  usedSec: number,
  avgSec: number | null | undefined,
): { sec: number | null; over: boolean } {
  if (avgSec == null || !Number.isFinite(avgSec) || avgSec <= 0) return { sec: null, over: false };
  if (!Number.isFinite(usedSec) || usedSec < 0) return { sec: null, over: false };
  const remain = avgSec - usedSec;
  if (remain <= 0) return { sec: null, over: true };
  return { sec: Math.max(1, Math.round(remain)), over: false };
}

/** 单条任务（job 行）的估算 ETA 与百分比；avgSec 是「按 kind 的平均耗时（秒）」 */
export function etaOfJob(
  row: JobEtaLike,
  avgSec: Record<string, number>,
  now: number = Date.now(),
): JobEta {
  const st = String(row.status ?? "");
  const avg = avgSec[String(row.kind ?? "")];
  if (st === "queued") {
    const sec = avg != null && avg > 0 ? Math.max(1, Math.round(avg)) : null;
    return { sec, over: false, pct: sec === null ? null : 0 };
  }
  if (st !== "running") return { sec: null, over: false, pct: null };
  const a = iso(row.started_at) || iso(row.created_at);
  if (!a) return { sec: null, over: false, pct: null };
  const used = Math.max(0, (now - a) / 1000);
  const e = etaSec(used, avg);
  return { ...e, pct: estimatePct(used, avg) };
}

/** ETA 文案：无历史「—」、超出「已超同类均值」、否则「约 1m20s」 */
export function etaText(e: JobEta): string {
  if (e.over) return "已超同类均值";
  if (e.sec == null) return "—";
  return `约 ${fmtDur(e.sec)}`;
}

/** 行内紧凑后缀：超出「 · 已超均值」，有估算「 · 还需 26s」，否则空串 */
export function etaSuffix(e: JobEta): string {
  if (e.over) return " · 已超均值";
  if (e.sec == null) return "";
  return ` · 还需 ${fmtDur(e.sec)}`;
}
