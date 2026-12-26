/**
 * G-24 项目数据洞察（最小可用）：单集累计统计看板。
 * 纯文本行 + 字符条形，不引图表库；全部复用后端 `insight_episode`（cost.rs + job/shot）。
 */
import { useCallback, useEffect, useState } from "react";
import { BarChart3, RefreshCw } from "lucide-react";
import { api } from "../../../lib/api";
import { insightRows, normalizeInsight, type EpisodeInsight } from "../../../lib/insight";
import { Badge, Button, Card, SectionTitle } from "../../../components/ui";

export function EpisodeInsightCard({ episodeId }: { episodeId: string }) {
  const [data, setData] = useState<EpisodeInsight | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    setErr("");
    try {
      const raw = await api.insightEpisode(episodeId);
      setData(normalizeInsight(raw));
    } catch (e) {
      setData(null);
      setErr(`统计加载失败：${String(e)}`);
    } finally {
      setBusy(false);
    }
  }, [episodeId]);

  useEffect(() => {
    void load();
  }, [load]);

  const rows = insightRows(data);

  return (
    <Card className="space-y-3 rounded-card p-4">
      <div className="flex items-center justify-between gap-2">
        <SectionTitle extra={<span className="flex items-center gap-1.5"><BarChart3 size={14} /> 单集数据洞察 · 调用 / 耗时 / 失败率 / 素材复用率</span>} />
        <div className="flex items-center gap-2">
          <Badge tone="warn">估算值</Badge>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void load()}>
            {busy ? <RefreshCw size={12} className="animate-spin" /> : <RefreshCw size={12} />} 刷新
          </Button>
        </div>
      </div>
      {err ? <div className="text-micro text-ink-400">{err}</div> : null}
      {!err && !data ? <div className="text-micro text-ink-400">暂无统计数据</div> : null}
      {rows.length ? (
        <div className="space-y-1.5">
          {rows.map((r) => (
            <div key={r.label} className="flex flex-wrap items-center justify-between gap-2 text-micro">
              <span className="text-ink-400">{r.label}</span>
              <span className="tabular-nums text-ink-200">
                {r.value}
                {r.bar ? <span className="ml-2 font-mono text-ink-500">{r.bar}</span> : null}
              </span>
            </div>
          ))}
          <div className="pt-1 text-micro text-ink-500">{data?.note}</div>
        </div>
      ) : null}
    </Card>
  );
}
