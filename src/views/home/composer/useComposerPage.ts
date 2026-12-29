/**
 * 首页输入条 · 装配层：state + actions 合成一份视图模型。
 */
import { useComposerState } from "./useComposerState";
import { useComposerActions } from "./useComposerActions";

export function useComposerPage(props: {
  draft: string;
  setDraft: (v: string) => void;
  advOpen: boolean;
  setAdvOpen: (v: boolean) => void;
  onCreated?: (pid: string, ws: import("../../../store").WorkspaceKey, focus: import("../../../lib/flow/tabStates").FlowTabKey | null) => void;
}) {
  const state = useComposerState(props);
  const actions = useComposerActions(state, props.onCreated);
  return { state, actions, aspectShort: state.advAspect.replace(/\s*(竖版|横版|方形)$/, "") };
}

export type ComposerPage = ReturnType<typeof useComposerPage>;