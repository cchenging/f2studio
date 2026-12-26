// NF-03 项目健康分 · 前端纯函数（与 src-tauri/src/project_health.rs 同口径）。
// 纯本地计算：不调外部模型、不新增依赖。分步权重与后端 STEP_WEIGHTS 一致（合计 100）。

export interface HealthStep {
  key: string;
  label: string;
  weight: number;
  ratio: number;
  earned: number;
  lost: number;
}

export interface HealthReason {
  code: string;
  step: string;
  detail: string;
  deduct: number;
  goto: string;
  shot_no?: number | null;
}

export interface ProjectHealth {
  ok: boolean;
  format: string;
  version: number;
  project_id: string;
  episode_id: string;
  project_title: string;
  score: number;
  band: string;
  steps: HealthStep[];
  reasons: HealthReason[];
  shots: Record<string, number>;
  gate: { blocked?: boolean; unbound_shots?: number; not_ready?: string[] };
  stale_keys: string[];
}

/** 五步流程权重（与后端 STEP_WEIGHTS 同表，合计 100）。 */
export const HEALTH_STEP_WEIGHTS: readonly { key: string; label: string; weight: number }[] = [
  { key: "writing", label: "编剧部 · 剧本与分镜文本", weight: 15 },
  { key: "casting", label: "角色与场景 · 定妆与参考", weight: 20 },
  { key: "storyboard", label: "分镜 · 绑定与提示词", weight: 25 },
  { key: "shoot", label: "拍摄 · 出图 / 配音 / 视频", weight: 25 },
  { key: "compose", label: "合成 · 成片与一致性", weight: 15 },
];

/** 分数 → 分数段（与后端 band_of 同口径）。 */
export function bandOf(score: number | null | undefined): string {
  const s = Number(score ?? 0) || 0;
  if (s >= 90) return "优秀";
  if (s >= 75) return "良好";
  if (s >= 50) return "待改进";
  return "有阻塞";
}

/** 分数段建议色（只给 class 名，主题色用现有语义 token）。 */
export function bandTone(score: number | null | undefined): string {
  const s = Number(score ?? 0) || 0;
  if (s >= 90) return "text-[var(--color-signal-ok)]";
  if (s >= 75) return "text-[var(--color-signal-warn)]";
  return "text-[var(--color-signal-err)]";
}

/** 分数是否有效（0-100 内）。 */
export function isValidScore(score: number | null | undefined): boolean {
  return typeof score === "number" && Number.isFinite(score) && score >= 0 && score <= 100;
}

/** 分数展示：「78.5 分 · 良好」。 */
export function scoreLine(h: ProjectHealth | null | undefined): string {
  if (!h) return "";
  const s = Number(h.score ?? 0);
  const v = Number.isFinite(s) ? s : 0;
  return `${v.toFixed(1)} 分 · ${bandOf(v)}`;
}

/** 失分原因清单：按扣分从大到小，过滤扣分 ≤ 0 的项。 */
export function sortedReasons(h: ProjectHealth | null | undefined): HealthReason[] {
  const arr = Array.isArray(h?.reasons) ? h!.reasons : [];
  return [...arr]
    .filter((r) => r && Number(r.deduct ?? 0) > 0)
    .sort((a, b) => Number(b.deduct ?? 0) - Number(a.deduct ?? 0));
}

/** 一条失分原因的展示文案（含扣分与镜像）。 */
export function reasonText(r: HealthReason | null | undefined): string {
  if (!r) return "";
  const d = Number(r.deduct ?? 0);
  const deduct = d > 0 ? `（-${d.toFixed(1)} 分）` : "";
  return `${String(r.detail ?? "").trim()}${deduct}`;
}

/** 分步明细文案：「分镜 · 绑定与提示词 12.5 / 25」。 */
export function stepLine(s: HealthStep | null | undefined): string {
  if (!s) return "";
  const earned = Number(s.earned ?? 0);
  const weight = Number(s.weight ?? 0);
  return `${String(s.label ?? s.key)} · ${earned.toFixed(1)} / ${weight.toFixed(1)}`;
}

/** 五步是否都满（全满则无需跳转）。 */
export function allStepsFull(h: ProjectHealth | null | undefined): boolean {
  const steps = h?.steps ?? [];
  if (!steps.length) return false;
  return steps.every((s) => Number(s.ratio ?? 0) >= 1);
}

/** 可跳转的失分处数量（有原因的条目都带 goto）。 */
export function jumpableCount(h: ProjectHealth | null | undefined): number {
  return sortedReasons(h).filter((r) => !!String(r.goto ?? "").trim()).length;
}

/** 分步汇总一句话：「5 步 · 2 步未满」。 */
export function stepSummary(h: ProjectHealth | null | undefined): string {
  const steps = h?.steps ?? [];
  if (!steps.length) return "";
  const notFull = steps.filter((s) => Number(s.ratio ?? 0) < 1).length;
  const total = steps.length;
  return notFull > 0 ? `${total} 步 · ${notFull} 步未满` : `${total} 步全部达成`;
}
