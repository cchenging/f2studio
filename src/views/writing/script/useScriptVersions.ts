import { api, type ScriptVersion } from "../../../lib/api";
import { fmtVersionTime } from "../../../lib/writing/shared";
import type { ScriptActionBase } from "./scriptActionBase";

/** 版本快照与恢复：手动保存 / 定稿 / AI 覆盖都落一条历史版本，恢复前先备份 */
export function useScriptVersions(base: ScriptActionBase) {
  const { episode, reloadEpisodes, state } = base;
  const {
    outline,
    script,
    histOpen,
    setErr,
    setInfo,
    setHistCreating,
    setHistBusyId,
    setOutline,
    setScript,
    setDirty,
    setSavedAt,
  } = state;
  const { epNo, epText, locked } = base.derived;
  const { loadHistory } = base.data;

  /** 落一条版本快照：手动保存 / 定稿 / AI 覆盖正文 都走这里（不做逐键 autosave，否则一个字符一条）。 */
  async function snapshot(
    source: "manual_save" | "lock" | "ai_generate",
    note: string,
    body?: { outline?: string; script?: string },
  ) {
    if (!episode) return;
    const nextOutline = body?.outline ?? outline;
    const nextScript = body?.script ?? script;
    if (!nextOutline.trim() && !nextScript.trim()) return;
    try {
      await api.scriptVersionSave({
        projectId: String(episode.project_id),
        episodeId: String(episode.id),
        outline: nextOutline,
        script: nextScript,
        kind: "history",
        source,
        title: String(episode.title ?? ""),
        note,
        episodeNo: epNo,
      });
      if (histOpen) await loadHistory();
    } catch (e) {
      // 版本台账失败不影响正文本身，但不能静默
      console.warn("[writing] 版本快照失败", String(episode?.id ?? ""), source, e);
    }
  }

  /** 抽屉里的「把当前内容存为版本」：不落库、只留一个可回退的打点 */
  async function createSnapshot() {
    if (!episode) return;
    if (!outline.trim() && !script.trim()) {
      setErr("本集大纲与正文都是空的，没有可保存的版本内容");
      return;
    }
    setHistCreating(true);
    setErr("");
    try {
      await api.scriptVersionSave({
        projectId: String(episode.project_id),
        episodeId: String(episode.id),
        outline,
        script,
        kind: "history",
        source: "manual_save",
        title: String(episode.title ?? ""),
        note: "手动留点",
        episodeNo: epNo,
      });
      await loadHistory();
      setInfo("已把当前内容存为一个版本");
    } catch (e) {
      setErr(`保存版本失败：${String(e)}`);
    } finally {
      setHistCreating(false);
    }
  }

  /** 恢复版本：后端先把当前正文备份成 restore_backup 再写回剧集，两个方向都可逆 */
  async function restoreVersion(v: ScriptVersion) {
    if (!episode) return;
    if (locked) {
      setErr(`${epText} 已定稿：恢复历史版本会改正文，请先解锁`);
      return;
    }
    setHistBusyId(String(v.id));
    setErr("");
    setInfo("");
    try {
      const r = await api.scriptVersionRestore(String(v.id));
      setOutline(String(r.episode?.outline ?? ""));
      setScript(String(r.episode?.script ?? ""));
      setDirty(false);
      setSavedAt(new Date().toLocaleTimeString("zh-CN", { hour12: false }));
      await reloadEpisodes(String(episode.project_id));
      await loadHistory();
      setInfo(
        `已恢复到 ${fmtVersionTime(String(v.created_at))} 的版本` +
          (r.backup_id ? "（恢复前的正文已自动备份，可在列表里找回）" : ""),
      );
    } catch (e) {
      setErr(`恢复失败：${String(e)}`);
    } finally {
      setHistBusyId("");
    }
  }

  async function deleteVersion(v: ScriptVersion) {
    setHistBusyId(String(v.id));
    setErr("");
    try {
      await api.scriptVersionDelete(String(v.id));
      await loadHistory();
      setInfo("已删除该版本记录（剧集正文不受影响）");
    } catch (e) {
      setErr(`删除失败：${String(e)}`);
    } finally {
      setHistBusyId("");
    }
  }

  return { snapshot, createSnapshot, restoreVersion, deleteVersion };
}

export type ScriptVersions = ReturnType<typeof useScriptVersions>;
