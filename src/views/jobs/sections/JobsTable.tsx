/**
 * 任务台账 tab：错误条、筛选项 + 批量重试、空态、任务表与行内详情。
 *
 * 纯渲染：数据与动作全部走 props，这里不调 api、不持有业务状态。各区块已拆到 ./table/。
 */
import type { RowMeta, TaskRow } from "../shared";
import { JobsEmpty } from "./table/JobsEmpty";
import { JobsFilterBar } from "./table/JobsFilterBar";
import { JobsNotice } from "./table/JobsNotice";
import { JobsTableBody } from "./table/JobsTableBody";
import type { JobsTableProps } from "./table/types";

/** 「集」列：能解析出剧集显示「第 N 集」；项目级任务显示「项目级」；跨项目行额外显示所属项目名 */
export function EpisodeCell(p: { row: TaskRow; resolved: Map<string, RowMeta>; projectName: (pid: string) => string }) {
  const { row, resolved, projectName } = p;
  const m = resolved.get(row.id);
  if (!m) return <span className="text-ink-600">—</span>;
  const sub = m.episodeNo ? `第${m.episodeNo}集` : m.episodeId ? "未知集" : "项目级";
  if (m.crossProject) {
    return (
      <>
        <div className="text-ink-200">{projectName(m.projectId)}</div>
        <div className="text-micro text-ink-500">{sub}</div>
      </>
    );
  }
  return <div className="text-ink-300">{sub}</div>;
}

export function JobsTable(props: JobsTableProps) {
  return (
    <>
      <JobsNotice err={props.err} bulkMsg={props.bulkMsg} />
      <JobsFilterBar
        scopedRows={props.scopedRows}
        stat={props.stat}
        filter={props.filter}
        onFilter={props.onFilter}
        bulk={props.bulk}
        onRetryAll={props.onRetryAll}
      />
      {props.filtered.length === 0 ? (
        <JobsEmpty scopedRows={props.scopedRows} filter={props.filter} onFilter={props.onFilter} />
      ) : (
        <JobsTableBody {...props} />
      )}
    </>
  );
}