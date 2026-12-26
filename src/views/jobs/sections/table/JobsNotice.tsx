/**
 * 任务台账 tab · 顶部两条提示：读取错误条与批量重试进度文案。
 */
import type { JobsTableProps } from "./types";

export function JobsNotice({ err, bulkMsg }: Pick<JobsTableProps, "err" | "bulkMsg">) {
  return (
    <>
      {err ? (
        <div className="rounded-md bg-ink-950/60 px-3 py-2 text-micro leading-5 text-ink-200">{err}</div>
      ) : null}
      {bulkMsg ? <div className="rounded-md bg-ink-900/60 px-3 py-2 text-micro leading-5 text-ink-300">{bulkMsg}</div> : null}
    </>
  );
}