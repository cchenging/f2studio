/** useTaskPill：消息中心的数据与动作（轮询 task_list、已读、取消/重试），不含渲染 */
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../lib/api";
import { avgSecByKind, jobTs, type JobRow } from "../../lib/jobctx";
import { PENDING, loadSeen, saveSeen } from "./shared";

export function useTaskPill() {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<JobRow[]>([]);
  const [busy, setBusy] = useState("");
  const [tip, setTip] = useState("");
  /** 已经读过的那批 job id，角标要减的就是它们 */
  const [seen, setSeen] = useState<Set<string>>(() => loadSeen());
  /** 跑着的耗时与细条要真走，所以单独有一个「现在」 */
  const [now, setNow] = useState(() => Date.now());
  const boxRef = useRef<HTMLDivElement | null>(null);

  const load = useMemo(
    () => async () => {
      try {
        const r = await api.taskList(undefined, 120);
        setRows(Array.isArray(r) ? (r as JobRow[]) : []);
      } catch {
        /* 取不到就保持上一份快照，不打扰 */
      }
    },
    [],
  );

  useEffect(() => {
    void load();
    const t = window.setInterval(() => void load(), 10000);
    return () => window.clearInterval(t);
  }, [load]);

  // 面板开着时每秒推进「现在」，让耗时和细条是真的在走
  useEffect(() => {
    if (!open) return;
    setNow(Date.now());
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [open]);

  // 点外面关掉浮层
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const stats = useMemo(() => {
    let running = 0;
    let queued = 0;
    let pending = 0;
    let failed = 0;
    for (const r of rows) {
      const st = String(r.status ?? "");
      if (st === "running") running += 1;
      else if (st === "queued") queued += 1;
      else if (st === "failed") failed += 1;
      if (PENDING.has(st)) pending += 1;
    }
    return { running, queued, pending, failed };
  }, [rows]);

  const avgSec = useMemo(() => avgSecByKind(rows), [rows]);

  /** 消息流：最新在最上面；已取消的不占位置；待处理/失败的一条都不许被截掉 */
  const feed = useMemo(() => {
    const all = rows
      .filter((r) => !["cancelled", "canceled"].includes(String(r.status ?? "")))
      .map((r) => ({ row: r, ts: jobTs(r) }))
      .sort((a, b) => b.ts - a.ts);
    const hot = (s: string) => PENDING.has(s) || s === "failed";
    const attentionRows = all.filter((x) => hot(String(x.row.status ?? "")));
    const others = all.filter((x) => !hot(String(x.row.status ?? ""))).slice(0, Math.max(0, 28 - attentionRows.length));
    return [...attentionRows, ...others].sort((a, b) => b.ts - a.ts);
  }, [rows]);

  /** 需要你处理的消息（待确认 + 失败）里还没读过的，才计入角标 */
  const unreadRows = useMemo(
    () =>
      feed
        .filter(({ row }) => {
          const st = String(row.status ?? "");
          return (PENDING.has(st) || st === "failed") && !seen.has(String(row.id));
        })
        .map(({ row }) => String(row.id)),
    [feed, seen],
  );
  const unread = unreadRows.length;

  // 行没了（重试换新 job、或任务被清）就把它的已读记录一并清掉，别无限长。
  // 注意：首屏还没拉到列表时 rows 为空，这一帧绝不能拿空集合去清，否则一刷新已读全丢。
  useEffect(() => {
    if (rows.length === 0) return;
    const live = new Set(rows.map((r) => String(r.id)));
    setSeen((prev) => {
      const keep = [...prev].filter((id) => live.has(id));
      if (keep.length === prev.size) return prev;
      const next = new Set(keep);
      saveSeen(next);
      return next;
    });
  }, [rows]);

  function markRead(ids: string[]) {
    if (ids.length === 0) return;
    setSeen((prev) => {
      const next = new Set(prev);
      for (const id of ids) next.add(id);
      saveSeen(next);
      return next;
    });
  }

  function markAllRead() {
    if (unreadRows.length === 0) return;
    markRead(unreadRows);
    setTip(`已把 ${unreadRows.length} 条标为已读`);
  }

  async function cancelOne(id: string) {
    setBusy(id);
    setTip("");
    try {
      await api.taskCancel(id);
      setTip("已取消该任务");
      setRows((prev) => prev.filter((r) => String(r.id) !== id));
    } catch (e) {
      setTip(`取消失败：${String(e instanceof Error ? e.message : e).slice(0, 80)}`);
    } finally {
      setBusy("");
    }
  }

  async function retryOne(id: string) {
    setBusy(id);
    setTip("");
    try {
      await api.taskRetry(id);
      setTip("已提交重试");
      await load();
    } catch (e) {
      setTip(`重试失败：${String(e instanceof Error ? e.message : e).slice(0, 80)}`);
    } finally {
      setBusy("");
    }
  }

  return {
    open,
    setOpen,
    boxRef,
    rows,
    stats,
    avgSec,
    feed,
    unread,
    unreadRows,
    seen,
    busy,
    tip,
    now,
    load,
    markRead,
    markAllRead,
    cancelOne,
    retryOne,
  };
}
