/**
 * NF-06 台词-字幕-配音三方对齐表（PRD 7.4，最小可用版）：
 * - 一张表按镜头逐行并列三列：台词 / 字幕 / 配音；
 * - 任一列变更（缺列也算）即标红该行，并给出差异原因；
 * - 纯本地比对，只读，不写任何表、不调外部模型、不新增依赖。
 * 挂载在合成页（与字幕轴卡片同页，改完台词/字幕/配音回来一眼看差异）。
 */
import { useCallback, useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { Button, Card } from "../../../components/ui";
import { api } from "../../../lib/api";
import {
  cellText,
  isColumnDirty,
  mismatchRows,
  rowLabel,
  summaryCounts,
  summaryLine,
  type TriCheckResult,
  type TriRow,
} from "../../../lib/dialogueTriCheck";

export interface DialogueTriCheckCardProps {
  episodeId: string;
}

export function DialogueTriCheckCard({ episodeId }: DialogueTriCheckCardProps) {
  const [res, setRes] = useState<TriCheckResult | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [onlyMismatch, setOnlyMismatch] = useState(false);

  const load = useCallback(async () => {
    if (!episodeId) return;
    setBusy(true);
    setErr("");
    try {
      const r = await api.dialogueTriCheck(episodeId);
      setRes(r);
    } catch (e) {
      setErr(`读取三方对齐表失败：${String(e instanceof Error ? e.message : e)}`);
    } finally {
      setBusy(false);
    }
  }, [episodeId]);

  useEffect(() => {
    void load();
  }, [load]);

  const rows: TriRow[] = res?.rows ?? [];
  const bad = mismatchRows(rows);
  const shown = onlyMismatch ? bad : rows;

  const colClass = (r: TriRow, col: "dialogue" | "subtitle" | "voice") =>
    isColumnDirty(r, col) ? "text-[var(--color-signal-err)]" : "text-ink-300";

  return (
    <Card className="space-y-2 rounded-card p-5">
      <div className="flex h-10 flex-wrap items-center gap-2">
        <span className="text-body font-medium text-ink-200">台词 · 字幕 · 配音 三方对齐</span>
        <Button size="sm" variant="outline" disabled={busy} title="重新比对本集" onClick={() => void load()}>
          <RefreshCw size={12} strokeWidth={1.5} /> 重新比对
        </Button>
        <Button
          size="sm"
          variant={onlyMismatch ? "outline" : "ghost"}
          disabled={bad.length === 0}
          title="只看未同步的行"
          onClick={() => setOnlyMismatch((v) => !v)}
        >
          {onlyMismatch ? `只看未同步（${bad.length}）` : `未同步 ${bad.length}`}
        </Button>
        <span className="text-micro text-ink-500">{summaryLine(res?.summary)}</span>
        {err ? <span className="text-micro text-red-400">{err}</span> : null}
      </div>

      {summaryCounts(res?.summary).length > 0 ? (
        <div className="flex flex-wrap gap-2 text-micro text-ink-500">
          {summaryCounts(res?.summary).map((t) => (
            <span key={t} className="rounded-tag bg-ink-900/60 px-2 py-0.5">
              {t}
            </span>
          ))}
        </div>
      ) : null}

      {rows.length === 0 ? (
        <p className="text-micro text-ink-500">
          本集还没有可比对的台词 / 字幕 / 配音{res ? "：先在分镜里填台词，或生成字幕轴与配音" : "。"}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-micro">
            <thead>
              <tr className="text-left text-ink-500">
                <th className="w-24 px-2 py-1 font-normal">镜头</th>
                <th className="px-2 py-1 font-normal">台词</th>
                <th className="px-2 py-1 font-normal">字幕</th>
                <th className="px-2 py-1 font-normal">配音</th>
                <th className="w-48 px-2 py-1 font-normal">状态</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr
                  key={`${r.shot_id}-${r.line_no}`}
                  className={r.mismatch ? "border-t border-ink-800 bg-ink-900/60" : "border-t border-ink-800"}
                >
                  <td className="px-2 py-1 text-ink-500">{r.shot_id}</td>
                  <td className={`px-2 py-1 ${colClass(r, "dialogue")}`}>{cellText(r.dialogue, "dialogue")}</td>
                  <td className={`px-2 py-1 ${colClass(r, "subtitle")}`}>{cellText(r.subtitle, "subtitle")}</td>
                  <td className={`px-2 py-1 ${colClass(r, "voice")}`}>{cellText(r.voice, "voice")}</td>
                  <td className={r.mismatch ? "px-2 py-1 text-[var(--color-signal-err)]" : "px-2 py-1 text-ink-500"}>
                    {rowLabel(r)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <p className="text-micro text-ink-500">
        比对口径：三列按同一镜头同一句序对齐，规范化（去空白、去常见标点与引号、全角转半角）后逐句比较；任何一列缺失或被改都会标红，只读比对、不改库。
      </p>
    </Card>
  );
}
