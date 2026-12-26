import type { Episode } from "../api";
import { isLocked } from "../episodeLock";
import type { EpisodePhase } from "./episodeStage";
import type { EpisodeRunCtx, EpisodeRunOpts } from "./episodeCtx";
import { runImagesStage, runVideosStage } from "./episodeMedia";
import { runDressStage, runShotsStage } from "./episodeShots";
import { runOutlineStage, runScriptStage } from "./episodeText";
import { labelOf } from "./shared";
import type { StepKey, StepResult } from "./shared";

/**
 * 单集执行：按阶段顺序串起 大纲 → 正文 → 定妆门控 → 分镜 → 出图 → 生视频。
 * 阶段实现分在 episodeText / episodeShots / episodeMedia，共享 ctx；任一阶段返回 false 即中止本集。
 */
export async function runEpisode(opts: EpisodeRunOpts): Promise<StepResult[]> {
  const { project, episode, providerId, steps, shouldStop, onProgress } = opts;
  const phase: EpisodePhase = opts.phase ?? "all";
  const wantScript = phase === "script" || phase === "all";
  const wantShots = phase === "produce" || phase === "shots" || phase === "all";
  const wantMedia = phase === "produce" || phase === "media" || phase === "all";
  const epNo = Number(episode.index_no);
  const results: StepResult[] = [];
  const halt = () => shouldStop?.() === true;
  const push = (step: StepKey, ok: boolean, detail: string) => {
    const row: StepResult = { step, label: labelOf(step), episodeNo: epNo, ok, detail };
    results.push(row);
    // 逐节点汇报：默认不传就不产生任何开销
    if (opts.onStepDone) {
      try {
        void Promise.resolve(opts.onStepDone(row)).catch(() => undefined);
      } catch {
        /* 汇报通道异常不影响生产 */
      }
    }
  };
  /** 已定稿的集：正文不许被生成覆盖（大纲同属文本前序，一起跳过） */
  const locked = isLocked(episode);

  const ctx: EpisodeRunCtx = {
    opts,
    project,
    episode,
    providerId,
    steps,
    epNo,
    results,
    want: { script: wantScript, shots: wantShots, media: wantMedia },
    state: { outline: String(episode.outline ?? ""), script: String(episode.script ?? "") },
    push,
    halt,
    locked,
    progress: (msg: string) => onProgress?.(msg),
  };

  await opts.waitWhile?.();

  if (wantScript && steps.includes("outline")) {
    if (!(await runOutlineStage(ctx))) return results;
  }

  if (wantScript && steps.includes("script")) {
    if (!(await runScriptStage(ctx))) return results;
  }

  // ---- 定妆门控：**任何一集进 shots 之前**都要过（勾没勾 dress 都一样）----
  // 边界 1：不满足就停在本集 shots 之前，不自动继续；边界 2：不要求从第 1 集开始。
  if (wantShots && (steps.includes("dress") || steps.includes("shots"))) {
    if (!(await runDressStage(ctx))) return results;
  }

  await opts.waitWhile?.();

  if (wantShots && steps.includes("shots")) {
    if (!(await runShotsStage(ctx))) return results;
  }

  await opts.waitWhile?.();

  if (wantMedia && steps.includes("images")) {
    if (!(await runImagesStage(ctx))) return results;
  }

  if (wantMedia && steps.includes("videos")) {
    if (!(await runVideosStage(ctx))) return results;
  }

  return results;
}
