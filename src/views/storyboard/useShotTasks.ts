/**
 * 任务口径（提交即返回 + 任务面板 + 批量串行出图/出视频）：从 StoryboardView 外提。
 *
 * 2026-12-22 P3 拆分：队列轮询 / 任务操作 / 任务提交分到 shotTaskQueue、shotTaskOps、
 * shotTaskSubmit，本文件只做装配（返回形状不变）。
 */
import type { UseShotTasksDeps } from "./useShotTasksTypes";
import { useShotTaskOps } from "./shotTaskOps";
import { useShotTaskQueue } from "./shotTaskQueue";
import { useShotTaskSubmit } from "./shotTaskSubmit";

export function useShotTasks(deps: UseShotTasksDeps) {
  const queue = useShotTaskQueue(deps);
  const ops = useShotTaskOps(deps, queue);
  const submit = useShotTaskSubmit(deps, queue);

  return {
    ...queue,
    ...ops,
    ...submit,
  };
}
