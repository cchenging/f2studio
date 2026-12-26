/**
 * 场务（项目级）：任务台账 + 待确认变更。
 *
 * 这一页不属于任何创作阶段，是「所有 AI 调用留底（任务）+ 所有 AI 改动留底（变更）」的全项目一张账：
 * - 任务台账 tab：每一次出图 / 生视频 / 配音 / 合成都留一行，带作用域、状态、耗时与三层错误，
 *   失败或需人工处理的任务可以按 request_json 原参数重试；
 * - 待确认变更 tab：AI 改过的正文 / 世界观 / 画面描述逐条接受或回退（全项目，跨集）。
 *
 * 范围默认「全项目」：当前项目下所有集的任务 + 当前项目的项目级任务（资产出图等，scope_episode_id 为空）；
 * 切到「全部项目」可跨项目看同一张账。范围切换在前端做，绝不按集硬过滤掉项目级任务。
 *
 * P3 拆分后的装配层：数据 / 动作 / 派生分别在 jobs/useJobs*.ts，纯渲染在 jobs/sections/。
 */
import { JobsChanges } from "./jobs/sections/JobsChanges";
import { JobsTable } from "./jobs/sections/JobsTable";
import { JobsToolbar } from "./jobs/sections/JobsToolbar";
import { useJobsActions } from "./jobs/useJobsActions";
import { useJobsData } from "./jobs/useJobsData";
import { useJobsDerived } from "./jobs/useJobsDerived";
import type { FilterKey } from "./jobs/shared";

export function JobsView() {
  const data = useJobsData();
  const actions = useJobsActions({
    scopedRows: data.scopedRows,
    load: data.load,
    loadWc: data.loadWc,
    reloadAll: data.reloadAll,
    setWcRows: data.setWcRows,
    setErr: data.setErr,
  });
  const derived = useJobsDerived({
    scopedRows: data.scopedRows,
    resolved: data.resolved,
    assetNames: data.assetNames,
    projects: data.projects,
  });

  // 用户一旦自己点过筛选项，后续刷新 / 轮询都不再自动夺回默认值
  const onFilter = (k: FilterKey) => {
    data.autoFilterRef.current = false;
    data.setFilter(k);
  };

  const onRefresh = () => {
    void data.loadMeta(true);
    void data.load();
    void data.loadWc();
  };

  return (
    <div className="space-y-3">
      <JobsToolbar
        episode={data.episode}
        metrics={derived.metrics}
        tab={data.tab}
        onTab={data.setTab}
        scope={data.scope}
        onScope={data.setScope}
        wcCount={data.wcRows.length}
        onRefresh={onRefresh}
      />

      {data.tab === "tasks" ? (
        <JobsTable
          err={data.err}
          bulkMsg={actions.bulkMsg}
          scopedRows={data.scopedRows}
          filtered={data.filtered}
          stat={data.stat}
          filter={data.filter}
          onFilter={onFilter}
          bulk={actions.bulk}
          onRetryAll={() => void actions.retryAllFailed()}
          busyId={actions.busyId}
          onRetry={(row) => void actions.retry(row)}
          onCancel={(row) => void actions.cancel(row)}
          openId={data.openId}
          onToggleDetail={data.setOpenId}
          resolved={data.resolved}
          progressOf={derived.progressOf}
          etaOf={derived.etaOf}
          scopeText={derived.scopeText}
          projectName={derived.projectName}
        />
      ) : (
        <JobsChanges
          wcRows={data.wcRows}
          wcOpen={data.wcOpen}
          onToggle={() => data.setWcOpen((v) => !v)}
          wcBusyId={actions.wcBusyId}
          wcNotice={actions.wcNotice}
          onAccept={(id) => void actions.acceptWc(id)}
          onReject={(id) => void actions.rejectWc(id)}
        />
      )}
    </div>
  );
}