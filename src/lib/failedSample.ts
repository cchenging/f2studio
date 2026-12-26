// NF-10 失败样本保留 · 前端纯函数（与 src-tauri/src/failed_sample.rs 同口径）。
// 纯本地：只读本地清单 + 调已有 task_retry 重放原请求，不调外部模型、不新增依赖。

export interface FailedSample {
  job_id: string;
  kind: string;
  status: string;
  prompt: string;
  error_code: string;
  error_message: string;
  error_detail: string;
  request_json: string;
  raw_body_path: string;
  started_at: string;
  finished_at: string;
  attempt: number;
}

export interface FailedSampleList {
  ok: boolean;
  samples: FailedSample[];
  total: number;
  updated_at: string;
  path: string;
}

export interface FailedSampleArchiveResult {
  ok: boolean;
  archived: number;
  total: number;
  path?: string;
  message?: string;
  manifest?: {
    format: string;
    version: number;
    updated_at: string;
    samples: FailedSample[];
    total: number;
    note: string;
  };
}

export interface FailedSampleDeleteResult {
  ok: boolean;
  deleted: string;
  removed: number;
  total: number;
  path: string;
}

/** 任务类型可读名。 */
export const KIND_LABEL: Record<string, string> = {
  image: "出图",
  image_edit: "局部改图",
  video: "视频",
  tts: "配音",
  compose: "合成",
};

export function kindLabel(kind: string | undefined | null): string {
  const k = String(kind ?? "").trim();
  return KIND_LABEL[k] ?? (k || "任务");
}

/** 失败态可读名（与后端 job.status 口径一致）。 */
export function statusLabel(status: string | undefined | null): string {
  const s = String(status ?? "").trim();
  if (s === "failed") return "失败";
  if (s === "action_required") return "需人工处理";
  if (s === "cancelled") return "已取消";
  return s || "未知";
}

/** 一句摘要：「3 条样本 · 最近更新 …」。 */
export function sampleSummary(total: number, updatedAt: string | undefined | null): string {
  const n = Math.max(0, Number(total) || 0);
  const at = String(updatedAt ?? "").trim();
  if (n === 0) return "暂无归档样本";
  return at ? `${n} 条样本 · 最近更新 ${at}` : `${n} 条样本`;
}

/** 归档动作回执文案。 */
export function archiveMessage(r: FailedSampleArchiveResult | null | undefined): string {
  if (!r) return "";
  if (!r.ok) return "归档失败";
  if (r.message) return r.message;
  const archived = Math.max(0, Number(r.archived) || 0);
  const total = Math.max(0, Number(r.total) || 0);
  if (archived === 0) return "没有可归档的失败任务";
  return `已归档 ${archived} 条失败样本（清单共 ${total} 条）`;
}

/** 一条样本是否具备重试条件（有 job_id + 有请求快照/可直接重放）。 */
export function canRetrySample(s: FailedSample | null | undefined): boolean {
  if (!s || !String(s.job_id ?? "").trim()) return false;
  const st = String(s.status ?? "").trim();
  if (st !== "failed" && st !== "action_required" && st !== "cancelled") return false;
  // 请求快照为空对象时后端会明确报「没有留下请求快照」，这里提前判不可重试
  const raw = String(s.request_json ?? "").trim();
  if (!raw) return false;
  if (raw === "{}" || raw === "null") return false;
  return true;
}

/** 样本条目的可读标题：「出图 · 失败 · 第 2 次 · 2026-12-26 10:00:05」。 */
export function sampleHeadline(s: FailedSample | null | undefined): string {
  if (!s) return "";
  const parts = [kindLabel(s.kind), statusLabel(s.status)];
  const attempt = Number(s.attempt) || 0;
  if (attempt > 0) parts.push(`第 ${attempt} 次`);
  const at = String(s.finished_at ?? s.started_at ?? "").trim();
  if (at) parts.push(at.replace("T", " "));
  return parts.join(" · ");
}

/** 错误一句摘要（优先 error_code，其次 error_message）。 */
export function sampleError(s: FailedSample | null | undefined): string {
  if (!s) return "";
  const code = String(s.error_code ?? "").trim();
  const msg = String(s.error_message ?? "").trim();
  if (code && msg) return `${code}：${msg}`;
  return code || msg || "（无错误信息）";
}

/** 提示词预览（压成一行，超长截断）。 */
export function promptPreview(s: FailedSample | null | undefined, max = 80): string {
  if (!s) return "";
  const one = String(s.prompt ?? "").replace(/\s+/g, " ").trim();
  if (!one) return "（无提示词）";
  const m = Math.max(4, Number(max) || 80);
  return one.length > m ? `${one.slice(0, m)}…` : one;
}

/** 脱敏自检：样本里是否仍残留明文密钥形态（用于界面告警，正常应为 false）。 */
export function containsSecretShape(text: string | undefined | null): boolean {
  const t = String(text ?? "");
  if (!t) return false;
  return /sk-[A-Za-z0-9_-]{8,}/.test(t) || /Bearer\s+[A-Za-z0-9._-]{8,}/i.test(t);
}
