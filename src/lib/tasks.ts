/**
 * 任务口径（P7-5b）：出图 / 视频 / 配音 / 合成 四类任务在界面上的统一词汇。
 *
 * 为什么要单独一个文件：这套常量原来写在分镜页里，批次 1 把「分镜制作」控件搬到
 * 独立的分镜制作页后，两个页面都要读同一份口径——抄两份必然会有一天只改了一处，
 * 于是同一条失败任务在两个页面显示成两个状态。
 *
 * 数据真源只有一张 `job` 表（后端 `task_list`），这里只做展示层映射：
 * - `TASK_ACTIVE`：还在跑的状态（决定要不要 2.5s 轮询）
 * - `TASK_RETRYABLE`：可以按 request_json 原参数重放的状态
 */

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

/** 还在跑：queued / running。只有这两种状态值得轮询。 */
export const TASK_ACTIVE = new Set(["queued", "running"]);

/** 可重试：失败、需人工处理、已取消。completed 不在此列（重放等于重复花钱）。 */
export const TASK_RETRYABLE = new Set(["failed", "action_required", "cancelled"]);

export const TASK_KIND_LABEL: Record<string, string> = {
  image: "出图任务",
  video: "视频任务",
  tts: "配音任务",
  compose: "合成任务",
};

export const TASK_STATUS_LABEL: Record<string, string> = {
  queued: "排队中",
  running: "执行中",
  action_required: "需处理",
  completed: "已完成",
  failed: "失败",
  cancelled: "已取消",
};

export function taskTone(s: string): "neutral" | "accent" | "ok" | "err" | "warn" {
  if (s === "completed") return "ok";
  if (s === "failed") return "err";
  if (s === "action_required") return "warn";
  if (TASK_ACTIVE.has(s)) return "accent";
  return "neutral";
}

/** 耗时：有 finished_at 用 finished_at，否则算到现在（正在跑的任务才有意义） */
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

/**
 * 经镜号：任务行里只有 shot_id，要靠镜头表映射成「第 N 镜」。
 * 映射不到（镜头已删 / 资产类任务）返回空串，界面显示「—」而不是瞎猜。
 */
export function shotIndexLabel(shots: { id: unknown; index_no?: number | null }[], task: TaskRowLite): string {
  const sid = String(task.scope_shot_id ?? task.shot_id ?? "");
  if (!sid) return "";
  const hit = shots.find((s) => String(s.id) === sid);
  return hit ? `第${Number(hit.index_no)}镜` : "";
}
