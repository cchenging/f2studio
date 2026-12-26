/**
 * 分镜页 · 共享层（P3 拆分：只做代码移动）
 *
 * 缩略图尺寸、缺项人话名、任务行 / 定妆聚合行类型与耗时文案，均为纯常量与纯函数。
 */

export const THUMB_W = 108;
export const THUMB_H = 192;

/** P6-1：就绪缺项的人话名（与资产页同一口径） */
export function missingName(key: string) {
  if (key === "prompt") return "外观提示词";
  if (key === "casting") return "参考图";
  if (key === "deleted") return "角色已删除";
  return key;
}

/* ------------------------------------------------------------------ *
 * 任务口径（P7-5b）：界面上的「出图 / 生视频 / 配音」统一叫「任务」，
 * 交互统一为「提交即返回」，进度与结果看任务面板（数据来自 job 表 task_list）。
 * ------------------------------------------------------------------ */

/** 任务面板用的一行（job 表子集） */
export interface TaskRowLite {
  id: string;
  kind?: string | null;
  status?: string | null;
  scope_shot_id?: string | null;
  shot_id?: string | null;
  error_code?: string | null;
  error_message?: string | null;
  error_detail?: string | null;
  output_path?: string | null;
  result_path?: string | null;
  attempt?: number | null;
  started_at?: string | null;
  created_at?: string | null;
  finished_at?: string | null;
  request_json?: string | null;
}

/** T2-1：定妆抽屉的聚合行——一个角色 + 本集引用它的镜号 */
export interface CastAggRow {
  id: string;
  name: string;
  role: string;
  anchor: string;
  ready: boolean;
  prompt_ready: boolean;
  casting_adopted: boolean;
  photo_count: number;
  adopted_path: string;
  /** 缺项（已翻译成人话：外观提示词 / 参考图 / 角色已删除） */
  missing: string[];
  shotNos: number[];
}



export function taskElapsed(row: TaskRowLite): string {
  const start = row.started_at ?? row.created_at;
  if (!start) return "—";
  const t0 = Date.parse(start);
  if (!Number.isFinite(t0)) return "—";
  const end = row.finished_at ? Date.parse(row.finished_at) : Date.now();
  if (!Number.isFinite(end)) return "—";
  const sec = Math.max(0, Math.round((end - t0) / 1000));
  return sec >= 60 ? `${Math.floor(sec / 60)}m${sec % 60}s` : `${sec}s`;
}

/** T2-1 体检条的单节点状态：取不到一律 unknown，绝不冒充正常 */
export type HealthState = "fresh" | "stale" | "unknown";
