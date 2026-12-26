/**
 * 剧本正文页 · 编辑器区 props 契约（原 ScriptEditorPanel 的入参，拆组件后共用一份）。
 */
import type { Episode, WorkingChange } from "../../../../../lib/api";
import type { parseScenes } from "../../../../../lib/writing/shared";
import type { ScriptBusy } from "../../useScriptState";

export type RevisePreset = { key: string; label: string; title: string; extra: string };

export type ScriptEditorProps = {
  episode: Episode | null;
  epText: string;
  script: string;
  setScript: (v: string) => void;
  outline: string;
  setOutline: (v: string) => void;
  dirty: boolean;
  setDirty: (v: boolean) => void;
  savedAt: string;
  locked: boolean;
  lockable: boolean;
  busy: ScriptBusy;
  scriptBlocked: string | null;
  scriptView: "scene" | "raw";
  setScriptView: (v: "scene" | "raw") => void;
  scriptScenes: ReturnType<typeof parseScenes>;
  staleState: "fresh" | "stale" | "unknown";
  staleText: string;
  staleDetail: string;
  changes: WorkingChange[];
  outlineOpen: boolean;
  setOutlineOpen: (v: boolean) => void;
  totalEps: number;
  withScript: number;
  lockedEps: number;
  histTotal: number;
  pipeRunning: boolean;
  onGotoPrep: () => void;
  onGenerateScript: () => void;
  onRevise: (preset: RevisePreset) => void;
  onSetLock: (next: boolean) => void;
  onSave: () => void;
  onOpenEpMgr: () => void;
  onOpenPipe: () => void;
  onOpenHistory: () => void;
  onAcceptChange: (c: WorkingChange) => void;
  onRollbackChange: (c: WorkingChange) => void;
};