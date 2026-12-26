// NF-01 单集开工单 · 前端纯函数（与 src-tauri/src/work_order.rs 同口径）。
// 纯本地计算：不调外部模型、不新增依赖、不写业务表。

export const WORK_ORDER_KINDS = [
  { key: "image", label: "出图" },
  { key: "tts", label: "配音" },
  { key: "video", label: "生视频" },
  { key: "text", label: "文本" },
] as const;

export type WorkOrderCallsByKind = Record<string, { calls: number; avg_sec: number; est_sec: number }>;

export interface WorkOrderEstimated {
  calls_total: number;
  calls_by_kind: WorkOrderCallsByKind;
  est_sec: number;
  est_cost: number;
  cost_label: string;
  budget_remaining: number | null;
  budget_unlimited: boolean;
  over_budget: boolean;
  note: string;
}

export interface WorkOrderStep {
  kind: string;
  label: string;
  count: number;
  status: "required" | "blocked" | "skippable" | string;
  calls: number;
  calls_kind: string;
  reason?: string | null;
}

export interface WorkOrderActual {
  calls: number;
  completed: number;
  failed: number;
  estimated_cost: number;
  can_compose: boolean;
  shots_total: number;
  shots_video_ok: number;
  finished: boolean;
}

export interface EpisodeWorkOrder {
  format: string;
  version: number;
  episode_id: string;
  project_id: string;
  generate_at: string;
  estimated: WorkOrderEstimated;
  steps: WorkOrderStep[];
  required_count: number;
  skippable_count: number;
  blocked_count: number;
  can_compose: boolean;
  blocked: boolean;
  avg_sec: Record<string, { avg_sec: number; samples: number; source: string }>;
  note: string;
}

export interface WorkOrderRecord {
  episode_id: string;
  updated_at: string;
  actual: WorkOrderActual;
}

/** 必做/可跳过/受阻计数（与后端 status 三态一致）。 */
export function workOrderCounts(steps: WorkOrderStep[]): { required: number; skippable: number; blocked: number } {
  let required = 0;
  let skippable = 0;
  let blocked = 0;
  for (const s of steps) {
    if (s.status === "required") required += 1;
    else if (s.status === "skippable") skippable += 1;
    else if (s.status === "blocked") blocked += 1;
  }
  return { required, skippable, blocked };
}

/** 秒 -> 人读时长（<60s 显示秒；否则 x 分 y 秒）。 */
export function formatDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  if (s < 60) return `${s} 秒`;
  const m = Math.floor(s / 60);
  const r = s % 60;
  return r ? `${m} 分 ${r} 秒` : `${m} 分钟`;
}

/** 调用次数拆分文本：仅列非零项，全零给「无需调用」。 */
export function callsSummary(byKind: WorkOrderCallsByKind): string {
  const parts = WORK_ORDER_KINDS
    .map((x) => `${x.label} ${byKind[x.key]?.calls ?? 0}`)
    .filter((s) => !s.endsWith(" 0"));
  return parts.length ? parts.join(" / ") : "无需调用";
}

/** 步骤清单：按状态归类给两行文本（必经 / 可跳过），受阻项单列提示。 */
export function stepGroups(steps: WorkOrderStep[]): {
  required: { kind: string; label: string; count: number }[];
  skippable: { kind: string; label: string; count: number }[];
  blocked: { kind: string; label: string; count: number }[];
} {
  const pick = (s: WorkOrderStep) => ({ kind: s.kind, label: s.label, count: s.count });
  return {
    required: steps.filter((s) => s.status === "required").map(pick),
    skippable: steps.filter((s) => s.status === "skippable").map(pick),
    blocked: steps.filter((s) => s.status === "blocked").map(pick),
  };
}

/** 预计 vs 实际对比行（回填后展示）。 */
export function compareRows(est: WorkOrderEstimated, act: WorkOrderActual): { label: string; expected: string; actual: string }[] {
  return [
    { label: "调用次数", expected: `${est.calls_total} 次`, actual: `${act.calls} 次` },
    { label: "估算费用", expected: est.cost_label, actual: `¥${act.estimated_cost.toFixed(2)}` },
    { label: "预计耗时", expected: formatDuration(est.est_sec), actual: act.finished ? "已完成" : "进行中" },
    { label: "失败次数", expected: "—", actual: `${act.failed} 次` },
  ];
}

/** 开工单是否「看起来空」（无步骤且无需调用）：用于界面提示，不伪造数据。 */
export function isEmptyOrder(order: EpisodeWorkOrder): boolean {
  return order.steps.length === 0 && order.estimated.calls_total === 0;
}
