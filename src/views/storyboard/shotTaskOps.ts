import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../lib/api";
import { toast } from "../../components/ui";
import { TASK_ACTIVE, TASK_KIND_LABEL } from "../../components/storyboard/taskMeta";
import { ACTIONS, actionLabel } from "../../lib/actions";
import type { TaskRowLite, UseShotTasksDeps } from "./useShotTasksTypes";
import type { ShotTaskQueue } from "./shotTaskQueue";

/** 任务操作：单条重试与取消 */
export function useShotTaskOps(deps: UseShotTasksDeps, queue: ShotTaskQueue) {
  const {  } = deps;
  const { setTaskErr, setTaskAct, refreshTasks } = queue;

async function retryTask(row: TaskRowLite) {
  setTaskAct(row.id);
  setTaskErr("");
  try {
    await api.taskRetry(row.id);
    await refreshTasks();
    toast({ text: `${TASK_KIND_LABEL[String(row.kind ?? "")] ?? "任务"}已按原参数重新提交`, tone: "ok" });
  } catch (e) {
    setTaskErr(`重试失败：${String(e)}`);
  } finally {
    setTaskAct("");
  }
}

async function cancelTask(row: TaskRowLite) {
  setTaskAct(row.id);
  setTaskErr("");
  try {
    await api.taskCancel(row.id);
    await refreshTasks();
  } catch (e) {
    setTaskErr(`取消失败：${String(e)}`);
  } finally {
    setTaskAct("");
  }
}

/* ------------------------------------------------------------------ *
 * 提交任务（不等结果）：点完立刻返回，进度看任务面板；失败可一键重试
 * ------------------------------------------------------------------ */

/** 提交单镜出图任务 */

  return { retryTask, cancelTask };
}

export type ShotTaskOps = ReturnType<typeof useShotTaskOps>;
