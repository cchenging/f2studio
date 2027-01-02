/**
 * 技能中心 · 状态层：清单 / 元数据 / 筛选（含分类名称搜索）/ 弹层。
 * 只维护元数据，不加载也不保存任何技能正文。
 */
import { useMemo, useState } from "react";
import type { SkillList } from "../../lib/api";
import {
  builtinMeta,
  loadMeta,
  loadUserSkills,
  PROMPT_CATEGORIES,
  ROLE_OPTIONS,
  userSkillToMeta,
  type BackendUserSkill,
  type PromptCategory,
  type SkillMeta,
  type SkillSource,
} from "../../lib/skills/skillCenter";

export type SkillsModal = "detail" | "edit" | "install" | null;

export interface SkillFilters {
  q: string;
  source: "all" | SkillSource;
  role: string;
  promptCategory: "all" | PromptCategory;
  status: "all" | "enabled" | "disabled";
}

export const INITIAL_FILTERS: SkillFilters = {
  q: "",
  source: "all",
  role: "all",
  promptCategory: "all",
  status: "all",
};

const roleLabel = (k: string) => ROLE_OPTIONS.find((r) => r.key === k)?.label ?? k;
const promptLabel = (k: string) => PROMPT_CATEGORIES.find((c) => c.key === k)?.label ?? k;

export function useSkillsState() {
  const [list, setList] = useState<SkillList | null>(null);
  const [userSkills, setUserSkills] = useState<BackendUserSkill[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  const [metaVer, setMetaVer] = useState(0);
  const [filters, setFilters] = useState<SkillFilters>(INITIAL_FILTERS);
  const [modal, setModal] = useState<SkillsModal>(null);
  const [activeId, setActiveId] = useState("");

  const skills = useMemo<SkillMeta[]>(() => {
    void metaVer;
    const ov = loadMeta();
    const builtins = (list?.items ?? []).map((it) => builtinMeta(it.stage, it.file, it.title, it.loaded, ov));
    const users = userSkills.length ? userSkills.map(userSkillToMeta) : loadUserSkills(ov);
    return [...builtins, ...users];
  }, [list, metaVer, userSkills]);

  const filtered = useMemo(() => {
    const q = filters.q.trim().toLowerCase();
    return skills.filter((s) => {
      if (filters.source !== "all" && s.source !== filters.source) return false;
      if (filters.role !== "all" && !s.roles.includes(filters.role)) return false;
      if (filters.promptCategory !== "all" && s.promptCategory !== filters.promptCategory) return false;
      if (filters.status === "enabled" && !s.enabled) return false;
      if (filters.status === "disabled" && s.enabled) return false;
      if (!q) return true;
      const haystack = [
        s.name, s.intro, s.author, s.origin, s.file ?? "", s.stage ?? "",
        s.source === "builtin" ? "内置" : "用户",
        ...s.roles.map(roleLabel),
        promptLabel(s.promptCategory),
      ].join(" ").toLowerCase();
      return haystack.includes(q);
    });
  }, [skills, filters]);

  const active = useMemo(() => skills.find((s) => s.id === activeId) ?? null, [skills, activeId]);

  return {
    list, setList, userSkills, setUserSkills, loading, setLoading, err, setErr,
    metaVer, bumpMeta: () => setMetaVer((v) => v + 1),
    filters, setFilters,
    modal, setModal, activeId, setActiveId, active,
    skills, filtered,
  };
}

export type SkillsState = ReturnType<typeof useSkillsState>;
