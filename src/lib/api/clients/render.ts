import { invoke } from "../core";
import { resolveForCurrent } from "../../modelSelector";
import type { ComposeResult, ID, TtsResult, VideoResult } from "../types";
import type { SubtitleAxisResult, SubtitleCue, SubtitlePreviewResult, SubtitleSrtResult } from "../../subtitleAxis";
import type { ComposeQaReport } from "../../composeQa";

export const render = {
  videoGenerate: (shotId: ID, providerId?: string, prompt?: string, durationSec?: number) => {
    // 2026-12-30：未显式指定时按「当前项目 + 视频类型」的模型选择器选择注入通道与模型覆盖
    const sel = resolveForCurrent("video", providerId);
    return invoke<VideoResult>("video_generate", {
      shot_id: shotId,
      provider_id: sel.providerId ?? null,
      model_override: sel.model ?? null,
      prompt: prompt ?? null,
      duration_sec: durationSec ?? null,
    });
  },

  /** 2026-12-27：把视频丢进独立 WebView 窗口播放（不受预览弹窗尺寸限制） */
  openVideoWindow: (src: string, title?: string) =>
    invoke<void>("open_video_window", { src, title: title ?? null }),

  /**
   * 配音合成：后端把音频落盘并写回 shot.audio_path / audio_duration，
   * 返回的 shot 就是写库后的记录。
   * voice 不传时由后端回落到 provider.model，再空才用官方默认音色。
   */
  ttsGenerate: (
    shotId: ID,
    opts?: {
      text?: string;
      providerId?: string;
      voice?: string;
      format?: string;
      /** G-20：情绪/语气覆盖值（不传时取角色音色情绪 → 本镜情绪走向起始段） */
      emotion?: string;
      /** G-20：音高覆盖值（不传时取角色音色 pitch） */
      pitch?: number;
      /** G-20：false = 强制单段合成，不按对白自动分轨 */
      splitTracks?: boolean;
    },
  ) => {
    // 2026-12-30：未显式指定时按「当前项目 + 语音类型」的模型选择器选择注入通道与模型覆盖
    const sel = resolveForCurrent("tts", opts?.providerId);
    return invoke<TtsResult>("tts_generate", {
      shot_id: shotId,
      text: opts?.text ?? null,
      provider_id: sel.providerId ?? null,
      model_override: sel.model ?? null,
      voice: opts?.voice ?? null,
      format: opts?.format ?? null,
      emotion: opts?.emotion ?? null,
      pitch: opts?.pitch ?? null,
      split_tracks: opts?.splitTracks ?? null,
    });
  },

  /**
   * 成片合成：按镜头顺序拼画面，并把配音、BGM、字幕一起合成。
   * - srtText：前端按实际镜头时长拼好的 SRT 正文，后端落盘成真 srt 再烧录；
   * - srtPath：已有 srt 文件时直接指定（优先级高于 srtText）；
   * - subtitle：是否烧字幕；includeVoice：是否混入镜头配音（默认混）。
   * - transition：cut（硬切，默认）/ fade（画面 xfade + 音频 acrossfade 叠化）；
   * - subtitleStyle：srt（默认）/ ass（后端生成 ass 并烧录）。
   */
  composeRender: (
    episodeId: ID,
    opts?: {
      width?: number;
      height?: number;
      fps?: number;
      srtPath?: string;
      srtText?: string;
      bgmPath?: string;
      bgmVolume?: number;
      subtitle?: boolean;
      includeVoice?: boolean;
      transition?: "cut" | "fade";
      subtitleStyle?: "srt" | "ass";
    },
  ) =>
    invoke<ComposeResult>("compose_render", {
      episode_id: episodeId,
      width: opts?.width ?? null,
      height: opts?.height ?? null,
      fps: opts?.fps ?? null,
      srt_path: opts?.srtPath ?? null,
      srt_text: opts?.srtText ?? null,
      bgm_path: opts?.bgmPath ?? null,
      bgm_volume: opts?.bgmVolume ?? null,
      subtitle: opts?.subtitle ?? null,
      include_voice: opts?.includeVoice ?? null,
      transition: opts?.transition ?? null,
      subtitle_style: opts?.subtitleStyle ?? null,
    }),

  /**
   * 取消本集正在进行的合成：后端按剧集找到排队 / 执行中的 compose 任务并落「已取消」。
   * 已烧出的镜头片段与其它已完成产物保留，不会被删。
   */
  composeCancel: (episodeId: ID) => invoke<{ ok: boolean; id: string; status: string; already?: boolean }>("compose_cancel", { episode_id: episodeId }),

  /**
   * NF-14 成片质量自检报告（只读）：渲染后用 ffprobe / ffmpeg 输出时长、黑帧、
   * 静音段、字幕越界四项检查，逐项可跳到时间点。
   * videoPath 不传时后端读 episode.compose_path。
   */
  composeQaReport: (episodeId: ID, videoPath?: string) =>
    invoke<ComposeQaReport>("compose_qa_report", {
      episode_id: episodeId,
      video_path: videoPath ?? null,
    }),

  /**
   * G-05 过程产物导出：一次生成剧本 md、分镜表 csv、资产清单 csv 三份文件。
   * episodeId 省略时导出全部剧集；只写 exports/，不改库。
   */
  exportProcessDocs: (projectId: ID, episodeId?: ID) =>
    invoke<{
      ok: boolean;
      dir: string;
      script: string;
      storyboard: string;
      assets: string;
      episodes: number;
      shots: number;
      assets_count: number;
    }>("export_process_docs", { project_id: projectId, episode_id: episodeId ?? null }),

  /**
   * 孤儿配音清理：扫 assets/audio，删掉库里没有任何镜头引用的音频。
   * dryRun=true（默认）只体检不删，幂等——第二次执行必然扫到 0 个。
   */
  audioCleanupOrphans: (dryRun = true) =>
    invoke<{
      ok: boolean;
      dry_run: boolean;
      dir: string;
      referenced: number;
      orphans: number;
      deleted: number;
      freed_bytes: number;
      bytes_total: number;
      files: { path: string; bytes: number }[];
    }>("audio_cleanup_orphans", { dry_run: dryRun }),

  /* ---- G-22 字幕逐句对轴 ---- */

  /** 读轴：有人工轴给人工轴，否则按 G-20 时间码 / 字数均分自动派生 */
  subtitleAxisCues: (episodeId: ID) => invoke<SubtitleAxisResult>("subtitle_axis_cues", { episode_id: episodeId }),

  /** 保存人工微调后的逐句起止时间（后端校验重叠 / 倒置 / 越界，给中文原因） */
  subtitleAxisSave: (episodeId: ID, cues: SubtitleCue[]) =>
    invoke<SubtitleAxisResult>("subtitle_axis_save", { episode_id: episodeId, cues }),

  /** 清掉人工轴，恢复自动派生 */
  subtitleAxisReset: (episodeId: ID) => invoke<SubtitleAxisResult>("subtitle_axis_reset", { episode_id: episodeId }),

  /** 合成取用的人工轴 SRT：没保存 / 已过期时 applied=false 且 srt_text 为空 */
  subtitleAxisSrt: (episodeId: ID) => invoke<SubtitleSrtResult>("subtitle_axis_srt", { episode_id: episodeId }),

  /** 即时预览：SRT / VTT 正文；burn=true 时把当前轴烧进已有成片前 12 秒 */
  subtitleAxisPreview: (episodeId: ID, cues: SubtitleCue[], burn = false) =>
    invoke<SubtitlePreviewResult>("subtitle_axis_preview", { episode_id: episodeId, cues, burn }),

  /* ---- G-21 时间轴编辑 ---- */

  /** 拖拽重排：提交整集镜头 id 的新顺序，后端校验集合一致后写 index_no */
  timelineReorder: (episodeId: ID, orderedShotIds: string[]) =>
    invoke<{ ok: boolean; episode_id: string; order: { id: string; index_no: number }[] }>(
      "timeline_reorder",
      { episode_id: episodeId, ordered_shot_ids: orderedShotIds },
    ),

  /** 单镜时长（0.5~30s），返回配音口径下的实际生效时长 */
  timelineSetDuration: (shotId: ID, durationSec: number) =>
    invoke<{ ok: boolean; shot_id: string; duration_sec: number; effective_sec: number; note: string }>(
      "timeline_set_duration",
      { shot_id: shotId, duration_sec: durationSec },
    ),

  /** 局部重渲：复用 compose 链路只渲染这一镜，输出独立小片段，不覆盖整集成片 */
  timelineRerenderShot: (shotId: ID, width?: number, height?: number, fps?: number) =>
    invoke<{ ok: boolean; path: string; shots: number; partial: boolean; shot_id: string; note: string }>(
      "timeline_rerender_shot",
      { shot_id: shotId, width: width ?? null, height: height ?? null, fps: fps ?? null },
    ),
};
