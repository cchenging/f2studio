import { estimateCost, mediaCost, quoteCost, quoteView, type QuoteView } from "../crew/cost";
import type { Character } from "../api";

export const trim = (v: unknown) => String(v ?? "").trim();

export const errText = (e: unknown) => String((e as Error)?.message ?? e).slice(0, 120);

/**
 * 花费估算：数量一致时直接用 `crew/cost.mediaCost`（图 + 视频同数量），
 * 数量不同时用同模块的 `estimateCost` 分别算再相加；任一段拿不到单价就是 null（花费未知）。
 */
export async function estimateOneTakeCost(episodeId: string, images: number, videos: number): Promise<number | null> {
  if (images <= 0 && videos <= 0) return 0;
  if (images === videos) return mediaCost({ episodeId }, images);
  const [img, vid] = await Promise.all([
    images > 0 ? estimateCost("image", images) : Promise.resolve<number | null>(0),
    videos > 0 ? estimateCost("video", videos) : Promise.resolve<number | null>(0),
  ]);
  if (img == null || vid == null) return null;
  return Number((img + vid).toFixed(2));
}

/**
 * 逐路报价（B2-08）：出图按张、生视频按条，每路都带单价 / 计费单位 / 调用次数 / 估算金额，
 * 无刊例的那一路直接给「未知（只计调用次数）」，不并进金额合计。
 */
export async function quoteOneTake(images: number, videos: number): Promise<QuoteView[]> {
  const jobs: Array<["image" | "video", number]> = [];
  if (images > 0) jobs.push(["image", images]);
  if (videos > 0) jobs.push(["video", videos]);
  const quotes = await Promise.all(jobs.map(([kind, n]) => quoteCost(kind, n).catch(() => null)));
  return quotes.filter((q): q is NonNullable<typeof q> => q != null).map(quoteView);
}

export const nameOf = (chars: Character[], id: string) => {
  const hit = chars.find((c) => String(c.id) === id);
  return trim(hit?.name) || id;
};
