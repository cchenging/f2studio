/**
 * 技能包页 · 装配层：state + data + actions。
 */
import { useSkillsState } from "./useSkillsState";
import { useSkillsData } from "./useSkillsData";
import { useSkillsActions } from "./useSkillsActions";

export function useSkillsPage() {
  const state = useSkillsState();
  const data = useSkillsData(state);
  const actions = useSkillsActions(state);
  return { state, data, actions };
}

export type SkillsPage = ReturnType<typeof useSkillsPage>;