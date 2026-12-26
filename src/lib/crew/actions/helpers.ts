import { api } from "../../api";
import { estimateCost, mediaCost, shotCount, shotLabel, yuan } from "../cost";
import type { ActionResult, CrewCtx } from "./types";



export const asStr = (v: unknown) => String(v ?? "");

/** 任务失败态：action_required 在后端是「可重试的配置类错误」，一并算作可重试 */
export const RETRYABLE = ["failed", "action_required"];
export const retryable = (ctx: CrewCtx) =>
  ctx.tasks.filter((t) => RETRYABLE.includes(asStr(t.status)));

export const taskLabel = (t: Record<string, unknown>) => {
  const kind = asStr(t.kind);
  const name = kind === "image" ? "出图" : kind === "video" ? "生视频" : kind === "tts" ? "配音" : kind || "任务";
  return `${name}（${asStr(t.id).slice(-6)}）`;
};

export const errText = (e: unknown) => asStr(e instanceof Error ? e.message : e).slice(0, 80);

/** 当前 run：crew_pause / resume 需要真实的 run_id */
export async function currentRunId(): Promise<string> {
  const st = await api.crewState().catch(() => null);
  return asStr((st as Record<string, unknown> | null)?.run_id);
}

/**
 * 花费估算：走 cost_quote，单价只认通道配置的 price_in / price_out（B2-08）。
 * 拿不到刊例就返回 null —— 确认卡显示「花费未知」，只计调用次数，绝不编数。
 * 实现在 ./cost（派单层也用它，避免循环依赖）。
 */

export const shotNeed = (ctx: CrewCtx) => !!ctx.shotId;
export const noShot: ActionResult = { ok: false, text: "先说清是哪一镜：在分镜页选中一镜再发这句。" };
