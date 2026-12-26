import type { Episode, Project } from "../../../lib/api";
import type { ScriptData } from "./useScriptData";
import type { ScriptDerived } from "./useScriptDerived";
import type { ScriptState } from "./useScriptState";

/** 剧本页动作层的共享基座：状态、派生值、数据加载与父级回调（显式进、不隐式取） */
export interface ScriptActionBase {
  project: Project | null;
  episode: Episode | null;
  episodes: Episode[];
  state: ScriptState;
  derived: ScriptDerived;
  data: ScriptData;
  reloadEpisodes: (projectId: string) => Promise<void> | void;
  reloadProjects: () => Promise<void> | void;
  onLockChange?: (locked: boolean) => void;
}
