import { api, type Character, type Episode, type LlmResult, type Project, type SettingPayload, type Shot } from "../api";
import type { PipelineOpts, StepKey, StepResult } from "./shared";
import { runCostume, runPlan, runSetting } from "./setting";
import { runEpisode } from "./episode";
import { runRefimg } from "./refimg";
import { runReview } from "./review";

/* -------------------------------------------------------------- 整项目执行 */

export async function runProject(
  opts: PipelineOpts & {
    episodes: Episode[];
    onEpisodeDone?: (done: number, total: number) => void;
  },
): Promise<StepResult[]> {
  const { steps, shouldStop, onProgress } = opts;
  const results: StepResult[] = [];

  /* 段一 · 项目级文本前置：设定 → 分集规划（任一失败即整体中止，后续全依赖它们） */
  if (steps.includes("setting")) {
    const r = await runSetting(opts);
    results.push(r);
    if (!r.ok) return results;
  }

  let episodes = [...opts.episodes].sort((a, b) => Number(a.index_no) - Number(b.index_no));

  if (steps.includes("plan")) {
    const r = await runPlan({ ...opts, episodes });
    results.push(r);
    if (!r.ok) return results;
    episodes = (await api.list<Episode>("episode", "project_id", opts.project.id)).sort(
      (a, b) => Number(a.index_no) - Number(b.index_no),
    );
  }

  /* 段二 · 每集只跑大纲 + 正文（先把整季正文写出来，造型定锚才有定稿剧本可依） */
  const scriptSteps = steps.filter((s) => s === "outline" || s === "script");
  if (scriptSteps.length > 0) {
    for (let i = 0; i < episodes.length; i += 1) {
      await opts.waitWhile?.();
      if (shouldStop?.()) {
        onProgress?.("已中止");
        break;
      }
      onProgress?.(`第${Number(episodes[i].index_no)}集 · 大纲与正文（${i + 1}/${episodes.length}）`);
      const r = await runEpisode({ ...opts, episode: episodes[i], steps: scriptSteps, phase: "script" });
      results.push(...r);
      opts.onEpisodeDone?.(i + 1, episodes.length);
      // 文本阶段失败即中止该集后续：整批继续下一集，但不再往后推（后面步骤依赖正文）
      if (r.some((x) => !x.ok)) {
        onProgress?.(`第${Number(episodes[i].index_no)}集 · 文本阶段失败，已停止（修好后重跑会续跑）`);
        break;
      }
    }
    // 正文可能刚写出来：重新取一次，保证造型定锚拿到的是最新剧本与 status
    episodes = (await api.list<Episode>("episode", "project_id", opts.project.id)).sort(
      (a, b) => Number(a.index_no) - Number(b.index_no),
    );
  }

  /* 段三 · 项目级产物：造型定锚 → 参考图候选（都只做一次） */
  if (steps.includes("costume") && !shouldStop?.()) {
    const chars = await api.list<Character>("character", "project_id", opts.project.id);
    const r = await runCostume({ ...opts, episodes, allCharacters: chars });
    results.push(r);
    // 没有定稿剧本只是「这一步现在没法做」，不该掐掉后面每集的分镜/出图
    if (!r.ok) onProgress?.(`造型定锚未完成（${r.detail}），继续后续步骤`);
  }

  // 边界 3：只勾了 dress 没勾 refimg → 先自动补跑一次 refimg（失败只记数，不阻断门控）
  const needRefimg = steps.includes("refimg") || steps.includes("dress");
  if (needRefimg && !shouldStop?.()) {
    if (!steps.includes("refimg") && steps.includes("dress")) {
      onProgress?.("只勾了定妆门控：先自动补跑一次参考图候选（失败不阻断）");
    }
    // refimg 的失败只记数：把结果 push 进去但不看 ok，继续往下走
    results.push(...(await runRefimg(opts)));
  }

  /* 段四 · 每集先跑定妆门控 + 分镜（不花钱出图），这样审查能看到全季所有镜头 */
  const shotSteps: StepKey[] = ["dress", "shots"];
  const wantedShots = steps.filter((s) => shotSteps.includes(s));
  const mediaSteps: StepKey[] = ["images", "videos"];
  const wantedMedia = steps.filter((s) => mediaSteps.includes(s));
  if (wantedShots.length === 0 && wantedMedia.length === 0 && !steps.includes("review")) return results;

  const total = episodes.length;
  let stopAll = false;
  let consecutiveFail = 0;

  for (let i = 0; i < episodes.length && wantedShots.length > 0 && !stopAll; i += 1) {
    if (shouldStop?.()) {
      onProgress?.("已中止");
      stopAll = true;
      break;
    }
    onProgress?.(`第${Number(episodes[i].index_no)}集 · 开始（${i + 1}/${total}）`);
    const r = await runEpisode({ ...opts, episode: episodes[i], steps: wantedShots, phase: "shots" });
    results.push(...r);
    opts.onEpisodeDone?.(i + 1, total);

    // 门控失败必须整体停下（§0.1 边界 1：不自动继续）。补齐参考图后重跑即从此步续跑。
    if (r.some((x) => x.step === "dress" && !x.ok)) {
      onProgress?.(`第${Number(episodes[i].index_no)}集 · 参考图未确认，已停止（补齐参考图后重跑会从这一步续跑）`);
      stopAll = true;
      break;
    }

    const failedAll = r.length > 0 && r.every((x) => !x.ok);
    consecutiveFail = failedAll ? consecutiveFail + 1 : 0;
    // 连续两集全挂，基本可以判定通道或内容有问题，继续跑只是烧钱
    if (consecutiveFail >= 2) {
      onProgress?.("连续两集全部失败，已停止");
      stopAll = true;
      break;
    }
  }

  /* 段五 · 项目级连戏审查：看完所有剧本+分镜，赶在出图/生视频花钱之前。
   * 有意选择为「提示」而非「闸门」：审查失败只记一条失败结果并继续段六，
   * 不阻断后续出图——人工审查意见要由人来判断，不能让模型一句话掐掉整批产物。 */
  if (steps.includes("review") && !stopAll && !shouldStop?.()) {
    const r = await runReview({ ...opts, episodes });
    results.push(r);
    if (!r.ok) onProgress?.(`连戏审查未完成（${r.detail}），继续出图/生视频`);
  }

  /* 段六 · 每集出图 + 生视频（只有走到这里才会产生费用） */
  consecutiveFail = 0;
  for (let i = 0; i < episodes.length && wantedMedia.length > 0 && !stopAll; i += 1) {
    if (shouldStop?.()) {
      onProgress?.("已中止");
      break;
    }
    onProgress?.(`第${Number(episodes[i].index_no)}集 · 产物（${i + 1}/${total}）`);
    const r = await runEpisode({ ...opts, episode: episodes[i], steps: wantedMedia, phase: "media" });
    results.push(...r);
    opts.onEpisodeDone?.(i + 1, total);

    const failedAll = r.length > 0 && r.every((x) => !x.ok);
    consecutiveFail = failedAll ? consecutiveFail + 1 : 0;
    if (consecutiveFail >= 2) {
      onProgress?.("连续两集全部失败，已停止");
      break;
    }
  }

  return results;
}

export function summarize(results: StepResult[]): string {
  if (results.length === 0) return "没有执行任何步骤";
  const ok = results.filter((r) => r.ok).length;
  const fail = results.length - ok;
  return `共 ${results.length} 步，成功 ${ok}，失败 ${fail}`;
}
