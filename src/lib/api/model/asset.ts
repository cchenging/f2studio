import type { ID, Row } from "./base";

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

/**
 * 构图自检结论（`assetFrameFit`）。
 * `bottom_cut` = 人物贴到画面底边，脚大概率被裁掉；`top_cut` = 头顶被裁。
 */
export interface AssetFrameFit {
  width: number;
  height: number;
  /** 人物最上一行像素占画面高度的比例，0 表示贴顶 */
  top_ratio: number;
  /** 人物最下一行像素占画面高度的比例，1 表示贴底 */
  bottom_ratio: number;
  top_cut: boolean;
  bottom_cut: boolean;
  /** 上下都没贴边才算整身入画 */
  full_body: boolean;
}

/** P6-1：资产就绪状态（`asset_list` 在每行上附加的字段） */
export interface AssetReadiness {
  /** 外观提示词非空（优先一致性提示词 sheet_prompt，未生成时退 appearance） */
  prompt_ready?: boolean;
  /** 有 adopted 照片（照片表还没有该资产的图时回退读取 casting_ref） */
  casting_adopted?: boolean;
  /** 未软删照片数（照片表为空时回退按 ref_images 统计） */
  photo_count?: number;
  /** prompt_ready && casting_adopted */
  ready?: boolean;
  /** 当前参考图路径（照片表 adopted 优先；表为空时回退旧 casting_ref） */
  adopted_path?: string;
  /** 还缺什么：prompt（外观提示词）/ casting（参考图） */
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
  /** 采用的参考图（三视图拼片路径）：出图时优先拿它当参考图 */
  casting_ref?: string | null;
  voice?: string;
  identity?: string;
  personality?: string;
  goal?: string;
  /** 一致性提示词：多视角出图时强制前置的外观锁 */
  sheet_prompt?: string;
  /** 多视角设定板：JSON 数组，[{ key, label, prompt, image?, error? }] */
  views_json?: string;
  /** 性别：male / female / other；出图与提示词都靠它，缺了会男变女 */
  gender?: string | null;
  /** 结构化造型（JSON：age/body/face/hair/top/bottom/shoes/extras） */
  look_json?: string | null;
}
