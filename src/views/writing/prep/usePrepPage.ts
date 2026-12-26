/**
 * 立项与设定页 · 装配层：把 store 上下文与四层 hook 接到一起，页面只做渲染。
 */
import { useApp } from "../../../store";
import type { Step } from "../../../lib/writing/shared";
import { usePrepActions } from "./usePrepActions";
import { usePrepData } from "./usePrepData";
import { usePrepDerived } from "./usePrepDerived";
import { usePrepState } from "./usePrepState";

export function usePrepPage({
  initialStep,
  onGotoScript,
}: {
  initialStep: Step | null;
  onGotoScript: () => void;
}) {
  const { project, episodes, reloadEpisodes, reloadProjects } = useApp();

  const state = usePrepState({ initialStep });
  usePrepData({ project, state });
  const derived = usePrepDerived({ project, episodes, state });
  const actions = usePrepActions({ project, episodes, state, derived, reloadEpisodes, reloadProjects });

  return { project, episodes, state, derived, actions, onGotoScript };
}

export type PrepPage = ReturnType<typeof usePrepPage>;