import type { RunnerDeps } from "./types";
import { NEED_TEXT, chipHint } from "./chips";
import { MAX_FAILS, failKey, failedSummary, fails } from "./state";
import { fire } from "./exec";
import { stopAll } from "./control";
import { api } from "../../api";
import { ACTIONS, stationOf, type ActionArgs, type CrewAction, type CrewCtx, type NeedKey } from "../actions";
import { parseFast, worthLlm, type ParseHit } from "../parse";
import { getState, patchMsg, persist, sayCrew, type Msg } from "../store";

function catalog(): string {
  return Object.values(ACTIONS)
    .map((a) => `${a.id}｜${a.label}`)
    .join("\n");
}

/**
 * L2 慢路径：一句话交给 `crew_intent` 翻成动作。
 * 模型返回的 id 一律再过一遍 ACTIONS 白名单 —— 表外动作不许执行，宁可回「没接住」。
 * 花钱/破坏类动作即使被模型选中也不会自己跑：fire() 照样拦成确认卡。
 */
async function parseSlow(ctx: CrewCtx, text: string): Promise<ParseHit | null> {
  const r = await api.generate("crew_intent", {
    text,
    catalog: catalog(),
    // 现场上下文（spec §6.2）：让模型知道「这镜」「这集」指谁、有没有失败任务、全自动开没开
    episode_no: ctx.episodeNo ? String(ctx.episodeNo) : "",
    selected_shot_id: ctx.shotId || "",
    failed_tasks: failedSummary(ctx.tasks),
    auto_run: ctx.autoRun ? "开" : "关",
    temperature: 0.1,
    max_tokens: 2000,
  });
  const crew = r?.crew;
  const id = String(crew?.action ?? "").trim();
  if (!id || !ACTIONS[id]) return null;
  const args = (crew?.args ?? {}) as ActionArgs;
  return {
    action: id,
    args: args && typeof args === "object" && !Array.isArray(args) ? args : {},
    why: String(crew?.why ?? "模型解析").slice(0, 30),
  };
}

/**
 * 一句话入口：先 L1 快路径（零 token），命中不了再走 L2 的 `crew_intent`。
 * L2 只负责「翻成目录里的一个 id」，能不能跑、要不要确认仍由 fire() 裁决。
 */
export async function handle(deps: RunnerDeps, text: string) {
  const raw = (text || "").trim();
  if (!raw) return;
  const boss = sayCrew(raw, { role: "boss", kind: "ask" });
  await persist(boss, deps.projectId, deps.episodeId);

  const key = failKey(raw);
  const missed = fails.get(key) ?? 0;
  // 同一句连续两次没听懂 → 不再调模型，转人工（spec §6.3）
  if (missed >= MAX_FAILS - 1) {
    if (fails.size > 50) fails.clear();
    fails.set(key, missed + 1);
    sayCrew(`这句我连续两次没听懂，换个说法，或者点下面的按钮：${chipHint()}。`, { status: "failed" });
    return;
  }

  const ctx = deps.ctx();
  if (!ctx) {
    sayCrew(NEED_TEXT.project, { status: "failed" });
    return;
  }

  const hit = parseFast(raw);
  if (hit) {
    fails.delete(key);
    // 「停止」必须走 stopAll：置前端停止位 + 停后端 run，两件事一起做
    if (hit.action === "run.stop") {
      await stopAll(deps);
      return;
    }
    await fire(deps, hit.action, hit.args);
    return;
  }
  if (!worthLlm(raw)) {
    fails.set(key, missed + 1);
    sayCrew(`这句我没接住。可以直接点下面的按钮：${chipHint()}。`, { status: "failed" });
    return;
  }

  const slow = await parseSlow(ctx, raw).catch(() => null);
  if (slow) {
    fails.delete(key);
    await fire(deps, slow.action, slow.args);
    return;
  }
  fails.set(key, missed + 1);
  sayCrew(`这句话超出我的动作目录了。下面这几个能直接点：${chipHint()}。`, { status: "failed" });
}

/**
 * stop：立刻置位（挡住后续排队动作），并把后端 run 取消掉。
 * fire 对 run.stop 放行，否则停止位会挡住停止本身。
 */
