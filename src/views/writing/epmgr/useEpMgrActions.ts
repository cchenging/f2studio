/**
 * 剧集管理抽屉 · 动作层：新增 / 删除 / 打开本集 / 跳去资产页。
 */
import { api, type Episode } from "../../../lib/api";
import { confirmAction } from "../../../components/ui";
import { EP_MGR_ASSET, type EpMgrTab } from "../../../lib/writing/shared";
import type { EpMgrState } from "./useEpMgrState";

export function useEpMgrActions({
  tab,
  projectId,
  rows,
  state,
  onClose,
  onOpenEpisode,
  onReload,
}: {
  tab: EpMgrTab;
  projectId: string;
  rows: Episode[];
  state: EpMgrState;
  onClose: () => void;
  onOpenEpisode: (id: string) => void;
  onReload: (pid?: string) => Promise<void>;
}) {
  const { setBusy, setMsg, setErr } = state;

  /** 新增一集：取现有最大集号 +1，标题按 aid 口径「第N集」 */
  async function addEpisode() {
    if (!projectId) return;
    const nextNo = rows.reduce((m, e) => Math.max(m, Number(e.index_no) || 0), 0) + 1;
    setBusy("add");
    setErr("");
    setMsg("");
    try {
      await api.upsert("episode", {
        project_id: projectId,
        index_no: nextNo,
        title: `第${nextNo}集`,
        status: "draft",
      } as Partial<Episode>);
      await onReload(projectId);
      setMsg(`已新增一集：第${nextNo}集`);
    } catch (e) {
      setErr(`新增剧集失败：${String(e)}`);
    } finally {
      setBusy("");
    }
  }

  /** 删除剧集：aid 同款二次确认文案，删完若删的是当前集由外层兜底选集 */
  async function removeEpisode(ep: Episode) {
    const label = String(ep.title ?? "").trim() || `第${Number(ep.index_no) || ""}集`;
    const ok = await confirmAction({
      title: `删除「${label}」？`,
      desc: "该集的分镜、出图与配音会一并移除，删除后不可恢复。",
      confirmText: "删除",
      danger: true,
    });
    if (!ok) return;
    setBusy(`del:${ep.id}`);
    setErr("");
    setMsg("");
    try {
      await api.remove("episode", ep.id);
      await onReload(projectId);
      setMsg(`已删除「${label}」`);
    } catch (e) {
      setErr(`删除剧集失败：${String(e)}`);
    } finally {
      setBusy("");
    }
  }

  /** 打开本集：切集后关抽屉，直接落到正文区 */
  function openEpisode(ep: Episode) {
    onOpenEpisode(String(ep.id));
    onClose();
  }

  /** 资产 tab 里「去编辑 / 去 xx 页」：派发 f2-goto 后关抽屉 */
  function gotoAssets() {
    const assetMeta = tab === "episodes" ? null : EP_MGR_ASSET[tab];
    window.dispatchEvent(new CustomEvent("f2-goto", { detail: assetMeta?.goto }));
    onClose();
  }

  return { addEpisode, removeEpisode, openEpisode, gotoAssets };
}