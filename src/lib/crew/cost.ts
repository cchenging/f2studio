/**
 * 花费记账（B2-08）：前端只做「调命令 + 排版」，所有折算与预算判定都在
 * `./costPure`（纯模块，node --test 可直接跑），价目一律来自通道配置的
 * price_in / price_out，代码里不硬编码任何单价。
 *
 * 三条硬口径：
 * - 未知（通道没刊例）≠ 0 元：未知只计调用次数，金额返回 null，不参与累计、不参与阻断；
 * - 0 是「已知免费」，照实显示 ¥0.00；
 * - 所有金额都是估算值，文案统一带「估算值」。
 *
 * 单独成文件：actions.ts（动作目录）与 dispatch.ts（派单层）都要算钱，
 * 放这里避免两者互相 import 形成循环依赖。
 */
import { api } from "../api";
import type { CostBudget, CostGuard, CostQuote, CostSummary, PriceKind, Shot } from "../api";
import { callsOf, sumQuotes, type QuoteSum } from "./costPure";

export interface CostCtx {
  episodeId: string;
  shotId?: string;
}

/** 报价参数：分辨率决定视频档位（720p 及以上走高清价），文本另传输入 Token */
export interface QuoteOpts {
  providerId?: string | null;
  resolution?: string;
  inputTokens?: number;
}

/** 单路报价（cost_quote）：单价、计费单位、计费数量、估算金额一起拿回来 */
export async function quoteCost(kind: PriceKind, units: number, opts?: QuoteOpts): Promise<CostQuote> {
  return api.costQuote({
    kind,
    units,
    providerId: opts?.providerId ?? null,
    resolution: opts?.resolution ?? null,
    inputTokens: opts?.inputTokens ?? null,
  });
}

/**
 * 兼容旧口径：只取金额。
 * null = 该通道没有刊例（未知），绝不是 0 —— 0 是已知免费。
 */
export async function estimateCost(kind: PriceKind, units: number): Promise<number | null> {
  if (!Number.isFinite(units) || units <= 0) return null;
  const q = await quoteCost(kind, units).catch(() => null);
  return q?.amount ?? null;
}

/** 金额小句：0 元照实说 0 元，拿不到单价就说未知（不写死 0） */
export const yuan = (cost: number | null | undefined) =>
  cost == null ? "未知（该通道没有刊例单价，只计调用次数）" : `¥${cost.toFixed(2)}（估算值）`;

/** 四行展示口径：单价 / 计费单位 / 预计调用次数 / 估算金额（未知状态单独给） */
export interface QuoteView {
  kind: string;
  providerName: string;
  /** 「0.067 元/张」或「未知」 */
  unitPrice: string;
  unitLabel: string;
  calls: string;
  amount: string;
  /** known=有刊例；free=已知免费；unknown=无刊例（只计次） */
  state: "known" | "free" | "unknown";
  label: string;
  basis: string;
}

export function quoteView(q: CostQuote): QuoteView {
  const state: QuoteView["state"] = !q.known || q.amount == null ? "unknown" : q.amount === 0 ? "free" : "known";
  return {
    kind: q.kind,
    providerName: q.providerName,
    unitPrice: state === "unknown" || q.unitPrice == null ? "未知" : `${q.unitPrice} 元/${q.unitLabel || "次"}`,
    unitLabel: q.unitLabel || "—",
    calls: String(callsOf(q.kind, q.units)),
    amount: state === "unknown" ? "未知（只计调用次数）" : `¥${(q.amount ?? 0).toFixed(2)}（估算值）`,
    state,
    label: q.label,
    basis: q.basis,
  };
}

/** 本集镜头（算工作量用）：读不到就当空，不编数 */
export async function shotRows(ctx: CostCtx): Promise<Shot[]> {
  if (!ctx.episodeId) return [];
  const rows = await api.list<Shot>("shot", "episode_id", ctx.episodeId).catch(() => [] as Shot[]);
  return Array.isArray(rows) ? rows : [];
}

export async function shotCount(ctx: CostCtx): Promise<number> {
  return (await shotRows(ctx)).length;
}

/** 当前选中镜的镜号；找不到就说「这一镜」，绝不瞎编序号 */
export async function shotLabel(ctx: CostCtx): Promise<string> {
  if (!ctx.shotId) return "这一镜";
  const hit = (await shotRows(ctx)).find((s) => String(s.id) === String(ctx.shotId));
  const no = Number(hit?.index_no);
  return hit && Number.isFinite(no) && no > 0 ? `第 ${no} 镜` : "这一镜";
}

/** 出图 + 生视频两路报价：金额只在两路都已知时合计，未知一路就整体未知但次数照算 */
export async function mediaQuote(
  ctx: CostCtx,
  units?: number,
): Promise<{ image: CostQuote | null; video: CostQuote | null; sum: QuoteSum }> {
  const n = units ?? (await shotCount(ctx));
  if (!Number.isFinite(n) || n <= 0) return { image: null, video: null, sum: sumQuotes([]) };
  const [image, video] = await Promise.all([
    quoteCost("image", n).catch(() => null),
    quoteCost("video", n).catch(() => null),
  ]);
  return { image, video, sum: sumQuotes([image, video]) };
}

/** 兼容旧口径：出图 + 生视频总估算；任一路未知 → null（不把未知当 0 元加进去） */
export async function mediaCost(ctx: CostCtx, units?: number): Promise<number | null> {
  return (await mediaQuote(ctx, units)).sum.amount;
}

/** 本集累计：调用次数 / 失败次数 / 估算费用 + 单集预算 */
export async function episodeCost(episodeId: string): Promise<CostSummary> {
  const id = String(episodeId ?? "").trim();
  if (!id) throw new Error("缺少本集 id，无法统计费用");
  return api.costEpisodeSummary(id);
}

/** 本项目累计：调用次数 / 失败次数 / 估算费用 + 单集预算上限 */
export async function projectCost(projectId: string): Promise<CostSummary> {
  const id = String(projectId ?? "").trim();
  if (!id) throw new Error("缺少项目 id，无法统计费用");
  return api.costProjectSummary(id);
}

/** 读单集预算上限（0 = 不限） */
export async function costBudget(projectId: string): Promise<CostBudget> {
  const id = String(projectId ?? "").trim();
  if (!id) throw new Error("缺少项目 id，读不到预算");
  return api.costBudgetGet(id);
}

/** 设单集预算上限；传 0 = 取消限制（负数由后端拒绝，前端不静默钳成 0） */
export async function saveCostBudget(projectId: string, episodeBudget: number): Promise<CostBudget> {
  const id = String(projectId ?? "").trim();
  if (!id) throw new Error("缺少项目 id，存不了预算");
  if (!Number.isFinite(episodeBudget) || episodeBudget < 0) {
    throw new Error("单集预算上限必须是不小于 0 的数字（0 表示不限）");
  }
  return api.costBudgetSet(id, episodeBudget);
}

/** 执行前预算判定：allowed=false 就是超单集上限，调用方必须拦住不下单 */
export async function guardCost(input: {
  projectId: string;
  episodeId?: string | null;
  amount: number;
}): Promise<CostGuard> {
  const pid = String(input.projectId ?? "").trim();
  if (!pid) throw new Error("缺少项目 id，无法判定预算");
  if (!Number.isFinite(input.amount) || input.amount < 0) {
    throw new Error("估算金额必须是不小于 0 的数字");
  }
  return api.costGuardCheck({ projectId: pid, episodeId: input.episodeId ?? null, amount: input.amount });
}

/** 报价 + 判定的组合：下单前一步问清「多少钱、能不能下」 */
export async function quoteAndGuard(input: {
  kind: PriceKind;
  units: number;
  projectId: string;
  episodeId?: string | null;
  opts?: QuoteOpts;
}): Promise<{ quote: CostQuote; guard: CostGuard | null; blocked: boolean; reason: string }> {
  const quote = await quoteCost(input.kind, input.units, input.opts);
  // 未知金额不参与阻断：没有刊例就只计次，别拿「未知」当超支
  if (!quote.known || quote.amount == null) {
    return { quote, guard: null, blocked: false, reason: "该通道没有刊例单价：本次只计调用次数，不参与金额累计与阻断" };
  }
  const guard = await guardCost({ projectId: input.projectId, episodeId: input.episodeId ?? null, amount: quote.amount });
  return { quote, guard, blocked: !guard.allowed, reason: guard.reason };
}
