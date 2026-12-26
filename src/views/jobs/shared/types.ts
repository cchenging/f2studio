export interface TaskRow {
  id: string;
  kind?: string;
  status?: string;
  scope_project_id?: string | null;
  scope_episode_id?: string | null;
  scope_shot_id?: string | null;
  episode_id?: string | null;
  shot_id?: string | null;
  provider?: string | null;
  model?: string | null;
  request_json?: string | null;
  result_path?: string | null;
  output_path?: string | null;
  error_code?: string | null;
  error_message?: string | null;
  error_detail?: string | null;
  attempt?: number | null;
  /** G-10：瞬时错误自动重试的下次派发时间（ISO 字符串；空 = 无自动重试） */
  next_retry_at?: string | null;
  started_at?: string | null;
  finished_at?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}

/** 资产行（角色 / 道具 / 场景）：名字 + 所属项目，用于「集」列判定项目级任务归属 */
export type AssetRow = { id: string; name?: string; project_id?: string | null };

export type FilterKey = "all" | "active" | "problem" | "done";

/** 两个 tab：机器跑了什么（任务台账）/ 机器改了什么（待确认变更） */
export type LedgerTab = "tasks" | "changes";

/** 范围：全项目（默认）/ 本集 / 全部项目 */
export type ScopeKey = "project" | "episode" | "all";

/** 剧集索引：id → 所属项目 + 集号 */
export interface EpInfo {
  project_id: string;
  index_no: number;
}

/** 镜头索引：id → 所属集 + 镜号 */
export interface ShotInfo {
  episode_id: string;
  index_no: number;
}

/** 解析一张表用的索引集合 */
export interface TaskMaps {
  epMap: Map<string, EpInfo>;
  shotMap: Map<string, ShotInfo>;
  /** 资产 id → 所属项目 id（项目级任务靠它判归属） */
  assetProject: Record<string, string>;
}

/** 一行任务的归属判定结果 */
export interface RowMeta {
  /** 所属集 id（空 = 项目级任务） */
  episodeId: string;
  /** 集号（0 = 解析不出） */
  episodeNo: number;
  /** 所属项目 id（空 = 解析不出，归属未知） */
  projectId: string;
  /** 镜号（0 = 无镜头） */
  shotNo: number;
  /** 是否属于当前项目之外的项目 */
  crossProject: boolean;
}

/** 顶部四项指标的数据形状 */
export interface JobsMetrics {
  queued: number;
  running: number;
  done: number;
  failed: number;
  avg: number | null;
  kindAvg: Record<string, number>;
  rate: number | null;
  total: number;
}

/** 筛选卡上的四项计数 */
export interface JobsStat {
  running: number;
  done: number;
  failed: number;
  action: number;
}

/** 批量重试进度 */
export interface BulkState {
  running: boolean;
  total: number;
  done: number;
  ok: number;
  fail: number;
}
