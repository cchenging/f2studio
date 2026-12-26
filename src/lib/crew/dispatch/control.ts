import { DAG, dstate, resetDispatch } from "./state";
import { loadScene } from "./scene";
import { jobMsg } from "./report";
import { runJob } from "./job";
import { pump } from "./pump";
import { api, type Character, type Episode, type Project } from "../../api";
import type { CrewCtx } from "../actions";
import { roleOf, skillLine, type SkillStage } from "../roles";
import { persist, sayCrew } from "../store";

export const jobDag = () => DAG.map((j) => `${j.crew}:${j.steps.join(",")}`);

/** 跑一集：建 run → 逐单派发 → 合成。返回整条链的成功与否 */
export async function runOne(ctx: CrewCtx): Promise<{ ok: boolean; text: string }> {
  const scene = await loadScene(ctx);
  if (!scene.project) return { ok: false, text: "还没选项目。左边挑一个项目再发这句。" };
  if (!scene.episode) return { ok: false, text: "还没选集。先在上面选一集。" };

  // 先建 run：暂停 / 停止 / 重启回填都靠它；工单图随 run 一起落库（spec §4.3）
  const run = await api
    .crewStart({
      projectId: ctx.projectId,
      episodeId: ctx.episodeId,
      steps: DAG.flatMap((j) => j.steps),
      confirmAt: [],
      jobDag: jobDag(),
    })
    .catch(() => null);
  const runId = String((run as Record<string, unknown> | null)?.run_id ?? "");

  const r = await pump(ctx, runId, 0, false);
  // editor：合成不走流水线，直接调既有命令
  // TODO(PRD 7.5 入口收敛·二期)：整集/整季自动派发收尾仍直接 composeRender，高风险，
  // 本轮保持原样；二期再评估是否改为「派人去合成页」或落成合成确认卡。
  if (r.ok && !dstate.pending) {
    const ep = scene.episode;
    try {
      await api.composeRender(ep.id);
      await jobMsg(ctx, DAG[DAG.length - 1], true, "成片已合成");
    } catch (e) {
      const raw = String((e as Error)?.message ?? e).slice(0, 120);
      await jobMsg(ctx, DAG[DAG.length - 1], false, raw);
      return { ok: false, text: `合成失败：${raw}` };
    }
  }
  // 停在确认卡上不算失败：整条链没错，只是等老板点确认
  return { ok: r.ok && !dstate.pending, text: r.text };
}

/**
 * 开工：run.auto 的 dispatchAuto 实现。
 * `scope === "season"` 时按集顺序整季跑，**同一派单范围内连续 2 集整条链失败就停**（spec §8.2），
 * 单集内部分步骤失败但链条走完的，不算失败。
 */
export async function dispatchAuto(ctx: CrewCtx, scope: "episode" | "season" = "episode"): Promise<string> {
  resetDispatch();
  if (scope === "episode") return (await runOne(ctx)).text;

  const scene = await loadScene(ctx);
  if (!scene.project) return "还没选项目。左边挑一个项目再发这句。";
  const list = scene.episodes;
  if (!list.length) return "这个项目还没有分集，先排一次分集。";

  let streak = 0;
  let failed: number[] = [];
  const notes: string[] = [];
  for (const ep of list) {
    if (dstate.stopFlag) break;
    const epCtx: CrewCtx = { ...ctx, episodeId: String(ep.id), episodeNo: Number(ep.index_no) || ctx.episodeNo };
    const r = await runOne(epCtx);
    notes.push(`第 ${ep.index_no} 集：${r.text}`);
    if (r.ok) {
      streak = 0;
      failed = [];
      continue;
    }
    streak += 1;
    failed.push(Number(ep.index_no));
    if (streak >= 2) {
      const msg = `连续 ${streak} 集整条链全挂（第 ${failed.slice(-2).join("、")} 集），先停下请示：请确认是模型、素材还是剧本的问题，处理完再说「继续」，我不再往下跑第 ${Number(ep.index_no) + 1} 集。`;
      const ask = sayCrew(msg, { status: "failed", refKind: "producer" });
      await persist(ask, ctx.projectId, ctx.episodeId).catch(() => undefined);
      return msg;
    }
  }
  return notes.slice(-3).join("；") || "整季都跑过了。";
}

/** 确认卡点「执行」后从停下的那张工单续跑（跳过它自己的确认） */
export async function resumeDispatch(): Promise<{ ok: boolean; text: string }> {
  const p = dstate.pending;
  if (!p) return { ok: false, text: "没有等确认的派单了。" };
  dstate.pending = null;
  // 确认已过：把「正等哪个确认」从 RunState 里清掉
  if (p.runId) void api.crewPlan(p.runId, null, "").catch(() => undefined);
  const scene = await loadScene(p.ctx);
  if (!scene.project) return { ok: false, text: "还没选项目。" };
  if (!scene.episode) return { ok: false, text: "还没选集。" };
  const ready = { ...scene, project: scene.project, episode: scene.episode };

  const job = DAG[p.from];
  const running = await jobMsg(p.ctx, job, true, "开工", "running");
  const r = await runJob(p.ctx, job, ready, undefined, p.runId);
  const msg = sayCrew(`@${roleOf(job.crew)?.name ?? job.crew} 用「${skillLine(job.skills)}」技能包｜${job.title}：${r.detail}`, {
    kind: "job",
    status: r.ok ? "done" : "failed",
    jobId: job.crew,
    parentId: running.id,
    refKind: job.crew,
  });
  await persist(msg, p.ctx.projectId, p.ctx.episodeId);
  if (!r.ok) return { ok: false, text: r.ask ?? r.detail };

  const rest = await pump(p.ctx, p.runId, p.from + 1, p.reviewed);
  return rest;
}

/** stop：立刻置位，节点边界就收 */
export const stopDispatch = () => {
  dstate.stopFlag = true;
  dstate.pending = null;
};
