/**
 * 场务顶部：标题、四项指标卡、双 tab、范围选择器、刷新。
 *
 * 纯渲染：所有数据与动作都由 props 传入，这里不调 api、不持有业务状态。
 */
import { RefreshCw } from "lucide-react";
import type { Episode } from "../../../lib/api";
import { Button, SectionTitle } from "../../../components/ui";
import { cn } from "../../../lib/utils";
import { SCOPE_HINT, SCOPE_LABEL, fmtSecs, segClass, tabClass, type JobsMetrics, type LedgerTab, type ScopeKey } from "../shared";

export function JobsToolbar(p: {
  episode: Episode | null;
  metrics: JobsMetrics;
  tab: LedgerTab;
  onTab: (t: LedgerTab) => void;
  scope: ScopeKey;
  onScope: (s: ScopeKey) => void;
  wcCount: number;
  onRefresh: () => void;
}) {
  const { episode, metrics, tab, onTab, scope, onScope, wcCount, onRefresh } = p;

  return (
    <>
      <SectionTitle
          band
        extra={
          <span className="text-micro text-ink-500">
            {episode ? `第${Number(episode.index_no)}集 · ${String(episode.title ?? "")}` : "未选剧集"}
          </span>
        }
      >
        任务
      </SectionTitle>

      {/* 顶部指标：真实可算的四项；算不出来的显示「—」并说明原因，不用假数填充 */}
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        {[
          {
            label: "积分",
            value: "—",
            hint: "本机未接入计费，暂不计积分",
          },
          {
            label: "平均渲染耗时",
            value: metrics.avg === null ? "—" : fmtSecs(metrics.avg),
            hint: metrics.avg === null ? "还没有可计算的完成记录" : "按当前范围内已完成任务的实际耗时平均",
          },
          {
            label: "队列位置",
            value: metrics.queued > 0 ? `第 1 / ${metrics.queued}` : metrics.running > 0 ? "执行中" : "空闲",
            hint: `执行中 ${metrics.running} · 排队中 ${metrics.queued}`,
          },
          {
            label: "成功率",
            value: metrics.rate === null ? "—" : `${metrics.rate}%`,
            hint: metrics.rate === null ? "没有已结束的任务" : `已完成 ${metrics.done} / 失败 ${metrics.failed}`,
          },
        ].map((m) => (
          <div key={m.label} className="rounded-card bg-ink-900/50 px-3 py-2" title={m.hint}>
            <div className="text-micro text-ink-500">{m.label}</div>
            <div className="mt-0.5 text-title font-semibold leading-tight text-ink-100">{m.value}</div>
            <div className="mt-0.5 truncate text-micro text-ink-600">{m.hint}</div>
          </div>
        ))}
      </div>

      {/* 双 tab：任务台账 / 待确认变更（徽标数常驻在 tab 上） */}
      <div className="flex flex-wrap items-center gap-2 pb-2">
        <div className="flex items-center gap-1">
          <button type="button" className={tabClass(tab === "tasks")} onClick={() => onTab("tasks")} title="机器跑了什么：每次出图 / 视频 / 配音 / 合成的任务流水">
            任务台账
          </button>
          <button
            type="button"
            className={tabClass(tab === "changes")}
            onClick={() => onTab("changes")}
            title="机器改了什么：AI 改过的正文 / 世界观 / 画面描述，逐条接受或回退"
          >
            待确认变更
            <span
              className={cn(
                "ml-1 rounded px-1.5 py-0.5 text-micro font-medium leading-4",
                tab === "changes" ? "bg-ember-500/15 text-ink-100" : "bg-ink-800 text-ink-300",
              )}
              title={`当前有 ${wcCount} 条待确认变更`}
            >
              （{wcCount}）
            </span>
          </button>
        </div>

        {/* 范围选择器：只在任务台账 tab 有意义 */}
        {tab === "tasks" ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-micro text-ink-500">范围</span>
            <div className="flex items-center gap-1 rounded-md p-0.5 bg-ink-850">
              {(["project", "episode", "all"] as const).map((k) => (
                <button key={k} type="button" className={segClass(scope === k)} title={SCOPE_HINT[k]} onClick={() => onScope(k)}>
                  {SCOPE_LABEL[k]}
                </button>
              ))}
            </div>
          </div>
        ) : null}

        <Button
          size="sm"
          className="ml-auto"
          onClick={onRefresh}
          title="重新读取任务表与待确认变更"
        >
          <RefreshCw size={13} /> 刷新
        </Button>
      </div>
    </>
  );
}