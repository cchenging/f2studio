/* ------------------------------------------------------------------ *
 * P7-2 提示词组装器（后端 prompt_build.rs）
 * ------------------------------------------------------------------ */

/** 七段结构里的一段（text 为空表示该段没素材，前端分段视图按 key 渲染） */
export interface PromptPart {
  /** image：subject/cast/action/scene/framing/light/style；video：subject/action/emotion/camera/duration/exclude */
  key: string;
  label: string;
  text: string;
  /** 该段字数（按字符数算，与后端 clen 同口径） */
  len: number;
  /** 该段取材自哪些库字段，便于用户定位「这句是从哪来的」 */
  sources: string[];
  /** true = 老镜头新字段为空时的回退素材，前端可打淡色 */
  fallback: boolean;
}

/** 超上限时被截断的段落（截断优先级：场景陈设 > 光位 > 造型状态） */
export interface PromptTrim {
  key: string;
  from: number;
  to: number;
  dropped: number;
}

/** 单镜组装结果（`shot_prompt_build` 原样返回） */
export interface PromptBuildResult {
  ok: boolean;
  shot_id: string;
  index_no?: number | null;
  target: "image" | "video";
  mode: "dry_run" | "write";
  prompt: string;
  len: number;
  parts: PromptPart[];
  /** 目标字数区间（image 110–190 / video 60–120） */
  band: { min: number; max: number };
  /** 体检结果：issues 硬失败、warnings 软告警；宽区间 image 100–210 / video 50–140 */
  checks: { len: number; min: number; max: number; issues: string[]; warnings: string[]; ok: boolean };
  trimmed: PromptTrim[];
  /** 出场角色的提示词清单（姓名 + 提示词原句，提示词必须逐字出现在文本里） */
  anchors: { name: string; anchor: string }[];
  /** 缺提示词的角色姓名：该去补哪个人 */
  missing_anchor: string[];
  style_applied: boolean;
  /** 快照指纹与当前素材对不上（或从没组装过）→ 提示词已过期，建议重装 */
  stale: boolean;
  /** write 模式下是否真的写库了 */
  written: boolean;
  prompt_auto: number;
  /** 写回前目标提示词是否为空（空 = 还没组装过） */
  prompt_empty: boolean;
  /** 没写入的原因（目前只有「手改保留」） */
  skipped?: string;
  /** 组装快照（写库时落 shot.prompt_meta[target]，含 lens / parts / band / trimmed 等） */
  meta: Record<string, unknown>;
}

/** 本集批量组装的逐镜报告 */
export interface PromptBuildEpisodeRow {
  shot_id: string;
  index_no?: number | null;
  ok: boolean;
  len: number;
  issues: string[];
  warnings?: string[];
  stale?: boolean;
  written: boolean;
  skipped?: string | null;
  prompt?: string | null;
}

/** 本集批量组装结果（`shot_prompt_build_episode` 原样返回） */
export interface PromptBuildEpisodeResult {
  ok: boolean;
  episode_id: string;
  target: "image" | "video";
  mode: "dry_run" | "write";
  only: "missing" | "all" | "stale";
  rows: PromptBuildEpisodeRow[];
  stats: {
    /** 集内镜头总数（含软删） */
    total: number;
    /** 参与组装的镜头数 */
    processed: number;
    ok: number;
    failed: number;
    written: number;
    /** 跳过总数 = 手改保留 + 未命中 only 条件 */
    skipped: number;
    skipped_manual: number;
    skipped_deleted: number;
    in_range: number;
    /** 落在目标区间的比例（0–1，两位小数） */
    in_range_ratio: number;
    len_min: number;
    len_max: number;
    len_avg: number;
    band: { min: number; max: number };
  };
}
