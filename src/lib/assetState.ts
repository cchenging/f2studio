/**
 * 资产状态单一判定（spec 2026-12-21 §3.1 / §4）。
 *
 * 两个概念必须分开，界面上不许再混用：
 *   - `anchorReady`：提示词 `sheet_prompt` 是否已写（**自动分析的唯一依据**）
 *   - `canGen`：能不能出图（提示词或设定任一非空；与后端 `prompt_ready` 同口径）
 *
 * 后端 `prompt_ready` / `ready` 语义不变，这里只做前端展示与按钮启停的统一口径。
 */

export type AssetState = "anchor" | "appearanceOnly" | "none";

export interface AssetLike {
  sheet_prompt?: string | null;
  appearance?: string | null;
  /** 已由上游判定好的锚点状态（有它就不再重算，避免用占位串冒充提示词） */
  anchorReady?: boolean;
}

export interface AssetFlags {
  /** 提示词已填 → 不需要再补提示词 */
  anchorReady: boolean;
  /** 能不能出图（提示词或设定有一项即可） */
  canGen: boolean;
  state: AssetState;
}

const trim = (v: unknown) => String(v ?? "").trim();

/**
 * 提示词有效性（与后端 `llm::prompt_invalid_reason` 同口径）：
 * 去空白后 ≥8 字，且不能是纯符号、也不能是单字符重复。
 * 存量脏值（如「············」）按「缺提示词」处理，避免拿垃圾串去出图。
 */
export function isValidPrompt(text: unknown): boolean {
  const t = trim(text);
  if (!t) return false;
  const chars = Array.from(t);
  if (chars.length < 8) return false;
  if (chars.every((c) => !/[\p{L}\p{N}]/u.test(c))) return false;
  if (chars.every((c) => c === chars[0])) return false;
  return true;
}

/** 单条判定：提示词齐 / 只有设定 / 全缺 */
export function assetState(row: AssetLike): AssetFlags {
  if (typeof row?.anchorReady === "boolean") {
    const appearanceOk = trim(row?.appearance).length > 0;
    return {
      anchorReady: row.anchorReady,
      canGen: row.anchorReady || appearanceOk,
      state: row.anchorReady ? "anchor" : appearanceOk ? "appearanceOnly" : "none",
    };
  }
  const anchorOk = isValidPrompt(row?.sheet_prompt);
  const appearanceOk = trim(row?.appearance).length > 0;
  if (anchorOk) return { anchorReady: true, canGen: true, state: "anchor" };
  if (appearanceOk) return { anchorReady: false, canGen: true, state: "appearanceOnly" };
  return { anchorReady: false, canGen: false, state: "none" };
}

/** 这批条目里是否还有缺提示词的（自动分析按钮据此启用） */
export function needsAnchor(rows: readonly AssetLike[]): boolean {
  return rows.some((r) => !assetState(r).anchorReady);
}

/** 缺提示词的条数（按钮上显示 N） */
export function countNeedingAnchor(rows: readonly AssetLike[]): number {
  return rows.filter((r) => !assetState(r).anchorReady).length;
}

/** 就绪列三态文案（两处展示共用，避免同数据两口径） */
export function stateLabel(state: AssetState): string {
  if (state === "anchor") return "提示词已填";
  if (state === "appearanceOnly") return "提示词缺 · 有设定";
  return "全缺";
}

export type GenMode = "none" | "direct" | "anchorThenGen";

export interface GenPlan {
  mode: GenMode;
  /** 本次要出图的条目 id（缺图的那批） */
  targets: string[];
  /** 出图前必须先补提示词的条目 id（缺图 且 缺提示词） */
  anchorTargets: string[];
}

/**
 * 出图计划（spec §3.2）：
 *   有缺图且有条目缺提示词 → 先补提示词再出图；有缺图但提示词齐 → 直接出图；无缺图 → 什么也不做。
 * 只吃 id 列表，不碰后端；顺序与传入的 missingIds 一致。
 */
export function planGenerate(
  rows: ReadonlyArray<AssetLike & { id: string }>,
  missingIds: readonly string[],
): GenPlan {
  const byId = new Map(rows.map((r) => [String(r.id), r]));
  const targets = missingIds.filter((id) => byId.has(String(id)));
  const anchorTargets = targets.filter((id) => !assetState(byId.get(String(id))!).anchorReady);
  if (!targets.length) return { mode: "none", targets: [], anchorTargets: [] };
  return { mode: anchorTargets.length ? "anchorThenGen" : "direct", targets, anchorTargets };
}

export interface FillSummaryInput {
  ok: number;
  fail: number;
  /** 逐条失败原因（已带条目名），只用于拼提示，不落库 */
  reasons?: readonly string[];
}

/**
 * 补提示词结果的一句话汇总（spec §2）：
 * 全成功 → 「补了 N 条提示词」；有失败 → 「补提示词 N 条成功，M 条失败：<前三条原因>」。
 */
export function summarizeFillResult(r: FillSummaryInput): string {
  if (!r.fail) return `补了 ${r.ok} 条提示词`;
  const head = (r.reasons ?? []).slice(0, 3).filter(Boolean).join("；");
  return `补提示词 ${r.ok} 条成功，${r.fail} 条失败${head ? `：${head}` : ""}`;
}
