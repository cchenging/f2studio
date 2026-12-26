import type { OneTakeCtx, OneTakePlan } from "./types";
import { estimateOneTakeCost, quoteOneTake, trim } from "./helpers";
import type { QuoteView } from "../crew/cost";
import { planCharacterRebind } from "../characterBinding";
import { splitScriptToShots } from "../shots";
import type { PreviewShot } from "../shots";

/** 只算不跑：确认卡上的所有数字都来自这里 */
export async function planOneTake(ctx: OneTakeCtx): Promise<OneTakePlan> {
  const script = trim(ctx.episode?.script);
  const needsScript = !script;
  const needsSplit = ctx.shots.length === 0;
  const known = new Set(ctx.characters.map((c) => trim(c.name)).filter(Boolean));
  const style = trim(ctx.project?.style_prompt);
  const estRows: PreviewShot[] =
    needsSplit && script ? splitScriptToShots(script, style, known) : [];

  const rebindBase = needsSplit
    ? estRows.map((r) => ({
        index_no: r.index_no,
        description: r.description,
        dialogue: r.dialogue,
        action: r.action,
      }))
    : ctx.shots;
  const rebindPlan =
    ctx.characters.length === 0
      ? null
      : planCharacterRebind(rebindBase as never, ctx.characters, { onlyUnbound: true });
  const rebindCount = rebindPlan?.toWrite ?? 0;
  /** 描述里没有角色名、本地规则匹配不到 → 交给模型判断（清单确认后才写库） */
  const modelCastCount = rebindPlan ? rebindPlan.rows.filter((r) => r.reason === "no-match").length : 0;

  const imageCount = needsSplit ? estRows.length : ctx.shots.filter((s) => !trim(s.image_path)).length;
  const videoCount = needsSplit ? 0 : ctx.shots.filter((s) => trim(s.image_path) && !trim(s.video_path)).length;
  const cost = await estimateOneTakeCost(trim(ctx.episode?.id), imageCount, videoCount);
  const costRows = await quoteOneTake(imageCount, videoCount).catch(() => [] as QuoteView[]);

  return {
    needsScript,
    needsSplit,
    estimatedShots: estRows.length,
    rebindCount,
    modelCastCount,
    imageCount,
    videoCount,
    cost,
    costRows,
    charactersEmpty: ctx.characters.length === 0,
  };
}
