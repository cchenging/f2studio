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
  /** 就绪 = 有提示词 && 已采用参考图（assets::readiness 口径） */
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
  /** 定妆抽屉里「设为参考图」需要它，前端不要猜 */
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
