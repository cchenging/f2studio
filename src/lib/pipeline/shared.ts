import { api, type Character, type Episode, type LlmResult, type Project, type SettingPayload, type Shot } from "../api";
import { countShotsWithAssets, diffShotRebuild, planShotRebuild, type RebuildDiff } from "../shotRebuild";
import type { Scope } from "../scope";

export type StepKey =
  | "setting"
  | "plan"
  | "refimg"
  | "outline"
  | "script"
  | "costume"
  | "dress"
  | "shots"
  | "review"
  | "images"
  | "videos";

/**
 * 流水线步骤表（顺序即执行顺序）。scope 只能取 `Scope` 的三个值：
 * project（项目级·做一次）/ episode（剧集级·每集）/ gate（门控）。
 */
export const PIPELINE_STEPS: { key: StepKey; label: string; scope: Scope; desc: string }[] = [
  { key: "setting", label: "设定入库", scope: "project", desc: "生成世界观 / 人物 / 道具 / 场景并写入资产表（项目级，做一次）；单独做设定请到「项目设定」面板，这里只是批量链路里的同一件事" },
  { key: "plan", label: "分集规划", scope: "project", desc: "生成整季规划并自动建集（已有集只补标题与空大纲）" },
  { key: "outline", label: "分集大纲", scope: "episode", desc: "逐集生成 8-14 个节拍" },
  { key: "script", label: "剧本正文", scope: "episode", desc: "逐集生成 800-1200 字正文（已定稿的集不覆盖）" },
  {
    key: "costume",
    label: "造型定锚",
    scope: "project",
    desc: "按定稿剧本里的职业/阶层/处境，给每个角色写提示词（40-70 字，下游逐字复用）",
  },
  {
    key: "refimg",
    label: "参考图候选",
    scope: "project",
    desc: "给角色 / 道具 / 场景批量出参考图候选，只写 ref_images（幂等：已有图的不动），不设为参考图",
  },
  {
    key: "dress",
    label: "定妆门控",
    scope: "gate",
    desc: "进分镜前检查本集关联角色是否都已采用参考图（依据 casting_ref 或照片表 adopted=1，不看 ref_images）；未确认就停在分镜前",
  },
  { key: "shots", label: "分镜表", scope: "episode", desc: "模型拆镜，每镜带出图/生视频提示词（已有分镜默认不重建）" },
  {
    key: "review",
    label: "连戏审查",
    scope: "project",
    desc: "花钱出图前，按审查清单检查全季剧本与分镜的连戏、因果、可拍性与钩子；只报缺口，不改正文",
  },
  { key: "images", label: "镜头出图", scope: "episode", desc: "给缺静帧的镜头按提示词出图" },
  { key: "videos", label: "镜头生视频", scope: "episode", desc: "给缺视频的镜头生视频，需 video 通道" },
];

/** 门控里一条「未采用参考图」明细 */
export interface GatePending {
  id: string;
  name: string;
  /** 人话原因（目前只有未采用参考图 / 角色已删除） */
  reason: string;
}

/**
 * 门控返回值形态（挂在 StepResult.gate 上，前端据此渲染「还差谁」）。
 * 判定依据固定为 `casting_ref 非空` 或 `asset_photos.adopted = 1` —— **绝不使用 ref_images**。
 */
export interface GateInfo {
  episode_id: string;
  episode_no: number;
  /** 全部关联角色都已采用参考图 → true */
  passed: boolean;
  /** 本集用到的角色数 */
  total: number;
  /** 已采用参考图（casting_ref 或 adopted=1）的角色数 */
  confirmed: number;
  /** 未绑定任何角色的镜头数（门控对这些镜头无从判定，不算失败） */
  unbound: number;
  /** 还差谁：给界面直接列名字用 */
  pending: GatePending[];
  /** 缺提示词的角色名（不影响门控判定，但会提示） */
  no_anchor: string[];
  /** 判定依据（写死，便于前端 tooltip 说明） */
  basis: "casting_ref|asset_photos.adopted";
}

export interface StepResult {
  step: StepKey;
  label: string;
  episodeNo?: number;
  ok: boolean;
  detail: string;
  /** 失败时的上游原始返回：供页面直接灌进文本框，让用户手改后重试，而不是重新生成一次 */
  rawText?: string;
  /** 设定阶段解析出来的结构化结果：页面据此直接渲染人物/道具/场景面板 */
  parsed?: SettingPayload;
  /** 定妆门控的明细（只有 step === "dress" 时存在） */
  gate?: GateInfo;
  /** 分镜重建的 dry-run 差异（只有 step === "shots" 且算过差异时存在） */
  diff?: RebuildDiff;
  /** 分镜重建是否**因等待用户确认而未写入**（库内一行都没动） */
  awaitingConfirm?: boolean;
}

/** 流水线跑分镜重建前，把差异清单交给界面确认；返回 false 表示用户选择不写 */
export interface ShotRebuildConfirm {
  /** 第几集（人话展示用） */
  episodeNo: number;
  /** 本集的差异清单：新增 / 删除 / 字段变更 / 产物迁移 */
  diff: RebuildDiff;
  /** 已有镜头里带产物的数量（提示风险用） */
  withAssets: number;
}

export interface PipelineOpts {
  project: Project;
  providerId?: string;
  steps: StepKey[];
  episodeCount?: number;
  onProgress?: (msg: string) => void;
  shouldStop?: () => boolean;
  /**
   * 显式要求重做的步骤。默认空 = 续跑语义：
   * 已有大纲 / 正文 / 分镜的步骤一律跳过、不覆盖，从失败的那一步继续。
   */
  redo?: StepKey[];
  /**
   * 分镜重建前的差异确认回调（T0-3）。
   * - 不传：保持旧行为——重建前用 confirm() 问一句「继续？」；
   * - 传了：由界面自己渲染差异表，返回值决定是否写入。
   * 注意：回调只被调用一次，且此时**库内一行都还没动**（dry-run 纯函数）。
   */
  onShotRebuildConfirm?: (info: ShotRebuildConfirm) => Promise<boolean> | boolean;
  /**
   * 无界面确认通道时是否自动写入（默认 false）。
   * 用于「跑全季」这种没法一集集弹窗的场景：此时只在结果明细里记一条差异摘要，
   * 不阻塞批量执行。显式勾了「重做已完成步骤」时才会走到重建分支。
   */
  autoConfirmShotRebuild?: boolean;
  /**
   * 每完成一个原子步骤回调一次（供剧组状态机逐节点汇报，PRD §5.2）。
   * 同步或异步都行；抛错不影响流水线本身 —— 汇报失败不该让生产停下来。
   */
  onStepDone?: (r: StepResult) => void | Promise<void>;
  /**
   * 暂停闸门（PRD §5.2 的可中断执行）：每到一个节点边界就 await 一次。
   * 调用方在「暂停」时返回一个未 resolve 的 Promise，恢复时 resolve，流水线就地续跑；
   * 不传则完全不产生等待开销。
   */
  waitWhile?: () => Promise<void> | void;
}

/** 这一步是否被用户显式要求重做 */
export function mustRedo(opts: PipelineOpts, step: StepKey): boolean {
  return (opts.redo ?? []).includes(step);
}

export function errText(e: unknown): string {
  if (e instanceof Error) return e.message;
  const s = String(e ?? "");
  return s.replace(/^Error:\s*/, "").slice(0, 200) || "未知错误";
}

/**
 * 把「没返回可解析 JSON」拆成可执行的具体原因：
 * 是上游截断、还是只吐了思考过程、还是格式歪；并告知原始返回落在哪个文件。
 * 只给一句笼统提示，用户既不知道该改什么，也没法复盘。
 */
export function whyUnparsable(r: LlmResult): string {
  const bits: string[] = [];
  if (r.parse_error) bits.push(String(r.parse_error));
  else if (r.finish_reason === "length") bits.push("上游在 max_tokens 处被截断，JSON 不完整");
  else if (r.from_reasoning) bits.push("模型只返回了思考过程，没有正文");
  else bits.push("返回内容不是可解析的 JSON");
  if (r.truncated && !bits.some((x) => x.includes("截断"))) bits.push("疑似被截断");
  if (r.retried) bits.push(`已自动纠正重试仍失败（共 ${r.attempts ?? 2} 次请求）`);
  if (r.raw_path) bits.push(`原始返回已存至 ${r.raw_path}`);
  return bits.join("；");
}

export function labelOf(step: StepKey): string {
  return PIPELINE_STEPS.find((s) => s.key === step)?.label ?? step;
}

export function baseInputs(project: Project) {
  return {
    project_title: String(project.title ?? "未命名项目"),
    genre: String(project.genre ?? ""),
    platform: String(project.platform ?? ""),
    brief: String(project.logline ?? ""),
    topic: String(project.topic ?? ""),
    setting: String(project.world ?? ""),
  };
}

export const TABLE_OF: Record<"character" | "prop" | "location", string> = {
  character: "character",
  prop: "prop",
  location: "location",
};
