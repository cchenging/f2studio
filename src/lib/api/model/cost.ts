/**
 * 费用口径（B2-08）：单价只认通道配置的 price_in / price_out，金额一律是「估算值」。
 * price 为 null = 该档没有刊例（未知）——只计调用次数，不折算金额、也不参与预算阻断。
 */

/** 计费类型：与 provider_config.kind 同值域。合成这类本地动作不计费，不在此列。 */
export type PriceKind = "image" | "video" | "text" | "tts";

/** 一条通道的单价快照：null = 没有刊例（未知），0 = 已知免费 */
export interface ChannelPrice {
  /** price_in：文本按百万输入 Token 计，其它类型不用 */
  input: number | null;
  /** price_out：image 元/张、video 元/秒、tts 元/万字、text 每百万输出 Token */
  output: number | null;
  /** video 高码率档（720p）单价，取自 extra.price_out_720p */
  out720p: number | null;
}

/** 一次报价（cost_quote 的规整结果）：界面直接显示 label，金额一律带「估算值」 */
export interface CostQuote {
  kind: string;
  providerId: string;
  providerName: string;
  model: string;
  /** 计费数量：图片=张、视频=秒、tts=字、文本=输出 Token */
  units: number;
  unitLabel: string;
  /** 折算到「元」的那一档单价；null = 未知 */
  unitPrice: number | null;
  /** 估算金额（元）；null = 未知 */
  amount: number | null;
  /** false = 该通道没有刊例，只计次不折算 */
  known: boolean;
  estimate: true;
  label: string;
  /** 算式说明，例如「0.067 元/张 × 3 张」 */
  basis: string;
}

/** 本集 / 本项目累计（cost_episode_summary / cost_project_summary） */
export interface CostSummary {
  scope: "episode" | "project";
  id: string;
  /** 调用次数：所有落库任务都算（含失败、取消） */
  calls: number;
  completed: number;
  failed: number;
  cancelled: number;
  running: number;
  /** 已完成但金额为 0 的次数：免费通道与「单价未知」都在这里 */
  unpricedCalls: number;
  estimatedCost: number;
  costLabel: string;
  estimate: true;
  episodeBudget: number;
  budgetUnlimited: boolean;
  budgetUsed: number;
  budgetRemaining: number | null;
  overBudget: boolean;
  note: string;
}

/** 单集预算上限（0 / null 都表示不限） */
export interface CostBudget {
  projectId: string;
  episodeBudget: number;
  unlimited: boolean;
  label: string;
}

/** 执行前预算判定（cost_guard_check）：allowed=false 时前端必须阻断 */
export interface CostGuard {
  allowed: boolean;
  unlimited: boolean;
  budget: number;
  used: number;
  amount: number;
  projected: number;
  remaining: number | null;
  reason: string;
  estimate: true;
}

/** 一次报价的请求参数：kind 必填，其余留空则按后端口径取该类型可用通道 */
export interface CostQuoteInput {
  kind: string;
  providerId?: string | null;
  units?: number | null;
  resolution?: string | null;
  inputTokens?: number | null;
}
