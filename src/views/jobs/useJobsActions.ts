/**
 * 场务动作层：单条重试 / 取消、批量重试、变更接受 / 回退。
 *
 * 从 JobsView.tsx 原样搬出，逻辑一行未改；只做「调接口 + 改自己这几项状态」，
 * 数据与派生都来自 useJobsData。
 */
import { useState } from "react";
import { api, type WorkingChange } from "../../lib/api";
import { toastSticky } from "../../components/ui";
import { PROBLEM, type BulkState, type TaskRow } from "./shared";

export function useJobsActions(p: {
  scopedRows: TaskRow[];
  load: () => Promise<void>;
  loadWc: () => Promise<void>;
  reloadAll: () => Promise<void>;
  setWcRows: React.Dispatch<React.SetStateAction<WorkingChange[]>>;
  setErr: (v: string) => void;
}) {
  const { scopedRows, load, loadWc, reloadAll, setWcRows, setErr } = p;
  const [busyId, setBusyId] = useState("");
  const [wcBusyId, setWcBusyId] = useState("");
  const [wcNotice, setWcNotice] = useState("");
  /** 批量重试进度：running 时按钮换成「重试中 3/7」，done 由各 worker 完成一条就 +1 */
  const [bulk, setBulk] = useState<BulkState>({ running: false, total: 0, done: 0, ok: 0, fail: 0 });
  const [bulkMsg, setBulkMsg] = useState("");

  async function retry(row: TaskRow) {
    setBusyId(row.id);
    setErr("");
    try {
      await api.taskRetry(row.id);
      await load();
      // 重放成功后剧集上的产物 / 状态会变，整库重读一次
      // （原来这里传的是集 id，而 reloadEpisodes 收的是项目 id，会把当前项目的集读空）
      await reloadAll();
    } catch (e) {
      setErr(`重试失败：${String(e)}`);
      // 重试失败必须常驻：用户得知道这一条没排上队，5 秒后就消失会以为已经重试成功
      toastSticky({ tone: "err", text: `重试失败：${String(e)}（这条任务仍在列表里，可再点一次重试）` });
    } finally {
      setBusyId("");
    }
  }

  async function cancel(row: TaskRow) {
    setBusyId(row.id);
    setErr("");
    try {
      await api.taskCancel(row.id);
      await load();
    } catch (e) {
      setErr(`取消失败：${String(e)}`);
    } finally {
      setBusyId("");
    }
  }

  /** 接受一条变更：成功后把它从台账里摘掉，并重拉一次保证与库里一致 */
  async function acceptWc(id: string) {
    setWcBusyId(id);
    setWcNotice("");
    try {
      await api.wcAccept(id);
      setWcRows((prev) => prev.filter((r) => String(r.id) !== id));
      setWcNotice("已接受这条变更");
    } catch (e) {
      setWcNotice(`接受失败：${String(e)}`);
      toastSticky({ tone: "err", text: `接受变更失败：${String(e)}` });
    } finally {
      setWcBusyId("");
      void loadWc();
    }
  }

  /** 回退一条变更：本页拿不到当前正文，不传 currentVersion（传错会误判冲突）；后端返回 conflict 时明确告知 */
  async function rejectWc(id: string) {
    setWcBusyId(id);
    setWcNotice("");
    try {
      const res = await api.wcReject(id);
      if (res.conflict) {
        setWcNotice(res.message || "内容已被修改过，本次未回退");
      } else if (res.ok) {
        setWcRows((prev) => prev.filter((r) => String(r.id) !== id));
        setWcNotice("已回退这条变更");
      } else {
        setWcNotice(res.message || "回退未成功");
      }
    } catch (e) {
      setWcNotice(`回退失败：${String(e)}`);
    } finally {
      setWcBusyId("");
      void loadWc();
    }
  }

  /**
   * 批量重试全部失败 / 需处理的任务：固定 2 个 worker 从同一个队列领活，
   * 天然保证「同时最多 2 条在飞」；单条失败只计数不中断整批，全部结束后只 load() 一次。
   */
  async function retryAllFailed() {
    const targets = scopedRows.filter((r) => PROBLEM.has(String(r.status ?? ""))).map((r) => r.id);
    if (!targets.length) return;
    setErr("");
    setBulkMsg("");
    setBulk({ running: true, total: targets.length, done: 0, ok: 0, fail: 0 });
    let cursor = 0;
    let done = 0;
    let ok = 0;
    let fail = 0;
    const worker = async () => {
      while (cursor < targets.length) {
        const id = targets[cursor];
        cursor += 1;
        try {
          await api.taskRetry(id);
          ok += 1;
        } catch {
          // 单条重试失败（任务已不存在 / 参数不可重放）不中断整批，最后统一汇总
          fail += 1;
        }
        done += 1;
        setBulk({ running: true, total: targets.length, done, ok, fail });
      }
    };
    await Promise.all([worker(), worker()]);
    setBulk({ running: false, total: targets.length, done, ok, fail });
    setBulkMsg(`批量重试结束：成功 ${ok} 条${fail ? `，失败 ${fail} 条` : ""}（失败条目仍在列表里，可单条重试看错误详情）`);
    await load();
    void loadWc();
  }

  return {
    busyId,
    wcBusyId,
    wcNotice,
    bulk,
    bulkMsg,
    retry,
    cancel,
    acceptWc,
    rejectWc,
    retryAllFailed,
  };
}

export type JobsActions = ReturnType<typeof useJobsActions>;