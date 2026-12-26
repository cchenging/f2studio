import type { CrewState, Msg } from "./types";

export let state: CrewState = {
  msgs: [],
  loading: false,
  hasMore: true,
  busyId: null,
  tasks: [],
  run: null,
};

const subs = new Set<() => void>();

const emit = () => {
  for (const fn of subs) fn();
};

export const subscribe = (fn: () => void) => {
  subs.add(fn);
  return () => subs.delete(fn);
};

export const getState = () => state;

export function set(patch: Partial<CrewState>) {
  state = { ...state, ...patch };
  emit();
}

/** 按 id 覆盖（乐观行换真 id 或状态推进），找不到就追加 */
export function putMsg(m: Msg) {
  const i = state.msgs.findIndex((x) => x.id === m.id);
  if (i < 0) {
    set({ msgs: [...state.msgs, m].sort((a, b) => a.createdAt.localeCompare(b.createdAt)) });
    return;
  }
  const next = state.msgs.slice();
  next[i] = { ...next[i], ...m };
  set({ msgs: next });
}

export function patchMsg(id: string, patch: Partial<Msg>) {
  const i = state.msgs.findIndex((x) => x.id === id);
  if (i < 0) return;
  const next = state.msgs.slice();
  next[i] = { ...next[i], ...patch };
  set({ msgs: next });
}

/** 用真 id 替换临时行（乐观更新的收口处） */
export function replaceId(tmpId: string, real: Msg) {
  const i = state.msgs.findIndex((x) => x.id === tmpId);
  if (i < 0) return putMsg(real);
  const next = state.msgs.slice();
  next[i] = { ...real, text: real.text || next[i].text };
  set({ msgs: next });
}

export const tmpId = () => `tmp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
