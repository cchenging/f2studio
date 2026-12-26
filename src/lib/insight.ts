/**
 * G-24 项目数据洞察 · 前端纯函数与展示格式化（不引图表库，纯文本/条形）。
 * 口径与后端 `insight.rs` 一致：调用次数、耗时、失败率、素材复用率、费用估算标注。
 */
export interface EpisodeInsight {
  episode_id: string;
  calls: number;
  completed: number;
  failed: number;
  fail_rate_pct: number;
  elapsed_sec: number;
  timed_jobs: number;
  estimated_cost: number;
  cost_label: string;
  estimate: boolean;
  shot_count: number;
  planned_duration_sec: number;
  reused_shots: number;
  shared_assets: number;
  reuse_rate_pct: number;
  note: string;
}

const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

const pct = (a: number, b: number): number => {
  if (b <= 0) return 0;
  return Math.round((a * 10000) / b) / 100;
};

/** 后端 snake_case 原文 → 前端结构，缺列/空值一律 0 */
export function normalizeInsight(raw: Record<string, unknown> | null | undefined): EpisodeInsight | null {
  if (!raw || typeof raw !== "object") return null;
  return {
    episode_id: String(raw.episode_id ?? ""),
    calls: num(raw.calls),
    completed: num(raw.completed),
    failed: num(raw.failed),
    fail_rate_pct: num(raw.fail_rate_pct),
    elapsed_sec: num(raw.elapsed_sec),
    timed_jobs: num(raw.timed_jobs),
    estimated_cost: num(raw.estimated_cost),
    cost_label: String(raw.cost_label ?? `¥${num(raw.estimated_cost).toFixed(2)}`),
    estimate: true,
    shot_count: num(raw.shot_count),
    planned_duration_sec: num(raw.planned_duration_sec),
    reused_shots: num(raw.reused_shots),
    shared_assets: num(raw.shared_assets),
    reuse_rate_pct: num(raw.reuse_rate_pct),
    note: String(raw.note ?? "估算口径"),
  };
}

/** 秒 → 人话耗时（明确到秒，超过 60s 显示 m+ s） */
export function formatDuration(sec: number): string {
  const s = Math.max(0, Math.round(num(sec)));
  if (s < 60) return `${s}s`;
  return `${Math.floor(s / 60)}m${s % 60}s`;
}

/** 纯文本条形（10 格），不引图表库；pct 为 0~100 */
export function barOf(pctValue: number, cells = 10): string {
  const n = Math.max(0, Math.min(cells, Math.round((num(pctValue) / 100) * cells)));
  return "█".repeat(n) + "░".repeat(cells - n);
}

/** 行摘要：供单集看板逐项展示 */
export function insightRows(v: EpisodeInsight | null): { label: string; value: string; bar?: string }[] {
  if (!v) return [];
  return [
    { label: "调用次数", value: `${v.calls} 次（成功 ${v.completed} / 失败 ${v.failed}）` },
    { label: "失败率", value: `${v.fail_rate_pct.toFixed(2)}%`, bar: barOf(v.fail_rate_pct) },
    {
      label: "累计耗时",
      value: `${formatDuration(v.elapsed_sec)}（${v.timed_jobs} 条已计时任务；镜头时长合计 ${formatDuration(v.planned_duration_sec)}）`,
    },
    { label: "素材复用率", value: `${v.reuse_rate_pct.toFixed(2)}%（${v.reused_shots}/${v.shot_count} 镜，复用 ${v.shared_assets} 种素材）`, bar: barOf(v.reuse_rate_pct) },
    { label: "估算费用", value: `${v.cost_label}（估算值，非账单）` },
  ];
}

/** 独立重算校验：与后端 fail_rate / reuse_rate 同口径（0 分母记 0） */
export function computeRates(calls: number, failed: number, reused: number, shots: number): {
  fail_rate_pct: number;
  reuse_rate_pct: number;
} {
  return { fail_rate_pct: pct(failed, calls), reuse_rate_pct: pct(reused, shots) };
}
