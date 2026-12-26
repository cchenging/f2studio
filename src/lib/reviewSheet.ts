/**
 * G-26 审片清单外发 · 前端纯函数（与 src-tauri/src/review_sheet.rs 同口径）。
 * 纯本地：不调外部模型、不新增依赖；只读生成 + 导出，不改既有出图/合成链路。
 */

export interface ReviewSheetRow {
  index: number;
  shot_no: number;
  shot_id: string;
  start_sec: number;
  end_sec: number;
  duration_sec: number;
  /** 时间码：起-止（MM:SS 或 HH:MM:SS） */
  timecode: string;
  summary: string;
  dialogue: string;
  feedback: string;
}

export interface ReviewSheetResult {
  format: string;
  version: number;
  ok: boolean;
  episode_id: string;
  project_id: string;
  project_title: string;
  episode_title: string;
  rows: ReviewSheetRow[];
  count: number;
  total_sec: number;
  /** Markdown 正文（单文件导出用，也是纯函数可复算） */
  markdown: string;
  /** HTML 正文（单文件自包含，含 textarea 反馈位） */
  html: string;
  note: string;
  path?: string;
  format_ext?: string;
}

/** 秒 → 时间码：MM:SS，超过一小时 HH:MM:SS（与后端 format_tc 同口径） */
export function formatTimecode(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "00:00";
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

/** 时间码区间：起-止 */
export function timecodeRange(startSec: number, endSec: number): string {
  return `${formatTimecode(startSec)}-${formatTimecode(endSec)}`;
}

/** 列表摘要文案：N 镜 · 总时长 MM:SS */
export function sheetSummary(result: Pick<ReviewSheetResult, "count" | "total_sec"> | null | undefined): string {
  if (!result) return "";
  return `${result.count} 镜 · 总时长 ${formatTimecode(result.total_sec)}`;
}

/** 导出文件名（仅用于展示；真实路径由后端返回） */
export function exportFileName(path: string | undefined | null): string {
  const p = String(path ?? "");
  if (!p) return "";
  const i = Math.max(p.lastIndexOf("\\"), p.lastIndexOf("/"));
  return i >= 0 ? p.slice(i + 1) : p;
}

/** 纯函数兜底：前端也能按相同口径拼出 Markdown（用于预览；导出仍以后端为准） */
export function sheetMarkdown(title: string, episodeTitle: string, rows: ReviewSheetRow[]): string {
  const esc = (s: string) => s.replace(/\|/g, "\\|");
  const lines: string[] = [];
  lines.push(`# 审片清单 · ${title} · ${episodeTitle}`);
  lines.push("");
  lines.push("> 对照成片逐镜反馈：在每行末尾写下意见即可（可选：通过 / 打回 + 说明）。");
  lines.push("");
  lines.push("| 镜 | 时间码 | 内容摘要 | 台词 | 反馈 |");
  lines.push("| --- | --- | --- | --- | --- |");
  for (const r of rows) {
    lines.push(`| ${r.shot_no} | \`${r.timecode}\` | ${esc(r.summary)} | ${r.dialogue ? esc(r.dialogue) : "—"} |  |`);
  }
  return lines.join("\n") + "\n";
}
