import type { Job } from "./types";
import { runCostume, runDressGate, runEpisode, runPlan, runRefimg, runReview, runSetting, type PipelineOpts, type StepKey, type StepResult } from "../../pipeline";
import type { CrewCtx } from "../actions";
import { roleOf, skillLine, type SkillStage } from "../roles";
import { persist, sayCrew } from "../store";

export async function jobMsg(
  ctx: CrewCtx,
  job: Job,
  ok: boolean,
  detail: string,
  status: "running" | "done" | "failed" = ok ? "done" : "failed",
) {
  // 工单消息写清「谁、用哪个技能包、干什么」：@编剧 用「设定 / 分集规划」技能包
  const who = roleOf(job.crew)?.name ?? job.crew;
  const msg = sayCrew(`@${who} 用「${skillLine(job.skills)}」技能包｜${job.title}：${detail}`, {
    kind: "job",
    status,
    jobId: job.crew,
    // 岗位标识：气泡与 JobStrip 都靠 refKind 认人
    refKind: job.crew,
  });
  await persist(msg, ctx.projectId, ctx.episodeId);
  return msg;
}

/** 把一串 StepResult 压成一句人话 */
export function digest(job: Job, rs: StepResult[]): string {
  if (!rs.length) return "没有可跑的步骤";
  const bad = rs.filter((r) => !r.ok);
  if (!bad.length) return `${rs.length} 步全过`;
  const first = bad[0];
  return `${job.crew} 卡在「${first.label}」：${first.detail.slice(0, 90)}`;
}

/** 门禁失败时说清楚还差谁 */
export function gateAsk(r: StepResult): string | null {
  if (r.step !== "dress" || r.ok) return null;
  const names = (r.gate?.pending ?? []).map((p) => p.name).filter(Boolean);
  if (!names.length) return `定妆门控没过：${r.detail.slice(0, 90)}`;
  return `这几个角色还没采用参考图：${names.join("、")}。先去设参考图，再让我继续。`;
}

/** 跑一张工单：返回 ok + 一句话明细 */
