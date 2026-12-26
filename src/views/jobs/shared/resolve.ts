import { RowMeta, ScopeKey, TaskMaps, TaskRow } from "./types";
import { ACTIVE } from "./labels";

export function statusTone(s: string): "neutral" | "accent" | "ok" | "err" | "warn" {
  if (s === "completed") return "ok";
  if (s === "failed") return "err";
  if (s === "action_required") return "warn";
  if (ACTIVE.has(s)) return "accent";
  return "neutral";
}

export function elapsed(row: TaskRow): string {
  const start = row.started_at ?? row.created_at;
  if (!start) return "—";
  const t0 = Date.parse(start);
  if (!Number.isFinite(t0)) return "—";
  const end = row.finished_at ? Date.parse(row.finished_at) : Date.now();
  if (!Number.isFinite(end)) return "—";
  const sec = Math.max(0, Math.round((end - t0) / 1000));
  return sec >= 60 ? `${Math.floor(sec / 60)}m${sec % 60}s` : `${sec}s`;
}

/** request_json 是任意 JSON，解析失败一律当成「不是资产任务」，绝不让页面崩 */
export function reqOf(row: TaskRow): { asset_type?: string; asset_id?: string; view?: string } | null {
  try {
    const v = JSON.parse(String(row.request_json ?? "{}")) as { asset_type?: string; asset_id?: string; view?: string };
    return v && typeof v === "object" ? v : null;
  } catch {
    return null;
  }
}

/** 解析一行任务的归属：集 / 镜 / 项目。scope 为空的项目级任务靠资产表反查项目。 */
export function resolveRow(row: TaskRow, maps: TaskMaps, currentProjectId: string): RowMeta {
  const sid = String(row.scope_shot_id ?? row.shot_id ?? "");
  let episodeId = String(row.scope_episode_id ?? row.episode_id ?? "");
  let shotNo = 0;
  if (sid) {
    const s = maps.shotMap.get(sid);
    if (s) {
      shotNo = s.index_no;
      if (!episodeId) episodeId = s.episode_id;
    }
  }
  const ep = episodeId ? maps.epMap.get(episodeId) : undefined;
  const episodeNo = ep ? ep.index_no : 0;
  let projectId = String(row.scope_project_id ?? "");
  if (!projectId && ep) projectId = ep.project_id;
  if (!projectId) {
    const aid = String(reqOf(row)?.asset_id ?? "");
    if (aid) projectId = String(maps.assetProject[aid] ?? "");
  }
  return {
    episodeId,
    episodeNo,
    projectId,
    shotNo,
    crossProject: !!projectId && !!currentProjectId && projectId !== currentProjectId,
  };
}

export function resolveAll(rows: TaskRow[], maps: TaskMaps, currentProjectId: string): Map<string, RowMeta> {
  const m = new Map<string, RowMeta>();
  for (const r of rows) m.set(r.id, resolveRow(r, maps, currentProjectId));
  return m;
}

/**
 * 范围过滤。
 * - 全项目（默认）：当前项目下所有集的任务 + 当前项目的项目级任务；归属解析不出来的行一律保留，
 *   绝不按集硬过滤掉 scope 为空的项目级任务（否则用户点的资产出图就消失了）；
 * - 本集：只看当前选中集；
 * - 全部项目：不筛，跨项目一张账。
 */
export function applyScope(
  list: TaskRow[],
  res: Map<string, RowMeta>,
  scope: ScopeKey,
  episodeId: string,
  projectId: string,
): TaskRow[] {
  if (scope === "all") return list;
  if (scope === "episode") {
    if (!episodeId) return [];
    return list.filter((r) => (res.get(r.id)?.episodeId ?? "") === episodeId);
  }
  if (!projectId) return list;
  return list.filter((r) => {
    const m = res.get(r.id);
    if (!m || !m.projectId) return true;
    return m.projectId === projectId;
  });
}
