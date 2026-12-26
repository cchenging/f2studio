/**
 * 合成页共享层：类型、常量、纯函数。
 *
 * 这里不 import React，也不持有任何状态 —— 只给 hooks 与 sections 共用。
 */
import type { Shot } from "../../lib/api";
import { DEFAULT_PROFILE, type ExportProfile } from "../../lib/exportProfile";

export interface ComposeOpts {
  voice: string;
  rate: number;
  subtitle: boolean;
  subtitleStyle: "srt" | "ass";
  bgmVolume: number;
  bgmPath: string;
  includeVoice: boolean;
  transition: "cut" | "fade";
  /** 导出规格：决定合成的宽高与 fps */
  profile: ExportProfile;
}

export const DEFAULT_OPTS: ComposeOpts = {
  voice: "云希-青年男声",
  rate: 1,
  subtitle: true,
  subtitleStyle: "srt",
  bgmVolume: 0.25,
  bgmPath: "",
  includeVoice: true,
  transition: "cut",
  profile: DEFAULT_PROFILE,
};

/** 配音尾巴留白，和后端 compose_render 的 +0.15s 保持一致 */
export const VOICE_TAIL = 0.15;

// 批次4收尾：5 个逐镜时间轴字段已并入 src/lib/api.ts 的 Shot 接口，直接使用 Shot。
// 后端列还没落地时这些字段全是 undefined —— 所有读取都必须容忍（不要出现 Number(undefined) → NaN）。

/** 转场选项：空串 = 跟随全集默认 */
export const TRANSITION_OPTS = [
  { value: "", label: "跟随全集" },
  { value: "cut", label: "硬切" },
  { value: "fade", label: "叠化" },
] as const;

/** 字幕选项：空串 = 默认 */
export const SUBTITLE_OPTS = [
  { value: "", label: "默认" },
  { value: "normal", label: "正常" },
  { value: "hide", label: "本镜不上字幕" },
] as const;

/** 取文件名（音效列显示 basename，不给用户看长路径） */
export function baseName(p?: string | null) {
  const s = String(p ?? "").trim();
  if (!s) return "";
  const parts = s.split(/[\\/]/);
  return parts[parts.length - 1] || s;
}

/** 安全取数字：空 / undefined / 非数字一律回落 fallback，绝不产生 NaN */
export function numOr(v: unknown, fallback = 0) {
  const n = Number(v ?? NaN);
  return Number.isFinite(n) ? n : fallback;
}

/** 缺项清单能跳去的工作区（App.tsx 监听 f2-goto，detail 就是 WorkspaceKey） */
export type GotoKey = "script" | "storyboard" | "assets" | "jobs" | "shoot" | "casting";

export const GOTO_LABEL: Record<GotoKey, string> = {
  script: "剧本",
  storyboard: "分镜",
  assets: "资产",
  jobs: "场务",
  shoot: "分镜制作",
  casting: "角色与场景",
};

/** 跳工作区：全站统一走 window 事件，不直接改 App 的 state */
export function gotoWorkspace(key: GotoKey) {
  window.dispatchEvent(new CustomEvent("f2-goto", { detail: key }));
}

/** 取路径所在目录：storage_open 只接受目录，Windows 反斜杠与 POSIX 正斜杠都要兜住 */
export function dirOf(p: string) {
  const s = String(p ?? "");
  const i = Math.max(s.lastIndexOf("\\"), s.lastIndexOf("/"));
  return i > 0 ? s.slice(0, i) : "";
}

/** 镜头在成片里实际占的时长：有配音按配音时长反推，没有就回落 duration_sec */
export function shotDuration(s: Shot) {
  const adur = Number(s.audio_duration ?? 0);
  if (s.audio_path && adur > 0) return Math.min(30, Math.max(0.5, adur + VOICE_TAIL));
  return Math.min(12, Math.max(0.5, Number(s.duration_sec ?? 3)));
}

/** 只取文件名：成片路径一律不向前端展示（PRD 页面 6 严禁暴露本地目录） */
export function fileNameOf(p: string) {
  const s = String(p ?? "").replace(/\\/g, "/");
  return s.split("/").pop() || "成片";
}

export function srtTime(sec: number) {
  const ms = Math.max(0, Math.round(sec * 1000));
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const r = ms % 1000;
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${p(h)}:${p(m)}:${p(s)},${p(r, 3)}`;
}

/**
 * 按镜头的成片时长累加铺 SRT：时间轴和后端合成时用的时间轴同源，
 * 这样字幕才会跟画面同步；正文交给后端落盘成真 srt 文件再烧进画面。
 */
export function buildSrt(shots: Shot[]) {
  let cursor = 0;
  const out: string[] = [];
  let idx = 1;
  for (const s of shots) {
    const dur = shotDuration(s);
    const line = String(s.dialogue ?? "").trim();
    if (line) {
      // 一句台词里用「——」分角色/分句时，按字数均分这一段的时间
      const parts = line.split("——").map((x) => x.trim()).filter(Boolean);
      const totalChars = parts.reduce((n, p) => n + p.length, 0) || 1;
      let t = cursor;
      for (const p of parts) {
        const span = (dur * p.length) / totalChars;
        out.push(`${idx++}\n${srtTime(t)} --> ${srtTime(t + span)}\n${p}\n`);
        t += span;
      }
    }
    cursor += dur;
  }
  return out.join("\n");
}