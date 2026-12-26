import type { Job } from "./types";
import { dstate } from "./state";
import { gate } from "./status";
import { digest, gateAsk } from "./report";
import { api, type Character, type Episode, type Project } from "../../api";
import { runCostume, runDressGate, runEpisode, runPlan, runRefimg, runReview, runSetting, type PipelineOpts, type StepKey, type StepResult } from "../../pipeline";
import type { CrewCtx } from "../actions";

export async function runJob(
  ctx: CrewCtx,
  job: Job,
  scene: { project: Project; episodes: Episode[]; chars: Character[]; episode: Episode },
  providerId: string | undefined,
  runId: string,
): Promise<{ ok: boolean; detail: string; ask?: string }> {
  const { project, episodes, chars, episode } = scene;
  const opts: PipelineOpts = {
    project,
    providerId,
    steps: job.steps,
    // 逐节点汇报给 Rust 状态机：群聊与 JobStrip 能看到「第 3 集出图完成」这种粒度
    onStepDone: (r: StepResult) => {
      if (!runId) return;
      void api
        .crewReport({ runId, step: `${String(r.step)}`, ok: r.ok, detail: r.detail })
        .catch(() => undefined);
    },
    shouldStop: () => dstate.stopFlag,
  };

  const out: StepResult[] = [];

  for (const s of job.steps) {
    if ((await gate()) === "stop") return { ok: false, detail: "已停止" };
    if (s === "setting") out.push(await runSetting(opts));
    else if (s === "plan") out.push(await runPlan({ ...opts, episodes }));
    else if (s === "costume")
      out.push(await runCostume({ ...opts, episodes, allCharacters: chars }));
    else if (s === "refimg") out.push(...(await runRefimg(opts)));
    else if (s === "dress") out.push(await runDressGate({ ...opts, episode }));
    else if (s === "review") out.push(await runReview({ ...opts, episodes }));
    else if (s === "shots") out.push(...(await runEpisode({ ...opts, episode, phase: "shots" })));
    else if (s === "outline" || s === "script")
      out.push(...(await runEpisode({ ...opts, steps: [s], episode, phase: "script" })));
    else out.push(...(await runEpisode({ ...opts, episode, phase: "media" })));

    const last = out[out.length - 1];
    const ask = last ? gateAsk(last) : null;
    if (ask) return { ok: false, detail: ask, ask };
    // 续跑语义：造型与审查失败不掐后面的第一步，其余失败即停
    const stopHere = out.some((r) => !r.ok) && s !== "costume" && s !== "review" && s !== "refimg";
    if (stopHere) break;
  }

  return { ok: out.every((r) => r.ok), detail: digest(job, out) };
}

/** 从第 from 张工单开始跑 */
