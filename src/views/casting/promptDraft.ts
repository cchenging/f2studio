/**
 * 角色提示词「生成 → 保存 → 重开读回」状态机（纯函数，便于单测）。
 *
 * anchor＝编辑器当前值，savedAnchor＝已落库基准值；
 * 生成提示词只改 anchor（保持 dirty），保存成功后才把两者同步为落库值。
 */
export interface PromptDraftState {
  anchor: string;
  savedAnchor: string;
}

export function loadedPrompt(saved: string): PromptDraftState {
  return { anchor: saved, savedAnchor: saved };
}

export function generatePrompt(state: PromptDraftState, generated: string): PromptDraftState {
  return { ...state, anchor: generated };
}

export function editPrompt(state: PromptDraftState, text: string): PromptDraftState {
  return { ...state, anchor: text };
}

export function savedPrompt(state: PromptDraftState, value: string): PromptDraftState {
  return { anchor: value, savedAnchor: value };
}

export function promptDirtyOf(state: PromptDraftState): boolean {
  return state.anchor !== state.savedAnchor;
}

export function canSavePrompt(state: PromptDraftState, busy = false): boolean {
  return !busy && promptDirtyOf(state) && state.anchor.trim().length > 0;
}
