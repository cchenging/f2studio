/**
 * 首页输入条 · 状态层：本地表单态与派生（提示语、骨架、重名集合）。
 * draft / advOpen 由 HomeView 持有，这里只接引用，不改归属。
 */
import { useMemo, useRef, useState } from "react";
import { useApp } from "../../../store";
import { ASPECTS, type Genre, type Idea } from "../mockHome";
import { MODES, PICK_HEROES, PICK_HOOKS, buildIdeas } from "./shared";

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
  const [idea, setIdea] = useState<Idea | null>(null);
  const [busy, setBusy] = useState(false);
  const [advName, setAdvName] = useState("");
  const [advAspect, setAdvAspect] = useState<string>(ASPECTS[0]);
  /** 模式胶囊：只影响提示语与默认集数 */
  const [mode, setMode] = useState<string>("drama");
  /** 点菜器 */
  const [pickOpen, setPickOpen] = useState(false);
  const [pickHero, setPickHero] = useState(PICK_HEROES[0]);
  const [pickHook, setPickHook] = useState(PICK_HOOKS[0]);
  const pickIdeas = useMemo(() => buildIdeas(genre, pickHero, pickHook), [genre, pickHero, pickHook]);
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
    idea,
    setIdea,
    busy,
    setBusy,
    advName,
    setAdvName,
    advAspect,
    setAdvAspect,
    mode,
    setMode,
    pickOpen,
    setPickOpen,
    pickHero,
    setPickHero,
    pickHook,
    setPickHook,
    pickIdeas,
    taRef,
    existingTitles,
    placeholder,
  };
}

export type ComposerState = ReturnType<typeof useComposerState>;