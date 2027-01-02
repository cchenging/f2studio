import type { AssetView } from "./assetview";
import type { ProductionPlanShot, ProductionPlanStep } from "./cast";
import type { LlmResult } from "./llm";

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

/** 剧本历史版本一条快照（对齐 aid 剧本页「历史版本」抽屉） */
export interface ScriptVersion {
  id: string;
  project_id: string;
  episode_id: string;
  episode_no: number;
  title: string;
  /** working（当前工作副本/恢复前备份）/ draft（草稿）/ history（历史版本） */
  kind: "working" | "draft" | "history" | string;
  outline: string;
  script: string;
  char_count: number;
  /** manual_save / autosave / lock / ai_generate / import / restore_backup */
  source: string;
  note: string;
  base_hash: string;
  created_at: string;
  updated_at: string;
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
  /** 本镜出现的道具名（模型只能从道具名单里选，落地时按名字映射为 prop_ids） */
  props?: string[];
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

/** 角色自动分析结果：一次补齐小传、形象提示词、各视角提示词与音色建议（只出文字，不出图） */
export interface CastAuto {
  /** 身份定位：这个人在剧里是什么角色 + 与主线的站位 */
  role?: string;
  /** male / female / other / unspecified */
  gender?: string;
  /** 身份设定：职业、年龄感、社会关系、当前处境 */
  identity?: string;
  /** 性格：说话方式与行为习惯 */
  personality?: string;
  /** 目标：这一季最想要什么、最怕失去什么 */
  goal?: string;
  /** 外观描述：纯文字，供「形象提示词」参考 */
  appearance?: string;
  /** 形象提示词：不可变外观锁，多视角共用 */
  anchor?: string;
  /** 各视角出图提示词，key 与前端视角槽位对齐（front/side/back/face/detail） */
  views?: AssetView[];
  /** 音色建议：rate 直接用，emotion 直接填，desc 写进 note */
  voice?: { rate?: number; emotion?: string; desc?: string };
}

/** shot_cast 单条结果：镜号 + 角色 id 列表 + 一句话依据 */
export interface ShotCastRow {
  index_no: number;
  character_ids: string[];
  why?: string;
}

/**
 * 类型安全地读 shot_cast 结果：滤掉脏项（没有镜号 / 没有 id 数组），
 * 并对 character_ids 做去重与字符串化，调用方不必自己判空。
 */
export function shotCastRows(r: LlmResult | null | undefined): ShotCastRow[] {
  const raw = r?.shot_cast;
  if (!Array.isArray(raw)) return [];
  const out: ShotCastRow[] = [];
  for (const row of raw as unknown as Array<Record<string, unknown>>) {
    const no = Number(row?.index_no);
    const ids = Array.isArray(row?.character_ids) ? (row.character_ids as unknown[]) : [];
    const clean = [...new Set(ids.map((x) => String(x ?? "").trim()).filter(Boolean))];
    if (!Number.isFinite(no) || clean.length === 0) continue;
    out.push({ index_no: no, character_ids: clean, why: String(row?.why ?? "").slice(0, 40) || undefined });
  }
  return out;
}

/**
 * 视频参考图取材的一项（与后端 media.rs `RefPick` 一一对应）。
 *
 * kind 的真实取值只有三种，由 collect_video_refs 决定：
 * - `cast`：角色参考图（三视图拼图）
 * - `scene`：场景图
 * - `prop`：道具图（label 形如「道具:保温箱」）
 *
 * 本镜静帧**不参与**取材，所以这里没有 `frame`。前端曾经把它写成 `"frame" | "cast"`，
 * 与后端对不上，2026-12-23 统一到本类型。
 */
export type VideoRefKind = "cast" | "scene" | "prop";

export type VideoRef = {
  path: string;
  kind: VideoRefKind;
  label: string;
  order: number;
  used: boolean;
};

/**
 * G-18 局部重绘 / 姿态锁：`shot_image_edit` 返回。
 * - mode：inpaint（局部重绘，框选区域 + 指令）/ pose（参考图锁姿态）；
 * - mask_mode：masked（带蒙版只重绘选区）/ edits_region / generations_region / text_region（通道不支持蒙版时降级，
 *   但结果仍然只回贴进选区）/ pose_ref（按姿态参考图重绘）；
 * - adopted 恒为 false：编辑结果只追加为新候选，当前画面由用户点「采用」才切换。
 */
export interface ShotImageEditResult {
  ok: boolean;
  path: string;
  asset_id: string;
  mode: "inpaint" | "pose" | string;
  mask_mode: "masked" | "edits_region" | "generations_region" | "text_region" | "pose_ref" | string;
  /** 中文口径说明（选区只重绘 / 降级回贴 / 姿态锁约束） */
  note: string;
  adopted: boolean;
  prompt: string;
  bytes: number;
  width: number;
  height: number;
  latency_ms: number;
  provider: string;
  model: string;
  candidates: number;
  /** 继承自草案图时非空：编辑结果仍不进合成，需重新出图或补齐参考 */
  draft: string | null;
}

/** 局部重绘选区：相对原图宽高的 0..1 比例（左上角 x/y + 宽高 w/h） */
export interface ShotEditRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** G-18 姿态参考选择器来源分组：本镜候选 / 角色定妆图 / 外部姿态图 */
export type ShotPoseRefGroup = "shot" | "sheet" | "external";

/**
 * G-18 姿态参考选择器的一项（`shot_pose_refs` 返回）。
 * - `usable=true`：文件已在工程 `assets/` 内，可直接当姿态参考；
 * - `needs_import=true`：文件在工程外（如上传时只记了路径的实拍定妆图），选中时先 `pose_ref_import` 复制进工程素材；
 * - `sheet` 项带角色与视角信息（view_key 空时 view_label 退为照片名或「定妆图」）。
 */
export interface ShotPoseRefItem {
  path: string;
  group: ShotPoseRefGroup;
  group_label: string;
  kind: "current" | "candidate" | "sheet" | "external" | string;
  label: string;
  usable: boolean;
  needs_import: boolean;
  adopted?: boolean;
  character_id?: string | null;
  character_name?: string | null;
  view_key?: string | null;
  view_label?: string | null;
  in_shot?: boolean;
}

/** `shot_pose_refs` 返回：三组固定顺序（本镜候选 → 角色定妆图 → 外部姿态图），不存在/已删的项已过滤 */
export interface ShotPoseRefsResult {
  ok: boolean;
  shot_id: string;
  base_image: string;
  counts: { shot: number; sheet: number; external: number };
  items: ShotPoseRefItem[];
}

/** `pose_ref_import` 返回：外部图片导入到工程 `assets/pose_refs/` 后的路径（已在 assets 内时 imported=false） */
export interface PoseRefImportResult {
  ok: boolean;
  path: string;
  name: string;
  imported: boolean;
}

/** G-19 本地首/尾帧的一项（`shot_video_refs.frames` 与 `video_generate` 取材同源） */
export interface VideoFramePick {
  path: string;
  label: string;
  /** explicit = 人工指定；shot = 本镜当前画面；next_shot = 下一镜当前画面 */
  source: "explicit" | "shot" | "next_shot" | string;
  name: string;
}

/** G-19 一次视频生成会送进模型的首/尾帧计划 */
export interface VideoFramePlan {
  drive: "first_frame" | "first_last" | "ref_video" | "multi_asset" | string;
  first: VideoFramePick | null;
  last: VideoFramePick | null;
  notes: string[];
}

/** G-19 首/尾帧选择器的一项本地素材 */
export interface VideoFrameOption {
  path: string;
  label: string;
  /** shot / next / candidate / asset / picked / local */
  kind: "shot" | "next" | "candidate" | "asset" | "picked" | "local" | string;
  group: string;
  name: string;
}

/** `shot_video_frame_options` 返回 */
export interface ShotVideoFrameOptionsResult {
  ok: boolean;
  shot_id: string;
  drive: string;
  frames: VideoFramePlan;
  options: VideoFrameOption[];
}

/** `shot_video_frame_import` 返回：本地图片复制进工程 `assets/frames/` 后的路径（已在 assets 内时 imported=false） */
export interface VideoFrameImportResult {
  ok: boolean;
  path: string;
  name: string;
  imported: boolean;
}

/** G-19 时长自适应明细 */
export interface VideoDurationPlan {
  desired_sec: number;
  request_sec: number;
  /** 出片后需要裁到的镜头时长（null = 无需裁剪） */
  trim_to: number | null;
  /** 镜头超出通道上限的缺口秒数（0 = 不超） */
  shortfall_sec: number;
  adapted: boolean;
  note: string;
}

/** 视频通道的输入参考能力声明（与后端 media.rs VideoCaps 同口径） */
export interface VideoCapsInfo {
  reference_images: number;
  first_frame: boolean;
  last_frame: boolean;
  reference_video: boolean;
  ratio_9_16: boolean;
  deprecated: boolean;
}

/** `shot_video_refs` 返回（G-19 起带 frames 首/尾帧计划；2027-01-01 起带真实送模型能力与 note） */
export interface ShotVideoRefsResult {
  ok: boolean;
  mode: "reference_images" | "text_only";
  /** 项目配置生效的视频画面比例（与 video_generate 实际请求体 ratio 同源） */
  ratio?: string;
  channel: string;
  model: string;
  ref_supported: boolean;
  deprecated?: boolean;
  limit: number;
  /** 真正会送进模型的张数（参考图 + 首/尾帧），与 video_generate 的 reference_images 同口径 */
  used: number;
  /** 已配置的可用参考张数（即使当前通道不支持也会列出，方便用户补通道） */
  configured?: number;
  frames_sent?: number;
  refs_sent?: number;
  /** 人话说明：本次送了什么 / 为什么没送参考 / 该换哪个通道 */
  note?: string;
  caps?: VideoCapsInfo | null;
  frames: VideoFramePlan | null;
  refs: { path: string; kind: "cast" | "scene" | "prop"; label: string; order: number; used: boolean; sent?: boolean }[];
}
