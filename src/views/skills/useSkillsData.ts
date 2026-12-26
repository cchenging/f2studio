/**
 * 技能包页 · 数据层：读技能包清单、按选中阶段拉预览正文。
 */
import { useCallback, useEffect } from "react";
import { api } from "../../lib/api";
import type { SkillsState } from "./useSkillsState";

export function useSkillsData(state: SkillsState) {
  const {
    setList,
    setLoading,
    setErr,
    stage,
    setStage,
    setPreview,
    setPreviewLoading,
  } = state;

  const loadList = useCallback(async () => {
    setLoading(true);
    setErr("");
    try {
      const res = await api.skillList();
      setList(res);
      setStage((cur) => cur || (res.items.find((i) => i.loaded)?.stage ?? res.items[0]?.stage ?? ""));
    } catch (e) {
      setErr(String((e as Error)?.message ?? e));
      setList(null);
    } finally {
      setLoading(false);
    }
  }, [setErr, setList, setLoading, setStage]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  useEffect(() => {
    if (!stage) {
      setPreview(null);
      return;
    }
    let alive = true;
    setPreviewLoading(true);
    api
      .skillPreview(stage)
      .then((p) => {
        if (alive) setPreview(p);
      })
      .catch((e) => {
        if (alive) setPreview({ stage, chars: 0, text: `读取失败：${String((e as Error)?.message ?? e)}` });
      })
      .finally(() => {
        if (alive) setPreviewLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [stage, setPreview, setPreviewLoading]);

  return { loadList };
}