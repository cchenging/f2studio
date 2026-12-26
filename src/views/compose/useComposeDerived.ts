/**
 * 合成页派生层：就绪状态、纳入镜头、时长 / 字幕、缺项清单、合成门控原因。
 * 全部是「只读计算」，不改任何状态。
 */
import { useMemo } from "react";
import { assetUrl, isTauri, type ComposeResult, type EpisodeProductionPlan, type EpisodeStalenessReport, type Shot } from "../../lib/api";
import { deriveProductionView, type ProductionGap } from "../../lib/productionView";
import { useApp } from "../../store";
import { buildSrt, shotDuration } from "./shared";
import type { ComposeOpts } from "./shared";

type AppEpisode = ReturnType<typeof useApp>["episode"];

export interface ComposeDerivedParams {
  episode: AppEpisode;
  shots: Shot[];
  skip: Record<string, boolean>;
  opts: ComposeOpts;
  health: EpisodeStalenessReport | null;
  plan: EpisodeProductionPlan | null;
  result: ComposeResult | null;
}

export function useComposeDerived({ episode, shots, skip, opts, health, plan, result }: ComposeDerivedParams) {
  /** stale 优先；缺失 / 取不到指纹一律 unknown（绝不冒充正常） */
  const composeNodes = (health?.nodes ?? []).filter(
    (n) => n.key === "compose" || n.key === "videos" || n.key === "images",
  );
  const composeState: "fresh" | "stale" | "unknown" = composeNodes.some((n) => n.state === "stale")
    ? "stale"
    : composeNodes.length === 0 || composeNodes.some((n) => n.state !== "fresh")
      ? "unknown"
      : "fresh";
  const composeBadNode = composeNodes.find((n) => n.state === composeState) ?? composeNodes[0];
  const composeText =
    composeState === "fresh"
      ? "成片 / 视频 / 静帧 与当前素材一致"
      : composeState === "stale"
        ? `成片链路 上游已变：${composeBadNode?.detail ?? "素材改过，成片需要重做"}`
        : `成片链路 未知 · 需确认：${composeBadNode?.detail ?? "取不到版本指纹"}`;

  const active = useMemo(() => shots.filter((s) => !skip[s.id]), [shots, skip]);
  /** 成片总时长按「每镜头实际占用时长」累加，与后端合成时间轴同源 */
  const total = active.reduce((n, s) => n + shotDuration(s), 0);
  const srt = useMemo(() => (opts.subtitle ? buildSrt(active) : ""), [active, opts.subtitle]);
  const readyCount = active.filter((s) => s.video_path).length;
  const imagedCount = active.filter((s) => s.image_path).length;
  const voiced = active.filter((s) => s.audio_path);
  const silentShots = active.filter((s) => !s.audio_path);
  /** 逐镜时间轴：有多少镜盖了全局默认（合成前给用户一个「本集不完全跟随默认」的提示） */
  const customTransitionCount = active.filter((s) => !!String(s.transition ?? "").trim()).length;
  const hideSubtitleCount = active.filter((s) => String(s.subtitle_mode ?? "") === "hide").length;
  const sfxShotCount = active.filter((s) => !!String(s.sfx_path ?? "").trim()).length;

  /**
   * 合成前缺项清单：统一读引擎的 episodeProductionPlan，经 productionView 翻译。
   * 定妆判定改用引擎口径（casting_ref|adopted），不再是本地 image_draft 的错口径；
   * 与分镜「本集生产向导」共用同一份快照，两处「还缺什么」从此一致。
   */
  const production = plan ? deriveProductionView(plan, !!String(episode?.script ?? "").trim()) : null;
  const gaps: ProductionGap[] = production?.gaps ?? [];

  /**
   * P0 合成门控：plan 拉到后，未就绪（!ok / blocked）时不许合成。
   * plan.blocked 是布尔量，没有结构化原因，具体缺口从同一份快照的 gaps / steps / shots 里提取：
   * 优先展示缺项清单前两条，其次引擎步骤的 blocked.reason，最后回落到逐镜缺口。
   */
  const planBlocked = !!plan && (!plan.ok || plan.blocked);
  const composeBlockReason = (): string | null => {
    if (!isTauri()) return "浏览器预览模式无法调用 ffmpeg，请在桌面版合成";
    if (!episode) return "当前没有选中剧集：先在顶栏选一集";
    if (active.length === 0) return "没有可用镜头：先到「分镜」拆镜并出图/生视频";
    if (!planBlocked || !plan) return null;
    if (gaps.length > 0) return `本集尚未就绪：${gaps.slice(0, 2).map((g) => g.label).join("、")}。按上方「合成前缺项」补齐后再合成`;
    const stepReason = plan.steps.find((st) => st.blocked && st.reason)?.reason;
    if (stepReason) return `本集尚未就绪：${stepReason}`;
    const shotGaps = plan.shots.filter((s) => !s.can_compose).flatMap((s) => s.gaps).filter(Boolean);
    if (shotGaps.length > 0) return `本集尚未就绪：${Array.from(new Set(shotGaps)).slice(0, 3).join("、")}`;
    return "本集尚未满足合成条件，请按「合成前缺项」清单补齐后再合成";
  };
  const blockReason = composeBlockReason();

  /** 同屏预览：成片产出的可播地址（浏览器预览模式下取不到，退回占位） */
  const previewUrl = result ? assetUrl(result.path) : "";

  return {
    composeNodes,
    composeState,
    composeBadNode,
    composeText,
    active,
    total,
    srt,
    readyCount,
    imagedCount,
    voiced,
    silentShots,
    customTransitionCount,
    hideSubtitleCount,
    sfxShotCount,
    production,
    gaps,
    planBlocked,
    blockReason,
    previewUrl,
  };
}