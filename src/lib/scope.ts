/**
 * 作用域与可解释禁用态的统一口径（**全应用唯一一处 Scope 定义**）。
 *
 * 目的：全应用只有一套「作用域词」，按钮名字可预测；任何一个灰掉的生成按钮
 * 都必须能说出「为什么不能点」，而不是只把颜色调暗。
 *
 * rev.3（施工计划 T0-1）：Scope 收敛为 `project | episode | gate`——
 * - `project`：项目级·做一次（设定、分集规划、参考图候选）
 * - `episode`：剧集级·每集（大纲、正文、分镜、出图、生视频）
 * - `gate` ：门控（定妆确认，人工；不满足则停在分镜前）
 * 旧的 `season`（全季）**不再是 Scope 取值**：「跑完全季」只是 episode 级步骤的批量跑法，
 * 由页面的「范围」单选决定，不是一种作用域。为免连带改动尚未迁移的页面，
 * `scoped()` 仍接受 `"season"` 作为**文案别名**（见 LEGACY_SEASON_PREFIX），但它不参与类型约束。
 */

export type Scope = "project" | "episode" | "gate";

/** 作用域前缀：按钮与标题统一取这里，禁止各处手写「本集/项目级/门控」。 */
export const SCOPE_PREFIX: Record<Scope, string> = {
  project: "项目",
  episode: "本集",
  gate: "定妆",
};

/** 每个作用域在人话里怎么解释（流水线勾选卡片、侧栏分组都用它） */
export const SCOPE_META: Record<Scope, { label: string; hint: string }> = {
  project: { label: "项目级 · 做一次", hint: "整个项目只跑一次，可自动执行" },
  episode: { label: "剧集级 · 每集", hint: "按集循环执行，每集都要做" },
  gate: { label: "门控", hint: "人工确认后才能继续（不满足就停在下一步之前）" },
};

/** 已废弃的「全季」文案别名：只用于按钮文字，不属于 Scope */
const LEGACY_SEASON_PREFIX = "全季";

/** scopeLabel("episode", "第3集") → 第3集（剧集级标题用） */
export function scopeLabel(scope: Scope | "season", episodeText?: string): string {
  if (scope === "project") return "整个项目";
  if (scope === "episode") return episodeText || "当前集";
  if (scope === "gate") return "定妆门控";
  return LEGACY_SEASON_PREFIX;
}

/**
 * 生成类按钮命名：scoped("episode", "生成", "大纲") → 生成本集大纲
 * `"season"` 仅为兼容旧页面文案（原 PrepView 的「按规划建全季」，该文件已于 2026-12-16 删除），新代码请只用 Scope。
 */
export function scoped(scope: Scope | "season", verb: string, rest: string): string {
  const prefix = scope === "season" ? LEGACY_SEASON_PREFIX : SCOPE_PREFIX[scope];
  return `${verb}${prefix}${rest}`;
}

export interface DisableCheck {
  ok: boolean;
  /** 不满足时给用户看的一句话（直接进 title / tooltip） */
  hint: string;
}

/**
 * 取第一条不满足的原因；全部满足返回 null。
 * 用法：`const blocked = blockedReason([{ ok: hasTopic, hint: "先选定选题" }]);`
 *      `<Button disabled={!!blocked} title={blocked ?? 正常说明}>`
 */
export function blockedReason(checks: DisableCheck[]): string | null {
  const bad = checks.find((c) => !c.ok);
  return bad ? bad.hint : null;
}

/** 把多条不满足的原因拼成一句，用于页面级提示条。 */
export function allBlockedReasons(checks: DisableCheck[]): string[] {
  return checks.filter((c) => !c.ok).map((c) => c.hint);
}