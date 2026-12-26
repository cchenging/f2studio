/**
 * 任务台账 tab · props 契约（拆组件后共用一份，签名与原 JobsTable 完全一致）。
 */
import type { BulkState, FilterKey, JobsStat, RowMeta, TaskRow } from "../../shared";

export type JobsTableProps = {
  err: string;
  bulkMsg: string;
  scopedRows: TaskRow[];
  filtered: TaskRow[];
  stat: JobsStat;
  filter: FilterKey;
  onFilter: (k: FilterKey) => void;
  bulk: BulkState;
  onRetryAll: () => void;
  busyId: string;
  onRetry: (row: TaskRow) => void;
  onCancel: (row: TaskRow) => void;
  openId: string;
  onToggleDetail: (id: string) => void;
  resolved: Map<string, RowMeta>;
  progressOf: (row: TaskRow) => number | null;
  etaOf: (row: TaskRow) => string;
  scopeText: (row: TaskRow) => string;
  projectName: (pid: string) => string;
};