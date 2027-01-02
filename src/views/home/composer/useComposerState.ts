/**
 * 首页输入条 · 状态层：本地表单态与派生（提示语、骨架、重名集合）。
 * draft / advOpen 由 HomeView 持有，这里只接引用，不改归属。
 */
import { useMemo, useRef, useState } from "react";
import { useApp } from "../../../store";
import type { Genre } from "../mockHome";
import { MODES } from "./shared";

export function useComposerState({
  draft,
  setDraft,
  advOpen,
  setAdvOpen,
}: {
  draft: string;
  setDraft: (v: string) => void;
  advOpen: boolean;
  setAdvOpen: (v: boolean) => void;
}) {
  const { setProjectId, reloadProjects, reloadEpisodes, projects } = useApp();
  const [genre, setGenre] = useState<Genre | "">("");
  const [epCount, setEpCount] = useState<number>(1);
  const [busy, setBusy] = useState(false);
  /** 灵感生成中：按钮 loading + 防重复点击（ref 同步拦同一帧双击） */
  const [inspiring, setInspiring] = useState(false);
  const inspiringRef = useRef(false);
  const [advName, setAdvName] = useState("");
  /** 模式胶囊：只影响提示语与默认集数 */
  const [mode, setMode] = useState<string>("drama");
  const taRef = useRef<HTMLTextAreaElement | null>(null);

  const existingTitles = useMemo(() => new Set(projects.map((p) => String(p.title ?? "").trim())), [projects]);

  /** 当前模式的提示语：找不到模式时回落通用文案 */
  const placeholder =
    MODES.find((m) => m.key === mode)?.placeholder ??
    "一句话说清你的故事：谁、遇上什么、最后翻了什么盘（也可以把小说 TXT 拖进来）";

  return {
    // 外部持有
    draft,
    setDraft,
    advOpen,
    setAdvOpen,
    // 数据仓
    setProjectId,
    reloadProjects,
    reloadEpisodes,
    // 本地态
    genre,
    setGenre,
    epCount,
    setEpCount,
    busy,
    setBusy,
    inspiring,
    setInspiring,
    inspiringRef,
    advName,
    setAdvName,
    mode,
    setMode,
    taRef,
    existingTitles,
    placeholder,
  };
}

export type ComposerState = ReturnType<typeof useComposerState>;