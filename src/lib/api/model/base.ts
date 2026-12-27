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
  /** 项目配置 JSON：作品类型 / 视频比例 / 剧本类型 / 模型策略 / 创作模式 / 风格 key */
  config_json?: string;
  /** PRD 页面 2：核心卖点与爽点结构（与故事梗概并列的一栏策划） */
  selling_points?: string;
  /**
   * G-04 回收站：非空 = 该项目在回收站里（时间戳）。
   * 列表默认看不到它，集/镜头/资产一个都没删，恢复只是把这个字段清空。
   */
  deleted_at?: string | null;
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
  /** 道具 id 引用（JSON 数组），与 character_ids 同口径 */
  prop_ids?: string | null;
  /** 当前采用的产物来自哪个生成任务 */
  adopted_from_task_id?: string | null;
  /** 音频来源：tts（配音）/ video_native（视频自带音轨）/ none（静音） */
  audio_source?: "tts" | "video_native" | "none" | string | null;
  /**
   * P6-2：当前采用的画面是草案（参考待绑定）→ 1，合成时会被跳过。
   * 0 / 空 = 正式画面。
   */
  image_draft?: number | null;
  /** 批次4-A：本镜入点转场，"" = 跟随全集默认 / cut / fade */
  transition?: string | null;
  /** 批次4-A：本镜叠化秒覆盖值，0 / 缺省 = 自动（相邻两镜较短者 40%，上限 0.5s） */
  transition_sec?: number | null;
  /** 批次4-A：字幕模式，"" 或 normal = 默认 / hide = 本镜台词不入字幕 */
  subtitle_mode?: string | null;
  /** 批次4-A：本镜音效文件绝对路径 */
  sfx_path?: string | null;
  /** 批次4-A：音效增益倍数，默认 1.0 */
  sfx_volume?: number | null;
  /** PRD 页面 5：本镜参考视频（图生视频的驱动源），空 = 不参考 */
  reference_video?: string | null;
  /** PRD 页面 5：音频路由，native=纯模型原声 / tts_native=专属配音+原生音效 / tts_ai_sfx=专属配音+AI补音效 */
  audio_route?: string | null;
  /** 分镜制作 v2：1 = 本镜承接上一镜尾帧（连戏），0 = 不承接；老库补列可能为 null，按 0 处理 */
  chain_prev?: number | null;
  /** 分镜制作 v2：视频驱动方式，first_frame / first_last / ref_video / multi_asset；null = 未显式设定 */
  video_drive?: string | null;
  /** G-19：本地素材作首帧的人工指定路径（空/null = 自动取本镜当前画面） */
  video_first_frame?: string | null;
  /** G-19：本地素材作尾帧的人工指定路径（仅首尾帧过渡用；空/null = 自动取下一镜当前画面） */
  video_last_frame?: string | null;
  /** G-20：本镜配音的分轨清单 / 表达参数留痕（JSON 字符串，未配音时为 null） */
  audio_tracks?: string | null;
  /**
   * 2026-12-27：手动「已配参考」清单（JSON 数组 [{path,kind,label}]）。
   * null/空串 = 自动按角色/场景/道具资产推导；JSON 数组（含 "[]"）= 手动配置。
   */
  video_refs?: string | null;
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
