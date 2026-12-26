/**
 * 剧本正文页 · 装配层：把 store、四层 hook 串起来，页面组件只消费装配结果。
 */
import { useApp } from "../../../store";
import { useScriptActions } from "./useScriptActions";
import { useScriptData } from "./useScriptData";
import { useScriptDerived } from "./useScriptDerived";
import { useScriptState } from "./useScriptState";

export function useScriptPage({ onLockChange }: { onLockChange?: (locked: boolean) => void } = {}) {
  const { project, episode, episodes, setEpisodeId, reloadEpisodes, reloadProjects } = useApp();
  const state = useScriptState();

  const data = useScriptData({ episode: episode ?? null, state });
  const derived = useScriptDerived({
    project: project ?? null,
    episode: episode ?? null,
    episodes: episodes ?? [],
    providers: state.providers,
    health: state.health,
    script: state.script,
    outline: state.outline,
    state,
  });
  const actions = useScriptActions({
    project: project ?? null,
    episode: episode ?? null,
    episodes: episodes ?? [],
    state,
    derived,
    data,
    reloadEpisodes,
    reloadProjects,
    onLockChange,
  });

  return {
    project: project ?? null,
    episode: episode ?? null,
    episodes: episodes ?? [],
    setEpisodeId,
    reloadEpisodes,
    state,
    data,
    derived,
    actions,
  };
}

export type ScriptPage = ReturnType<typeof useScriptPage>;