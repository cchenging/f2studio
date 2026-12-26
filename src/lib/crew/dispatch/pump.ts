import { DAG, dstate } from "./state";
import { gate } from "./status";
import { loadScene } from "./scene";
import { jobMsg } from "./report";
import { runJob } from "./job";
import { api, type Character, type Episode, type Project } from "../../api";
import type { CrewCtx } from "../actions";
import { guardCost, mediaCost, shotCount, yuan } from "../cost";
import { roleOf, skillLine, type SkillStage } from "../roles";
import { persist, sayCrew } from "../store";

export async function pump(ctx: CrewCtx, runId: string, from: number, reviewedIn: boolean) {
  const scene = await loadScene(ctx);
  const { project, episodes, chars, episode } = scene;
  if (!project) return { ok: false, text: "还没选项目。左边挑一个项目再发这句。" };
  if (!episode) return { ok: false, text: "还没选集。先在上面选一集。" };
  const ready = { project, episodes, chars, episode };

  let reviewed = reviewedIn;

  for (let i = from; i < DAG.length; i++) {
    const job = DAG[i];
    if ((await gate()) === "stop") {
      await jobMsg(ctx, job, false, "已停止", "failed");
      return { ok: false, text: "已停止。" };
    }

    // 钱在最后一环：出图 / 生视频之前，审查必须跑过且通过
    if (job.costly && !reviewed) {
      await jobMsg(ctx, job, false, "连戏审查没通过，不派花钱的工单", "failed");
      return { ok: false, text: "连戏审查还没跑过，出图先不派。要我先跑一次审查吗？" };
    }

    // costly：停链等确认卡，确认前一行都不碰
    if (job.costly) {
      dstate.pending = { ctx, runId, from: i, reviewed };
      // 「正等哪个确认」也落 RunState（spec §4.3）：重启后能读回，且不会自动重放
      if (runId) void api.crewPlan(runId, null, `dispatch.resume:${job.crew}`).catch(() => undefined);
      // 花费记账：镜数与金额都现算；算不出来就明说「花费未知」，不写「按实际镜头数计」这种空话
      const n = await shotCount(ctx);
      const costEst = await mediaCost(ctx, n).catch(() => null);
      const scope = n > 0 ? `本集 ${n} 镜，出图 ${n} 张、生视频 ${n} 条` : "本集镜头数没读到";
      // 预算判定（B2-08）：只有「金额已知」才参与阻断；未知（无刊例）只计次，绝不拿未知当超支
      if (costEst != null && ctx.projectId) {
        const guard = await guardCost({ projectId: ctx.projectId, episodeId: ctx.episodeId, amount: costEst }).catch(
          () => null,
        );
        if (guard && !guard.allowed) {
          const stop = sayCrew(
            `这单估算 ¥${costEst.toFixed(2)}（估算值），但${guard.reason}。要先把本集预算上限调高再派工吗？`,
            { status: "done", kind: "reply" },
          );
          await persist(stop, ctx.projectId, ctx.episodeId);
          return { ok: false, text: "超单集预算上限，出图和生视频先不派。" };
        }
      }
      const who = roleOf(job.crew)?.name ?? job.crew;
      const ask = sayCrew(`要@${who}（技能包：${skillLine(job.skills)}）干「${job.title}」：${scope}，${yuan(costEst)}。确认开跑？`, {
        status: "awaiting",
        kind: "confirm",
        action: "dispatch.resume",
        risk: "costly",
        cost: costEst,
        refKind: job.crew,
      });
      await persist(ask, ctx.projectId, ctx.episodeId);
      return { ok: true, text: "出图和生视频要花钱，等你点确认。" };
    }

    const running = await jobMsg(ctx, job, true, "开工", "running");
    const r = await runJob(ctx, job, ready, undefined, runId);
    if (job.crew === "review" && r.ok) reviewed = true;

    const msg = sayCrew(`@${roleOf(job.crew)?.name ?? job.crew} 用「${skillLine(job.skills)}」技能包｜${job.title}：${r.detail}`, {
      kind: "job",
      status: r.ok ? "done" : "failed",
      jobId: job.crew,
      parentId: running.id,
      refKind: job.crew,
    });
    await persist(msg, ctx.projectId, ctx.episodeId);

    if (!r.ok) return { ok: false, text: r.ask ?? r.detail };
  }

  dstate.pending = null;
  return { ok: true, text: "这一集跑完了：设定、分集、造型、分镜、审查、出图、生视频、合成一条过。" };
}


/** 跑一集：建 run → 逐单派发 → 合成。返回整条链的成功与否 */
