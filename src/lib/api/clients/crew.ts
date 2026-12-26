import type { WorkingChange } from "../types";
import { invoke } from "../core";

export const crew = {
  /** 开机制作：交一批步骤给后端状态机，之后每步通过 crewReport 汇报 */
  crewStart: (input: {
    projectId: string;
    episodeId?: string | null;
    steps: string[];
    confirmAt?: string[];
    /** 派单 DAG（spec §4.3）：这一轮要派哪些工单，随 run 一起落库 */
    jobDag?: string[];
    /** 正在等哪个确认（如 dispatch.resume:av） */
    awaitingAction?: string | null;
  }) =>
    invoke<Record<string, unknown>>("crew_start", {
      project_id: input.projectId,
      episode_id: input.episodeId ?? null,
      steps: input.steps,
      confirm_at: input.confirmAt ?? null,
      job_dag: input.jobDag ?? null,
      awaiting_action: input.awaitingAction ?? null,
    }),

  /** 汇报某一步结果：后端推进队列，命中确认点会转 paused 并广播 */
  crewReport: (input: { runId: string; step: string; ok: boolean; detail?: string }) =>
    invoke<Record<string, unknown>>("crew_report", {
      run_id: input.runId,
      step: input.step,
      ok: input.ok,
      detail: input.detail ?? null,
    }),

  /** 手动暂停（前端收到 `paused` 事件后在节点边界挂起） */
  crewPause: (runId: string) => invoke<Record<string, unknown>>("crew_pause", { run_id: runId }),

  /** 终止本次运行（任意时刻生效，已完成步骤与产物保留，可重新启动；区别于暂停） */
  crewStop: (runId: string, reason?: string) =>
    invoke<Record<string, unknown>>("crew_stop", { run_id: runId, reason: reason ?? null }),

  /** 记录派单工单图与「正等哪个确认」（空串表示不再等），落 crew_run 快照 */
  crewPlan: (runId: string, jobDag?: string[] | null, awaitingAction?: string | null) =>
    invoke<Record<string, unknown>>("crew_plan", {
      run_id: runId,
      job_dag: jobDag ?? null,
      awaiting_action: awaitingAction ?? null,
    }),

  /** 确认点放行 / 取消 */
  crewResume: (runId: string, cancel?: boolean) =>
    invoke<Record<string, unknown>>("crew_resume", { run_id: runId, cancel: cancel ?? null }),

  /** 当前剧组状态（事件丢了也能对齐） */
  crewState: () => invoke<Record<string, unknown> | null>("crew_state"),

  /** 群聊历史（重启后仍能看到播报）：按 created_at 倒序，before 为向上翻页游标 */
  crewMessages: (
    projectId?: string,
    limit?: number,
    opts?: { episodeId?: string | null; before?: string | null },
  ) =>
    invoke<Record<string, unknown>[]>("crew_messages", {
      project_id: projectId ?? null,
      episode_id: opts?.episodeId ?? null,
      limit: limit ?? null,
      before: opts?.before ?? null,
    }),

  /** 写入 / 更新一条剧组消息：缺 id 由后端生成，返回落库后整行（含真实 id） */
  crewMessageUpsert: (message: Record<string, unknown>) =>
    invoke<Record<string, unknown>>("crew_message_upsert", { message }),

  /** 未完成消息（pending / awaiting / running）：重启后做恢复提示，不自动重放 costly */
  crewMessagePending: (projectId?: string | null, episodeId?: string | null) =>
    invoke<Record<string, unknown>[]>("crew_message_pending", {
      project_id: projectId ?? null,
      episode_id: episodeId ?? null,
    }),

  /** G-06 显式恢复运行态（setup 已自动跑过，幂等；前端重连时可主动对齐） */
  crewRecover: () =>
    invoke<{ restored: boolean; interrupted: boolean; run_id?: string; status?: string; message?: string }>(
      "crew_recover",
    ),

  /** 一次取「当前 run + 未完成消息」 */
  crewRunGet: (projectId?: string | null, episodeId?: string | null) =>
    invoke<{ run: Record<string, unknown> | null; pending: Record<string, unknown>[] }>(
      "crew_run_get",
      { project_id: projectId ?? null, episode_id: episodeId ?? null },
    ),

  /** 变更台账：列（默认全量，可按资源与状态过滤） */
  wcList: (opts?: { resourceId?: string; resourceType?: string; status?: string }) =>
    invoke<WorkingChange[]>("wc_list", {
      resource_id: opts?.resourceId ?? null,
      resource_type: opts?.resourceType ?? null,
      status: opts?.status ?? null,
    }),

  /** 记一条变更 */
  wcRecord: (input: {
    resourceType: string;
    resourceId: string;
    field: string;
    changeType?: string;
    summary?: string;
    oldText?: string;
    newText?: string;
    baseVersion?: string;
    resourcePath?: string;
    source?: string;
  }) =>
    invoke<string>("wc_record", {
      resource_type: input.resourceType,
      resource_id: input.resourceId,
      field: input.field,
      change_type: input.changeType ?? "update",
      summary: input.summary ?? null,
      old_text: input.oldText ?? null,
      new_text: input.newText ?? null,
      base_version: input.baseVersion ?? null,
      resource_path: input.resourcePath ?? null,
      source: input.source ?? "ai",
    }),

  /** 接受一条变更 */
  wcAccept: (id: string) => invoke<{ ok: boolean; status: string }>("wc_accept", { id }),

  /** 回滚一条变更：返回 conflict=true 时表示内容已变更，不覆盖 */
  wcReject: (id: string, currentVersion?: string) =>
    invoke<{
      ok: boolean;
      conflict?: boolean;
      message?: string;
      old_text?: string | null;
      new_text?: string | null;
      field?: string;
      resource_type?: string;
      resource_id?: string;
    }>("wc_reject", { id, current_version: currentVersion ?? null }),

  /** 手动保存接管：把该资源的 active 变更全部置为 accepted */
  wcAcceptAll: (resourceId: string, resourceType?: string) =>
    invoke<{ ok: boolean; accepted: number }>("wc_accept_all", {
      resource_id: resourceId,
      resource_type: resourceType ?? null,
    }),

  /** 任务表：按集过滤（不传则全量），新的在前 */
  taskList: (episodeId?: string, limit?: number) =>
    invoke<Record<string, unknown>[]>("task_list", {
      episode_id: episodeId ?? null,
      limit: limit ?? null,
    }),

  /** 取消 queued / action_required 的任务 */
  taskCancel: (id: string) => invoke<boolean>("task_cancel", { id }),

  /** 重试失败或需人工处理的任务：按 request_json 原参数重放 */
  taskRetry: (id: string) => invoke<Record<string, unknown>>("task_retry", { id }),

  /** G-10：手动巡检一次到点的自动重试任务（后台每 2 秒自动跑） */
  taskRetryDue: () => invoke<{ ok: boolean; retried: number; ids: string[] }>("task_retry_due"),
};
