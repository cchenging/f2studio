/**
 * G-25 审片反馈清单 · 前端纯函数（镜头号 / 时间码 / 意见状态 / 备注）。
 * 与 Rust 侧 review_feedback.rs 保持同一口径；仅用于清单预览与导出提示，回填由后端执行。
 */
export const FEEDBACK_STATUSES = ["pending", "accepted", "rejected", "done"] as const;
export type FeedbackStatus = (typeof FEEDBACK_STATUSES)[number];

export interface FeedbackItem {
  shot_no: string;
  timecode: string;
  status: FeedbackStatus;
  note: string;
  shot_id?: string;
  episode_id?: string;
}

export const STATUS_LABEL: Record<FeedbackStatus, string> = {
  pending: "待反馈",
  accepted: "已采纳",
  rejected: "需修改",
  done: "已处理",
};

export function formatTimecode(sec: number | null | undefined): string {
  const n = Number(sec ?? 0);
  if (!Number.isFinite(n) || n < 0) return "00:00";
  const total = Math.floor(n);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (x: number) => String(x).padStart(2, "0");
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

/** 按镜头累计时长生成起点时间码 */
export function timecodeOfShots(shots: Array<{ id?: string; index_no?: number; duration_sec?: number }>): Record<string, string> {
  const sorted = [...shots].sort((a, b) => Number(a.index_no ?? 0) - Number(b.index_no ?? 0) || String(a.id ?? "").localeCompare(String(b.id ?? "")));
  const out: Record<string, string> = {};
  let acc = 0;
  for (const s of sorted) {
    const id = String(s.id ?? "");
    if (!id) continue;
    out[id] = formatTimecode(acc);
    const d = Number(s.duration_sec ?? 0);
    acc += Number.isFinite(d) && d > 0 ? d : 0;
  }
  return out;
}

export function normalizeStatus(raw: unknown): FeedbackStatus {
  const s = String(raw ?? "").trim().toLowerCase();
  return (FEEDBACK_STATUSES as readonly string[]).includes(s) ? (s as FeedbackStatus) : "pending";
}

/** 渲染可分享文本：镜头号 | 时间码 | 状态 | 备注 */
export function renderShareText(items: FeedbackItem[], title = ""): string {
  const lines = [
    "F2Studio 审片反馈清单",
    `项目：${title}`,
    "格式：镜头号 | 时间码 | 状态(pending/accepted/rejected/done) | 备注",
    ...items.map((x) => `${x.shot_no} | ${x.timecode} | ${x.status} | ${x.note}`),
    "填好后把本文件交给 F2Studio「回填审片反馈」即可；不改动原镜头，仅更新反馈状态与备注。",
  ];
  return lines.join("\n");
}

/** 解析可分享文本，只认 S 开头的镜头号行 */
export function parseShareText(body: string): FeedbackItem[] {
  const out: FeedbackItem[] = [];
  for (const line of body.split(/\r?\n/)) {
    const parts = line.split("|").map((x) => x.trim());
    if (parts.length < 4 || !/^S\d+$/i.test(parts[0])) continue;
    out.push({
      shot_no: parts[0].toUpperCase(),
      timecode: parts[1],
      status: normalizeStatus(parts[2]),
      note: parts.slice(3).join(" | "),
    });
  }
  return out;
}

/** 统计各状态条数（纯文本看板，不引图表库） */
export function tallyStatuses(items: FeedbackItem[]): Record<FeedbackStatus, number> {
  const out: Record<FeedbackStatus, number> = { pending: 0, accepted: 0, rejected: 0, done: 0 };
  for (const x of items) out[normalizeStatus(x.status)] += 1;
  return out;
}
