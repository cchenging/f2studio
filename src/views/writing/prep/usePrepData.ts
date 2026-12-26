/**
 * 立项与设定页 · 数据层：通道列表拉取、项目字段回灌、选题候选同步。
 *
 * 注意：项目字段回灌的依赖刻意收敛到 `project?.id`（与原组件一致），
 * 只有切项目时才重置草稿，避免 project 对象刷新覆盖用户正在编辑的内容。
 */
import { useEffect } from "react";
import { api, type Project } from "../../../lib/api";
import { parseProjectConfig, readOptions } from "../../../lib/writing/shared";
import type { PrepState } from "./usePrepState";

export function usePrepData({ project, state }: { project: Project | null; state: PrepState }) {
  const {
    setProviders,
    setProviderId,
    setBrief,
    setGenre,
    setPlatform,
    setStylePrompt,
    setTopicDraft,
    setSellingDraft,
    setPlanDraft,
    setErr,
    setInfo,
    setCfg,
    setNameDraft,
    setTopicOptions,
    setTopicPick,
  } = state;

  useEffect(() => {
    // 卸载后回来的慢响应不再写状态：切页时旧页面的请求会把新页面的数据冲掉
    let alive = true;
    void (async () => {
      try {
        const rows = await api.providers();
        const text = rows.filter((r) => r.kind === "text" && Number(r.enabled) !== 0);
        text.sort((a, b) => Number(a.priority) - Number(b.priority));
        if (!alive) return;
        setProviders(text);
        setProviderId((cur) => cur || (text[0]?.id ?? ""));
      } catch {
        if (alive) setProviders([]);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    setBrief(String(project?.logline ?? ""));
    setGenre(String(project?.genre ?? ""));
    setPlatform(String(project?.platform ?? ""));
    setStylePrompt(String(project?.style_prompt ?? ""));
    setTopicDraft(String(project?.topic ?? ""));
    setSellingDraft(String((project as (Partial<Project> & { selling_points?: string }) | null)?.selling_points ?? ""));
    setPlanDraft("");
    setErr("");
    setInfo("");
    setCfg(parseProjectConfig(project?.config_json));
    setNameDraft(String(project?.title ?? ""));
  }, [project?.id]);

  useEffect(() => {
    setTopicOptions(readOptions(project));
    setTopicPick(Number(project?.topic_pick ?? 0) || 0);
  }, [project]);
}