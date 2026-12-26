/**
 * NF-03 项目健康分（PRD 7.4，最小可用版）：
 * - 按五步流程加权给出 0-100 分 + 分数段；
 * - 失分原因清单按扣分从大到小排列，每条可点击跳到失分处（f2-goto）；
 * - 口径复用 readiness / health（episode_production_plan / episode_readiness / staleness）；
 * - 纯本地只读计算，不调外部模型、不新增依赖。
 * 挂载在合成页顶部（与其它集级卡片同页）。
 */
import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { Button, Card } from "../../../components/ui";
import { api } from "../../../lib/api";
import {
  bandTone,
  isValidScore,
  jumpableCount,
  reasonText,
  scoreLine,
  sortedReasons,
  stepLine,
  stepSummary,
  type ProjectHealth,
} from "../../../lib/projectHealth";

export interface ProjectHealthCardProps {
  projectId: string;
  episodeId: string;
}

/**
 * 跳到失分处：`f2-goto` 的 detail 只接受工作区 key（或 { ws, focus: FlowTabKey }），
 * 镜号不能塞进 focus（会被当成流程阶段 key），所以这里只跳工作区。
 */
function goto(ws: string, _shotNo?: number | null) {
  const w = String(ws ?? "").trim();
  if (!w) return;
  window.dispatchEvent(new CustomEvent("f2-goto", { detail: w }));
}

export function ProjectHealthCard({ projectId, episodeId }: ProjectHealthCardProps) {
  const [data, setData] = useState<ProjectHealth | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!projectId && !episodeId) return;
    setBusy(true);
    setErr("");
    try {
      const r = await api.projectHealthScore(projectId, episodeId);
      setData(r);
    } catch (e) {
      setErr(`读取健康分失败：${String(e instanceof Error ? e.message : e)}`);
    } finally {
      setBusy(false);
    }
  }, [projectId, episodeId]);

  useEffect(() => {
    void load();
  }, [load]);

  const reasons = sortedReasons(data);
  const steps = data?.steps ?? [];
  const ok = data?.ok === true && isValidScore(data?.score);

  return (
    <Card className="space-y-2 rounded-card p-5">
      <div className="flex h-10 flex-wrap items-center gap-2">
        <span className="text-body font-medium text-ink-200">项目健康分</span>
        <span className={`text-body font-medium ${bandTone(data?.score)}`}>{scoreLine(data)}</span>
        <span className="text-micro text-ink-500">{stepSummary(data)}</span>
        <Button size="sm" variant="outline" disabled={busy} title="重新计算当前集健康分" onClick={() => void load()}>
          <RefreshCw size={12} strokeWidth={1.5} /> 重新计算
        </Button>
        {err ? <span className="text-micro text-red-400">{err}</span> : null}
      </div>

      {data && data.project_title ? (
        <p className="text-micro text-ink-500">
          项目：{String(data.project_title)}
          {data.episode_id ? ` · 第 ${String(data.episode_id)} 集` : ""}
        </p>
      ) : null}

      {steps.length > 0 ? (
        <div className="space-y-1">
          {steps.map((s) => {
            const pct = Math.max(0, Math.min(100, Number(s.ratio ?? 0) * 100));
            return (
              <div key={s.key} className="flex items-center gap-2 text-micro">
                <span className="w-48 shrink-0 truncate text-ink-400" title={stepLine(s)}>
                  {String(s.label ?? s.key)}
                </span>
                <span className="h-1.5 flex-1 overflow-hidden rounded-tag bg-ink-900">
                  <span
                    className="block h-full rounded-tag bg-ink-200/70"
                    style={{ width: `${pct}%` }}
                  />
                </span>
                <span className="w-20 shrink-0 text-right text-ink-500">
                  {Number(s.earned ?? 0).toFixed(1)} / {Number(s.weight ?? 0).toFixed(1)}
                </span>
              </div>
            );
          })}
        </div>
      ) : null}

      {ok && reasons.length === 0 ? (
        <p className="text-micro text-[var(--color-signal-ok)]">五步全部达成，暂无失分项。</p>
      ) : null}

      {reasons.length > 0 ? (
        <div className="space-y-1.5">
          <div className="text-micro text-ink-500">
            失分原因（{reasons.length} 条 · 点一条跳到失分处）
          </div>
          {reasons.map((r) => (
            <button
              key={r.code}
              type="button"
              title={`跳到「${String(r.goto)}」工作区处理`}
              onClick={() => goto(r.goto, r.shot_no)}
              className="f2-focus flex w-full items-start gap-2 rounded bg-ink-950/40 px-2 py-1.5 text-left text-micro text-ink-300 transition-colors hover:bg-white/[0.06]"
            >
              <AlertTriangle size={12} className="mt-0.5 shrink-0 text-[var(--color-signal-warn)]" />
              <span className="min-w-0 flex-1">{reasonText(r)}</span>
              <span className="shrink-0 text-micro text-ink-500">去处理 →</span>
            </button>
          ))}
        </div>
      ) : null}

      {jumpableCount(data) === 0 && ok && reasons.length > 0 ? (
        <p className="text-micro text-ink-500">（暂无跳转目标，请到对应工作区手动查看）</p>
      ) : null}

      <p className="text-micro text-ink-500">
        口径：五步加权（编剧 15 / 角色与场景 20 / 分镜 25 / 拍摄 25 / 合成 15），复用本集生产计划、角色门禁与脏节点报告；只读计算，不改库。
      </p>
    </Card>
  );
}
