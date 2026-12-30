import { invoke } from "../core";
import type { CostBudget, CostGuard, CostQuote, CostQuoteInput, CostSummary } from "../types";
import type { ProviderKind } from "../types";
import type { EpisodeWorkOrder, WorkOrderActual, WorkOrderRecord } from "../../workOrder";
import { normalizeBudget, normalizeGuard, normalizeQuote, normalizeSummary } from "../../crew/costPure";
import { resolveForCurrent } from "../../modelSelector";

const PRICE_KINDS: string[] = ["text", "image", "video", "tts"];

/**
 * 费用命令（B2-08）。后端返回值一律 snake_case 原始 JSON，
 * 这里就地规整成前端结构，页面不必再记字段名，也不会把「未知」当 0 元。
 */
export const cost = {
  /** 执行前报价：单价 / 计费单位 / 计费数量 → 估算金额（未知则 amount=null，只计次） */
  costQuote: async (input: CostQuoteInput): Promise<CostQuote> => {
    // 模型粒度：同步带上模型覆盖（后端计价仍按通道行 price_from_row，同通道换模型不单独计价）
    const sel = PRICE_KINDS.includes(input.kind)
      ? resolveForCurrent(input.kind as ProviderKind, input.providerId)
      : { providerId: input.providerId ?? undefined, model: undefined };
    const raw = await invoke<Record<string, unknown>>("cost_quote", {
      kind: input.kind,
      provider_id: sel.providerId ?? null,
      model_override: sel.model ?? null,
      units: input.units ?? null,
      resolution: input.resolution ?? null,
      input_tokens: input.inputTokens ?? null,
    });
    return normalizeQuote(input.kind, raw);
  },

  /** 本集累计：调用次数 / 失败次数 / 估算费用 + 单集预算 */
  costEpisodeSummary: async (episodeId: string): Promise<CostSummary> =>
    normalizeSummary(await invoke<Record<string, unknown>>("cost_episode_summary", { episode_id: episodeId })),

  /** 本项目累计：调用次数 / 失败次数 / 估算费用 + 单集预算上限 */
  costProjectSummary: async (projectId: string): Promise<CostSummary> =>
    normalizeSummary(await invoke<Record<string, unknown>>("cost_project_summary", { project_id: projectId })),

  /** G-24 单集数据洞察：调用次数 / 耗时 / 失败率 / 素材复用率 */
  insightEpisode: (episodeId: string) =>
    invoke<Record<string, unknown>>("insight_episode", { episode_id: episodeId }),

  /** 读单集预算上限（0 = 不限） */
  costBudgetGet: async (projectId: string): Promise<CostBudget> =>
    normalizeBudget(await invoke<Record<string, unknown>>("cost_budget_get", { project_id: projectId })),

  /** 设单集预算上限；传 0 = 取消限制。负数由后端拒绝 */
  costBudgetSet: async (projectId: string, episodeBudget: number): Promise<CostBudget> =>
    normalizeBudget(
      await invoke<Record<string, unknown>>("cost_budget_set", {
        project_id: projectId,
        episode_budget: episodeBudget,
      }),
    ),

  /** 预算判定：执行前问一句「这一单还能不能下」 */
  costGuardCheck: async (input: { projectId: string; episodeId?: string | null; amount: number }): Promise<CostGuard> =>
    normalizeGuard(
      await invoke<Record<string, unknown>>("cost_guard_check", {
        project_id: input.projectId,
        episode_id: input.episodeId ?? null,
        amount: input.amount,
      }),
    ),

  /** 把单价基准写进库里现存通道（幂等，不覆盖人工填写的非 0 单价） */
  costPriceBaselineApply: () => invoke<Record<string, unknown>>("cost_price_baseline_apply"),

  /** NF-01 单集开工单：开工前生成（只读，不改库） */
  workOrderGenerate: (episodeId: string) =>
    invoke<EpisodeWorkOrder>("work_order_generate", { episode_id: episodeId }),

  /** NF-01 单集开工单：跑完回填实际值（写 assets/work_orders.json） */
  workOrderBackfill: (episodeId: string) =>
    invoke<{ ok: boolean; episode_id: string; actual: WorkOrderActual; orders: number; path: string }>(
      "work_order_backfill",
      { episode_id: episodeId },
    ),

  /** NF-01 单集开工单：读本集最近一次回填记录（无则 record=null） */
  workOrderRecord: (episodeId: string) =>
    invoke<{ ok: boolean; episode_id: string; record: WorkOrderRecord | null; path: string }>(
      "work_order_record",
      { episode_id: episodeId },
    ),
};
