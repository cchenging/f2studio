/**
 * 任务台账 tab · 表格：表头 + 行 + 行内详情（详情拆到 JobRowDetail）。
 */
import { Fragment } from "react";
import { Loader2, RotateCcw, XCircle } from "lucide-react";
import { Badge, Button, Card } from "../../../../components/ui";
import { cn } from "../../../../lib/utils";
import {
  ACTIVE,
  KIND_LABEL,
  PROBLEM,
  RETRYABLE,
  STATUS_LABEL,
  channelText,
  elapsed,
  statusTone,
} from "../../shared";
import { JobRowDetail } from "./JobRowDetail";
import type { JobsTableProps } from "./types";

export function JobsTableBody({
  filtered,
  busyId,
  onRetry,
  onCancel,
  openId,
  onToggleDetail,
  resolved,
  progressOf,
  etaOf,
  scopeText,
  projectName,
}: Pick<
  JobsTableProps,
  | "filtered"
  | "busyId"
  | "onRetry"
  | "onCancel"
  | "openId"
  | "onToggleDetail"
  | "resolved"
  | "progressOf"
  | "etaOf"
  | "scopeText"
  | "projectName"
>) {
  return (
    <Card className="overflow-hidden">
      <table className="w-full text-body">
        <thead className="bg-ink-850/80 text-micro text-ink-500">
          <tr>
            <th className="px-3 py-2 text-left font-medium">任务名</th>
            <th className="px-3 py-2 text-left font-medium">类型</th>
            <th className="px-3 py-2 text-left font-medium">状态</th>
            <th className="w-[130px] px-3 py-2 text-left font-medium">进度</th>
            <th className="px-3 py-2 text-left font-medium">预计剩余</th>
            <th className="px-3 py-2 text-left font-medium">消耗</th>
            <th className="px-3 py-2 text-right font-medium">操作</th>
          </tr>
        </thead>
        <tbody>
          {filtered.map((row) => {
            const st = String(row.status ?? "");
            const active = ACTIVE.has(st);
            const detail = String(row.error_detail ?? "");
            const meta = resolved.get(row.id);
            const epText = meta
              ? meta.episodeNo
                ? `第${meta.episodeNo}集`
                : meta.episodeId
                  ? "未知集"
                  : "项目级"
              : "—";
            const prog = progressOf(row);
            return (
              <Fragment key={row.id}>
                <tr className="align-top hover:bg-ink-850/40">
                  <td className="max-w-[260px] px-3 py-2">
                    <div className="truncate text-ink-100" title={scopeText(row)}>
                      {scopeText(row)}
                    </div>
                    <div className="mt-0.5 truncate text-micro text-ink-600" title={`${epText} · ${channelText(row)}`}>
                      {meta?.crossProject ? `${projectName(meta.projectId)} · ` : ""}
                      {epText} · {channelText(row)} · {elapsed(row)}
                    </div>
                  </td>
                  <td className="px-3 py-2 text-ink-300">{KIND_LABEL[String(row.kind ?? "")] ?? String(row.kind ?? "")}</td>
                  <td className="px-3 py-2">
                    <Badge tone={statusTone(st)}>
                      {active ? <Loader2 size={10} className="mr-1 inline animate-spin" /> : null}
                      {STATUS_LABEL[st] ?? st}
                    </Badge>
                  </td>
                  <td className="px-3 py-2" title={st === "running" ? "后端不上报百分比，按同类任务历史均值估算（封顶 95%）" : undefined}>
                    {prog === null ? (
                      <span className="text-micro text-ink-500" title="还没有同类任务的历史耗时，无法估算百分比">
                        执行中
                      </span>
                    ) : (
                      <div className="flex items-center gap-1.5">
                        <div className="h-1.5 w-[70px] overflow-hidden rounded-full bg-ink-800">
                          <div
                            className={cn("h-full rounded-full", st === "completed" ? "bg-emerald-400" : "bg-ink-400")}
                            style={{ width: `${prog}%` }}
                          />
                        </div>
                        <span className="font-mono text-micro text-ink-400">
                          {st === "running" ? `约 ${prog}%` : `${prog}%`}
                        </span>
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-2 font-mono text-ink-400">{etaOf(row)}</td>
                  <td
                    className="px-3 py-2 text-ink-500"
                    title="本机未接入计费，任务不扣积分"
                  >
                    —
                  </td>
                  <td className="px-3 py-2 text-right whitespace-nowrap">
                    <Button
                      size="sm"
                      variant="ghost"
                      title={detail ? "展开请求快照与错误原文" : "这条任务没有错误详情"}
                      onClick={() => onToggleDetail(openId === row.id ? "" : row.id)}
                    >
                      详情
                    </Button>
                    {RETRYABLE.has(st) ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busyId === row.id}
                        title="按这条任务留下的 request_json 原参数重放"
                        onClick={() => onRetry(row)}
                      >
                        {busyId === row.id ? <Loader2 size={12} className="animate-spin" /> : <RotateCcw size={12} />} 重试
                      </Button>
                    ) : null}
                    {active || st === "action_required" ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busyId === row.id}
                        title={st === "running" ? "执行中的任务只能标记取消，上游可能已计费" : "取消这条任务"}
                        onClick={() => onCancel(row)}
                      >
                        <XCircle size={12} /> 取消
                      </Button>
                    ) : null}
                  </td>
                </tr>
                {openId === row.id ? (
                  <tr className="bg-ink-950/40">
                    <td colSpan={7} className="px-3 py-2">
                      <JobRowDetail
                        row={row}
                        errored={PROBLEM.has(st)}
                        busyId={busyId}
                        channelText={channelText}
                        onRetry={onRetry}
                      />
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </Card>
  );
}