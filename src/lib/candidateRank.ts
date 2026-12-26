// G-29 候选自动选优：纯本地确定性打分，不调外部模型、不新增依赖。
// 与 Rust 端 src-tauri/src/candidate_rank.rs 采用同一权重口径：
// 成功状态 30 + 清晰度 25 + 文件大小 15 + 尺寸合规 20 + 非重复 10。

export interface CandidateLike {
  id: string | number;
  path?: string | null;
  status?: string | null;
  job_status?: string | null;
  draft?: string | null;
  error?: string | null;
  deleted_at?: string | null;
  size_bytes?: number | null;
  width?: number | null;
  height?: number | null;
  adopted?: number | null;
}

export interface CandidateScore {
  id: string;
  score: number;
  eligible: boolean;
  duplicate: boolean;
  clarity: number;
  recommended: boolean;
  reasons: string[];
}

export interface CandidateRankResult {
  items: CandidateScore[];
  recommended_id: string;
}

const MIN_BYTES = 4 * 1024;
const MAX_BYTES = 8 * 1024 * 1024;
const TARGET_RATIO = 9 / 16;
const BAD_STATUS = new Set(["failed", "error", "failed_gen", "cancelled", "canceled", "timeout"]);

function txt(v: CandidateLike | null | undefined, k: keyof CandidateLike): string {
  return String((v as Record<string, unknown> | null | undefined)?.[k] ?? "").trim();
}

function num(v: CandidateLike | null | undefined, k: keyof CandidateLike): number | null {
  const raw = (v as Record<string, unknown> | null | undefined)?.[k];
  const n = Number(raw);
  return raw === null || raw === undefined || raw === "" || !Number.isFinite(n) ? null : n;
}

/** 确定性 FNV-1a 64（BigInt 实现，跨进程稳定） */
export function fnv1a(s: string): string {
  let h = 0xcbf29ce484222325n;
  const mask = 0xffffffffffffffffn;
  for (let i = 0; i < s.length; i += 1) {
    h ^= BigInt(s.charCodeAt(i));
    h = (h * 0x100000001b3n) & mask;
  }
  return h.toString(16).padStart(16, "0");
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

function failedStatus(item: CandidateLike): boolean {
  const status = txt(item, "status").toLowerCase();
  const jobStatus = txt(item, "job_status").toLowerCase();
  return (
    BAD_STATUS.has(status) ||
    BAD_STATUS.has(jobStatus) ||
    !!txt(item, "draft") ||
    !!txt(item, "error") ||
    !!txt(item, "deleted_at")
  );
}

function sizeScore(bytes: number): number {
  if (bytes <= 0 || bytes < MIN_BYTES) return 0;
  if (bytes < 16 * 1024) return 6;
  if (bytes <= MAX_BYTES) return 15;
  return 10;
}

function dimensionScore(w: number | null, h: number | null): number {
  if (w === null || h === null || w <= 0 || h <= 0) return 10;
  const short = Math.min(w, h);
  const long = Math.max(w, h);
  if (short < 288 || long < 512) return 2;
  const dev = Math.abs(w / h - TARGET_RATIO);
  if (dev <= 0.06) return 20;
  if (dev <= 0.15) return 12;
  return 5;
}

/**
 * 对一组候选打分。纯元数据口径（清晰度以短边分辨率近似），
 * 若后端 candidate_rank 已给出真实像素梯度分，可直接采用后端结果。
 */
export function rankCandidates(items: CandidateLike[]): CandidateRankResult {
  const seen = new Set<string>();
  const rows: CandidateScore[] = [];
  let best: { score: number; id: string } | null = null;

  for (const item of items) {
    const id = String(item.id);
    const path = txt(item, "path");
    const w = num(item, "width");
    const h = num(item, "height");
    const size = num(item, "size_bytes") ?? 0;
    const reasons: string[] = [];
    const failed = failedStatus(item);
    const hasMeta = w !== null && h !== null;
    const eligible = (path.length > 0 || hasMeta) && !failed;

    if (!eligible) {
      reasons.push(failed ? "生成失败或草案" : "无文件路径与尺寸信息");
      rows.push({ id, score: 0, eligible: false, duplicate: false, clarity: 0, recommended: false, reasons });
      continue;
    }

    const key = path
      ? fnv1a(path)
      : fnv1a(`${path}|${size}|${w ?? ""}x${h ?? ""}|${id}`);
    const duplicate = seen.has(key);
    seen.add(key);
    if (duplicate) reasons.push("与前面候选重复");

    let clarity: number;
    if (w !== null && h !== null && w > 0 && h > 0) {
      const base = (Math.min(w, h) - 256) / 768;
      const clamped = Math.max(0, Math.min(1, base)) * 25;
      clarity = Math.abs(w / h - TARGET_RATIO) <= 0.15 ? clamped : clamped * 0.7;
    } else {
      clarity = 12.5;
    }
    const dim = dimensionScore(w, h);
    let score = 30 + Math.max(0, Math.min(25, clarity)) + sizeScore(size) + dim + (duplicate ? 0 : 10);
    if (duplicate) score = Math.max(0, score - 25);
    if (size > 0 && size < MIN_BYTES) reasons.push("文件过小");
    else if (size > MAX_BYTES) reasons.push("文件偏大");
    if (dim < 20) reasons.push("尺寸或比例不合规");
    if (score >= 80 && !duplicate) reasons.push("综合质量较高");
    score = round1(score);

    rows.push({ id, score, eligible: true, duplicate, clarity: round1(clarity), recommended: false, reasons });
    if (!duplicate && (!best || score > best.score || (score === best.score && id < best.id))) {
      best = { score, id };
    }
  }

  const recommendedId = best ? best.id : "";
  for (const r of rows) {
    if (r.id === recommendedId) r.recommended = true;
  }
  return { items: rows, recommended_id: recommendedId };
}
