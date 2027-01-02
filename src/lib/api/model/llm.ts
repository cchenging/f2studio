import type { Episode, Shot } from "./base";
import type { LlmScene } from "./provider";
import type { AssetSheet } from "./assetview";
import type { CastAuto, SettingPayload, ShotCastRow, ShotDraft } from "./production";

export interface LlmResult {
  ok: boolean;
  scene: LlmScene;
  text: string;
  model: string;
  provider: string;
  latency_ms: number;
  parsed?: SettingPayload;
  /** 仅 asset 阶段：一致性提示词 + 多视角提示词 */
  asset_sheet?: AssetSheet;
  /** 仅 character_design 阶段：分段角色设计提示词 + 负向提示词 + 局部细节格 */
  character_design?: { prompt?: string; negative_prompt?: string; detail_cells?: string[] };
  /** 仅 cast 阶段：角色卡（小传 + 形象提示词 + 各视角提示词 + 音色建议） */
  cast?: CastAuto;
  /** 仅 topic 阶段：后端切好的结构化方案数组 */
  options?: TopicOption[];
  /** 仅 shot 阶段：后端解析出的结构化镜头数组 */
  shots?: ShotDraft[];
  /** 仅 shot_fix 阶段：单镜返工重写出来的两段提示词 */
  fix?: { image_prompt?: string; video_prompt?: string; note?: string };
  /** 仅 crew_intent 阶段：解析出的一句话动作（action 为空串表示目录里没有对应动作） */
  crew?: { action?: string; args?: Record<string, unknown>; why?: string };
  /** shot_cast 的结构化结果：每条 = 一镜的出场角色判定 */
  shot_cast?: ShotCastRow[];
  usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } | null;
  /** 上游结束原因：stop=正常结束，length=被 max_tokens 截断 */
  finish_reason?: string;
  /** 模型没吐正文、只在思考过程里给了内容时后端退回用 reasoning 兜，这里为 true */
  from_reasoning?: boolean;
  /** 是否疑似被截断（finish_reason=length，或 JSON 括号不配平） */
  truncated?: boolean;
  /** 解析失败时后端把上游原始返回落盘的路径（temp\llm_raw_<scene>_<时间戳>.txt） */
  raw_path?: string;
  /** 解析失败的具体原因（截断 / 只吐思考 / 括号不配平 / 结构缺失） */
  parse_error?: string;
  /** 实际请求次数（1=一次成功，2=触发了自动纠正重试） */
  attempts?: number;
  /** 是否发生过自动纠正重试 */
  retried?: boolean;
  /** 上游不认 response_format 时是否已自动去掉该字段重发 */
  response_format_dropped?: boolean;
  /** 本次实际走的契约路径：tool / json_object / prompt */
  contract_mode?: "tool" | "json_object" | "prompt" | string;
  /** 字段级校验错误（missing_fields / field_constraint） */
  contract_errors?: Record<string, unknown>[];
  /** tool 模式下实际调用的函数名 */
  contract_tool?: string | null;
}

/** 选题阶段的一个候选方案 */
export interface TopicOption {
  index: number;
  name: string;
  selling: string;
  conflict: string;
  hooks: string;
  raw: string;
}

export interface ImageResult {
  ok: boolean;
  path: string;
  /** 本次是否真的带了参考图（参考图）出图 */
  reference_used?: boolean;
  reference_mode?: "edits" | "text_only" | string;
  reference_paths?: string[];
  reference_labels?: string[];
  reference_dropped?: string[];
  /** P6-3：没有 adopted 参考图 / 表里还没照片时的回退原因 */
  reference_fallback?: string[];
  /** 降级原因：走了纯文生图时写明为什么 */
  reference_downgrade?: string | null;
  /** 纯文生图下是否给提示词加了「角色一致性硬约束」（靠文字锁外观，不是靠参考图） */
  text_anchor_on?: boolean;
  /** P6-2：草案原因（空 / null = 正式图）。非空时这张图不进合成 */
  draft?: string | null;
  version_no: number;
  provider: string;
  model: string;
  prompt: string;
  bytes: number;
  latency_ms: number;
}

export interface VideoResult {
  ok: boolean;
  path: string;
  version_no: number;
  provider: string;
  model: string;
  prompt: string;
  bytes: number;
  task_id: string;
  task_status: string;
  latency_ms: number;
  /** 一致性口径：ref 张数 / 参考模式 */
  reference_mode?: "reference_images" | "text_only" | string;
  reference_images?: number;
  /** G-19：首/尾帧送达方式（inline_base64 / local_proxy / local_proxy_public / ignored / none） */
  frame_mode?: string;
  frames_sent?: string[];
  frames?: import("./production").VideoFramePlan | null;
  duration?: import("./production").VideoDurationPlan;
  duration_note?: string;
}

export interface TtsResult {
  ok: boolean;
  /** 音频落盘路径（后端同时写回 shot.audio_path） */
  path: string;
  audio_path: string;
  audio_duration: number | null;
  /** 写库后的镜头记录：界面以此为准，避免和库里不一致 */
  shot: Shot | null;
  bytes: number;
  provider: string;
  voice: string;
  /** 这次用了谁的音色：character / project_default / global / explicit */
  voice_source?: string;
  voice_character?: string;
  /** 实际申请的语速 */
  rate?: number | null;
  /** 语速是否真的作用到了音频（ffmpeg atempo 后处理） */
  rate_applied?: boolean;
  /** 语速实现方式说明 */
  rate_method?: string;
  audio_source?: string;
  format: string;
  text: string;
  sid: string;
  latency_ms: number;
  /** 回写后的镜头时长（= audio_duration + 0.15 留白，clamp 到成片口径），三处口径统一用这个 */
  duration_sec?: number | null;
  /** 重配音时是否删掉了被替换的旧音频文件（仅当没有别的镜头引用它） */
  replaced_audio_removed?: boolean;
  /** G-20：表情/语气参数能力与实际下发字段 */
  expression?: import("../../voiceExpression").VoiceExpression | null;
  expression_note?: string;
  /** G-20：多角色对白自动分轨 */
  tracks?: import("../../voiceExpression").VoiceTrack[];
  track_count?: number;
  track_mixed?: boolean;
  track_mix_path?: string | null;
  lip_sync?: import("../../voiceExpression").VoiceLipSync | null;
  audio_tracks?: string | null;
}

export interface AssetImageResult {
  ok: boolean;
  table: string;
  id: string;
  path: string;
  prompt: string;
  provider: string;
  bytes: number;
  /** 角色页图片生成设置：真实生效尺寸/质量/比例/参考图数与降级说明 */
  size?: string;
  quality?: string;
  ratio?: string;
  negative_prompt?: string;
  ref_count?: number;
  ref_limit?: number;
  downgrade?: string[];
}

export interface ComposeResult {
  ok: boolean;
  path: string;
  shots: number;
  videos?: number;
  images?: number;
  skipped: number;
  duration_sec: number;
  width: number;
  height: number;
  fps: number;
  bytes: number;
  /** 实际烧进画面 / 备查的 srt 文件路径（后端落盘） */
  srt_path?: string | null;
  /** 字幕是否真的烧进画面 */
  subtitle_burned?: boolean;
  /** 本次合成顺带把 shot.duration_sec 对齐到配音口径的镜头数（幂等，重复合成为 0） */
  duration_synced?: number;
  bgm?: string | null;
  bgm_volume?: number;
  /** 混进成片的配音段数 */
  voice_shots?: number;
  /** 没有配音、静音留白的镜号 */
  silent_shots?: number[];
  /** P6-2：因「草案（参考待绑定）」被排除在合成之外的镜头 */
  draft_excluded?: { index_no: number; reason: string }[];
  /** 被排除的草案镜头数 */
  draft_excluded_count?: number;
  /** 音频分流统计：视频原音 / 配音 / 静音 各多少镜 */
  audio_stats?: { video_native: number; tts: number; none: number };
  /** 每镜的音频来源明细 */
  audio_sources?: { idx: number; source: string; has_audio: boolean }[];
  /** BGM 取自素材库时的素材名 */
  bgm_asset_name?: string;
  /** 实际生效的转场：cut / fade */
  transition?: "cut" | "fade";
  /** 叠化单段时长（秒），硬切为 0 */
  fade_sec?: number;
  /** 各镜时长算术和（未扣叠化重叠），用于核对 timeline - fade×(n-1) = duration_sec */
  timeline_sec?: number;
  /** 实际生效的字幕格式 */
  subtitle_style?: "srt" | "ass";
  /** 落盘的字幕文件（srt 或 ass，按 subtitle_style 决定） */
  subtitle_file?: string | null;
  /** 写完库后的 episode 记录（成片路径 / 时长 / 流数 / 配音段数 / 字幕 / 生成时间都在这里） */
  episode?: Episode | null;
  nb_streams?: number;
  video_codec?: string;
  audio_codec?: string;
  mean_volume_db?: number | null;
  log: string;
}

export interface FfmpegProbe {
  ok: boolean;
  ffmpeg: string | null;
  ffprobe: string | null;
  hint: string;
}
