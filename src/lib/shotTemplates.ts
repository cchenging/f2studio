// NF-07 分镜模板库 · 前端纯函数（与 src-tauri/src/shot_template.rs 同口径）。
// 纯本地：内置节奏模板 + 套用生成镜头骨架（只生成骨架、不覆盖既有镜头），不调外部模型。

export interface ShotTemplateSummary {
  id: string;
  name: string;
  tagline: string;
  beat: string;
  default_shots: number;
  beats: string[];
  notes: string;
}

export interface ShotTemplateList {
  format: string;
  version: number;
  templates: ShotTemplateSummary[];
  total: number;
}

export interface SkeletonShot {
  episode_id: string;
  index_no: number;
  shot_size: string;
  camera: string;
  duration_sec: number;
  emotion: string;
  action: string;
  beat: string;
}

export interface ShotTemplateApplyResult {
  ok: boolean;
  episode_id: string;
  template_id: string;
  template_name: string;
  start_index: number;
  created: number;
  shot_ids: string[];
  skeletons: SkeletonShot[];
  existing_kept: number;
}

/** 单次套用上限（与后端 MAX_SHOTS 同口径）。 */
export const MAX_SKELETON_SHOTS = 40;

/** 模板列表按默认镜数升序（网好的先上），再按 id 稳定排序。 */
export function sortTemplates(list: ShotTemplateSummary[] | undefined | null): ShotTemplateSummary[] {
  const arr = Array.isArray(list) ? list.slice() : [];
  arr.sort((a, b) => {
    const d = (Number(a.default_shots) || 0) - (Number(b.default_shots) || 0);
    return d !== 0 ? d : String(a.id).localeCompare(String(b.id));
  });
  return arr;
}

/** 模板一句话摘要：「6 镜 · 钩子 / 定场 / 推进 / 反转 / 悬念收尾」。 */
export function templateSummary(t: ShotTemplateSummary | null | undefined): string {
  if (!t) return "";
  const n = Math.max(0, Number(t.default_shots) || 0);
  const beats = Array.isArray(t.beats) ? t.beats.filter((b) => !!String(b ?? "").trim()) : [];
  return beats.length > 0 ? `${n} 镜 · ${beats.join(" / ")}` : `${n} 镜`;
}

/** 套用前校验镜数：0 表示用模板默认；超上限 / 非整数报错文案（空串 = 合法）。 */
export function validateCount(count: number | undefined | null): string {
  const n = Number(count ?? 0);
  if (!Number.isFinite(n) || n < 0) return "镜数不能为负数";
  if (!Number.isInteger(n)) return "镜数必须是整数";
  if (n > MAX_SKELETON_SHOTS) return `单次套用最多 ${MAX_SKELETON_SHOTS} 个骨架镜头`;
  return "";
}

/** 套用回执文案：「已追加第 7~12 镜（6 个骨架镜头，既有 6 镜未改）」。 */
export function applyMessage(r: ShotTemplateApplyResult | null | undefined): string {
  if (!r) return "";
  if (!r.ok) return "套用失败";
  const created = Math.max(0, Number(r.created) || 0);
  const start = Math.max(0, Number(r.start_index) || 0);
  const kept = Math.max(0, Number(r.existing_kept) || 0);
  if (created === 0) return "没有生成任何骨架镜头";
  const end = start + created - 1;
  return `已追加第 ${start}~${end} 镜（${created} 个骨架镜头，既有 ${kept} 镜未改）`;
}

/** 骨架条目的可读一行：「第 7 镜 · 大特写 · 急推 · 3 秒 · 紧张」。 */
export function skeletonLine(s: SkeletonShot | null | undefined): string {
  if (!s) return "";
  const parts = [
    `第 ${Number(s.index_no) || 0} 镜`,
    String(s.shot_size ?? "").trim(),
    String(s.camera ?? "").trim(),
    `${round1(Number(s.duration_sec) || 0)} 秒`,
    String(s.emotion ?? "").trim(),
  ].filter((x) => !!x);
  return parts.join(" · ");
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

/** 套用后的新镜号范围（用于界面把视角滚到新骨架处）。 */
export function newIndexRange(r: ShotTemplateApplyResult | null | undefined): { from: number; to: number } | null {
  if (!r || !r.ok || (Number(r.created) || 0) <= 0) return null;
  const from = Number(r.start_index) || 0;
  return { from, to: from + (Number(r.created) || 0) - 1 };
}
