import { runCostume, runDressGate, runEpisode, runPlan, runRefimg, runReview, runSetting, type PipelineOpts, type StepKey, type StepResult } from "../../pipeline";
import type { CrewCtx } from "../actions";
import { roleOf, skillLine, type SkillStage } from "../roles";

export interface Job {
  /** 岗位 id，与 @岗位 同一套名字（producer / writer / art / storyboard / review / av / editor） */
  crew: string;
  title: string;
  steps: StepKey[];
  /** 这张工单搭档哪些技能包（stage 名，与后端 skills.rs 的 STAGES 一致；空 = 只用通用铁律） */
  skills: SkillStage[];
  /** 花钱的工单：派发前必须过确认卡 */
  costly?: boolean;
}

/** 工单 DAG：writer → art → storyboard → review → av → editor */

export interface Pending {
  ctx: CrewCtx;
  runId: string;
  from: number;
  /** 已过的门槛：review 通过才允许 images/videos */
  reviewed: boolean;
}
