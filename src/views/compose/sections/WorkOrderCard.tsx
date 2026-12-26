/**
 * NF-01 单集开工单（PRD 7.4，最小可用版）：开工前看「要花多少次调用、多久、几步、哪些能跳过」，
 * 跑完后回填实际值做预计 vs 实际对比。纯本地计算，挂载在合成页（与数据洞察同一列）。
 */
import { useCallback, useEffect, useState } from "react";
import { ClipboardList, RefreshCw } from "lucide-react";
import { api } from "../../../lib/api";
import { Badge, Button, Card, SectionTitle } from "../../../components/ui";
import {
  callsSummary,
  compareRows,
  formatDuration,
  isEmptyOrder,
  stepGroups,
  workOrderCounts,
  type EpisodeWorkOrder,
  type WorkOrderRecord,
} from "../../../lib/workOrder";

const STATUS_LABEL: Record<string, { text: string; cls: string }> = {
  required: { text: "必经", cls: "text-[var(--color-signal-ok)]" },
  blocked: { text: "受阻", cls: "text-[var(--color-signal-warn)]" },
  skippable: { text: "可跳过", cls: "text-ink-500" },
};

export function WorkOrderCard({ episodeId }: { episodeId: string }) {
  const [order, setOrder] = useState<EpisodeWorkOrder | null>(null);
  const [record, setRecord] = useState<WorkOrderRecord | null>(null);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [o, r] = await Promise.all([
        api.workOrderGenerate(episodeId),
        api.workOrderRecord(episodeId).catch(() => null),
      ]);
      setOrder(o);
      setRecord(r?.record ?? null);
      setErr("");
    } catch (e) {
      setOrder(null);
      setErr(`开工单加载失败：${String(e instanceof Error ? e.message : e)}`);
    }
  }, [episodeId]);

  useEffect(() => {
    void load();
  }, [load]);

  const backfill = async () => {
    setBusy(true);
    setMsg("");
    try {
      const r = await api.workOrderBackfill(episodeId);
      setMsg(`已回填实际值（调用 ${r.actual.calls} 次 / 失败 ${r.actual.failed} 次）`);
      await load();
    } catch (e) {
      setMsg(`回填失败：${String(e instanceof Error ? e.message : e)}`);
    } finally {
      setBusy(false);
    }
  };

  const est = order?.estimated;
  const groups = order ? stepGroups(order.steps) : null;
  const counts = order ? workOrderCounts(order.steps) : null;

  return (
    <Card className="space-y-3 rounded-card p-4">
      <div className="flex items-center justify-between gap-2">
        <SectionTitle
          extra={
            <span className="flex items-center gap-1.5">
              <ClipboardList size={14} /> 单集开工单 · 调用 / 耗时 / 必经 / 可跳过
            </span>
          }
        />
        <div className="flex items-center gap-2">
          <Badge tone="warn">估算值</Badge>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void load()}>
            {busy ? <RefreshCw size={12} className="animate-spin" /> : <RefreshCw size={12} />} 刷新开工单
          </Button>
        </div>
      </div>

      {err ? <div className="text-micro text-ink-400">{err}</div> : null}
      {!err && !order ? <div className="text-micro text-ink-400">正在生成本集开工单…</div> : null}

      {order && est ? (
        <>
          <div className="grid grid-cols-2 gap-1.5 text-micro sm:grid-cols-4">
            <Cell label="预计调用" value={`${est.calls_total} 次`} />
            <Cell label="预计耗时" value={formatDuration(est.est_sec)} />
            <Cell label="已发生估算费" value={est.cost_label} />
            <Cell
              label="预算"
              value={est.budget_unlimited ? "不限" : `余 ${est.budget_remaining == null ? "—" : `¥${est.budget_remaining.toFixed(2)}`}`}
              warn={est.over_budget}
            />
          </div>
          <div className="text-micro text-ink-500">
            调用拆分：{callsSummary(est.calls_by_kind)}
          </div>

          {groups && counts ? (
            <div className="space-y-1.5">
              <StepLine title={`必经步骤（${counts.required}）`} items={groups.required} statusKey="required" />
              {counts.blocked > 0 ? (
                <StepLine title={`受阻步骤（${counts.blocked}）`} items={groups.blocked} statusKey="blocked" />
              ) : null}
              <StepLine title={`可跳过步骤（${counts.skippable}）`} items={groups.skippable} statusKey="skippable" />
            </div>
          ) : null}

          {isEmptyOrder(order) ? (
            <div className="text-micro text-ink-500">本集暂无待办步骤：要么已经可以合成，要么还没有分镜。</div>
          ) : null}

          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void backfill()}>
              跑完回填实际值
            </Button>
            {record ? (
              <span className="text-micro text-ink-500">上次回填：{record.updated_at}</span>
            ) : (
              <span className="text-micro text-ink-600">尚未回填实际值</span>
            )}
            {msg ? <span className="text-micro text-ink-400">{msg}</span> : null}
          </div>

          {record ? (
            <div className="space-y-1 rounded-ctl bg-ink-900/60 p-2">
              {compareRows(est, record.actual).map((r) => (
                <div key={r.label} className="flex items-center justify-between gap-2 text-micro">
                  <span className="text-ink-400">{r.label}</span>
                  <span className="tabular-nums text-ink-200">
                    预计 <span className="text-ink-500">{r.expected}</span> · 实际 <span className="text-ink-100">{r.actual}</span>
                  </span>
                </div>
              ))}
            </div>
          ) : null}

          <div className="text-micro text-ink-500">{order.note}</div>
        </>
      ) : null}
    </Card>
  );
}

function Cell({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
  return (
    <div className="rounded-ctl bg-ink-900/60 px-2 py-1">
      <div className="text-micro text-ink-500">{label}</div>
      <div className={`tabular-nums text-note ${warn ? "text-[var(--color-signal-warn)]" : "text-ink-100"}`}>{value}</div>
    </div>
  );
}

function StepLine({
  title,
  items,
  statusKey,
}: {
  title: string;
  items: { kind: string; label: string; count: number }[];
  statusKey: "required" | "blocked" | "skippable";
}) {
  const st = STATUS_LABEL[statusKey] ?? { text: statusKey, cls: "text-ink-400" };
  return (
    <div className="text-micro">
      <div className={`mb-0.5 font-medium ${st.cls}`}>{title}</div>
      {items.length ? (
        <div className="flex flex-wrap gap-1">
          {items.map((it) => (
            <span key={it.kind} className="rounded-tag border border-ink-800 px-1.5 py-0.5 text-ink-300">
              {it.label}
              {it.count > 0 ? ` ×${it.count}` : ""}
            </span>
          ))}
        </div>
      ) : (
        <div className="text-ink-600">无</div>
      )}
    </div>
  );
}
