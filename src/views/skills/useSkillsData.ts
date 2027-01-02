/**
 * 技能中心 · 数据层：只加载内置技能包清单与用户技能元数据清单。
 * 按「不展示技能实际内容」口径，不再请求 skill_preview 全文。
 */
import { useCallback, useEffect } from "react";
import { api } from "../../lib/api";
import type { SkillsState } from "./useSkillsState";

export function useSkillsData(state: SkillsState) {
  const { setList, setUserSkills, setLoading, setErr } = state;

  const loadList = useCallback(async () => {
    setLoading(true);
    setErr("");
    try {
      const [res, users] = await Promise.all([
        api.skillList(),
        api.skillUserList().catch(() => null),
      ]);
      setList(res);
      if (users) setUserSkills(users.items);
    } catch (e) {
      setErr(String((e as Error)?.message ?? e));
      setList(null);
    } finally {
      setLoading(false);
    }
  }, [setErr, setList, setLoading, setUserSkills]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  return { loadList };
}
