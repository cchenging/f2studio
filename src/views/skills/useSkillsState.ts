/**
 * 技能包页 · 状态层：列表 / 选中阶段 / 预览 / 复制回执 / 当前阶段推导。
 */
import { useMemo, useState } from "react";
import type { SkillList, SkillPreview } from "../../lib/api";
import { useApp } from "../../store";
import { FLOW, deriveStage } from "./shared";

export function useSkillsState() {
  const [list, setList] = useState<SkillList | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  const [stage, setStage] = useState("");
  const [preview, setPreview] = useState<SkillPreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [pathCopied, setPathCopied] = useState(false);

  // 当前阶段从真实项目字段推导（不新增后端字段，推导依据写在页面上）
  const { project, episodes, episode } = useApp();
  const derived = useMemo(() => deriveStage(project, episodes, episode), [project, episodes, episode]);

  const loadedCount = useMemo(() => list?.items.filter((i) => i.loaded).length ?? 0, [list]);
  const active = useMemo(() => list?.items.find((i) => i.stage === stage), [list, stage]);
  const flowIndex = FLOW.indexOf(derived.stage) + 1;

  return {
    list,
    setList,
    loading,
    setLoading,
    err,
    setErr,
    stage,
    setStage,
    preview,
    setPreview,
    previewLoading,
    setPreviewLoading,
    copied,
    setCopied,
    pathCopied,
    setPathCopied,
    derived,
    loadedCount,
    active,
    flowIndex,
  };
}

export type SkillsState = ReturnType<typeof useSkillsState>;