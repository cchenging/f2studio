import { api, type Episode } from "../api";
import { lockedSkipDetail } from "../episodeLock";
import { recordChange, snapshotEpisode } from "./episodeStage";
import type { EpisodeRunCtx } from "./episodeCtx";
import { baseInputs, errText, mustRedo } from "./shared";

/** 大纲阶段：定稿锁优先，其次续跑跳过，否则调模型并落库/记账/快照 */
export async function runOutlineStage(ctx: EpisodeRunCtx): Promise<boolean> {
  let outline = ctx.state.outline;
  const script = ctx.state.script;

  if (ctx.want.script && ctx.steps.includes("outline")) {
    if (ctx.halt()) return false;
    if (ctx.locked) {
      ctx.push("outline", true, lockedSkipDetail(ctx.episode));
    } else {
    const existingOutline = String(ctx.episode.outline ?? "").trim();
    if (existingOutline && !mustRedo(ctx.opts, "outline")) {
      // 续跑语义：已有大纲不覆盖，直接从下一步继续（用户要重算需显式勾「重做已完成步骤」）
      ctx.push("outline", true, `已有大纲（${existingOutline.length} 字），跳过（续跑）`);
    } else {
    ctx.progress(`第${ctx.epNo}集 · 生成大纲`);
    try {
      const r = await api.generate(
        "outline",
        { ...baseInputs(ctx.project), ep_index: ctx.epNo, episode_title: String(ctx.episode.title ?? ""), outline },
        ctx.providerId,
      );
      const outlineBefore = String(ctx.episode.outline ?? "");
      outline = r.text;
      await api.upsert<Episode>("episode", {
        ...ctx.episode,
        outline,
        title: String(ctx.episode.title ?? `第${ctx.epNo}集`),
        status: script.trim() ? "scripted" : "outlined",
      });
      await recordChange({
        resourceType: "episode",
        resourceId: String(ctx.episode.id),
        field: "outline",
        changeType: "ai_generate",
        summary: `第${ctx.epNo}集 · 批量生成大纲`,
        before: outlineBefore,
        after: outline,
        resourcePath: `episode/${ctx.episode.id}/outline`,
      });
      await snapshotEpisode(ctx.episode, `第${ctx.epNo}集 · 批量生成大纲`, { outline, script });
      ctx.push("outline", true, `${outline.length} 字`);
    } catch (e) {
      ctx.push("outline", false, errText(e));
      return false;
    }
    }
    }
  }
  ctx.state.outline = outline;
  return true;
}

/** 正文阶段：没大纲不出正文；定稿锁与续跑跳过同上 */
export async function runScriptStage(ctx: EpisodeRunCtx): Promise<boolean> {
  const outline = ctx.state.outline;
  let script = ctx.state.script;

  if (ctx.want.script && ctx.steps.includes("script")) {
    if (ctx.halt()) return false;
    if (!outline.trim()) {
      ctx.push("script", false, "没有大纲，跳过正文");
      return false;
    }
    const existingScript = String(ctx.episode.script ?? "").trim();
    if (ctx.locked) {
      // 定稿锁：正文一个字都不许动（下游造型/分镜全按这版走）
      ctx.push("script", true, lockedSkipDetail(ctx.episode));
    } else if (existingScript && !mustRedo(ctx.opts, "script")) {
      ctx.push("script", true, `已有正文（${existingScript.replace(/\s/g, "").length} 字），跳过（续跑）`);
    } else {
    ctx.progress(`第${ctx.epNo}集 · 生成正文`);
    try {
      const r = await api.generate(
        "script",
        { ...baseInputs(ctx.project), ep_index: ctx.epNo, episode_title: String(ctx.episode.title ?? ""), outline },
        ctx.providerId,
      );
      const scriptBefore = String(ctx.episode.script ?? "");
      script = r.text;
      await api.upsert<Episode>("episode", {
        ...ctx.episode,
        outline,
        script,
        title: String(ctx.episode.title ?? `第${ctx.epNo}集`),
        status: "scripted",
      });
      await recordChange({
        resourceType: "episode",
        resourceId: String(ctx.episode.id),
        field: "script",
        changeType: "ai_generate",
        summary: `第${ctx.epNo}集 · 批量生成正文`,
        before: scriptBefore,
        after: script,
        resourcePath: `episode/${ctx.episode.id}/script`,
      });
      await snapshotEpisode(ctx.episode, `第${ctx.epNo}集 · 批量生成正文`, { outline, script });
      ctx.push("script", true, `${script.replace(/\s/g, "").length} 字`);
    } catch (e) {
      ctx.push("script", false, errText(e));
      return false;
    }
    }
  }
  ctx.state.script = script;
  return true;
}
