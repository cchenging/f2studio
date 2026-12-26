import type { Msg, MsgKind, MsgRole, MsgStatus, UndoRef } from "./types";

/** `meta_json.est_cost` 三态还原：缺省 → undefined，null → 「未知」，数字 → 估算值 */
function mapCost(v: unknown): number | null | undefined {
  if (v === undefined) return undefined;
  if (v === null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

/** `meta_json`：错误原文 + 花费估算 + 撤销句柄，都是「重启后还要看到」的东西 */
export function metaJson(m: Msg): string | null {
  const meta: Record<string, unknown> = {};
  if (m.error) meta.error = m.error;
  if (m.cost !== undefined) meta.est_cost = m.cost;
  if (m.undo) meta.undo = m.undo;
  if (m.undone) meta.undone = true;
  return Object.keys(meta).length ? JSON.stringify(meta) : null;
}

/** `meta_json.undo` 还原：字段不齐就当没有，宁可不给按钮，也不给假按钮 */
function mapUndo(v: unknown): UndoRef | undefined {
  if (!v || typeof v !== "object") return undefined;
  const o = v as Record<string, unknown>;
  const kind = String(o.kind ?? "");
  const id = String(o.id ?? "");
  return kind && id ? { kind, id } : undefined;
}

export const nowIso = () => new Date().toISOString();

export function mapRow(raw: Record<string, unknown>): Msg {
  const parse = (v: unknown) => {
    const s = String(v ?? "");
    if (!s) return undefined;
    try {
      return JSON.parse(s) as Record<string, unknown>;
    } catch {
      return undefined;
    }
  };
  const action = parse(raw.action_json);
  const meta = parse(raw.meta_json);
  return {
    id: String(raw.id ?? ""),
    role: (String(raw.role ?? "crew") || "crew") as MsgRole,
    kind: (String(raw.kind ?? "reply") || "reply") as MsgKind,
    text: String(raw.text ?? ""),
    status: (String(raw.status ?? "done") || "done") as MsgStatus,
    risk: raw.risk ? String(raw.risk) : undefined,
    action: action ? String(action.action ?? "") : undefined,
    args: action?.args as Record<string, unknown> | undefined,
    jobId: raw.job_id ? String(raw.job_id) : undefined,
    refKind: raw.ref_kind ? String(raw.ref_kind) : undefined,
    refId: raw.ref_id ? String(raw.ref_id) : undefined,
    parentId: raw.parent_id ? String(raw.parent_id) : undefined,
    createdAt: String(raw.created_at ?? nowIso()),
    error: meta?.error ? String(meta.error) : undefined,
    cost: mapCost(meta?.est_cost),
    undo: mapUndo(meta?.undo),
    undone: !!meta?.undone,
  };
}
