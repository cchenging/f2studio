/**
 * NF-05 角色 / 道具「已用 / 未用」台账（PRD 7.4，最小可用版）：
 * 在角色与道具台账上标注被引用的集数与镜数，未被引用的单独归组。
 * 纯本地统计（扫 shot.character_ids / prop_ids），不调外部模型、不新增依赖。
 */
import { useCallback, useEffect, useState } from "react";
import { RefreshCw, Tag } from "lucide-react";
import { api } from "../../../lib/api";
import { Card, SectionTitle } from "../../../components/ui";
import {
  overviewSummary,
  splitByUsage,
  usageSummary,
  unusedTotal,
  USAGE_KIND_LABEL,
  type AssetUsageGroup,
  type AssetUsageItem,
  type AssetUsageKind,
  type AssetUsageOverview,
} from "../../../lib/assetUsage";

export function AssetUsageCard({ projectId }: { projectId: string }) {
  const [data, setData] = useState<AssetUsageOverview | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!projectId) {
      setData(null);
      return;
    }
    setBusy(true);
    try {
      const r = await api.assetUsageOverview(projectId);
      setData(r);
      setErr("");
    } catch (e) {
      setData(null);
      setErr(`台账加载失败：${String(e instanceof Error ? e.message : e)}`);
    } finally {
      setBusy(false);
    }
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <Card className="space-y-3 rounded-card p-4">
      <div className="flex items-center justify-between gap-2">
        <SectionTitle
          extra={
            <span className="flex items-center gap-1.5">
              <Tag size={14} /> 引用台账 · 已用 / 未用（集数 · 镜数）
            </span>
          }
        />
        <div className="flex items-center gap-2">
          <span className="text-micro text-ink-500">{overviewSummary(data)}</span>
          <button
            type="button"
            onClick={() => void load()}
            disabled={busy}
            className="f2-focus flex items-center gap-1 rounded-tag border border-ink-800 px-1.5 py-0.5 text-micro text-ink-300 hover:text-ink-100"
          >
            <RefreshCw size={11} className={busy ? "animate-spin" : ""} /> 刷新
          </button>
        </div>
      </div>

      {err ? <div className="text-micro text-ink-400">{err}</div> : null}
      {!err && !data ? <div className="text-micro text-ink-400">正在统计引用…</div> : null}

      {data ? (
        <>
          <div className="text-micro text-ink-500">
            未用合计 {unusedTotal(data)} 项（角色 / 道具分别单列）· 集数按 episode_id 去重
          </div>
          <UsageGroupBlock kind="character" group={data.characters} />
          <UsageGroupBlock kind="prop" group={data.props} />
          <div className="text-micro text-ink-500">{data.note || ""}</div>
        </>
      ) : null}
    </Card>
  );
}

function UsageGroupBlock({ kind, group }: { kind: AssetUsageKind; group: AssetUsageGroup | null | undefined }) {
  const items = group?.items ?? [];
  const { used, unused } = splitByUsage(items);
  if (!items.length) {
    return (
      <div className="text-micro text-ink-500">
        {USAGE_KIND_LABEL[kind]}：暂无条目。
      </div>
    );
  }
  return (
    <div className="space-y-1.5">
      <div className="text-micro font-medium text-ink-300">
        {USAGE_KIND_LABEL[kind]}（已用 {used.length} / 未用 {unused.length}）
      </div>
      {used.length ? (
        <div className="flex flex-wrap gap-1">
          {used.map((it) => (
            <UsageChip key={it.asset_id} it={it} tone="used" />
          ))}
        </div>
      ) : (
        <div className="text-micro text-ink-600">暂无已用项。</div>
      )}
      {unused.length ? (
        <div className="space-y-0.5">
          <div className="text-micro text-[var(--color-signal-warn)]">未被引用（{unused.length}）</div>
          <div className="flex flex-wrap gap-1">
            {unused.map((it) => (
              <UsageChip key={it.asset_id} it={it} tone="unused" />
            ))}
          </div>
        </div>
      ) : (
        <div className="text-micro text-ink-600">全部均被引用。</div>
      )}
    </div>
  );
}

function UsageChip({ it, tone }: { it: AssetUsageItem; tone: "used" | "unused" }) {
  const nm = it.name || it.asset_id;
  const cls =
    tone === "used"
      ? "border-ink-800 text-ink-300"
      : "border-[var(--color-signal-warn)]/50 text-[var(--color-signal-warn)]";
  return (
    <span
      className={`rounded-tag border px-1.5 py-0.5 text-micro ${cls}`}
      title={`${nm} · ${usageSummary(it)}${it.shot_ids.length ? `\n镜头：${it.shot_ids.join(", ")}` : ""}`}
    >
      {nm} · {usageSummary(it)}
    </span>
  );
}
