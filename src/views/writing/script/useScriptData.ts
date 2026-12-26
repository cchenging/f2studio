/**
 * 剧本正文页 · 数据层：只读拉取（文字模型列表、本集脏标记报告、AI 变更台账、历史版本列表）。
 * 不写业务判断，不持有业务状态。
 */
import { useEffect } from "react";
import { api, type Episode } from "../../../lib/api";
import { HIST_PAGE } from "../../../lib/writing/shared";
import type { ScriptState } from "./useScriptState";

export function useScriptData({ episode, state }: { episode: Episode | null; state: ScriptState }) {
  const {
    setProviders,
    setProviderId,
    setOutline,
    setScript,
    setDirty,
    setSavedAt,
    setHealth,
    setChanges,
    setHistItems,
    setHistTotal,
    setHistLoading,
    setHistOpen,
    setErr,
    histItems,
    savedAt,
  } = state;

  useEffect(() => {
    // 卸载后回来的慢响应不再写状态，避免切页时被旧页面数据覆盖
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

  /** 读本集 AI 变更台账（接受 / 回滚的入口数据） */
  async function loadChanges() {
    if (!episode) {
      setChanges([]);
      return;
    }
    try {
      setChanges(await api.wcList({ resourceId: episode.id, resourceType: "episode", status: "active" }));
    } catch {
      setChanges([]);
    }
  }

  useEffect(() => {
    setOutline(String(episode?.outline ?? ""));
    setScript(String(episode?.script ?? ""));
    setDirty(false);
    setSavedAt("");
    void loadChanges();
    // 依赖内容值而非对象引用：reloadEpisodes 换入新对象且内容变化时重跑；
    // 内容未变（仅对象被替换）时不跑，避免覆盖用户在 textarea 里手改未保存的内容。
  }, [episode?.id, episode?.outline, episode?.script]);

  /** T4-1 脏标记：只取当前集的大纲 / 正文版本关系；保存落库后（savedAt 变）重算 */
  useEffect(() => {
    if (!episode?.id) {
      setHealth(null);
      return;
    }
    let alive = true;
    void api
      .episodeStalenessReport(String(episode.id))
      .then((r) => {
        if (alive) setHealth(r);
      })
      .catch(() => {
        if (alive) setHealth(null);
      });
    return () => {
      alive = false;
    };
  }, [episode?.id, savedAt]);

  /** 读版本列表：more=true 时按已有条数续一页，否则从头取 */
  async function loadHistory(opts?: { more?: boolean }) {
    if (!episode) {
      setHistItems([]);
      setHistTotal(0);
      return;
    }
    setHistLoading(true);
    try {
      const offset = opts?.more ? histItems.length : 0;
      const r = await api.scriptVersionList(episode.id, { limit: HIST_PAGE, offset });
      setHistTotal(Number(r.total ?? 0));
      setHistItems((cur) => (opts?.more ? [...cur, ...(r.items ?? [])] : (r.items ?? [])));
    } catch (e) {
      setErr(`读取历史版本失败：${String(e)}`);
    } finally {
      setHistLoading(false);
    }
  }

  /** 打开抽屉即重拉一次，避免展示上一次留下的旧列表 */
  function openHistory() {
    setHistOpen(true);
    void loadHistory();
  }

  return { loadChanges, loadHistory, openHistory };
}

export type ScriptData = ReturnType<typeof useScriptData>;