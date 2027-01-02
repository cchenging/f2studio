/** 资产设定板里的单个视角 */
export interface AssetView {
  /** 视角键：front / side / back / face / detail / angle45 / wide / reverse */
  key: string;
  label?: string;
  prompt?: string;
  /** 已出图的绝对路径 */
  image?: string | null;
  error?: string | null;
  prompt_used?: string;
  /** 本视角出图是否带了参考图：edits=以正面/参考图为准，text_only=纯文生图，self=正面本身 */
  reference_mode?: "edits" | "text_only" | "self" | string | null;
  /** 参考图文件名（reference_mode=edits 时有值） */
  reference_from?: string | null;
}

/** 资产多视角设定板（后端 asset 阶段返回） */
export interface AssetSheet {
  /** 一致性提示词：不可变外观的一句话 */
  anchor: string;
  views: AssetView[];
  /** 资产说明（可选，模型给才回填，不覆盖人工写的描述） */
  description?: string;
  /** G-17：角色结构化造型（模型回传的九项；6 项必填不齐时后端会阻断并清空 anchor/views） */
  look?: Partial<Record<"gender" | "age" | "body" | "face" | "hair" | "top" | "bottom" | "shoes" | "extras", string>> | null;
  /** 后端有效性校验：非空表示该提示词无效（纯符号/过短/单字符重复/造型 6 项缺项），前端不得写库 */
  invalid_reason?: string;
}

/** 设定板批量出图结果 */
export interface AssetSheetResult {
  ok: boolean;
  table: string;
  id: string;
  total: number;
  done: number;
  failed: number;
  views: AssetView[];
  ref_images: string;
  error: string;
  provider: string;
  size: string;
  /** 角色页图片生成设置：真实生效质量/比例/参考图上限与通道能力降级说明 */
  quality?: string;
  ratio?: string;
  negative_prompt?: string;
  ref_limit?: number;
  downgrade?: string[];
  record?: Record<string, unknown>;
}

/** 角色页「图片生成设置」透传给 asset_sheet_generate / asset_image_generate 的参数 */
export interface AssetGenOpts {
  providerId?: string;
  model?: string;
  negativePrompt?: string;
  quality?: string;
  ratio?: string;
  refPaths?: string[];
  size?: string;
}

/* ------------------------------------------------------------------ *
 * 参考图影响面（后端 refimage.rs::casting_impact）
 * ------------------------------------------------------------------ */

/** 单镜「当前这张图有没有参考这一版参考图」的判定 */
export interface CastingImpactShot {
  shot_id: string;
  episode_id: string;
  episode_index: number;
  index_no: number | null;
  image_path: string;
  /** ok=带了参考图 / text=纯文生图（靠提示词文字锁外观）/ stale=确定没用这版定妆 / no_image=还没图 / unknown=拿不准 */
  status: "ok" | "text" | "stale" | "no_image" | "unknown";
  reason: string;
  description: string;
}

export interface CastingImpact {
  character_id: string;
  name: string;
  project_id: string;
  /** 当前采用的参考图路径，空 = 还没采用参考图 */
  adopted: string;
  counts: { total: number; ok: number; text: number; stale: number; no_image: number; unknown: number };
  shots: CastingImpactShot[];
}
