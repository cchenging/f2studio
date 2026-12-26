import type { Msg } from "./types";
import { mapRow, metaJson, nowIso } from "./map";
import { putMsg, replaceId, set, state, tmpId } from "./state";
import { api } from "../../api";

const PAGE = 50;

function mergeRows(rows: Record<string, unknown>[]): Msg[] {
  const seen = new Map<string, Msg>();
  for (const r of rows) {
    const m = mapRow(r);
    if (m.id) seen.set(m.id, m);
  }
  return [...seen.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** 当前项目/集：事件回调与主动刷新都靠它定位 */
let cur: { projectId: string; episodeId: string } | null = null;

/** 任务列表（JobStrip、「全部重试」都用它）：只由店拉，组件不再各自请求 */
export async function refreshTasks() {
  const rows = await api.taskList(undefined, 40).catch(() => []);
  set({ tasks: Array.isArray(rows) ? (rows as unknown as Record<string, unknown>[]) : [] });
}

/** 主动拉一次 run 快照 + 任务：动作收尾、crew_event、断线兜底都走这里 */
export async function syncNow() {
  if (!cur) return;
  const run = await api.crewRunGet(cur.projectId, cur.episodeId).catch(() => null);
  set({ run: (run ?? null) as Record<string, unknown> | null });
  await refreshTasks();
}

let detachEv: (() => void) | null = null;

/** 订阅后端 crew_event（kind: start|step|paused|done|failed）：事件到达就同步一次 */
export async function attachCrewEvents() {
  if (detachEv) return;
  try {
    const { listen } = await import("@tauri-apps/api/event");
    detachEv = await listen("crew_event", () => void syncNow());
  } catch {
    // 浏览器预览没有 tauri 事件通道：靠动作收尾主动刷新，界面不空白
    detachEv = () => undefined;
  }
}

export function detachCrewEvents() {
  detachEv?.();
  detachEv = null;
}

/** 首屏：历史 + 未完成的 pending（重启后仍要看到等确认的卡） */
export async function bootstrap(projectId: string, episodeId: string) {
  cur = { projectId, episodeId };
  set({ loading: true, error: undefined });
  try {
    const rows = await api.crewMessages(projectId, PAGE, { episodeId }).catch(() => []);
    const list = Array.isArray(rows) ? (rows as unknown as Record<string, unknown>[]) : [];
    const run = await api.crewRunGet(projectId, episodeId).catch(() => null);
    const pending = Array.isArray(run?.pending) ? (run.pending as Record<string, unknown>[]) : [];
    const msgs = mergeRows([...list, ...pending]);
    set({ msgs, loading: false, hasMore: list.length >= PAGE });
    await syncNow();
  } catch (e) {
    set({ loading: false, error: String((e as Error)?.message ?? e).slice(0, 120) });
  }
}

/** 向上翻页：用 created_at 游标，别用 offset（新消息会插进来） */
export async function loadMore(projectId: string, episodeId: string) {
  const first = state.msgs[0];
  if (!first || !state.hasMore || state.loading) return;
  set({ loading: true });
  const rows = await api.crewMessages(projectId, PAGE, { episodeId, before: first.createdAt }).catch(() => []);
  const list = Array.isArray(rows) ? (rows as unknown as Record<string, unknown>[]) : [];
  const older = mergeRows(list).filter((m) => !state.msgs.some((x) => x.id === m.id));
  set({ msgs: [...older, ...state.msgs], loading: false, hasMore: list.length >= PAGE });
}

export const resetCrew = () => {
  cur = null;
  set({ msgs: [], hasMore: true, busyId: null, error: undefined, tasks: [], run: null });
};

/** 落库并换回真 id：临时行永远不留在界面上 */
export async function persist(m: Msg, projectId: string, episodeId: string): Promise<Msg> {
  const row: Record<string, unknown> = {
    id: m.id.startsWith("tmp_") ? null : m.id,
    project_id: projectId,
    episode_id: episodeId || null,
    role: m.role,
    kind: m.kind,
    text: m.text,
    status: m.status,
    risk: m.risk ?? null,
    job_id: m.jobId ?? null,
    ref_kind: m.refKind ?? null,
    ref_id: m.refId ?? null,
    parent_id: m.parentId ?? null,
    action_json: m.action ? JSON.stringify({ action: m.action, args: m.args ?? {} }) : null,
    meta_json: metaJson(m),
  };
  const saved = await api.crewMessageUpsert(row).catch(() => null);
  if (!saved) return m;
  const real = mapRow(saved);
  replaceId(m.id, real);
  return real;
}

/** 老板说话：先乐观插入，再落库换 id */
export function sayBoss(text: string): Msg {
  const m: Msg = {
    id: tmpId(),
    role: "boss",
    kind: "ask",
    text,
    status: "done",
    createdAt: nowIso(),
  };
  putMsg(m);
  return m;
}

/** 剧组成员回话 */
export function sayCrew(text: string, opts?: Partial<Msg>): Msg {
  const m: Msg = {
    id: tmpId(),
    role: "crew",
    kind: "reply",
    text,
    status: "done",
    createdAt: nowIso(),
    ...opts,
  };
  putMsg(m);
  return m;
}
