/** 任务类型 / 状态口径（从 StoryboardView 抽出，供任务面板与主视图共用） */
export const TASK_ACTIVE = new Set(["queued", "running"]);
export const TASK_RETRYABLE = new Set(["failed", "action_required", "cancelled"]);
export const TASK_KIND_LABEL: Record<string, string> = {
  image: "出图任务",
  image_edit: "局部重绘任务",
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