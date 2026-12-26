/**
 * 费用折算与预算判定的**纯模块**（B2-08）。
 *
 * 这里只做数学与文案，不碰 tauri / fetch / localStorage，
 * 因此可以被 `node --test` 直接用 esbuild 打包后调用（scripts/tests/cost_pure.test.mjs）。
 *
 * 口径与后端 src-tauri/src/cost.rs 一一对应：
 * - 单价只认通道配置的 price_in / price_out，代码里不硬编码任何价目；
 * - price 为 null = 「未知」：只计调用次数，不折算金额，也不参与预算阻断；
 * - 0 是「已知免费」，与「未知」严格区分；
 * - 金额一律保留 4 位小数，界面展示时统一标注「估算值」。
 */
import type { ChannelPrice, CostBudget, CostGuard, CostQuote, CostSummary, PriceKind } from "../api/model/cost";

const KINDS: PriceKind[] = ["image", "video", "text", "tts"];

/** 计费类型白名单：不在此列的动作（本地合成等）不计费 */
export const PRICE_KINDS: readonly PriceKind[] = KINDS;

export const isPriceKind = (kind: string): kind is PriceKind => (KINDS as readonly string[]).includes(kind);

/** 计量单位：报价文案里直接拼给用户看，避免各页面各写一套 */
export function unitLabel(kind: string): string {
  switch (kind) {
    case "image":
      return "张";
    case "video":
      return "秒";
    case "tts":
      return "万字";
    case "text":
      return "百万 Tokens";
    default:
      return "";
  }
}

/** 金额保留 4 位：0.067 × 3 不截断会冒出 0.20100000000000004 这种噪音 */
export const round4 = (v: number) => Math.round(v * 10000) / 10000;

/** 只认有限数字：null / undefined / "" / NaN 都是「没有刊例」，0 保留为「免费」 */
export function numOrNull(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string") {
    const s = v.trim();
    if (!s) return null;
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/** 分辨率是否属于高码率档（720p 及更高）：基准只有 480p / 720p 两档 */
export function isHiRes(resolution: string): boolean {
  const r = String(resolution ?? "").trim().toLowerCase();
  if (!r) return false;
  return ["720", "1080", "1280", "1920", "2k", "4k", "hd"].some((k) => r.includes(k));
}

/** 从 provider 行解析单价；extra 里的 price_out_720p 是视频高清档 */
export function priceFromRow(row: Record<string, unknown> | null | undefined): ChannelPrice {
  const extra = String(row?.extra ?? "");
  let out720p: number | null = null;
  if (extra.trim()) {
    try {
      const parsed = JSON.parse(extra) as Record<string, unknown>;
      out720p = numOrNull(parsed?.price_out_720p);
    } catch {
      out720p = null;
    }
  }
  return {
    input: numOrNull(row?.price_in),
    output: numOrNull(row?.price_out),
    out720p,
  };
}

/** 至少一档单价可读；false = 未知，只计次不折算金额 */
export const priceKnown = (price: ChannelPrice) => price.input != null || price.output != null;

/** 折算到「元」的那一档单价：视频没配 720p 档就回落 480p，避免凭空造价 */
export function unitPrice(kind: string, price: ChannelPrice, resolution = ""): number | null {
  switch (kind) {
    case "video":
      return isHiRes(resolution) ? (price.out720p ?? price.output) : price.output;
    case "image":
    case "tts":
    case "text":
      return price.output;
    default:
      return null;
  }
}

/** 计价：units 按 kind 的计量单位（张 / 秒 / 字 / Token）。null = 单价未知，不计金额也不阻断 */
export function amountOf(kind: string, price: ChannelPrice, units: number, resolution = ""): number | null {
  const p = unitPrice(kind, price, resolution);
  if (p == null) return null;
  if (!Number.isFinite(units) || units <= 0) return 0;
  const amount = kind === "tts" ? (p * units) / 10000 : kind === "text" ? (p * units) / 1_000_000 : p * units;
  return round4(amount);
}

/** 文本按「输入 Token + 输出 Token」两段计价（同一通道两个价目） */
export function amountOfText(price: ChannelPrice, inTokens: number, outTokens: number): number | null {
  if (!priceKnown(price)) return null;
  const i = ((price.input ?? 0) * Math.max(0, numOrNull(inTokens) ?? 0)) / 1_000_000;
  const o = ((price.output ?? 0) * Math.max(0, numOrNull(outTokens) ?? 0)) / 1_000_000;
  return round4(i + o);
}

/** 报价文案：界面直接显示这句，金额一律带「估算值」 */
export function quoteLabel(known: boolean, amount: number | null | undefined): string {
  if (known && amount != null && Number.isFinite(amount)) return `预计 ¥${amount.toFixed(2)}（估算值）`;
  return "花费未知（该通道没有刊例单价，只计调用次数）";
}

/** 预算判定：budget <= 0 表示不限；否则 used + ask 不能超过上限 */
export function budgetAllows(budget: number, used: number, ask: number): boolean {
  if (!(budget > 0)) return true;
  return Math.max(0, used) + Math.max(0, ask) <= budget + 1e-9;
}

/** 「预计调用次数」：图片按张数算，视频 / tts / 文本按一次作业算 */
export function callsOf(kind: string, units: number): number {
  if (!Number.isFinite(units) || units <= 0) return 0;
  if (kind === "image") return Math.round(units);
  return 1;
}

/** 多路报价合计：金额只累加「已知」的，未知只计次数（绝不当 0 元混进累计） */
export interface QuoteSum {
  /** 金额合计；任一路未知就是 null */
  amount: number | null;
  known: boolean;
  calls: number;
  /** 未知单价的通道数（界面据此提示「N 路未计费」） */
  unpriced: number;
}

export function sumQuotes(list: Array<CostQuote | null | undefined>): QuoteSum {
  let amount = 0;
  let known = true;
  let calls = 0;
  let unpriced = 0;
  for (const q of list) {
    if (!q) continue;
    calls += callsOf(q.kind, q.units);
    if (!q.known || q.amount == null) {
      known = false;
      unpriced += 1;
      continue;
    }
    amount += q.amount;
  }
  return { amount: known ? round4(amount) : null, known, calls, unpriced };
}

/** 后端报价原文（snake_case）→ 前端结构；缺字段一律按「未知」，不猜价 */
export function normalizeQuote(kind: string, raw: Record<string, unknown> | null | undefined): CostQuote {
  const r = raw ?? {};
  const units = numOrNull(r.units) ?? 0;
  const amount = numOrNull(r.amount);
  const unitPrice = numOrNull(r.unit_price);
  // known 只认后端布尔；缺失时按「金额能不能读出来」兜底（不凭单价反推，避免把 0 元当未知）
  const known = typeof r.known === "boolean" ? r.known : amount != null;
  const k = String(r.kind ?? kind ?? "");
  return {
    kind: k,
    providerId: String(r.provider_id ?? ""),
    providerName: String(r.provider_name ?? ""),
    model: String(r.model ?? ""),
    units,
    unitLabel: String(r.unit_label ?? unitLabel(k)),
    unitPrice,
    amount,
    known,
    estimate: true,
    label: quoteLabel(known, amount),
    basis: String(r.basis ?? ""),
  };
}

/** 后端汇总原文 → 前端结构：老库缺列 / 空值一律按 0 / 不限处理 */
export function normalizeSummary(raw: Record<string, unknown> | null | undefined): CostSummary {
  const r = raw ?? {};
  const budget = numOrNull(r.episode_budget) ?? 0;
  return {
    scope: String(r.scope ?? "") === "project" ? "project" : "episode",
    id: String(r.id ?? ""),
    calls: numOrNull(r.calls) ?? 0,
    completed: numOrNull(r.completed) ?? 0,
    failed: numOrNull(r.failed) ?? 0,
    cancelled: numOrNull(r.cancelled) ?? 0,
    running: numOrNull(r.running) ?? 0,
    unpricedCalls: numOrNull(r.unpriced_calls) ?? 0,
    estimatedCost: numOrNull(r.estimated_cost) ?? 0,
    costLabel: String(r.cost_label ?? `¥${(numOrNull(r.estimated_cost) ?? 0).toFixed(2)}`),
    estimate: true,
    episodeBudget: budget,
    budgetUnlimited: typeof r.budget_unlimited === "boolean" ? r.budget_unlimited : !(budget > 0),
    budgetUsed: numOrNull(r.budget_used) ?? (numOrNull(r.estimated_cost) ?? 0),
    budgetRemaining: numOrNull(r.budget_remaining),
    overBudget: r.over_budget === true,
    note: String(r.note ?? "估算值：单价取自通道配置的 price_in / price_out，实际以供应商账单为准"),
  };
}

/** 后端预算原文 → 前端结构；0 / 空都表示不限 */
export function normalizeBudget(raw: Record<string, unknown> | null | undefined): CostBudget {
  const r = raw ?? {};
  const budget = numOrNull(r.episode_budget) ?? 0;
  return {
    projectId: String(r.project_id ?? ""),
    episodeBudget: budget,
    unlimited: typeof r.unlimited === "boolean" ? r.unlimited : !(budget > 0),
    label: String(r.label ?? (budget > 0 ? `单集预算上限 ¥${budget.toFixed(2)}（估算值）` : "单集预算不限")),
  };
}

/** 后端预算判定原文 → 前端结构；reason 缺失时按预算规则自己拼一句 */
export function normalizeGuard(raw: Record<string, unknown> | null | undefined): CostGuard {
  const r = raw ?? {};
  const budget = numOrNull(r.budget) ?? 0;
  const used = numOrNull(r.used) ?? 0;
  const amount = numOrNull(r.amount) ?? 0;
  const unlimited = typeof r.unlimited === "boolean" ? r.unlimited : !(budget > 0);
  const allowed = typeof r.allowed === "boolean" ? r.allowed : budgetAllows(budget, used, amount);
  return {
    allowed,
    unlimited,
    budget: round4(budget),
    used: round4(used),
    amount: round4(amount),
    projected: numOrNull(r.projected) ?? round4(used + amount),
    remaining: numOrNull(r.remaining),
    reason: String(r.reason ?? (unlimited ? "未设置单集预算上限，不阻断" : allowed ? "未超单集上限" : "超单集预算上限，已阻断执行")),
    estimate: true,
  };
}
