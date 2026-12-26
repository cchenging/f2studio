/**
 * G-20 配音表达力：镜头 `audio_tracks` 快照的解析与界面文案（纯函数，可单测）。
 *
 * 后端把「逐句分轨 + 表达参数能力 + 口型对齐时间码」整包写进 shot.audio_tracks，
 * 这里只负责读出来给人看，不改写、不臆造：通道没声明支持时明确写「仅记录、不下发」。
 */

export type VoiceExpression = {
  enabled?: boolean;
  emotion_field?: string;
  pitch_field?: string;
  style_field?: string | null;
  note?: string;
  emotion?: string | null;
  pitch?: number | null;
  style?: string | null;
  fields_sent?: Array<Record<string, unknown>>;
};

export type VoiceTrack = {
  index: number;
  speaker?: string;
  character_id?: string | null;
  text?: string;
  path?: string;
  voice?: string;
  voice_source?: string;
  rate?: number;
  rate_applied?: boolean;
  rate_method?: string;
  pitch?: number | null;
  emotion?: string;
  style?: string;
  expression_sent?: Record<string, unknown>;
  duration_sec?: number | null;
  start_sec?: number | null;
  end_sec?: number | null;
};

export type VoiceLipSync = {
  available?: boolean;
  note?: string;
  timeline?: Array<{ speaker?: string; start_sec?: number; end_sec?: number }>;
};

export type VoiceTracksDoc = {
  mixed?: boolean;
  track_count?: number;
  tracks?: VoiceTrack[];
  expression?: VoiceExpression;
  lip_sync?: VoiceLipSync;
  mix_path?: string;
};

/** 解析落库 JSON：坏数据 / 旧行一律回落 null，不让界面崩。 */
export function parseVoiceTracks(raw?: string | null): VoiceTracksDoc | null {
  if (!raw || typeof raw !== "string" || !raw.trim()) return null;
  try {
    const v = JSON.parse(raw) as VoiceTracksDoc;
    if (!v || typeof v !== "object") return null;
    return {
      mixed: Boolean(v.mixed),
      track_count: Number(v.track_count ?? (Array.isArray(v.tracks) ? v.tracks.length : 0)),
      tracks: Array.isArray(v.tracks) ? v.tracks : [],
      expression: v.expression && typeof v.expression === "object" ? v.expression : {},
      lip_sync: v.lip_sync && typeof v.lip_sync === "object" ? v.lip_sync : {},
      mix_path: typeof v.mix_path === "string" ? v.mix_path : "",
    };
  } catch {
    return null;
  }
}

/** 表达参数状态：支持=已下发什么；不支持=明确写「仅记录、不下发」。 */
export function expressionStatusText(expr?: VoiceExpression | null): string {
  if (!expr) return "本次配音没有表达参数留痕";
  if (expr.enabled) {
    const sent = (expr.fields_sent ?? []).filter((f) => f && Object.keys(f).length > 0);
    const keys = sent.length ? Array.from(new Set(sent.flatMap((f) => Object.keys(f)))) : [];
    return keys.length
      ? `通道支持情绪/语气参数：已下发 ${keys.join(" / ")}`
      : "通道支持情绪/语气参数，但本次没有可用值：未下发表达字段";
  }
  return "通道不支持情绪/语气与音高字段：情绪与音高仅记录、不下发（可在通道 extra 开启 tts_expression）";
}

export function expressionTone(expr?: VoiceExpression | null): "ok" | "warn" {
  return expr?.enabled ? "ok" : "warn";
}

/** 时间码：逐句起止，口型对齐（可选）的可核对依据。 */
export function timecode(sec?: number | null): string {
  const n = Number(sec ?? 0);
  return Number.isFinite(n) ? `${n.toFixed(2)}s` : "—";
}

export function trackTitle(t: VoiceTrack): string {
  const who = String(t.speaker ?? "").trim() || "旁白";
  return `${who} · ${timecode(t.start_sec)}–${timecode(t.end_sec)}`;
}

/** 分轨的音色/情绪/音高摘要（不虚构：空值不展示）。 */
export function trackVoiceText(t: VoiceTrack): string {
  const parts: string[] = [];
  if (t.voice) parts.push(`音色 ${t.voice}`);
  if (t.emotion) parts.push(`情绪 ${t.emotion}`);
  if (t.style) parts.push(`语气 ${t.style}`);
  if (t.pitch != null && Math.abs(Number(t.pitch)) > 0.001) parts.push(`音高 ${Number(t.pitch) > 0 ? "+" : ""}${Number(t.pitch).toFixed(2)}`);
  if (t.rate && Math.abs(Number(t.rate) - 1) > 0.02) parts.push(`语速 ${Number(t.rate).toFixed(2)}x`);
  return parts.join(" · ");
}

export function lipSyncText(doc: VoiceTracksDoc | null): string {
  const lip = doc?.lip_sync;
  if (!lip) return "";
  return lip.note ?? (lip.available ? "已生成口型对齐参数" : "口型对齐（可选）未生成音素级参数");
}

/** 完成提示里的一句话：分轨数 + 表达状态，避免「配完了不知道分了几轨」。 */
export function voiceDoneText(doc: VoiceTracksDoc | null): string {
  if (!doc) return "";
  const n = doc.track_count ?? doc.tracks?.length ?? 0;
  const split = doc.mixed ? `（对白自动分 ${n} 轨，已拼为单条配音）` : `（单段配音，未分轨）`;
  const expr = doc.expression?.enabled ? " · 情绪/语气已下发" : " · 通道不支持表达参数，已明确提示";
  return `${split}${expr}`;
}
