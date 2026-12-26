/**
 * 任务台账 tab · 行内详情：异常行给「原参数 + 上游错误原文」（便于判断重试是否会再失败），
 * 正常行给通道 / 尝试次数 / 原参数摘要 / 产物路径。
 */
import { Loader2, RotateCcw } from "lucide-react";
import { Button } from "../../../../components/ui";
import type { TaskRow } from "../../shared";

export function JobRowDetail({
  row,
  errored,
  busyId,
  channelText,
  onRetry,
}: {
  row: TaskRow;
  errored: boolean;
  busyId: string;
  channelText: (row: TaskRow) => string;
  onRetry: (row: TaskRow) => void;
}) {
  const detail = String(row.error_detail ?? "");

  if (errored) {
    return (
      /* 异常行只留两件事：原参数（便于判断重试是否会再失败）+ 上游错误原文 */
      <div className="space-y-1.5 text-micro leading-5 text-ink-400">
        <div>
          <span className="text-ink-500">原参数摘要：</span>
          <code className="break-all text-ink-300">{String(row.request_json ?? "—").slice(0, 300)}</code>
          {String(row.request_json ?? "").length > 300 ? <span className="text-ink-600"> …（已截断）</span> : null}
        </div>
        <div>
          <span className="text-ink-500">错误原文：</span>
          {row.error_code ? <span className="mr-1.5 text-micro text-ink-600">[{String(row.error_code)}]</span> : null}
          {detail ? (
            <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-all rounded bg-ink-900/60 p-2 text-ink-300">
              {detail}
            </pre>
          ) : (
            <span className="text-ink-300">{String(row.error_message ?? "上游未返回错误详情")}</span>
          )}
        </div>
        {/* 用原参数重试：直接重放 request_json，不重算提示词 */}
        <div>
          <Button
            size="sm"
            variant="outline"
            disabled={busyId === row.id}
            title="按上面这份原参数重新提交，不重算提示词"
            onClick={() => onRetry(row)}
          >
            {busyId === row.id ? <Loader2 size={12} className="animate-spin" /> : <RotateCcw size={12} />} 用原参数重试
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-1 text-micro leading-5 text-ink-400">
      <div>
        <span className="text-ink-500">通道：</span>
        {channelText(row)}
        {"　"}
        <span className="text-ink-500">尝试：</span>第 {Number(row.attempt ?? 1)} 次
        {row.next_retry_at ? (
          <span className="ml-2 text-ember-400">
            自动重试：{String(row.next_retry_at).replace("T", " ").slice(0, 19)}
          </span>
        ) : null}
      </div>
      <div>
        <span className="text-ink-500">原参数摘要：</span>
        <code className="break-all text-ink-300">{String(row.request_json ?? "—").slice(0, 300)}</code>
      </div>
      {row.result_path || row.output_path ? (
        <div className="break-all">
          <span className="text-ink-500">产物：</span>
          {String(row.result_path ?? row.output_path)}
        </div>
      ) : null}
    </div>
  );
}