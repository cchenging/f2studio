import type { Episode, Project } from "../api";
import type { EpisodePhase } from "./episodeStage";
import type { PipelineOpts, StepKey, StepResult } from "./shared";

/** 单集执行的入参：在流水线通用入参上补本集与阶段过滤 */
export type EpisodeRunOpts = PipelineOpts & { episode: Episode; phase?: EpisodePhase };

/** 单集各阶段共享的运行上下文（显式 props 进、结果写回 state） */
export interface EpisodeRunCtx {
  opts: EpisodeRunOpts;
  project: Project;
  episode: Episode;
  providerId: PipelineOpts["providerId"];
  steps: StepKey[];
  epNo: number;
  results: StepResult[];
  /** 本集要跑哪些大类（按 phase 派生，阶段内保留原判断形状） */
  want: { script: boolean; shots: boolean; media: boolean };
  /** 大纲/正文的最新文本：阶段内改完写回，后续阶段读这里 */
  state: { outline: string; script: string };
  push: (step: StepKey, ok: boolean, detail: string) => void;
  halt: () => boolean;
  locked: boolean;
  progress: (msg: string) => void;
}
