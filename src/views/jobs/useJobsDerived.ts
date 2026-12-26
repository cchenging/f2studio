/**
 * 场务派生层：顶部指标、进度 / 预计剩余、作用域文案、项目名。
 *
 * 从 JobsView.tsx 原样搬出，逻辑一行未改。全部是「由已有数据算出来的展示值」，
 * 不发起任何请求，也不改任何状态。
 */
import { useMemo } from "react";
import type { Project } from "../../lib/api";
import { etaOfJob, etaText } from "../../lib/eta";
import { durSec, fmtSecs, scopeTextOf, type JobsMetrics, type RowMeta, type TaskRow } from "./shared";

export function useJobsDerived(p: {
  scopedRows: TaskRow[];
  resolved: Map<string, RowMeta>;
  assetNames: Record<string, string>;
  projects: Project[];
}) {
  const { scopedRows, resolved, assetNames, projects } = p;

  /**
   * 顶部四项指标：全部按当前范围的真实任务行算，算不出来就显示「—」并给一行原因，
   * 不用 mock 数字充数（积分在本机未接入计费，队列位置＝排队中的条数排名）。
   */
  const metrics: JobsMetrics = useMemo(() => {
    const byStatus = (k: string) => scopedRows.filter((r) => String(r.status ?? "") === k).length;
    const queued = byStatus("queued");
    const running = byStatus("running");
    const done = byStatus("completed");
    const failed = byStatus("failed");
    const durs: number[] = [];
    const kindDurs: Record<string, number[]> = {};
    for (const r of scopedRows) {
      const d = durSec(r);
      if (d === null) continue;
      durs.push(d);
      const k = String(r.kind ?? "");
      (kindDurs[k] ??= []).push(d);
    }
    const avg = durs.length ? Math.round(durs.reduce((a, b) => a + b, 0) / durs.length) : null;
    const kindAvg: Record<string, number> = {};
    for (const [k, arr] of Object.entries(kindDurs)) {
      kindAvg[k] = Math.round(arr.reduce((a, b) => a + b, 0) / arr.length);
    }
    const attempted = done + failed;
    const rate = attempted > 0 ? Math.round((done / attempted) * 1000) / 10 : null;
    return { queued, running, done, failed, avg, kindAvg, rate, total: scopedRows.length };
  }, [scopedRows]);

  /**
   * 进度：已完成=100 / 排队中=0；执行中按同类任务历史均值估算（封顶 95%），
   * 没有同类历史就不编百分比（null）。估算口径统一在 lib/eta.ts。
   */
  const progressOf = (row: TaskRow): number | null => {
    const st = String(row.status ?? "");
    if (st === "completed") return 100;
    if (st === "queued") return 0;
    if (st === "running") return etaOfJob(row, metrics.kindAvg).pct;
    return null;
  };

  /** 预计剩余：按同类任务历史均值减已耗时；没有历史给「—」，超出均值明确写出 */
  const etaOf = (row: TaskRow): string => etaText(etaOfJob(row, metrics.kindAvg));

  /** 作用域：资产类任务显示「项目级 · 角色:林渡 · 正面」，镜头类显示「第 N 集 · 第 M 镜」 */
  const scopeText = (row: TaskRow): string => scopeTextOf(row, assetNames, resolved);

  /** 项目名（跨项目行要显示所属项目） */
  const projectName = (pid: string): string => {
    if (!pid) return "归属未知";
    const p = projects.find((x) => String(x.id) === pid);
    return p ? String(p.title || "未命名项目") : `项目 ${pid.slice(-6)}`;
  };

  return { metrics, progressOf, etaOf, scopeText, projectName, fmtSecs };
}

export type JobsDerived = ReturnType<typeof useJobsDerived>;