import { ACTIONS, stationOf, type ActionArgs, type CrewAction, type CrewCtx, type NeedKey } from "../actions";

export interface RunnerDeps {
  /** 取当前现场（每次现取，避免闭包拿到旧的 episodeId） */
  ctx: () => CrewCtx | null;
  projectId: string;
  episodeId: string;
}
