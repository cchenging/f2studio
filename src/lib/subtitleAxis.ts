/**
 * G-22 字幕逐句对轴：纯函数层。
 * 不 import React、不碰 Tauri，界面与测试共用同一套口径。
 * 时间格式与后端 subtitle_axis.rs / compose/shared.ts::srtTime 三处一致。
 */

export interface SubtitleCue {
  index: number;
  shot_id: string;
  shot_no: number;
  speaker: string;
  text: string;
  start_sec: number;
  end_sec: number;
  duration_sec?: number;
  /** voice_timeline = 复用 G-20 逐句时间码；auto = 按字数均分；manual = 人工微调 */
  source: "voice_timeline" | "auto" | "manual" | string;
}

export interface SubtitleAxisResult {
  ok: boolean;
  episode_id: string;
  /** saved = 已保存的人工轴；derived = 自动派生 */
  source: "saved" | "derived" | string;
  stale: boolean;
  cue_count: number;
  cues: SubtitleCue[];
  total_sec: number;
  srt_text: string;
  vtt_text: string;
  note: string;
}

export interface SubtitleSrtResult {
  ok: boolean;
  applied: boolean;
  cue_count?: number;
  srt_text: string;
  note: string;
}

export interface SubtitlePreviewResult {
  ok: boolean;
  cue_count: number;
  srt_text: string;
  vtt_text: string;
  note: string;
  preview_path: string | null;
  preview_note: string;
}

export const CUE_SOURCE_LABEL: Record<string, string> = {
  voice_timeline: "配音时间码",
  auto: "按字数均分",
  manual: "人工微调",
};

export function cueSourceLabel(source?: string | null) {
  return CUE_SOURCE_LABEL[String(source ?? "")] ?? "自动对轴";
}

export function formatSec(v: unknown) {
  const n = Number(v ?? NaN);
  return Number.isFinite(n) ? (Math.round(n * 100) / 100).toFixed(2) : "0.00";
}

/** 秒 → SRT 时间戳（逗号毫秒）或 WebVTT 时间戳（点号毫秒） */
export function axisTime(sec: number, sep: "," | "." = ",") {
  const ms = Math.max(0, Math.round(Number(sec ?? 0) * 1000));
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${p(h)}:${p(m)}:${p(s)}${sep}${p(ms % 1000, 3)}`;
}

/** 与后端同源：正文里出现 --> 会破坏 SRT 块解析 */
function cueBody(c: SubtitleCue) {
  return String(c.text ?? "").replace("-->", "—>");
}

export function cuesToSrt(cues: SubtitleCue[]) {
  return cues
    .map((c) => `${c.index}\n${axisTime(c.start_sec, ",")} --> ${axisTime(c.end_sec, ",")}\n${cueBody(c)}\n`)
    .join("\n");
}

export function cuesToVtt(cues: SubtitleCue[]) {
  return (
    "WEBVTT\n\n" +
    cues
      .map((c) => `${c.index}\n${axisTime(c.start_sec, ".")} --> ${axisTime(c.end_sec, ".")}\n${cueBody(c)}\n`)
      .join("\n")
  );
}

/** 本地即时校验：与后端 validate_cues 同口径，编辑时先拦一道，不让坏轴发出去 */
export function validateLocalCues(cues: SubtitleCue[], totalSec: number): string[] {
  const errs: string[] = [];
  if (!cues.length) return ["字幕轴是空的：请先填台词或恢复自动"];
  let prevEnd = -1;
  let prevIdx = 0;
  for (const c of cues) {
    if (!Number.isFinite(c.start_sec) || !Number.isFinite(c.end_sec)) {
      errs.push(`第 ${c.index} 句起止时间不是有效数字`);
      continue;
    }
    if (c.start_sec < 0) errs.push(`第 ${c.index} 句起点早于成片开始`);
    if (c.end_sec <= c.start_sec + 0.001) errs.push(`第 ${c.index} 句止点没有晚于起点`);
    if (prevIdx > 0 && c.start_sec < prevEnd - 0.02) {
      errs.push(`第 ${c.index} 句与第 ${prevIdx} 句时间重叠`);
    }
    if (c.end_sec > totalSec + 0.5) errs.push(`第 ${c.index} 句止点超出成片总时长 ${formatSec(totalSec)}s`);
    prevEnd = c.end_sec;
    prevIdx = c.index;
  }
  return errs;
}

/** ±0.1s 微调：落在 0~成片总长内、按 0.01s 收敛，不改变其它句 */
export function nudgeCue(
  cues: SubtitleCue[],
  index: number,
  field: "start_sec" | "end_sec",
  delta: number,
  totalSec: number,
): SubtitleCue[] {
  return cues.map((c) => {
    if (c.index !== index) return c;
    const v = Math.min(totalSec, Math.max(0, (Number(c[field]) || 0) + delta));
    return { ...c, [field]: Math.round(v * 100) / 100, source: "manual" };
  });
}

/** 界面顶部状态文案：来源 + 过期 + 句数 */
export function axisStateText(r: SubtitleAxisResult | null) {
  if (!r) return "正在读取字幕轴…";
  const vt = r.cues.filter((c) => c.source === "voice_timeline").length;
  const from = r.source === "saved" ? "已保存的人工对轴" : vt > 0 ? `复用 G-20 逐句时间码 ${vt} 句` : "自动按字数均分";
  return `${from} · 共 ${r.cue_count} 句 / 成片 ${formatSec(r.total_sec)}s${r.stale ? " · ⚠ 轴已过期" : ""}`;
}
