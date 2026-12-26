// NF-04 一键返工包 · 前端纯函数（与 src-tauri/src/rework_pack.rs 同口径）。
// 纯本地编排：不调外部模型、不新增依赖。提交前必须走成本护栏确认（ack_guard=true）。

export interface ReworkItem {
  shot_id: string;
  shot_no: string;
  timecodes: string[];
  notes: string[];
  note: string;
  kind: "image" | "video" | string;
  feedback_count: number;
  feedback_ids: string[];
  episode_id: string;
  project_id: string;
}

export interface ReworkGuard {
  allowed: boolean;
  unlimited: boolean;
  budget: number;
  used: number;
  amount: number;
  projected: number;
  remaining: number;
  estimate: number;
  reason: string;
}

export interface ReworkPack {
  format: string;
  version: number;
  ok: boolean;
  episode_id: string;
  project_id: string;
  generated_at: string;
  items: ReworkItem[];
  count: number;
  feedback_count: number;
  guard: ReworkGuard;
  note: string;
}

export interface ReworkSubmitResult {
  ok: boolean;
  episode_id: string;
  created: number;
  skipped: number;
  jobs: string[];
  skipped_items: { shot_id: string; shot_no: string; reason: string }[];
  guard: ReworkGuard;
  message: string;
}

export const KIND_LABEL: Record<string, string> = {
  image: "重出图",
  video: "重出视频",
};

/** 返工项重出类型可读名。 */
export function kindLabel(kind: string | undefined | null): string {
  const k = String(kind ?? "").trim();
  return KIND_LABEL[k] ?? (k || "重出");
}

/** 一条返工项的展示标题：「镜 3 · 重出图」。 */
export function itemLabel(it: ReworkItem | null | undefined): string {
  if (!it) return "";
  const no = String(it.shot_no ?? "").trim();
  const head = no ? `镜 ${no}` : String(it.shot_id ?? "").trim();
  return `${head} · ${kindLabel(it.kind)}`;
}

/** 返工包是否被成本护栏阻断。 */
export function guardBlocked(g: ReworkGuard | null | undefined): boolean {
  if (!g) return false;
  return g.allowed === false && g.unlimited !== true;
}

/** 成本护栏提示文案（阻断 / 放行 / 不限预算）。 */
export function guardMessage(g: ReworkGuard | null | undefined): string {
  if (!g) return "";
  const reason = String(g.reason ?? "").trim();
  if (g.allowed === false) {
    return reason || "超出本集预算，已阻断返工提交";
  }
  if (g.unlimited === true) {
    return reason || "未设本集预算上限，可直接提交";
  }
  const amount = Number(g.amount ?? 0);
  const remaining = Number(g.remaining ?? 0);
  return (
    reason ||
    `预计 ¥${amount.toFixed(2)}，提交后余 ¥${Math.max(0, remaining).toFixed(2)}`
  );
}

/** 返工包汇总行：「共 3 镜待返工（5 条反馈）/ 预估 ¥0.30」。 */
export function packSummary(p: ReworkPack | null | undefined): string {
  if (!p) return "";
  const count = Number(p.count ?? 0) || (Array.isArray(p.items) ? p.items.length : 0);
  const fb = Number(p.feedback_count ?? 0) || 0;
  if (count <= 0) return "本集没有待返工的审片反馈";
  const guard = p.guard;
  const est = guard && Number(guard.amount ?? 0) > 0 ? ` / 预估 ¥${Number(guard.amount).toFixed(2)}` : "";
  return `共 ${count} 镜待返工（${fb} 条反馈）${est}`;
}

/** 返工包里所有备注条目（去重，按出现顺序）。 */
export function allNotes(items: ReworkItem[] | undefined | null): string[] {
  const arr = Array.isArray(items) ? items : [];
  const seen: string[] = [];
  for (const it of arr) {
    if (!it) continue;
    const src = Array.isArray(it.notes) && it.notes.length ? it.notes : it.note ? [it.note] : [];
    for (const n of src) {
      const t = String(n ?? "").trim();
      if (t && seen.indexOf(t) < 0) seen.push(t);
    }
  }
  return seen;
}

/** 提交结果提示：写了几个任务、跳过了几个。 */
export function submitMessage(r: ReworkSubmitResult | null | undefined): string {
  if (!r) return "";
  const created = Number(r.created ?? 0) || 0;
  const skipped = Number(r.skipped ?? 0) || 0;
  if (created <= 0 && skipped <= 0) return String(r.message ?? "").trim() || "没有可提交的返工项";
  if (skipped > 0) return `已提交 ${created} 条返工任务，跳过 ${skipped} 条（同镜已有未完成任务）`;
  return `已提交 ${created} 条返工任务`;
}

/** 是否有可提交的返工项（界面按钮可用性）。 */
export function canSubmit(p: ReworkPack | null | undefined): boolean {
  if (!p || p.ok !== true) return false;
  if (Array.isArray(p.items) && p.items.length === 0) return false;
  return !guardBlocked(p.guard);
}
