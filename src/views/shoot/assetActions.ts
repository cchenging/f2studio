import { api, assetUrl, isTauri, type Shot } from "../../lib/api";
import { TASK_KIND_LABEL, type TaskRowLite } from "../../lib/tasks";
import { confirmAction, toast, toastSticky } from "../../components/ui";
import { ACTIONS } from "../../lib/actions";
import { errText, gotoWorkspace, hasPath } from "./shared";
import type { ShootData } from "./useShootData";

/** 资产与任务动作：候选产物、采用、重试、取消 */
export function useAssetActions(s: ShootData) {
  const { begin, busy, end, err, load, loading, mounted, openZoom, plan, refreshTasks, setAssetCount, setAssetsOpen, setTaskAct, setTaskErr, setTaskOpen, setVoiceHint, shotZoomItems, shots, videoChannel, voiceHint } = s;

  async function reloadAssets(shotId: string) {
    try {
      const rows = await api.shotAssetsList(shotId);
      setAssetsOpen((cur) => (cur && cur.shotId === shotId ? { ...cur, rows, loading: false } : cur));
      setAssetCount((m) => ({ ...m, [shotId]: rows.length }));
    } catch (e) {
      if (mounted.current) toast({ tone: "warn", text: `读取候选产物失败：${errText(e)}` });
    }
  }

  function openAssets(s: Shot) {
    const sid = String(s.id);
    setAssetsOpen({ shotId: sid, indexNo: Number(s.index_no), rows: [], loading: true });
    void reloadAssets(sid);
  }

  async function adoptAsset(shotId: string, assetId: string) {
    const key = `adopt:${assetId}`;
    if (!begin(key)) return;
    try {
      const r = await api.shotAssetAdopt(assetId);
      toast({ tone: "ok", text: `已采用该${r.kind === "image" ? "图" : r.kind}作为本镜当前产物` });
      await load();
      await reloadAssets(shotId);
    } catch (e) {
      toastSticky({ tone: "err", text: `采用失败：${errText(e)}` });
    } finally {
      end(key);
      void refreshTasks();
    }
  }

  async function retryTask(row: TaskRowLite) {
    setTaskAct(row.id);
    setTaskErr("");
    try {
      await api.taskRetry(row.id);
      await refreshTasks();
      toast({ tone: "ok", text: `${TASK_KIND_LABEL[String(row.kind ?? "")] ?? "任务"}已按原参数重新提交` });
    } catch (e) {
      setTaskErr(`重试失败：${errText(e)}`);
    } finally {
      setTaskAct("");
    }
  }

  async function cancelTask(row: TaskRowLite) {
    setTaskAct(row.id);
    setTaskErr("");
    try {
      await api.taskCancel(row.id);
      await refreshTasks();
      toast({ tone: "info", text: "已请求取消该任务" });
    } catch (e) {
      setTaskErr(`取消失败：${errText(e)}`);
    } finally {
      setTaskAct("");
    }
  }

  return { reloadAssets, openAssets, adoptAsset, retryTask, cancelTask };
}

export type AssetActions = ReturnType<typeof useAssetActions>;
