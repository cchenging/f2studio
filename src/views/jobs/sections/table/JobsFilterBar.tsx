/**
 * 任务台账 tab · 筛选 + 批量重试条。
 */
import { Loader2, RotateCcw } from "lucide-react";
import { Button, Card } from "../../../../components/ui";
import type { JobsTableProps } from "./types";

export function JobsFilterBar({
  scopedRows,
  stat,
  filter,
  onFilter,
  bulk,
  onRetryAll,
}: Pick<JobsTableProps, "scopedRows" | "stat" | "filter" | "onFilter" | "bulk" | "onRetryAll">) {
  return (
    <Card className="flex flex-wrap items-center gap-2 p-3">
      {(
        [
          { k: "all", label: `全部 ${scopedRows.length}` },
          { k: "active", label: `进行中 ${stat.running}` },
          { k: "problem", label: `需处理 ${stat.failed + stat.action}` },
          { k: "done", label: `已完成 ${stat.done}` },
        ] as const
      ).map((it) => (
        <Button
          key={it.k}
          size="sm"
          variant={filter === it.k ? "primary" : "outline"}
          onClick={() => onFilter(it.k)}
          title={it.k === "problem" ? "只看失败 / 需人工处理、需要你处理的记录" : `只看${it.label.split(" ")[0]}`}
        >
          {it.label}
        </Button>
      ))}
      {/* 批量重试：一次把当前范围内的失败/需处理行排队重放，进度实时可见，跑完只刷新一次 */}
      <Button
        size="sm"
        variant="primary"
        className="ml-auto"
        disabled={bulk.running || stat.failed + stat.action === 0}
        title={
          bulk.running
            ? "正在按并发 2 逐条重放失败的请求"
            : stat.failed + stat.action === 0
              ? "当前没有失败或需处理的任务"
              : `按各自 request_json 原参数依次重放这 ${stat.failed + stat.action} 条失败任务（同时最多 2 条在跑）`
        }
        onClick={onRetryAll}
      >
        {bulk.running ? <Loader2 size={13} className="animate-spin" /> : <RotateCcw size={13} />}
        {bulk.running ? `批量重试中 ${bulk.done}/${bulk.total}` : `批量重试（${stat.failed + stat.action}）`}
      </Button>
    </Card>
  );
}