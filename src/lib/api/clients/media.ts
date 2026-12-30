import type { MediaAsset, VoiceProfile } from "../types";
import { invoke } from "../core";
import { resolveForCurrent } from "../../modelSelector";

export const media = {
  /** 音色：保存并置 adopted */
  voiceSave: (input: {
    projectId: string;
    characterId?: string | null;
    providerId?: string | null;
    voice: string;
    rate?: number;
    pitch?: number;
    emotion?: string;
    language?: string;
    note?: string;
  }) =>
    invoke<VoiceProfile>("voice_profile_save", {
      project_id: input.projectId,
      character_id: input.characterId ?? null,
      provider_id: input.providerId ?? null,
      voice: input.voice,
      rate: input.rate ?? null,
      pitch: input.pitch ?? null,
      emotion: input.emotion ?? null,
      language: input.language ?? null,
      note: input.note ?? null,
    }),

  /** 音色列表（含项目默认位） */
  voiceList: (projectId?: string) => invoke<VoiceProfile[]>("voice_profile_list", { project_id: projectId ?? null }),

  /** 某镜头这次会用谁的音色 */
  voiceResolve: (shotId: string) =>
    invoke<{
      source: string;
      provider_id?: string | null;
      voice?: string | null;
      rate?: number | null;
      pitch?: number | null;
      emotion?: string | null;
      character_name?: string;
      expression?: import("../../voiceExpression").VoiceExpression | null;
    }>("voice_resolve", { shot_id: shotId }),

  /** 音色试听（不写镜头） */
  voicePreview: (input: { characterId?: string | null; projectId?: string | null; providerId?: string | null; voice?: string | null; text?: string }) => {
    // 2026-12-30：未显式指定时按「当前项目 + 语音类型」的模型选择器选择注入通道与模型覆盖
    const sel = resolveForCurrent("tts", input.providerId);
    return invoke<{ path?: string; voice_source?: string; voice?: string | null; bytes?: number; audio_duration?: number | null; expression_note?: string }>(
      "voice_preview",
      {
        character_id: input.characterId ?? null,
        project_id: input.projectId ?? null,
        provider_id: sel.providerId ?? null,
        model_override: sel.model ?? null,
        voice: input.voice ?? null,
        text: input.text ?? null,
      },
    );
  },

  /** 素材库：导入本地文件（复制进 data/assets/media/<kind>/） */
  mediaImport: (kind: string, sourcePath: string, name?: string) =>
    invoke<MediaAsset>("media_import", { kind, source_path: sourcePath, name: name ?? null }),

  mediaList: (kind?: string) => invoke<MediaAsset[]>("media_list", { kind: kind ?? null }),

  mediaUpdate: (id: string, patch: { name?: string; note?: string; tags?: string }) =>
    invoke<MediaAsset>("media_update", { id, name: patch.name ?? null, note: patch.note ?? null, tags: patch.tags ?? null }),

  mediaDelete: (id: string) => invoke<boolean>("media_delete", { id }),

  /** 缩略图：预览与卡片一律走它，避免直接解码原图 */
  imageThumb: (path: string, max?: number) =>
    invoke<{ path: string; url?: string; max: number; bytes: number }>("image_thumb", { path, max: max ?? null }),

  /** 手动探测某图像通道是否支持参考图（edits） */
  imageRefProbe: (providerId?: string) => {
    const sel = resolveForCurrent("image", providerId);
    return invoke<{ ok: boolean; supports_reference: boolean; unsupported?: boolean; error?: string; provider?: string; bytes?: number }>(
      "image_ref_probe",
      { provider_id: sel.providerId ?? null, model_override: sel.model ?? null },
    );
  },

  /** 前端错误上报：写进 data/logs/f2studio.log */
  appLogAppend: (level: string, message: string) => invoke<string>("app_log_append", { level, message }),

  /** 日志文件路径 */
  appLogPath: () => invoke<string>("app_log_path"),

  /** 读日志尾部 */
  appLogTail: (lines?: number) =>
    invoke<{ path: string; lines: string; total_lines: number }>("app_log_tail", { lines: lines ?? null }),
};
