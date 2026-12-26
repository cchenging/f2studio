import type { Episode, Shot } from "../../lib/api";

export interface TaskRowLite {
  id: string;
  kind: string;
  status: string;
  shot_id?: string | null;
  scope_shot_id?: string | null;
  created_at?: string | null;
  started_at?: string | null;
  finished_at?: string | null;
  error?: string | null;
  result_path?: string | null;
  output_path?: string | null;
  error_message?: string | null;
  error_detail?: string | null;
  [k: string]: unknown;
}

export interface UseShotTasksDeps {
  episode: Episode | null;
  shots: Shot[];
  load: () => void;
  loadCastAgg: (focusId?: string) => void;
  castOpen: boolean;
  castFocus: string;
  setImgErr: (v: string) => void;
  setZoom: (v: { items: { src: string; caption?: string }[]; index: number } | null) => void;
}

/** 任务口径（提交即返回 + 任务面板 + 批量串行出图/出视频）：从 StoryboardView 外提。 */
