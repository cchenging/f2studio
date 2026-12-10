export type ID = string;

export interface Row {
  id: ID;
  created_at?: string;
  updated_at?: string;
}

export interface Project extends Row {
  title: string;
  logline?: string;
  style_prompt?: string;
  status?: string;
  genre?: string;
  platform?: string;
  topic?: string;
  world?: string;
  /** 选题阶段生成的多个方案（JSON 字符串数组，供「三选一」使用） */
  topic_options?: string;
  /** 已选定的方案序号（1 起） */
  topic_pick?: string;
}

export interface Episode extends Row {
  project_id: ID;
  index_no: number;
  title: string;
  outline?: string;
  script?: string;
  status?: string;
  /** 最近一次成片的路径（compose 成功后回写，重开应用也能看到） */
  compose_path?: string | null;
  /** 最近一次成片的实际时长（秒，ffprobe 口径） */
  compose_duration_sec?: number | null;
  /** 成片流数量（正常为 2：视频 + 音频） */
  compose_streams?: number | null;
  /** 成片里混进的配音段数 */
  compose_voice_shots?: number | null;
  /** 成片是否烧了字幕（1/0） */
  compose_subtitle?: number | null;
  /** 成片生成时间 */
  compose_at?: string | null;
  /** 正文指纹：保存正文时计算，拆镜写进 shot.source_script_hash */
  script_hash?: string | null;
}

export interface Shot extends Row {
  episode_id: ID;
  scene_id?: ID | null;
  index_no: number;
  description?: string;
  dialogue?: string;
  shot_size?: string;
  /** 运镜：固定/推/拉/摇/移/跟/升降 */
  camera?: string;
  /**
   * P7-1 机位/视角：平视正面/平视侧面/过肩/主观视角/背面/俯拍/仰拍/低角度/高角度。
   * 与 camera（运镜）正交：camera 管「镜头怎么动」，它管「从哪儿拍」。
   */
  camera_position?: string | null;
  /** P7-1 连续动作：「起手姿态 → 终态」，≤40 字 */
  action?: string | null;
  /** P7-1 情绪：「起始 → 结束」，≤20 字 */
  emotion?: string | null;
  /** P7-1 光位与光线质感，≤30 字 */
  lighting?: string | null;
  /** P7-1 本镜补充陈设，≤40 字 */
  scene_note?: string | null;
  /** P7-1 造型状态 JSON 字符串：[{"id":"ch_x","state":"..."}] */
  cast_state?: string | null;
  /** P7-1 提示词来源：1=系统产出（可重装/可被重建覆盖），0=人工改过（重建不得覆盖） */
  prompt_auto?: number | null;
  video_prompt_auto?: number | null;
  /** P7-1 提示词组装快照 JSON（P7-2 组装器写入，P7-1 仅建列不写） */
  prompt_meta?: string | null;
  duration_sec?: number;
  prompt?: string;
  /** 生视频提示词：写运镜与动作起止，优先级高于 prompt */
  video_prompt?: string;
  status?: string;
  image_path?: string | null;
  video_path?: string | null;
  /** 配音音频绝对路径（tts_generate 落盘后写回），未配音时为 null */
  audio_path?: string | null;
  /** 配音真实时长（秒），由 ffprobe 读出；取不到时长时为空 */
  audio_duration?: number | null;
  /** 拆镜时 episode.script 的指纹：与 episode.script_hash 不一致说明分镜已过期 */
  source_script_hash?: string | null;
  /** 软删标记：重建镜头时旧行不物理删除，避免磁盘产物变孤儿 */
  deleted_at?: string | null;
  /** 角色 id 引用（JSON 数组字符串）：角色改名不再影响已拆镜头 */
  character_ids?: string | null;
  /** 当前采用的产物来自哪个生成任务 */
  adopted_from_task_id?: string | null;
  /** 音频来源：tts（配音）/ video_native（视频自带音轨）/ none（静音） */
  audio_source?: "tts" | "video_native" | "none" | string | null;
  /**
   * P6-2：当前采用的画面是草案（参考待绑定）→ 1，合成时会被跳过。
   * 0 / 空 = 正式画面。
   */
  image_draft?: number | null;
}

/** 角色音色配置（同角色只有一个 adopted） */
export interface VoiceProfile extends Row {
  project_id?: string | null;
  character_id?: string | null;
  provider_id?: string | null;
  voice?: string | null;
  rate?: number | null;
  pitch?: number | null;
  emotion?: string | null;
  language?: string | null;
  note?: string | null;
  adopted?: number | null;
}

/** 音频素材库条目 */
export interface MediaAsset extends Row {
  project_id?: string | null;
  kind?: "bgm" | "sfx" | "opening" | "ending" | "transition" | string;
  name?: string | null;
  path?: string | null;
  duration_sec?: number | null;
  tags?: string | null;
  note?: string | null;
}

/** 变更台账：AI 写内容时留下的可回滚记录 */
export interface WorkingChange extends Row {
  resource_type?: string;
  resource_id?: string;
  resource_path?: string;
  field?: string;
  change_type?: string;
  source?: string;
  summary?: string;
  old_text?: string | null;
  new_text?: string | null;
  base_version?: string | null;
  status?: "active" | "accepted" | "rejected" | "superseded" | string;
  created_at?: string;
}

/** 镜头候选产物：生成只追加候选，采用才改 shot.image_path */
export interface ShotAsset extends Row {
  shot_id: string;
  kind?: string;
  path?: string;
  task_id?: string | null;
  adopted?: number | null;
  prompt?: string | null;
  /** P6-2：草案原因，空 = 正式。目前只有「参考待绑定」 */
  draft?: string | null;
  created_at?: string;
}

/**
 * P6-1：统一照片表 asset_photos（角色 / 道具 / 场景共表，一行一张照片）。
 * 同一资产同时只能有一张 adopted（库级部分唯一索引兜底）。
 */
export interface AssetPhoto extends Row {
  project_id?: string | null;
  asset_type?: "character" | "prop" | "location" | string;
  asset_id?: string | null;
  /** 用户可改的显示名：正面 / 45° 侧面 / 参考图3 … */
  name?: string | null;
  path?: string | null;
  /** 视角 key：front / side / back / face / detail / angle45 / wide / reverse */
  view_key?: string | null;
  adopted?: number | null;
  /** gen（本工具生成）/ upload（用户导入）/ from_shot（分镜采用后回流） */
  source?: "gen" | "upload" | "from_shot" | string | null;
  /** source=from_shot 时记录来源镜头 */
  source_shot_id?: string | null;
  width?: number | null;
  height?: number | null;
  deleted_at?: string | null;
}

/** P6-1：资产就绪状态（`asset_list` 在每行上附加的字段） */
export interface AssetReadiness {
  /** 外观提示词非空（优先一致性锚点 sheet_prompt，未生成时退 appearance） */
  prompt_ready?: boolean;
  /** 有 adopted 照片（照片表还没有该资产的图时回退读取 casting_ref） */
  casting_adopted?: boolean;
  /** 未软删照片数（照片表为空时回退按 ref_images 统计） */
  photo_count?: number;
  /** prompt_ready && casting_adopted */
  ready?: boolean;
  /** 当前定妆照路径（照片表 adopted 优先；表为空时回退旧 casting_ref） */
  adopted_path?: string;
  /** 还缺什么：prompt（外观提示词）/ casting（定妆照） */
  missing?: ("prompt" | "casting")[];
}

/** P6-1 分镜门禁：本集关联角色的就绪快照（`episode_asset_readiness`） */
export interface EpisodeAssetReadiness {
  ok: boolean;
  episode_id: string;
  project_id?: string;
  shot_count: number;
  /** 本集分镜实际用到的角色及其就绪状态 */
  characters: (AssetReadiness & { id: string; name: string })[];
  /** 未就绪角色名（界面直接列名） */
  not_ready: string[];
  /** 没绑定任何角色的镜头号（历史数据常见；门禁无从判定，不等于已就绪） */
  unbound_shots: number[];
  /** 存在未就绪角色 → true（批量出图前要确认） */
  blocked: boolean;
}

export interface Character extends Row {
  project_id: ID;
  name: string;
  role?: string;
  appearance?: string;
  ref_images?: string;
  /** 采用的定妆图（三视图拼片路径）：出图时优先拿它当参考图 */
  casting_ref?: string | null;
  voice?: string;
  identity?: string;
  personality?: string;
  goal?: string;
  /** 一致性锚点：多视角出图时强制前置的外观锁 */
  sheet_prompt?: string;
  /** 多视角设定板：JSON 数组，[{ key, label, prompt, image?, error? }] */
  views_json?: string;
}

export type ProviderKind = "text" | "image" | "video" | "tts";

export interface ProviderConfig extends Row {
  kind: ProviderKind;
  name: string;
  base_url: string;
  api_key_masked?: string;
  model: string;
  concurrency: number;
  price_in?: number;
  price_out?: number;
  timeout_sec: number;
  priority: number;
  enabled: number;
  extra?: string;
}

export interface ModelInfo {
  id: string;
  owned_by?: string;
}

export interface ProviderTestResult {
  ok: boolean;
  message: string;
  latency_ms: number;
  url?: string;
  models?: ModelInfo[];
}

/** 未保存的通道也能直接探测 / 拉模型列表 */
export interface ProbeInput {
  id?: string;
  base_url?: string;
  api_key?: string;
  timeout_sec?: number;
}

/** 存储位置（数据库 / 导出 / 素材） */
export interface StorageInfo {
  ok: boolean;
  root: string;
  /** 当前真正在用的库文件绝对路径。重启后"数据消失"多半是它跟你以为的不是同一个 */
  db_path: string;
  db_exists?: boolean;
  db_size?: number;
  project_count?: number;
  exports_dir: string;
  assets_dir: string;
  images_dir: string;
  videos_dir: string;
  refs_dir: string;
  default_root: string;
  legacy_root: string;
  cfg_path: string;
  /** 启动日志路径：回退根目录、迁移、退出落盘都会记在这里 */
  log_path?: string;
  /** 非空说明启动时自动换过库（exe 同级不可写 / storage.json 指向不可写目录） */
  fallback_reason?: string;
  /** 非空说明本次启动做过数据迁移 */
  migrate_note?: string;
  is_default: boolean;
  writable: boolean;
  moved?: number;
  message?: string;
}

export type LlmScene = "topic" | "setting" | "plan" | "outline" | "script" | "shot" | "shot_fix" | "asset";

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
}

/** 资产多视角设定板（后端 asset 阶段返回） */
export interface AssetSheet {
  /** 一致性锚点：不可变外观的一句话 */
  anchor: string;
  views: AssetView[];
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
  record?: Record<string, unknown>;
}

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
  /** 出场角色的锚点清单（姓名 + 锚点原句，锚点必须逐字出现在文本里） */
  anchors: { name: string; anchor: string }[];
  /** 缺锚点的角色姓名：该去补哪个人 */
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

/* ------------------------------------------------------------------ *
 * P7-3 / P7-5 / P7-6：分镜页聚合读命令（shot_panel.rs）
 * ------------------------------------------------------------------ */

/** 角色照片墙的一张（asset_photos 行） */
export interface ShotCastPhoto {
  id: string;
  path: string;
  name: string;
  view_key: string;
  adopted: boolean;
  source: string;
  source_shot_id: string;
}

/** 本镜角色条里的一行 */
export interface ShotCastCharacter {
  /** 与 shot.character_ids 同序（1 起） */
  order: number;
  id: string;
  name: string;
  role: string;
  /** 角色行是否还在（删掉的角色会是 false） */
  exists: boolean;
  /** 就绪 = 有外观锚点 && 已采用定妆照（assets::readiness 口径） */
  ready: boolean;
  prompt_ready: boolean;
  casting_adopted: boolean;
  photo_count: number;
  adopted_path: string;
  /** 缺项：prompt / casting / deleted */
  missing: string[];
  anchor: string;
  anchor_len: number;
  photos: ShotCastPhoto[];
  ref_paths: string[];
}

/** 本镜场景信息（scene_id 优先，回退文案匹配） */
export interface ShotSceneInfo {
  bound: boolean;
  scene_id: string;
  id: string;
  name: string;
  appearance: string;
  atmosphere: string;
  /** scene_id / name / atmosphere / none */
  matched_by: "scene_id" | "name" | "atmosphere" | "none" | string;
  note: string;
  ref_path: string;
  ref_exists: boolean;
  photo_count: number;
  fallback: string | null;
}

/** `shot_cast_panel` 返回 */
export interface ShotCastPanel {
  ok: boolean;
  shot_id: string;
  index_no: number;
  episode_id: string;
  /** 定妆抽屉里「设为定妆」需要它，前端不要猜 */
  project_id: string;
  characters: ShotCastCharacter[];
  character_count: number;
  unbound: boolean;
  not_ready: string[];
  missing_anchor: string[];
  all_ready: boolean;
  scene: ShotSceneInfo;
}

/** 参考集预览里某个角色的取图结果 */
export interface ShotRefPreviewCharacter {
  id: string;
  name: string;
  role: string;
  ready: boolean;
  /** adopted / first / legacy / none */
  used: "adopted" | "first" | "legacy" | "none" | string;
  path: string;
  photos: number;
  note: string | null;
  /** 是否真的进了这次的参考集（≤2 角色） */
  in_set: boolean;
}

/** `shot_reference_preview` 返回（与 build_reference_set 同口径） */
export interface ShotRefPreview {
  ok: boolean;
  shot_id: string;
  index_no: number;
  episode_id: string;
  project_id: string;
  mode: string;
  /** 参考集非空 → 可出正式图 */
  can_go: boolean;
  block_reason: string | null;
  /** 非空表示这一镜出图会被标成草案（参考待绑定） */
  draft_reason: string | null;
  characters: ShotRefPreviewCharacter[];
  location: { id: string; name: string; matched: string; path: string; note: string | null };
  paths: string[];
  labels: string[];
  sheets: string[];
  dropped: string[];
  fallback: string[];
  /** 预览拼图（把这次真正会用到的图横排拼一张） */
  sheet: { path: string; width: number; height: number; bytes: number; error: string | null };
}

/** 单镜七维状态（§7.1） */
export interface ProductionPlanDims {
  content: "empty" | "partial" | "scripted" | "stale" | string;
  binding: "bound" | "unbound" | string;
  casting: "cast_missing" | "cast_ready" | "n/a" | string;
  image: "no_image" | "image_draft" | "image_ok" | string;
  adopt: "auto" | "manual" | string;
  audio: "no_audio" | "audio_ok" | "n/a" | string;
  video: "no_video" | "video_ok" | string;
}

/** 本集生产向导里的一镜 */
export interface ProductionPlanShot {
  shot_id: string;
  index_no: number;
  duration_sec: number;
  dims: ProductionPlanDims;
  gaps: string[];
  can_compose: boolean;
  draft_reason: string | null;
  characters: string[];
  scene_id: string;
}

/** 向导步骤（前端按顺序调用现有命令，不做一键跑完） */
export interface ProductionPlanStep {
  kind: "rebind" | "anchor" | "casting" | "image" | "audio" | "video" | string;
  label: string;
  count: number;
  blocked: boolean;
  reason?: string | null;
  items: (string | number)[];
}

/** `episode_production_plan` 返回 */
export interface EpisodeProductionPlan {
  ok: boolean;
  episode_id: string;
  project_id: string;
  script_hash: string;
  shots: ProductionPlanShot[];
  stats: {
    total: number;
    scripted: number;
    bound: number;
    cast_ready: number;
    image_ok: number;
    image_draft: number;
    no_image: number;
    audio_ok: number;
    video_ok: number;
    can_compose: number;
    unbound: number;
  };
  steps: ProductionPlanStep[];
  blocked: boolean;
  can_compose: boolean;
}

/** T0-2 脏标记：单个节点的三态（unknown 表示指纹缺失 / 还没有产物，**不能当正常**） */
export interface StalenessNode {
  /** setting | outline | script | shots | images | videos | compose */
  key: string;
  label: string;
  state: "fresh" | "stale" | "unknown" | string;
  detail: string;
}

/** `episode_staleness_report` 返回：本集逐节点过期报告（只读） */
export interface EpisodeStalenessReport {
  ok: boolean;
  episode_id: string;
  project_id: string;
  checked_at: string;
  nodes: StalenessNode[];
  summary: { fresh: number; stale: number; unknown: number };
  stale_keys: string[];
  unknown_keys: string[];
}

/** `shot_scene_bind` 返回（location_id 传空串表示解绑） */
export interface ShotSceneBindResult {
  ok: boolean;
  shot_id: string;
  scene_id: string;
  unbound: boolean;
  location:
    | {
        id: string;
        name: string;
        appearance: string;
        atmosphere: string;
        ref_path: string;
        ref_exists: boolean;
        fallback: string | null;
      }
    | null;
  shot_updated_at: string | null;
}

/** 分镜阶段模型返回的单镜草稿（字段名与 llm.rs 的 shot 输出约定一致） */
export interface ShotDraft {
  index_no?: number;
  scene?: string;
  shot_size?: string;
  camera?: string;
  /** P7-1 机位/视角（白名单外的值由 llmShotsToRows 兜回平视正面） */
  camera_position?: string;
  /** P7-1 连续动作：「起手姿态 → 终态」 */
  action?: string;
  /** P7-1 情绪：「起始 → 结束」 */
  emotion?: string;
  /** P7-1 光位与光线质感 */
  lighting?: string;
  /** P7-1 本镜补充陈设 */
  scene_note?: string;
  /** P7-1 造型状态：[{"id":"ch_x","state":"..."}]；也容忍被写成 JSON 字符串 */
  cast_state?: { id?: string; state?: string }[] | string;
  duration_sec?: number;
  description?: string;
  dialogue?: string;
  image_prompt?: string;
  video_prompt?: string;
}

export interface SettingCharacter {
  name?: string;
  role?: string;
  identity?: string;
  personality?: string;
  appearance?: string;
  goal?: string;
}

export interface SettingPayload {
  world?: string;
  characters?: SettingCharacter[];
  props?: { name?: string; desc?: string; function?: string }[];
  locations?: { name?: string; desc?: string; atmosphere?: string }[];
}

export interface LlmResult {
  ok: boolean;
  scene: LlmScene;
  text: string;
  model: string;
  provider: string;
  latency_ms: number;
  parsed?: SettingPayload;
  /** 仅 asset 阶段：一致性锚点 + 多视角提示词 */
  asset_sheet?: AssetSheet;
  /** 仅 topic 阶段：后端切好的结构化方案数组 */
  options?: TopicOption[];
  /** 仅 shot 阶段：后端解析出的结构化镜头数组 */
  shots?: ShotDraft[];
  /** 仅 shot_fix 阶段：单镜返工重写出来的两段提示词 */
  fix?: { image_prompt?: string; video_prompt?: string; note?: string };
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
  /** 本次是否真的带了参考图（定妆图）出图 */
  reference_used?: boolean;
  reference_mode?: "edits" | "text_only" | string;
  reference_paths?: string[];
  reference_labels?: string[];
  reference_dropped?: string[];
  /** P6-3：没有 adopted 定妆照 / 表里还没照片时的回退原因 */
  reference_fallback?: string[];
  /** 降级原因：走了纯文生图时写明为什么 */
  reference_downgrade?: string | null;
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
}

export interface AssetImageResult {
  ok: boolean;
  table: string;
  id: string;
  path: string;
  prompt: string;
  provider: string;
  bytes: number;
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

/** 阶段技能包清单项（对应 Rust skills.rs 的 list()） */
export interface SkillItem {
  stage: string;
  file: string;
  title: string;
  loaded: boolean;
}

export interface SkillList {
  /** 运行期真实生效的技能包目录，空串表示未找到 */
  dir: string;
  count: number;
  items: SkillItem[];
}

/** 某阶段实际注入模型的提示词全文（通用铁律 + 阶段方法） */
export interface SkillPreview {
  stage: string;
  chars: number;
  text: string;
}

const TAURI = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (TAURI) {
    const mod = await import("@tauri-apps/api/core");
    return mod.invoke<T>(cmd, args);
  }
  return mockInvoke<T>(cmd, args);
}

export const isTauri = () => TAURI;

/** 把本地绝对路径转成 webview 可加载的 asset 协议地址（仅桌面版有效） */
export function assetUrl(p?: string | null): string {
  const path = String(p ?? "").trim();
  if (!path) return "";
  // 浏览器预览模式下出图通路返回的是 data URL，直接交给 <img>。
  if (/^(?:data|blob|mock):/i.test(path)) return path;
  if (!TAURI) return "";
  return `http://asset.localhost/${encodeURIComponent(path)}`;
}

/* ------------------------------------------------------------------ *
 * browser fallback store (vite dev / preview 无 Tauri 时可用)
 * ------------------------------------------------------------------ */
const LS_KEY = "f2studio.mockdb.v1";

/**
 * 浏览器预览模式的技能包兜底：直接读源码目录里的 .md 原文。
 * 桌面版仍以 Rust 的 skill_list / skill_preview 为准（那才是运行期真实生效的文本）。
 */
const RAW_SKILLS = import.meta.glob("../../src-tauri/resources/skills/*.md", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

/** 文件名 → 原文，key 只留文件名，例如 10-asset.md */
function rawSkill(file: string): string {
  for (const [path, text] of Object.entries(RAW_SKILLS)) {
    if (path.endsWith(`/${file}`)) return String(text ?? "").trim();
  }
  return "";
}

/** 与 Rust STAGES 保持一致：阶段键 → 文件名 */
const SKILL_FILES: [string, string][] = [
  ["topic", "01-topic.md"],
  ["setting", "02-setting.md"],
  ["plan", "03-plan.md"],
  ["outline", "04-outline.md"],
  ["script", "05-script.md"],
  ["shot", "06-shot.md"],
  ["image", "07-image.md"],
  ["video", "08-video.md"],
  ["review", "09-review.md"],
  ["asset", "10-asset.md"],
];

function mockSkillList(): SkillList {
  const items: SkillItem[] = SKILL_FILES.map(([stage, file]) => {
    const text = rawSkill(file);
    const title =
      text
        .split(/\r?\n/)
        .find((l) => l.trimStart().startsWith("#"))
        ?.replace(/^#+/, "")
        .trim() || file;
    return { stage, file, title, loaded: !!text };
  });
  return { dir: "（浏览器预览：读取源码副本 src-tauri/resources/skills）", count: items.length, items };
}

function mockSkillPreview(stage: string): SkillPreview {
  const key = stage.trim().toLowerCase();
  const hit = SKILL_FILES.find(([s]) => s === key);
  const common = rawSkill("00-common.md");
  const own = hit ? rawSkill(hit[1]) : "";
  const text = [common, own].filter(Boolean).join("\n\n");
  return { stage, chars: text.length, text };
}

type MockDb = Record<string, Record<string, unknown>[]>;

function loadMock(): MockDb {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (raw) return JSON.parse(raw) as MockDb;
  } catch {
    /* ignore */
  }
  return {};
}

function saveMock(db: MockDb) {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(db));
  } catch {
    /* ignore */
  }
}

/* ---- browser preview：假出图通路（只在本机 dev / preview 生效） ---- */
const mockSleep = (ms: number) => new Promise<void>((res) => setTimeout(res, ms));

function mockParseViews(raw: unknown): AssetView[] {
  if (Array.isArray(raw)) return raw as AssetView[];
  const text = String(raw ?? "").trim();
  if (!text) return [];
  try {
    const v = JSON.parse(text);
    if (Array.isArray(v)) return v as AssetView[];
    if (v && Array.isArray((v as { views?: AssetView[] }).views)) return (v as { views: AssetView[] }).views;
  } catch {
    /* ignore */
  }
  return [];
}

function mockImagePath(name: string, key: string): string {
  return "mock://" + encodeURIComponent(name) + "/" + encodeURIComponent(key);
}

async function mockAssetSheet(table: string, id: string, incoming?: AssetView[] | null): Promise<AssetSheetResult> {
  const db = loadMock();
  const rows = (db[table] ??= []);
  const idx = rows.findIndex((r) => String(r.id) === String(id));
  if (idx < 0) throw new Error("找不到记录：" + table + "/" + id);
  const rec = rows[idx] as Record<string, unknown>;
  const stored = mockParseViews(rec.views_json);
  const plan = incoming && incoming.length > 0 ? incoming : stored;
  const merged: AssetView[] = stored.map((v) => ({ ...v }));
  const name = String(rec.name ?? id);
  let done = 0;
  for (const v of plan) {
    if (!String(v.prompt ?? "").trim()) continue;
    await mockSleep(520 + Math.round(Math.random() * 420));
    const one: AssetView = { key: v.key, label: v.label, prompt: v.prompt, prompt_used: v.prompt, image: mockImagePath(name, v.key), error: null };
    const at = merged.findIndex((m) => m.key === v.key);
    if (at >= 0) merged[at] = one;
    else merged.push(one);
    done += 1;
  }
  rec.views_json = JSON.stringify(merged);
  const ordered = merged.slice().sort((a, b) => (a.key === "front" ? -1 : b.key === "front" ? 1 : 0));
  rec.ref_images = ordered.filter((v) => !!v.image).map((v) => String(v.image)).join("\n");
  rec.updated_at = new Date().toISOString();
  rows[idx] = rec;
  saveMock(db);
  return {
    ok: true,
    table,
    id,
    total: plan.length,
    done,
    failed: 0,
    views: merged,
    ref_images: String(rec.ref_images ?? ""),
    error: "",
    provider: "browser-preview",
    size: "1024x1024",
    record: rec,
  };
}

async function mockAssetImage(table: string, id: string): Promise<AssetImageResult> {
  const db = loadMock();
  const rows = (db[table] ??= []);
  const idx = rows.findIndex((r) => String(r.id) === String(id));
  if (idx < 0) throw new Error("找不到记录：" + table + "/" + id);
  const rec = rows[idx] as Record<string, unknown>;
  await mockSleep(700);
  const path = mockImagePath(String(rec.name ?? id), "ref" + Date.now().toString(36));
  const lines = String(rec.ref_images ?? "").split(/[;\n]/).map((x) => x.trim()).filter(Boolean);
  lines.push(path);
  rec.ref_images = lines.join("\n");
  rows[idx] = rec;
  saveMock(db);
  return { ok: true, table, id, path, prompt: String(rec.appearance ?? ""), provider: "browser-preview", bytes: 0 };
}

async function mockShotImage(shotId: string): Promise<ImageResult> {
  const db = loadMock();
  const rows = (db["shot"] ??= []);
  const idx = rows.findIndex((r) => String(r.id) === String(shotId));
  if (idx < 0) throw new Error("找不到镜头：" + shotId);
  const rec = rows[idx] as Record<string, unknown>;
  await mockSleep(720);
  const path = mockImagePath("shot" + String(rec.index_no ?? shotId), "first");
  rec.image_path = path;
  rows[idx] = rec;
  saveMock(db);
  return { ok: true, path, version_no: 1, provider: "browser-preview", model: "mock", prompt: String(rec.prompt ?? ""), bytes: 0, latency_ms: 720 };
}

/* ------------------------------------------------------------------ *
 * P7-2 提示词组装器（浏览器预览模式兜底）
 * 结构、段序、字数口径对齐后端 prompt_build.rs::build；
 * 差异：预览版不做超长截断（trimmed 恒为空），也不做锚点去重之外的改写。
 * ------------------------------------------------------------------ */

const PROMPT_BAND: Record<"image" | "video", { min: number; max: number }> = {
  image: { min: 110, max: 190 },
  video: { min: 60, max: 120 },
};

/** 出场角色锚点：按 shot.character_ids 取，空锚点的角色只留姓名（进 missing_anchor） */
function mockPromptChars(
  db: MockDb,
  shot: Record<string, unknown>,
): { name: string; anchor: string }[] {
  let ids: string[] = [];
  try {
    const v = JSON.parse(String(shot.character_ids ?? "[]"));
    if (Array.isArray(v)) ids = v.map((x) => String(x).trim()).filter(Boolean);
  } catch {
    ids = [];
  }
  const rows = db["character"] ?? [];
  return ids.map((id) => {
    const ch = rows.find((r) => String(r.id) === id) ?? {};
    return {
      name: String(ch.name ?? "").trim(),
      anchor: String(ch.sheet_prompt ?? "").trim() || String(ch.appearance ?? "").trim(),
    };
  });
}

/** 项目画风锚点：shot → episode → project.style_prompt */
function mockPromptStyle(db: MockDb, shot: Record<string, unknown>): string {
  const ep = (db["episode"] ?? []).find((r) => String(r.id) === String(shot.episode_id ?? ""));
  const proj = (db["project"] ?? []).find((r) => String(r.id) === String(ep?.project_id ?? ""));
  return String(proj?.style_prompt ?? "").trim();
}

/** 造型状态 JSON → 一句话（只取 state 文本） */
function mockPromptCastState(shot: Record<string, unknown>): string {
  try {
    const v = JSON.parse(String(shot.cast_state ?? "[]"));
    if (!Array.isArray(v)) return "";
    return v
      .map((x) => String((x as Record<string, unknown>)?.state ?? "").trim())
      .filter(Boolean)
      .join("，");
  } catch {
    return "";
  }
}

function mockPromptBuild(
  db: MockDb,
  shotId: string,
  target: string,
  mode: string,
  overrides?: Record<string, unknown> | null,
): PromptBuildResult {
  const rows = (db["shot"] ??= []);
  const idx = rows.findIndex((r) => String(r.id) === String(shotId));
  if (idx < 0) throw new Error("镜头不存在，可能已被删除");
  const shot = rows[idx];
  const t: "image" | "video" = String(target ?? "").toLowerCase() === "video" ? "video" : "image";
  const m: "dry_run" | "write" = String(mode ?? "").toLowerCase() === "write" ? "write" : "dry_run";
  const band = PROMPT_BAND[t];
  const pick = (field: string) => {
    if (overrides && field in overrides) return String(overrides[field] ?? "").trim();
    return String(shot[field] ?? "").trim();
  };

  const chars = mockPromptChars(db, shot);
  const anchors = chars.filter((c) => !!c.anchor);
  const missingAnchor = chars.filter((c) => !c.anchor && !!c.name).map((c) => c.name);
  const style = mockPromptStyle(db, shot);
  const locId = pick("location_id") || String(shot.scene_id ?? "").trim();
  const loc = (db["location"] ?? []).find((r) => String(r.id) === locId) ?? {};
  const description = pick("description");

  const parts: PromptPart[] = [];
  const push = (key: string, label: string, text: string, sources: string[], fallback = false) => {
    const body = text.trim();
    parts.push({ key, label, text: body, len: body.length, sources, fallback });
  };
  const subjectOf = () =>
    anchors.length
      ? anchors.map((c) => (c.name ? `${c.name}，${c.anchor}` : c.anchor)).join("；")
      : description;

  if (t === "image") {
    push("subject", "主体", subjectOf(), ["character.name", "character.sheet_prompt|appearance"], !anchors.length);
    push("cast", "造型状态", mockPromptCastState(shot), ["shot.cast_state"]);
    const action = [pick("action"), pick("emotion")].filter(Boolean).join("，");
    push("action", "动作表情", action || description, ["shot.action", "shot.emotion"], !action);
    push(
      "scene",
      "场景陈设",
      [String(loc.name ?? ""), String(loc.appearance ?? ""), String(loc.atmosphere ?? ""), pick("scene_note")]
        .map((s) => s.trim())
        .filter(Boolean)
        .join("，"),
      ["location.name", "location.appearance", "location.atmosphere", "shot.scene_note"],
    );
    push("framing", "景别构图", [pick("shot_size"), pick("camera_position")].filter(Boolean).join("，"), [
      "shot.shot_size",
      "shot.camera_position",
    ]);
    push("light", "光位", pick("lighting"), ["shot.lighting"]);
    push("style", "画风画质", style, ["project.style_prompt"]);
  } else {
    push("subject", "主体", subjectOf(), ["character.name", "character.sheet_prompt|appearance"], !anchors.length);
    push("action", "动作", pick("action") || description, ["shot.action"], !pick("action"));
    push("emotion", "情绪", pick("emotion"), ["shot.emotion"]);
    const camera = [pick("camera"), pick("camera_position")].filter(Boolean).join("");
    push("camera", "机位运动", camera, ["shot.camera", "shot.camera_position"]);
    const dur = Number(shot.duration_sec ?? 0);
    if (dur > 0) push("duration", "时长", `时长约${dur}秒`, ["shot.duration_sec"]);
    push("exclude", "排除项", "画面不要分屏，也不要字幕", ["固定排除项"]);
  }

  const prompt = parts
    .map((p) => p.text.trim())
    .filter(Boolean)
    .join("，");
  const len = prompt.length;
  const issues: string[] = [];
  const warnings: string[] = [];
  if (len > band.max) issues.push(`超上限 ${len - band.max} 字`);
  if (len < band.min) warnings.push(`偏短 ${band.min - len} 字`);
  for (const c of anchors) if (!prompt.includes(c.anchor)) issues.push(`缺锚点·${c.name}`);
  if (!style) warnings.push("项目未设画风锚点");
  if (t === "image" && !pick("lighting")) warnings.push("缺光位");
  const ok = issues.length === 0;

  const lens = `mock|${[description, pick("action"), pick("emotion"), pick("lighting"), pick("scene_note"), anchors.map((c) => c.anchor).join("/"), style].join("|")}`;
  let storedLens = "";
  try {
    storedLens = String((JSON.parse(String(shot.prompt_meta ?? "{}")) ?? {})[t]?.lens ?? "");
  } catch {
    storedLens = "";
  }
  const meta: Record<string, unknown> = {
    target: t,
    version: 1,
    lens,
    len,
    band,
    parts,
    anchors,
    missing_anchor: missingAnchor,
    style_applied: !!style,
    trimmed: [],
  };

  const autoKey = t === "video" ? "video_prompt_auto" : "prompt_auto";
  const textKey = t === "video" ? "video_prompt" : "prompt";
  const curAuto = shot[autoKey] == null || shot[autoKey] === "" ? 1 : Number(shot[autoKey]);
  const curText = String(shot[textKey] ?? "").trim();
  let written = false;
  let skipped: string | undefined;
  if (m === "write") {
    if (curAuto === 0 && !!curText) {
      skipped = "手改保留（prompt_auto=0，组装器不覆盖）";
    } else {
      let root: Record<string, unknown> = {};
      try {
        const parsed = JSON.parse(String(shot.prompt_meta ?? "{}"));
        root = parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
      } catch {
        root = {};
      }
      root[t] = { ...meta, built_at: new Date().toISOString(), prompt_len: len };
      shot[textKey] = prompt;
      shot[autoKey] = 1;
      shot.prompt_meta = JSON.stringify(root);
      shot.updated_at = new Date().toISOString();
      rows[idx] = shot;
      written = true;
    }
  }

  return {
    ok,
    shot_id: String(shot.id ?? shotId),
    index_no: (shot.index_no as number | null | undefined) ?? null,
    target: t,
    mode: m,
    prompt,
    len,
    parts,
    band,
    checks: {
      len,
      min: t === "image" ? 100 : 50,
      max: t === "image" ? 210 : 140,
      issues,
      warnings,
      ok,
    },
    trimmed: [],
    anchors,
    missing_anchor: missingAnchor,
    style_applied: !!style,
    stale: written ? false : !storedLens || storedLens !== lens,
    written,
    prompt_auto: written ? 1 : curAuto,
    prompt_empty: !curText,
    ...(skipped ? { skipped } : {}),
    meta,
  };
}

function mockPromptBuildEpisode(
  db: MockDb,
  episodeId: string,
  target: string,
  mode: string,
  only: string,
): PromptBuildEpisodeResult {
  const t: "image" | "video" = String(target ?? "").toLowerCase() === "video" ? "video" : "image";
  const m: "dry_run" | "write" = String(mode ?? "").toLowerCase() === "write" ? "write" : "dry_run";
  const scope = (["missing", "all", "stale"].includes(String(only ?? "").toLowerCase())
    ? String(only).toLowerCase()
    : "missing") as "missing" | "all" | "stale";
  const epId = String(episodeId ?? "").trim();
  if (!(db["episode"] ?? []).some((r) => String(r.id) === epId)) throw new Error("分集不存在，可能已被删除");

  const band = PROMPT_BAND[t];
  const shots = (db["shot"] ??= []).filter((r) => String(r.episode_id ?? "") === epId);
  const rows: PromptBuildEpisodeRow[] = [];
  let total = 0;
  let deleted = 0;
  let skipped = 0;
  let skippedManual = 0;
  let failed = 0;
  let written = 0;
  let okCount = 0;
  let inRange = 0;
  let lenSum = 0;
  let lenMax = 0;
  let lenMin = Number.MAX_SAFE_INTEGER;
  const autoKey = t === "video" ? "video_prompt_auto" : "prompt_auto";
  const textKey = t === "video" ? "video_prompt" : "prompt";

  for (const shot of shots) {
    if (String(shot.deleted_at ?? "").trim()) {
      deleted += 1;
      continue;
    }
    total += 1;
    const sid = String(shot.id ?? "");
    let probe: PromptBuildResult;
    try {
      probe = mockPromptBuild(db, sid, t, "dry_run", null);
    } catch (e) {
      failed += 1;
      rows.push({ shot_id: sid, index_no: (shot.index_no as number) ?? 0, ok: false, len: 0, issues: [String(e)], written: false });
      continue;
    }
    const curAuto = shot[autoKey] == null || shot[autoKey] === "" ? 1 : Number(shot[autoKey]);
    const curText = String(shot[textKey] ?? "").trim();
    if (curAuto === 0 && !!curText) {
      skipped += 1;
      skippedManual += 1;
      continue;
    }
    const hit = scope === "all" ? true : scope === "stale" ? probe.stale : !curText;
    if (!hit) {
      skipped += 1;
      continue;
    }
    let row = probe;
    let rowWritten = false;
    let rowSkipped: string | undefined;
    if (m === "write") {
      try {
        row = mockPromptBuild(db, sid, t, "write", null);
        rowWritten = row.written;
        rowSkipped = row.skipped ?? (row.written ? undefined : "未写入");
      } catch (e) {
        failed += 1;
        rows.push({ shot_id: sid, index_no: (shot.index_no as number) ?? 0, ok: false, len: 0, issues: [String(e)], written: false });
        continue;
      }
    }
    if (rowWritten) written += 1;
    if (row.ok) okCount += 1;
    if (row.len >= band.min && row.len <= band.max) inRange += 1;
    lenSum += row.len;
    lenMax = Math.max(lenMax, row.len);
    lenMin = Math.min(lenMin, row.len);
    rows.push({
      shot_id: sid,
      index_no: row.index_no ?? null,
      ok: row.ok,
      len: row.len,
      issues: row.checks.issues,
      warnings: row.checks.warnings,
      stale: probe.stale,
      written: rowWritten,
      skipped: rowSkipped ?? null,
      prompt: row.prompt,
    });
  }

  const processed = rows.length;
  if (processed === 0) lenMin = 0;
  saveMock(db);
  return {
    ok: failed === 0,
    episode_id: epId,
    target: t,
    mode: m,
    only: scope,
    rows,
    stats: {
      total,
      processed,
      ok: okCount,
      failed,
      written,
      skipped,
      skipped_manual: skippedManual,
      skipped_deleted: deleted,
      in_range: inRange,
      in_range_ratio: processed === 0 ? 0 : Math.round((inRange / processed) * 100) / 100,
      len_min: lenMin,
      len_max: lenMax,
      len_avg: processed === 0 ? 0 : Math.floor(lenSum / processed),
      band,
    },
  };
}

/* ------------------------------------------------------------------ *
 * P7-3 / P7-5 / P7-6 浏览器预览模式兜底
 * 结构与后端 shot_panel.rs 一一对应；差异：不读文件系统（有路径就算有图），
 * 参考集预览不生成拼图（sheet.error 说明原因）。
 * ------------------------------------------------------------------ */

const mockShotIds = (shot: Record<string, unknown>): string[] => {
  try {
    const v = JSON.parse(String(shot.character_ids ?? "[]"));
    return Array.isArray(v) ? v.map((x) => String(x).trim()).filter(Boolean) : [];
  } catch {
    return [];
  }
};

const mockPhotosOf = (db: MockDb, assetType: string, assetId: string): Record<string, unknown>[] =>
  (db["asset_photos"] ?? []).filter(
    (p) =>
      String(p.asset_type ?? "") === assetType &&
      String(p.asset_id ?? "") === assetId &&
      !String(p.deleted_at ?? "").trim(),
  );

/** 与 assets::readiness 同口径 */
function mockReadiness(db: MockDb, assetType: string, row: Record<string, unknown>) {
  const photos = mockPhotosOf(db, assetType, String(row.id ?? ""));
  const refs = String(row.ref_images ?? "")
    .split(/[\n;]/)
    .map((s) => s.trim())
    .filter(Boolean);
  let photoCount = photos.length;
  let adoptedPath = String(photos.find((p) => Number(p.adopted ?? 0) === 1)?.path ?? "");
  let adopted = !!adoptedPath;
  if (photoCount === 0) {
    photoCount = refs.length;
    adoptedPath = String(row.casting_ref ?? "");
    adopted = !!adoptedPath;
  }
  const promptReady =
    !!String(row.sheet_prompt ?? "").trim() || !!String(row.appearance ?? "").trim();
  const missing: string[] = [];
  if (!promptReady) missing.push("prompt");
  if (!adopted) missing.push("casting");
  return {
    prompt_ready: promptReady,
    casting_adopted: adopted,
    photo_count: photoCount,
    ready: promptReady && adopted,
    adopted_path: adoptedPath,
    missing,
  };
}

/** 场景解析（scene_id 优先 → 名称命中 → 氛围词命中） */
function mockResolveScene(db: MockDb, shot: Record<string, unknown>): { row?: Record<string, unknown>; matched: string; note: string } {
  const sid = String(shot.scene_id ?? "").trim();
  const locations = db["location"] ?? [];
  if (sid) {
    const loc = locations.find((l) => String(l.id ?? "") === sid);
    return loc ? { row: loc, matched: "scene_id", note: "" } : { note: `scene_id 指向的场景 ${sid} 已不存在`, matched: "none" };
  }
  const desc = String(shot.description ?? "");
  if (!desc) return { matched: "none", note: "镜头没有画面描述，无法按文案匹配场景" };
  for (const l of locations) {
    const name = String(l.name ?? "").trim();
    if (!name) continue;
    if (desc.includes(name)) return { row: l, matched: "name", note: "" };
    const atmosHit = String(l.atmosphere ?? "")
      .split(/[，,。、\s]/)
      .map((w) => w.trim())
      .some((w) => w.length >= 2 && desc.includes(w));
    if (atmosHit) return { row: l, matched: "atmosphere", note: "" };
  }
  return { matched: "none", note: "描述里既没有场景名，也没有场景氛围关键词" };
}

function mockCastPanel(db: MockDb, shotId: string): ShotCastPanel {
  const shot = (db["shot"] ?? []).find((r) => String(r.id ?? "") === String(shotId));
  if (!shot) throw new Error("镜头不存在，可能已被删除");
  const ep = (db["episode"] ?? []).find((r) => String(r.id ?? "") === String(shot.episode_id ?? ""));
  const projectId = String(ep?.project_id ?? "");
  const ids = mockShotIds(shot);
  const characters: ShotCastCharacter[] = [];
  const notReady: string[] = [];
  const missingAnchor: string[] = [];
  ids.forEach((id, i) => {
    const ch = (db["character"] ?? []).find((r) => String(r.id ?? "") === id);
    if (!ch) {
      characters.push({
        order: i + 1,
        id,
        name: "",
        role: "",
        exists: false,
        ready: false,
        prompt_ready: false,
        casting_adopted: false,
        photo_count: 0,
        adopted_path: "",
        missing: ["deleted"],
        anchor: "",
        anchor_len: 0,
        photos: [],
        ref_paths: [],
      });
      return;
    }
    const name = String(ch.name ?? "").trim();
    const anchor = String(ch.sheet_prompt ?? "").trim() || String(ch.appearance ?? "").trim();
    const st = mockReadiness(db, "character", ch);
    if (!anchor) missingAnchor.push(name);
    if (!st.ready) notReady.push(name || id);
    const photos: ShotCastPhoto[] = mockPhotosOf(db, "character", id).map((p) => ({
      id: String(p.id ?? ""),
      path: String(p.path ?? ""),
      name: String(p.name ?? ""),
      view_key: String(p.view_key ?? ""),
      adopted: Number(p.adopted ?? 0) === 1,
      source: String(p.source ?? ""),
      source_shot_id: String(p.source_shot_id ?? ""),
    }));
    characters.push({
      order: i + 1,
      id,
      name,
      role: String(ch.role ?? "").trim(),
      exists: true,
      ready: st.ready,
      prompt_ready: st.prompt_ready,
      casting_adopted: st.casting_adopted,
      photo_count: st.photo_count,
      adopted_path: st.adopted_path,
      missing: st.missing,
      anchor,
      anchor_len: anchor.length,
      photos,
      ref_paths: photos.map((p) => p.path).filter(Boolean),
    });
  });

  const hit = mockResolveScene(db, shot);
  let scene: ShotSceneInfo = {
    bound: !!String(shot.scene_id ?? "").trim(),
    scene_id: String(shot.scene_id ?? "").trim(),
    id: "",
    name: "",
    appearance: "",
    atmosphere: "",
    matched_by: "none",
    note: hit.note,
    ref_path: "",
    ref_exists: false,
    photo_count: 0,
    fallback: null,
  };
  if (hit.row) {
    const loc = hit.row;
    const lid = String(loc.id ?? "");
    const photos = mockPhotosOf(db, "location", lid);
    const adopted = photos.find((p) => Number(p.adopted ?? 0) === 1)?.path;
    const first = photos[0]?.path;
    const legacy = String(loc.ref_images ?? "").split(/[\n;]/).map((s) => s.trim()).filter(Boolean)[0];
    const refPath = String(adopted ?? first ?? legacy ?? "");
    scene = {
      bound: !!String(shot.scene_id ?? "").trim(),
      scene_id: String(shot.scene_id ?? "").trim(),
      id: lid,
      name: String(loc.name ?? ""),
      appearance: String(loc.appearance ?? ""),
      atmosphere: String(loc.atmosphere ?? ""),
      matched_by: hit.matched,
      note: "",
      ref_path: refPath,
      ref_exists: !!refPath,
      photo_count: photos.length,
      fallback: adopted || photos.length === 0 ? (photos.length === 0 && legacy ? "照片表里还没有照片，回退旧字段 ref_images" : null) : "还没有 adopted 定妆照，回退第一张照片",
    };
  }

  return {
    ok: true,
    shot_id: String(shot.id ?? shotId),
    index_no: Number(shot.index_no ?? 0),
    episode_id: String(shot.episode_id ?? ""),
    project_id: projectId,
    characters,
    character_count: characters.length,
    unbound: ids.length === 0,
    not_ready: notReady,
    missing_anchor: missingAnchor,
    all_ready: characters.length > 0 && notReady.length === 0,
    scene,
  };
}

function mockRefPreview(db: MockDb, shotId: string): ShotRefPreview {
  const panel = mockCastPanel(db, shotId);
  const characters: ShotRefPreviewCharacter[] = panel.characters.map((c) => {
    const photos = mockPhotosOf(db, "character", c.id);
    const adopted = photos.find((p) => Number(p.adopted ?? 0) === 1)?.path;
    const used = c.exists === false ? "none" : adopted ? "adopted" : photos.length > 0 ? "first" : c.ref_paths.length > 0 ? "legacy" : "none";
    const path = String(adopted ?? photos[0]?.path ?? c.ref_paths[0] ?? "");
    return {
      id: c.id,
      name: c.name,
      role: c.role,
      ready: c.ready,
      used,
      path,
      photos: photos.length,
      note: used === "first" ? "还没有 adopted 定妆照，回退第一张照片" : used === "legacy" ? "照片表里还没有照片，回退旧字段 ref_images" : null,
      in_set: false,
    };
  });
  // 与后端一致：主角优先，取前 2 个有图的角色
  const ranked = [...characters].filter((c) => c.path).sort((a, b) => (a.role === "主角" ? 0 : 1) - (b.role === "主角" ? 0 : 1));
  const paths: string[] = [];
  const labels: string[] = [];
  ranked.slice(0, 2).forEach((c) => {
    c.in_set = true;
    paths.push(c.path);
    labels.push(`角色:${c.name}`);
  });
  const dropped: string[] = [];
  characters.forEach((c) => {
    if (!c.path) dropped.push(`角色「${c.name || c.id}」还没有定妆图`);
  });
  if (ranked.length > 2) dropped.push(`超出 2 个角色的参考图被裁掉：${ranked.slice(2).map((c) => c.name).join("、")}`);

  if (paths.length < 3) {
    if (panel.scene.ref_path) {
      paths.push(panel.scene.ref_path);
      labels.push(`场景:${panel.scene.name}`);
    } else if (panel.scene.matched_by !== "none") {
      dropped.push(`场景「${panel.scene.name}」还没有参考图`);
    } else if (panel.scene.note) {
      dropped.push(`没有匹配到场景参考图（${panel.scene.note}）`);
    }
  }

  const canGo = paths.length > 0;
  return {
    ok: true,
    shot_id: panel.shot_id,
    index_no: panel.index_no,
    episode_id: panel.episode_id,
    project_id: panel.project_id,
    mode: "preview",
    can_go: canGo,
    block_reason: canGo
      ? null
      : characters.length === 0
        ? "参考集为空（该镜没有关联角色，也没有命中场景）"
        : "参考集为空（关联角色还没有定妆图）",
    draft_reason: characters.length > 0 && !canGo ? "参考待绑定" : null,
    characters,
    location: {
      id: panel.scene.id,
      name: panel.scene.name,
      matched: panel.scene.matched_by,
      path: panel.scene.ref_path,
      note: panel.scene.note || null,
    },
    paths,
    labels,
    sheets: [],
    dropped,
    fallback: characters.map((c) => c.note).filter((x): x is string => !!x),
    sheet: { path: "", width: 0, height: 0, bytes: 0, error: "浏览器预览模式不生成拼图（桌面版会返回真实拼图路径）" },
  };
}

function mockProductionPlan(db: MockDb, episodeId: string): EpisodeProductionPlan {
  const ep = (db["episode"] ?? []).find((r) => String(r.id ?? "") === String(episodeId));
  if (!ep) throw new Error("剧集不存在");
  const epHash = String(ep.script_hash ?? "");
  const shots = (db["shot"] ?? [])
    .filter((r) => String(r.episode_id ?? "") === String(episodeId) && !String(r.deleted_at ?? "").trim())
    .sort((a, b) => Number(a.index_no ?? 0) - Number(b.index_no ?? 0));

  const rows: ProductionPlanShot[] = [];
  const stats = {
    total: 0,
    scripted: 0,
    bound: 0,
    cast_ready: 0,
    image_ok: 0,
    image_draft: 0,
    no_image: 0,
    audio_ok: 0,
    video_ok: 0,
    can_compose: 0,
    unbound: 0,
  };
  const needRebind: number[] = [];
  const needAnchor: string[] = [];
  const needCasting: string[] = [];
  const needImage: number[] = [];
  const needAudio: number[] = [];
  const needVideo: number[] = [];
  let allCompose = true;

  for (const s of shots) {
    const idx = Number(s.index_no ?? 0);
    const ids = mockShotIds(s);
    const bound = ids.length > 0;
    const dialogue = String(s.dialogue ?? "").trim();
    const prompt = String(s.prompt ?? "").trim();
    const dur = Number(s.duration_sec ?? 0);
    let lensOk = false;
    try {
      lensOk = !!String((JSON.parse(String(s.prompt_meta ?? "{}")) ?? {})?.image?.lens ?? "");
    } catch {
      lensOk = false;
    }
    const srcHash = String(s.source_script_hash ?? "").trim();
    const stale = !!srcHash && !!epHash && srcHash !== epHash;

    let castReady: boolean | null = null;
    if (bound) {
      castReady = true;
      for (const id of ids) {
        const ch = (db["character"] ?? []).find((r) => String(r.id ?? "") === id);
        if (!ch) {
          castReady = false;
          continue;
        }
        const st = mockReadiness(db, "character", ch);
        const name = String(ch.name ?? "").trim();
        const anchorOk = !!String(ch.sheet_prompt ?? "").trim() || !!String(ch.appearance ?? "").trim();
        if (!anchorOk && name && !needAnchor.includes(name)) needAnchor.push(name);
        if (!st.casting_adopted && name && !needCasting.includes(name)) needCasting.push(name);
        if (!st.ready) castReady = false;
      }
    } else {
      needRebind.push(idx);
    }

    const imageOk = !!String(s.image_path ?? "").trim();
    const videoOk = !!String(s.video_path ?? "").trim();
    const audioOk = !!String(s.audio_path ?? "").trim();
    const isDraft = Number(s.image_draft ?? 0) === 1;

    const requiredOk =
      !!String(s.description ?? "").trim() && !!String(s.shot_size ?? "").trim() && !!String(s.camera_position ?? "").trim() && !!String(s.action ?? "").trim() && !!prompt && dur > 0 && lensOk;
    const anyField = !!String(s.description ?? "").trim() || !!String(s.shot_size ?? "").trim() || !!String(s.action ?? "").trim() || !!prompt || !!dialogue;
    const content = stale ? "stale" : requiredOk ? "scripted" : anyField ? "partial" : "empty";
    const dims: ProductionPlanDims = {
      content,
      binding: bound ? "bound" : "unbound",
      casting: castReady === null ? "n/a" : castReady ? "cast_ready" : "cast_missing",
      image: !imageOk && !isDraft ? "no_image" : isDraft ? "image_draft" : "image_ok",
      adopt: String(s.adopted_from_task_id ?? "").trim() ? "manual" : "auto",
      audio: !dialogue ? "n/a" : audioOk ? "audio_ok" : "no_audio",
      video: videoOk ? "video_ok" : "no_video",
    };
    const canCompose = videoOk || (imageOk && !isDraft);
    if (!canCompose) allCompose = false;

    const gaps: string[] = [];
    if (!prompt) gaps.push("缺出图提示词");
    if (!String(s.shot_size ?? "").trim()) gaps.push("缺景别");
    if (!String(s.camera_position ?? "").trim()) gaps.push("缺机位");
    if (!String(s.action ?? "").trim()) gaps.push("缺动作");
    if (dur <= 0) gaps.push("缺时长");
    if (!bound) gaps.push("未绑定角色");
    else if (castReady === false) gaps.push("角色未定妆");
    if (!imageOk && !videoOk) gaps.push("无静帧/无视频");
    else if (imageOk && isDraft && !videoOk) gaps.push("静帧是草案（参考待绑定）");
    if (dialogue && !audioOk && !videoOk) gaps.push("缺配音");
    if (!videoOk) gaps.push("无视频");
    if (stale) gaps.push("分镜已过期（正文改过）");

    if (!imageOk || (isDraft && !videoOk)) needImage.push(idx);
    if (dialogue && !audioOk && !videoOk) needAudio.push(idx);
    if (!videoOk) needVideo.push(idx);

    stats.total += 1;
    if (content === "scripted") stats.scripted += 1;
    if (bound) stats.bound += 1;
    else stats.unbound += 1;
    if (castReady === true) stats.cast_ready += 1;
    if (imageOk && !isDraft) stats.image_ok += 1;
    else if (imageOk && isDraft) stats.image_draft += 1;
    else stats.no_image += 1;
    if (audioOk) stats.audio_ok += 1;
    if (videoOk) stats.video_ok += 1;
    if (canCompose) stats.can_compose += 1;

    rows.push({
      shot_id: String(s.id ?? ""),
      index_no: idx,
      duration_sec: dur,
      dims,
      gaps,
      can_compose: canCompose,
      draft_reason: imageOk && isDraft && !videoOk ? "参考待绑定" : null,
      characters: ids,
      scene_id: String(s.scene_id ?? ""),
    });
  }

  const steps: ProductionPlanStep[] = [
    { kind: "rebind", label: "补齐镜头角色关联", count: needRebind.length, blocked: false, items: needRebind },
    { kind: "anchor", label: "补齐角色外观锚点", count: needAnchor.length, blocked: false, items: needAnchor },
    { kind: "casting", label: "生成并采用定妆照", count: needCasting.length, blocked: false, items: needCasting },
    {
      kind: "image",
      label: "按镜出图",
      count: needImage.length,
      blocked: needCasting.length > 0,
      reason: needCasting.length > 0 ? `有 ${needCasting.length} 个角色未定妆，现在出的图会标「草案 · 参考待绑定」` : null,
      items: needImage,
    },
    { kind: "audio", label: "按镜配音", count: needAudio.length, blocked: false, items: needAudio },
    { kind: "video", label: "按镜生视频", count: needVideo.length, blocked: false, items: needVideo },
  ];

  return {
    ok: true,
    episode_id: String(episodeId),
    project_id: String(ep.project_id ?? ""),
    script_hash: epHash,
    shots: rows,
    stats,
    steps,
    blocked: needRebind.length > 0 || needAnchor.length > 0 || needCasting.length > 0,
    can_compose: rows.length > 0 && allCompose,
  };
}

function mockSceneBind(db: MockDb, shotId: string, locationId: string): ShotSceneBindResult {
  const rows = (db["shot"] ??= []);
  const idx = rows.findIndex((r) => String(r.id ?? "") === String(shotId));
  if (idx < 0) throw new Error("镜头不存在，可能已被删除");
  const lid = String(locationId ?? "").trim();
  const shot = rows[idx];
  if (!lid) {
    shot.scene_id = null;
    shot.updated_at = new Date().toISOString();
    saveMock(db);
    return { ok: true, shot_id: String(shot.id ?? shotId), scene_id: "", unbound: true, location: null, shot_updated_at: String(shot.updated_at) };
  }
  const loc = (db["location"] ?? []).find((r) => String(r.id ?? "") === lid);
  if (!loc) throw new Error("场景不存在，可能已被删除");
  shot.scene_id = lid;
  shot.updated_at = new Date().toISOString();
  saveMock(db);
  const photos = mockPhotosOf(db, "location", lid);
  const path = String(photos.find((p) => Number(p.adopted ?? 0) === 1)?.path ?? photos[0]?.path ?? String(loc.ref_images ?? "").split(/[\n;]/)[0] ?? "");
  return {
    ok: true,
    shot_id: String(shot.id ?? shotId),
    scene_id: lid,
    unbound: false,
    location: {
      id: lid,
      name: String(loc.name ?? ""),
      appearance: String(loc.appearance ?? ""),
      atmosphere: String(loc.atmosphere ?? ""),
      ref_path: path.trim(),
      ref_exists: !!path.trim(),
      fallback: null,
    },
    shot_updated_at: String(shot.updated_at),
  };
}

/** 浏览器预览模式下的单镜返工假结果：只为把前端链路跑通，不追求文采 */
function mockShotFix(inputs: Record<string, unknown>) {
  const anchors = String(inputs.characters ?? "")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const i = l.indexOf("｜");
      const name = (i >= 0 ? l.slice(0, i) : "").trim();
      const anchor = (i >= 0 ? l.slice(i + 1) : "").replace(/^外观锚点：/, "").trim();
      return name && anchor ? `${name}，${anchor}` : "";
    })
    .filter(Boolean);
  const body =
    "，背对车窗站在夜雨的天桥上回头，右手拎着磨旧的保温箱，眉头压低直视镜头，背景是湿滑路面与车灯拖影，冷蓝主光加一道背后暖黄轮廓光，中景平视机位，电影感写实短剧画风，颗粒质感明显";
  let image = `${anchors.join("；")}${body}`;
  while (image.length < 115) image += "，雨丝在光里清晰可见";
  const video =
    "镜头由中景缓推向人物面部，人物从侧身回头到正脸直视镜头，衣角与发丝被夜风带起，雨水沿发梢滴落，眼神由警惕转为冷硬，呼吸在冷空气里凝成白雾";
  return { image_prompt: image, video_prompt: video, note: "预览模式：占位提示词，桌面版会调真实模型" };
}

/** 浏览器预览模式下的资产设定板假结果：锚点 + 各视角提示词，够长、含锚点、无禁用词 */
function mockAssetPlan(inputs: Record<string, unknown>) {
  const name = String(inputs.asset_name ?? "未命名");
  const kind = String(inputs.asset_kind ?? "character");
  const anchor =
    kind === "character"
      ? `${name}，二十七八岁，偏瘦高个，黑色短发向后梳，左眉尾一道旧疤，深灰工装外套配暗红领口，主色冷灰`
      : `${name}，灰蓝磨砂外壳，圆角方箱，箱盖一道斜向划痕，主色冷灰，边缘压暗红胶条`;
  const tail = "，纯灰背景，正面平视，柔和顶光加侧补光，无多余投影，写实电影感画质，纹理清晰，边缘干净";
  const plan =
    kind === "character"
      ? [
          ["front", "正面全身站姿，双手自然下垂"],
          ["side", "左侧四分之三侧面，头部转动十五度"],
          ["detail", "面部细节特写，看清肤质与旧疤"],
        ]
      : [
          ["front", "正面平视全貌"],
          ["detail", "局部细节特写，看清材质与划痕"],
        ];
  const views = plan.map(([key, phrase]) => {
    let prompt = `${anchor}，${phrase}${tail}`;
    while (prompt.length < 165) prompt += "，材质与结构交代清楚";
    return { key, label: key === "front" ? "正面" : key === "side" ? "侧面" : "细节", prompt };
  });
  return { anchor, views };
}

function mockInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const db = loadMock();
  const now = new Date().toISOString();
  const a = args ?? {};

  const ensure = (t: string) => (db[t] ??= []);

  // P7-2 提示词组装器：口径对齐后端 prompt_build.rs（预览版不调模型、不截断）
  if (cmd === "shot_prompt_build") {
    const out = mockPromptBuild(
      db,
      String(a.shot_id ?? ""),
      String(a.target ?? "image"),
      String(a.mode ?? "dry_run"),
      (a.overrides as Record<string, unknown> | null | undefined) ?? null,
    );
    saveMock(db);
    return Promise.resolve(out as unknown as T);
  }

  if (cmd === "shot_prompt_build_episode") {
    const out = mockPromptBuildEpisode(
      db,
      String(a.episode_id ?? ""),
      String(a.target ?? "image"),
      String(a.mode ?? "dry_run"),
      String(a.only ?? "missing"),
    );
    return Promise.resolve(out as unknown as T);
  }

  if (cmd === "shot_cast_panel") {
    return Promise.resolve(mockCastPanel(db, String(a.shot_id ?? "")) as unknown as T);
  }

  if (cmd === "shot_reference_preview") {
    return Promise.resolve(mockRefPreview(db, String(a.shot_id ?? "")) as unknown as T);
  }

  if (cmd === "episode_production_plan") {
    return Promise.resolve(mockProductionPlan(db, String(a.episode_id ?? "")) as unknown as T);
  }

  if (cmd === "shot_scene_bind") {
    const out = mockSceneBind(db, String(a.shot_id ?? ""), String(a.location_id ?? ""));
    return Promise.resolve(out as unknown as T);
  }

  if (cmd === "db_list") {
    const table = String(a.table);
    const parentKey = a.parent_key as string | undefined;
    const parentId = a.parent_id as string | undefined;
    let rows = ensure(table).slice();
    if (parentKey && parentId) {
      rows = rows.filter((r) => String(r[parentKey]) === String(parentId));
    }
    saveMock(db);
    return Promise.resolve(rows as unknown as T);
  }

  if (cmd === "db_upsert") {
    const table = String(a.table);
    const record = { ...(a.record as Row) };
    const rows = ensure(table);
    const idx = rows.findIndex((r) => r.id === record.id);
    if (idx >= 0) rows[idx] = { ...rows[idx], ...record, updated_at: now };
    else rows.push({ ...record, id: record.id || `mock_${Date.now()}`, created_at: now, updated_at: now });
    saveMock(db);
    return Promise.resolve(record as unknown as T);
  }

  if (cmd === "db_delete") {
    const table = String(a.table);
    ensure(table);
    db[table] = db[table].filter((r) => r.id !== String(a.id));
    saveMock(db);
    return Promise.resolve(true as unknown as T);
  }

  // P6-1：资产列表附带就绪状态（口径与后端 assets.rs::readiness 一致）
  if (cmd === "asset_list") {
    const table = String(a.table);
    const pid = a.project_id ? String(a.project_id) : "";
    const photos = ensure("asset_photos");
    const rows = ensure(table)
      .filter((r) => !pid || String(r.project_id) === pid)
      .map((r) => {
        const mine = photos.filter(
          (p) =>
            String(p.asset_type ?? "") === table &&
            String(p.asset_id ?? "") === String(r.id) &&
            !String(p.deleted_at ?? "").trim(),
        );
        const legacy = String(r.ref_images ?? "")
          .split(/[;\n]/)
          .map((s) => s.trim())
          .filter(Boolean);
        const photo_count = mine.length || legacy.length;
        const casting_adopted = mine.length
          ? mine.some((p) => Number(p.adopted ?? 0) === 1)
          : !!String(r.casting_ref ?? "").trim();
        const adopted_path = mine.find((p) => Number(p.adopted ?? 0) === 1)?.path ?? (mine.length ? "" : String(r.casting_ref ?? ""));
        const prompt_ready = !!String(r.sheet_prompt ?? "").trim() || !!String(r.appearance ?? "").trim();
        const missing = [...(prompt_ready ? [] : ["prompt"]), ...(casting_adopted ? [] : ["casting"])];
        return {
          ...r,
          prompt_ready,
          casting_adopted,
          photo_count,
          ready: prompt_ready && casting_adopted,
          adopted_path: String(adopted_path ?? ""),
          missing,
        };
      });
    saveMock(db);
    return Promise.resolve(rows as unknown as T);
  }

  // P6-1 分镜门禁：口径与后端 assets.rs::episode_readiness 一致
  if (cmd === "episode_asset_readiness") {
    const eid = String(a.episode_id ?? "");
    const shots = ensure("shot").filter(
      (r) => String(r.episode_id ?? "") === eid && !String(r.deleted_at ?? "").trim(),
    );
    const photos = ensure("asset_photos");
    const used: string[] = [];
    const unbound: number[] = [];
    for (const sh of shots) {
      let ids: string[] = [];
      try {
        const v = JSON.parse(String(sh.character_ids ?? "[]"));
        ids = Array.isArray(v) ? v.map((x) => String(x)) : [];
      } catch {
        ids = [];
      }
      const clean = ids.filter((x) => x.trim().length > 0);
      if (clean.length === 0) unbound.push(Number(sh.index_no ?? 0));
      for (const id of clean) if (!used.includes(id)) used.push(id);
    }
    const characters = used.map((id) => {
      const ch = ensure("character").find((r) => String(r.id) === id);
      if (!ch) return { id, name: "", ready: false, missing: ["prompt", "casting"] };
      const mine = photos.filter(
        (p) =>
          String(p.asset_type ?? "") === "character" &&
          String(p.asset_id ?? "") === id &&
          !String(p.deleted_at ?? "").trim(),
      );
      const prompt_ready = !!String(ch.sheet_prompt ?? "").trim() || !!String(ch.appearance ?? "").trim();
      const casting_adopted = mine.length
        ? mine.some((p) => Number(p.adopted ?? 0) === 1)
        : !!String(ch.casting_ref ?? "").trim();
      const missing = [...(prompt_ready ? [] : ["prompt"]), ...(casting_adopted ? [] : ["casting"])];
      return {
        id,
        name: String(ch.name ?? ""),
        prompt_ready,
        casting_adopted,
        photo_count: mine.length,
        ready: prompt_ready && casting_adopted,
        adopted_path: mine.find((p) => Number(p.adopted ?? 0) === 1)?.path ?? "",
        missing,
      };
    });
    const not_ready = characters.filter((c) => !c.ready).map((c) => c.name || c.id);
    return Promise.resolve({
      ok: true,
      episode_id: eid,
      project_id: String(shots[0]?.project_id ?? ""),
      shot_count: shots.length,
      characters,
      not_ready,
      unbound_shots: unbound,
      blocked: not_ready.length > 0,
    } as unknown as T);
  }

  if (cmd === "asset_photos") {
    const rows = ensure("asset_photos").filter(
      (p) =>
        String(p.asset_type ?? "") === String(a.asset_type) &&
        String(p.asset_id ?? "") === String(a.asset_id) &&
        !String(p.deleted_at ?? "").trim(),
    );
    return Promise.resolve(rows as unknown as T);
  }

  // P6-3：设为定妆照（同资产只留一张 adopted）
  if (cmd === "asset_photo_adopt") {
    const table = String(a.asset_type);
    const aid = String(a.asset_id);
    const rows = ensure("asset_photos");
    let photo = a.photo_id
      ? rows.find((p) => p.id === String(a.photo_id))
      : rows.find(
          (p) =>
            String(p.asset_type ?? "") === table &&
            String(p.asset_id ?? "") === aid &&
            String(p.path ?? "") === String(a.path ?? "") &&
            !String(p.deleted_at ?? "").trim(),
        );
    let created = false;
    if (!photo && a.path) {
      photo = {
        id: `ap_mock_${Date.now()}`,
        asset_type: table,
        asset_id: aid,
        name: "参考图",
        path: String(a.path),
        adopted: 0,
        source: "gen",
        created_at: now,
        updated_at: now,
      };
      rows.push(photo);
      created = true;
    }
    if (!photo) return Promise.reject(new Error("照片不存在，可能已删除"));
    for (const p of rows) {
      if (String(p.asset_type ?? "") === table && String(p.asset_id ?? "") === aid) {
        p.adopted = p.id === photo.id ? 1 : 0;
        p.updated_at = now;
      }
    }
    saveMock(db);
    return Promise.resolve({
      ok: true,
      photo: { ...photo, adopted: 1 },
      adopted_path: String(photo.path ?? ""),
      created,
    } as unknown as T);
  }

  if (cmd === "providers_list") {
    return Promise.resolve(ensure("provider_config") as unknown as T);
  }

  if (cmd === "provider_upsert") {
    const cfg = { ...(a.config as ProviderConfig) };
    const rows = ensure("provider_config");
    const idx = rows.findIndex((r) => r.id === cfg.id);
    const masked = cfg.api_key_masked || (cfg.api_key_masked === "" ? "" : "sk-****mock");
    if (idx >= 0) rows[idx] = { ...rows[idx], ...cfg, api_key_masked: masked, updated_at: now };
    else rows.push({ ...cfg, api_key_masked: masked, id: cfg.id || `p_${Date.now()}`, created_at: now, updated_at: now });
    saveMock(db);
    return Promise.resolve(cfg as unknown as T);
  }

  if (cmd === "provider_delete") {
    ensure("provider_config");
    db["provider_config"] = db["provider_config"].filter((r) => r.id !== String(a.id));
    saveMock(db);
    return Promise.resolve(true as unknown as T);
  }

  if (cmd === "skill_list") {
    return Promise.resolve(mockSkillList() as unknown as T);
  }

  if (cmd === "skill_preview") {
    return Promise.resolve(mockSkillPreview(String(a.stage ?? "")) as unknown as T);
  }

  if (cmd === "provider_test") {
    const started = performance.now();
    return new Promise((resolve) =>
      setTimeout(
        () =>
          resolve({
            ok: true,
            message: "浏览器预览模式：跳过真实连通性探测",
            latency_ms: Math.round(performance.now() - started),
          } as unknown as T),
        240,
      ),
    );
  }

  if (cmd === "provider_models" || cmd === "provider_probe") {
    const started = performance.now();
    return new Promise((resolve) =>
      setTimeout(
        () =>
          resolve({
            ok: true,
            message: "浏览器预览模式：跳过真实请求",
            latency_ms: Math.round(performance.now() - started),
            models: [],
          } as unknown as T),
        200,
      ),
    );
  }

  if (cmd === "storage_info") {
    return Promise.resolve({
      ok: true,
      root: "(browser preview)",
      db_path: "(browser preview)",
      exports_dir: "(browser preview)/exports",
      assets_dir: "(browser preview)/assets",
      images_dir: "(browser preview)/assets/images",
      videos_dir: "(browser preview)/assets/videos",
      refs_dir: "(browser preview)/assets/refs",
      default_root: "(browser preview)/data",
      legacy_root: "(browser preview)",
      cfg_path: "(browser preview)/storage.json",
      is_default: true,
      writable: false,
    } as unknown as T);
  }

  if (cmd === "storage_pick_dir") {
    return Promise.reject(new Error("浏览器预览模式无法调起目录选择框，请在桌面版操作"));
  }

  if (cmd === "storage_open") {
    return Promise.resolve(false as unknown as T);
  }

  if (cmd === "storage_set_root" || cmd === "storage_reset_root") {
    return Promise.reject(new Error("浏览器预览模式不支持切换存储位置，请在桌面版操作"));
  }

  if (cmd === "llm_generate") {
    const scene = String(a.scene ?? "");
    if (scene === "asset") {
      const sheet = mockAssetPlan((a.inputs as Record<string, unknown> | undefined) ?? {});
      return new Promise((resolve) =>
        setTimeout(
          () =>
            resolve({
              ok: true,
              scene,
              text: "",
              asset_sheet: sheet,
              model: "mock",
              provider: "browser-preview",
              latency_ms: 420,
              usage: null,
            } as unknown as T),
          420,
        ),
      );
    }
    if (scene === "shot_fix") {
      const fix = mockShotFix((a.inputs as Record<string, unknown> | undefined) ?? {});
      return new Promise((resolve) =>
        setTimeout(
          () =>
            resolve({
              ok: true,
              scene,
              text: "",
              fix,
              model: "mock",
              provider: "browser-preview",
              latency_ms: 180,
              usage: null,
            } as unknown as T),
          320,
        ),
      );
    }
    return new Promise((resolve) =>
      setTimeout(
        () =>
          resolve({
            ok: true,
            scene,
            text: `浏览器预览模式：不会真实调用模型。\n阶段 = ${scene}\n（在桌面版里配置 Text 通道后即可真实生成）`,
            model: "mock",
            provider: "browser-preview",
            latency_ms: 120,
            usage: null,
          } as unknown as T),
        260,
      ),
    );
  }

  if (cmd === "ffmpeg_probe") {
    return Promise.resolve({ ok: false, ffmpeg: null, ffprobe: null, hint: "浏览器预览模式：不检测本机 ffmpeg" } as unknown as T);
  }

  if (cmd === "asset_sheet_generate") {
    return mockAssetSheet(String(a.table), String(a.id), (a.views as AssetView[] | null | undefined) ?? null) as unknown as Promise<T>;
  }

  if (cmd === "asset_image_generate") {
    return mockAssetImage(String(a.table), String(a.id)) as unknown as Promise<T>;
  }

  if (cmd === "image_generate") {
    return mockShotImage(String(a.shot_id)) as unknown as Promise<T>;
  }

  if (cmd === "video_generate") {
    return Promise.reject(new Error("浏览器预览模式不支持生视频，请在桌面版操作"));
  }

  if (cmd === "tts_generate") {
    return Promise.reject(new Error("浏览器预览模式不支持配音合成（需要桌面版写库与落盘），请在桌面版操作"));
  }

  if (cmd === "compose_render") {
    return Promise.reject(new Error("浏览器预览模式不支持 ffmpeg 合成，请在桌面版操作"));
  }

  if (cmd === "app_info") {
    return Promise.resolve({
      name: "F2Studio",
      en_name: "frame flow",
      short_name: "f2",
      version: "0.1.0",
      db_path: "(browser preview)",
      runtime: "browser",
    } as unknown as T);
  }

  return Promise.reject(new Error(`mock 未实现命令: ${cmd}`));
}

/* ------------------------------------------------------------------ *
 * public api
 * ------------------------------------------------------------------ */
export const api = {
  info: () => invoke<{ name: string; en_name: string; short_name: string; version: string; db_path: string; runtime: string }>("app_info"),

  list<T extends Row>(table: string, parentKey?: string, parentId?: string) {
    return invoke<T[]>("db_list", { table, parent_key: parentKey, parent_id: parentId });
  },

  upsert<T extends Row>(table: string, record: Partial<T>) {
    return invoke<T>("db_upsert", { table, record });
  },

  save(table: string, record: Record<string, unknown>) {
    return invoke<Row>("db_upsert", { table, record });
  },

  remove(table: string, id: ID) {
    return invoke<boolean>("db_delete", { table, id });
  },

  /**
   * 资产列表（角色 / 道具 / 场景），每行额外带就绪状态字段：
   * prompt_ready / casting_adopted / photo_count / ready / missing。
   * 行结构与 `list` 完全一致，只是多了这几个字段。
   */
  assetList<T extends Row>(table: string, projectId?: string) {
    return invoke<(T & AssetReadiness)[]>("asset_list", { table, project_id: projectId ?? null });
  },

  /**
   * 分镜门禁：本集分镜关联角色的就绪状态。
   * 未就绪角色在 `not_ready` 里列名，`blocked` 决定批量出图前是否需要确认。
   */
  episodeAssetReadiness: (episodeId: ID) =>
    invoke<EpisodeAssetReadiness>("episode_asset_readiness", { episode_id: episodeId }),

  /** 某资产的全部照片（adopted 在前） */
  assetPhotos: (assetType: string, assetId: string) =>
    invoke<AssetPhoto[]>("asset_photos", { asset_type: assetType, asset_id: assetId }),

  /**
   * 把某张照片设为该资产的定妆照（同资产只留一张 adopted）。
   * 传 photoId 精确指定；或传 path（路径不在表里会先入表，生成图 / 手工参考图都能走）。
   * 角色会同时回写 casting_ref，兼容老读取路径。
   */
  assetPhotoAdopt: (
    assetType: string,
    assetId: string,
    opts: { photoId?: string; path?: string; projectId?: string },
  ) =>
    invoke<{ ok: boolean; photo: AssetPhoto; adopted_path: string; created: boolean }>("asset_photo_adopt", {
      asset_type: assetType,
      asset_id: assetId,
      photo_id: opts.photoId ?? null,
      path: opts.path ?? null,
      project_id: opts.projectId ?? null,
    }),

  providers: () => invoke<ProviderConfig[]>("providers_list"),
  saveProvider: (config: Partial<ProviderConfig>) => invoke<ProviderConfig>("provider_upsert", { config }),
  deleteProvider: (id: ID) => invoke<boolean>("provider_delete", { id }),
  testProvider: (id: ID) => invoke<ProviderTestResult>("provider_test", { id }),
  /** 拉取模型列表（未保存也能用，base_url / api_key 直接传入） */
  fetchModels: (input: ProbeInput) =>
    invoke<ProviderTestResult>("provider_models", {
      id: input.id ?? null,
      base_url: input.base_url ?? null,
      api_key: input.api_key ?? null,
      timeout_sec: input.timeout_sec ?? null,
    }),
  /** 测试连接（未保存也能用） */
  probeProvider: (input: ProbeInput) =>
    invoke<ProviderTestResult>("provider_probe", {
      id: input.id ?? null,
      base_url: input.base_url ?? null,
      api_key: input.api_key ?? null,
      timeout_sec: input.timeout_sec ?? null,
    }),

  storage: () => invoke<StorageInfo>("storage_info"),
  pickDirectory: () => invoke<string>("storage_pick_dir"),
  openDirectory: (dir: string) => invoke<boolean>("storage_open", { dir }),
  setStorageRoot: (dir: string) => invoke<StorageInfo>("storage_set_root", { dir }),
  resetStorageRoot: () => invoke<StorageInfo>("storage_reset_root"),

  generate: async (
    scene: LlmScene,
    inputs: Record<string, unknown>,
    providerId?: string,
    onEvent?: (ev: Record<string, unknown>) => void,
  ) => {
    // 后端 llm_generate 的 on_event 是必填 Channel（Tauri 的 Channel 不支持 Option 反序列化），
    // 不订阅流式事件时也必须传一个空 Channel，否则命令在参数校验阶段就整条失败。
    let ch: unknown = null;
    if (TAURI) {
      const mod = await import("@tauri-apps/api/core");
      const c = new mod.Channel<Record<string, unknown>>();
      if (onEvent) c.onmessage = onEvent;
      ch = c;
    }
    return invoke<LlmResult>("llm_generate", {
      scene,
      provider_id: providerId ?? null,
      inputs,
      on_event: ch,
    });
  },

  ffmpegProbe: () => invoke<FfmpegProbe>("ffmpeg_probe"),

  /**
   * 把模型原文落盘到 temp（浏览器预览模式没有文件系统，返回空串）。
   * 用于「解析失败时原文不能丢」：用户既能在页面看到原文，也能事后复盘。
   */
  dumpRaw: async (name: string, text: string): Promise<string> => {
    if (!TAURI) return "";
    try {
      return await invoke<string>("llm_dump_raw", { name, text });
    } catch {
      return "";
    }
  },

  /** 音色：保存并置 adopted */
  voiceSave: (input: {
    projectId: string;
    characterId?: string | null;
    providerId?: string | null;
    voice: string;
    rate?: number;
    pitch?: number;
    emotion?: string;
    language?: string;
    note?: string;
  }) =>
    invoke<VoiceProfile>("voice_profile_save", {
      project_id: input.projectId,
      character_id: input.characterId ?? null,
      provider_id: input.providerId ?? null,
      voice: input.voice,
      rate: input.rate ?? null,
      pitch: input.pitch ?? null,
      emotion: input.emotion ?? null,
      language: input.language ?? null,
      note: input.note ?? null,
    }),

  /** 音色列表（含项目默认位） */
  voiceList: (projectId?: string) => invoke<VoiceProfile[]>("voice_profile_list", { project_id: projectId ?? null }),

  /** 某镜头这次会用谁的音色 */
  voiceResolve: (shotId: string) =>
    invoke<{ source: string; provider_id?: string | null; voice?: string | null; rate?: number | null; character_name?: string }>(
      "voice_resolve",
      { shot_id: shotId },
    ),

  /** 音色试听（不写镜头） */
  voicePreview: (input: { characterId?: string | null; projectId?: string | null; providerId?: string | null; voice?: string | null; text?: string }) =>
    invoke<{ path?: string; voice_source?: string; voice?: string | null; bytes?: number; audio_duration?: number | null }>(
      "voice_preview",
      {
        character_id: input.characterId ?? null,
        project_id: input.projectId ?? null,
        provider_id: input.providerId ?? null,
        voice: input.voice ?? null,
        text: input.text ?? null,
      },
    ),

  /** 素材库：导入本地文件（复制进 data/assets/media/<kind>/） */
  mediaImport: (kind: string, sourcePath: string, name?: string) =>
    invoke<MediaAsset>("media_import", { kind, source_path: sourcePath, name: name ?? null }),

  mediaList: (kind?: string) => invoke<MediaAsset[]>("media_list", { kind: kind ?? null }),

  mediaUpdate: (id: string, patch: { name?: string; note?: string; tags?: string }) =>
    invoke<MediaAsset>("media_update", { id, name: patch.name ?? null, note: patch.note ?? null, tags: patch.tags ?? null }),

  mediaDelete: (id: string) => invoke<boolean>("media_delete", { id }),

  /** 缩略图：预览与卡片一律走它，避免直接解码原图 */
  imageThumb: (path: string, max?: number) =>
    invoke<{ path: string; url?: string; max: number; bytes: number }>("image_thumb", { path, max: max ?? null }),

  /** 手动探测某图像通道是否支持参考图（edits） */
  imageRefProbe: (providerId?: string) =>
    invoke<{ ok: boolean; supports_reference: boolean; unsupported?: boolean; error?: string; provider?: string; bytes?: number }>(
      "image_ref_probe",
      { provider_id: providerId ?? null },
    ),

  /** 前端错误上报：写进 data/logs/f2studio.log */
  appLogAppend: (level: string, message: string) => invoke<string>("app_log_append", { level, message }),

  /** 日志文件路径 */
  appLogPath: () => invoke<string>("app_log_path"),

  /** 读日志尾部 */
  appLogTail: (lines?: number) =>
    invoke<{ path: string; lines: string; total_lines: number }>("app_log_tail", { lines: lines ?? null }),

  /** 镜头候选产物列表（新的在前，含 adopted 标记） */
  shotAssetsList: (shotId: string) => invoke<ShotAsset[]>("shot_assets_list", { shot_id: shotId }),

  /** 显式采用某个候选：更新 shot.image_path / adopted_from_task_id */
  shotAssetAdopt: (assetId: string) => invoke<{ ok: boolean; kind: string; path: string; shot: Shot }>("shot_asset_adopt", {
    asset_id: assetId,
  }),

  /** 变更台账：列（默认全量，可按资源与状态过滤） */
  wcList: (opts?: { resourceId?: string; resourceType?: string; status?: string }) =>
    invoke<WorkingChange[]>("wc_list", {
      resource_id: opts?.resourceId ?? null,
      resource_type: opts?.resourceType ?? null,
      status: opts?.status ?? null,
    }),

  /** 记一条变更 */
  wcRecord: (input: {
    resourceType: string;
    resourceId: string;
    field: string;
    changeType?: string;
    summary?: string;
    oldText?: string;
    newText?: string;
    baseVersion?: string;
    resourcePath?: string;
    source?: string;
  }) =>
    invoke<string>("wc_record", {
      resource_type: input.resourceType,
      resource_id: input.resourceId,
      field: input.field,
      change_type: input.changeType ?? "update",
      summary: input.summary ?? null,
      old_text: input.oldText ?? null,
      new_text: input.newText ?? null,
      base_version: input.baseVersion ?? null,
      resource_path: input.resourcePath ?? null,
      source: input.source ?? "ai",
    }),

  /** 接受一条变更 */
  wcAccept: (id: string) => invoke<{ ok: boolean; status: string }>("wc_accept", { id }),

  /** 回滚一条变更：返回 conflict=true 时表示内容已变更，不覆盖 */
  wcReject: (id: string, currentVersion?: string) =>
    invoke<{
      ok: boolean;
      conflict?: boolean;
      message?: string;
      old_text?: string | null;
      new_text?: string | null;
      field?: string;
      resource_type?: string;
      resource_id?: string;
    }>("wc_reject", { id, current_version: currentVersion ?? null }),

  /** 手动保存接管：把该资源的 active 变更全部置为 accepted */
  wcAcceptAll: (resourceId: string, resourceType?: string) =>
    invoke<{ ok: boolean; accepted: number }>("wc_accept_all", {
      resource_id: resourceId,
      resource_type: resourceType ?? null,
    }),

  /** 任务表：按集过滤（不传则全量），新的在前 */
  taskList: (episodeId?: string, limit?: number) =>
    invoke<Record<string, unknown>[]>("task_list", {
      episode_id: episodeId ?? null,
      limit: limit ?? null,
    }),

  /** 取消 queued / action_required 的任务 */
  taskCancel: (id: string) => invoke<boolean>("task_cancel", { id }),

  /** 重试失败或需人工处理的任务：按 request_json 原参数重放 */
  taskRetry: (id: string) => invoke<Record<string, unknown>>("task_retry", { id }),

  /** 技能包清单：当前生效目录 + 各阶段加载状态 */
  skillList: () => invoke<SkillList>("skill_list"),

  /** 某阶段实际注入模型的提示词全文（通用铁律 + 阶段方法） */
  skillPreview: (stage: string) => invoke<SkillPreview>("skill_preview", { stage }),

  /** adopt=true：显式单镜出图/重出 → 覆盖当前画面；不传：批量/流水线 → 仅缺图时自动采用 */
  imageGenerate: (shotId: ID, providerId?: string, prompt?: string, size?: string, adopt?: boolean) =>
    invoke<ImageResult>("image_generate", {
      shot_id: shotId,
      provider_id: providerId ?? null,
      prompt: prompt ?? null,
      size: size ?? null,
      adopt: adopt ?? null,
    }),

  assetImageGenerate: (table: string, id: ID, prompt?: string, size?: string) =>
    invoke<AssetImageResult>("asset_image_generate", {
      table,
      id,
      prompt: prompt ?? null,
      size: size ?? null,
    }),

  /** 资产设定板批量出图：views 不传则用库里的 views_json */
  assetSheetGenerate: (table: string, id: ID, views?: AssetView[], size?: string) =>
    invoke<AssetSheetResult>("asset_sheet_generate", {
      table,
      id,
      views: views ?? null,
      size: size ?? null,
    }),

  /**
   * P7-2 提示词组装器（单镜）：按七段结构拼提示词。
   * - target：image（110–190 字，锁锚点+画风）/ video（60–120 字）；
   * - mode：dry_run 只体检不写库；write 才写回 shot.prompt（或 video_prompt）+ prompt_auto=1
   *   + prompt_meta 快照；
   * - overrides：临时覆盖库字段（不落库），空串表示「这段按空处理」。
   * 手改稿（prompt_auto=0 且已有文本）write 时不会被覆盖，结果里 written=false + skipped 说明。
   */
  shotPromptBuild: (
    shotId: ID,
    target: "image" | "video",
    mode: "dry_run" | "write",
    overrides?: Record<string, unknown>,
  ) =>
    invoke<PromptBuildResult>("shot_prompt_build", {
      shot_id: shotId,
      target,
      mode,
      overrides: overrides ?? null,
    }),

  /**
   * P7-2 提示词组装器（本集批量）：逐镜报告，单镜失败不拦其他镜。
   * - only：missing 只补空提示词（默认）/ stale 只重装过期镜头 / all 全量；
   * - 手改稿（prompt_auto=0 且已有文本）一律跳过并计入 stats.skipped_manual。
   */
  shotPromptBuildEpisode: (
    episodeId: ID,
    target: "image" | "video",
    mode: "dry_run" | "write",
    only: "missing" | "stale" | "all" = "missing",
  ) =>
    invoke<PromptBuildEpisodeResult>("shot_prompt_build_episode", {
      episode_id: episodeId,
      target,
      mode,
      only,
    }),

  /**
   * P7-3 本镜角色条：一次拿到角色（按 character_ids 原序）+ 定妆状态 + 照片墙 + 场景信息。
   * 返回里的 `project_id` 是「设为定妆」必须带的 projectId，前端不要自己猜。
   */
  shotCastPanel: (shotId: ID) => invoke<ShotCastPanel>("shot_cast_panel", { shot_id: shotId }),

  /**
   * P7-3 参考集预览：与出图同一条 `build_reference_set` 口径，返回这次真正会用的图、
   * 每张的来源（定妆照 / 回退第一张 / 旧字段）、被丢弃的原因、场景命中方式，
   * 以及一张拼好的预览图（`sheet.path`，浏览器预览模式下为空串 + `sheet.error` 说明）。
   * 只读，不写库。
   */
  shotReferencePreview: (shotId: ID) =>
    invoke<ShotRefPreview>("shot_reference_preview", { shot_id: shotId }),

  /**
   * P7-5 本集生产向导：每镜七维状态 + 缺口项 + can_compose，外加按步骤聚合的 counts。
   * 只读；执行仍由前端按 steps 顺序调用现有命令（可中断）。
   */
  episodeProductionPlan: (episodeId: ID) =>
    invoke<EpisodeProductionPlan>("episode_production_plan", { episode_id: episodeId }),

  /**
   * T0-2 脏标记过期报告（只读）：本集逐节点 fresh / stale / unknown。
   * **unknown 一律按「未知 · 需确认」展示**（指纹为 NULL 的老数据就是 unknown），
   * 严禁当成「与上游一致」。
   */
  episodeStalenessReport: (episodeId: ID) =>
    invoke<EpisodeStalenessReport>("episode_staleness_report", { episode_id: episodeId }),

  /**
   * P7-6 场景绑定：写 `shot.scene_id`。`locationId` 传空串表示解绑。
   * 绑了之后 `refimage` 取场景参考图就走 scene_id，不再靠文案猜。
   */
  shotSceneBind: (shotId: ID, locationId: ID | "") =>
    invoke<ShotSceneBindResult>("shot_scene_bind", {
      shot_id: shotId,
      location_id: locationId,
    }),

  videoGenerate: (shotId: ID, providerId?: string, prompt?: string, durationSec?: number) =>
    invoke<VideoResult>("video_generate", {
      shot_id: shotId,
      provider_id: providerId ?? null,
      prompt: prompt ?? null,
      duration_sec: durationSec ?? null,
    }),

  /**
   * 配音合成：后端把音频落盘并写回 shot.audio_path / audio_duration，
   * 返回的 shot 就是写库后的记录。
   * voice 不传时由后端回落到 provider.model，再空才用官方默认音色。
   */
  ttsGenerate: (shotId: ID, opts?: { text?: string; providerId?: string; voice?: string; format?: string }) =>
    invoke<TtsResult>("tts_generate", {
      shot_id: shotId,
      text: opts?.text ?? null,
      provider_id: opts?.providerId ?? null,
      voice: opts?.voice ?? null,
      format: opts?.format ?? null,
    }),

  /**
   * 成片合成：按镜头顺序拼画面，并把配音、BGM、字幕一起合成。
   * - srtText：前端按实际镜头时长拼好的 SRT 正文，后端落盘成真 srt 再烧录；
   * - srtPath：已有 srt 文件时直接指定（优先级高于 srtText）；
   * - subtitle：是否烧字幕；includeVoice：是否混入镜头配音（默认混）。
   * - transition：cut（硬切，默认）/ fade（画面 xfade + 音频 acrossfade 叠化）；
   * - subtitleStyle：srt（默认）/ ass（后端生成 ass 并烧录）。
   */
  composeRender: (
    episodeId: ID,
    opts?: {
      width?: number;
      height?: number;
      fps?: number;
      srtPath?: string;
      srtText?: string;
      bgmPath?: string;
      bgmVolume?: number;
      subtitle?: boolean;
      includeVoice?: boolean;
      transition?: "cut" | "fade";
      subtitleStyle?: "srt" | "ass";
    },
  ) =>
    invoke<ComposeResult>("compose_render", {
      episode_id: episodeId,
      width: opts?.width ?? null,
      height: opts?.height ?? null,
      fps: opts?.fps ?? null,
      srt_path: opts?.srtPath ?? null,
      srt_text: opts?.srtText ?? null,
      bgm_path: opts?.bgmPath ?? null,
      bgm_volume: opts?.bgmVolume ?? null,
      subtitle: opts?.subtitle ?? null,
      include_voice: opts?.includeVoice ?? null,
      transition: opts?.transition ?? null,
      subtitle_style: opts?.subtitleStyle ?? null,
    }),

  /**
   * 孤儿配音清理：扫 assets/audio，删掉库里没有任何镜头引用的音频。
   * dryRun=true（默认）只体检不删，幂等——第二次执行必然扫到 0 个。
   */
  audioCleanupOrphans: (dryRun = true) =>
    invoke<{
      ok: boolean;
      dry_run: boolean;
      dir: string;
      referenced: number;
      orphans: number;
      deleted: number;
      freed_bytes: number;
      bytes_total: number;
      files: { path: string; bytes: number }[];
    }>("audio_cleanup_orphans", { dry_run: dryRun }),
};