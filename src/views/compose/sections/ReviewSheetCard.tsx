/**
 * G-26 审片清单外发（PRD 缺口，纯本地、最省积分）：
 * - 从某集成片生成一张「带镜头标记的审片清单」：每镜一行 = 镜号 / 时间码（起-止）/
 *   一句话内容摘要 / 台词 / 可选反馈输入位；
 * - 导出为单个 Markdown 或 HTML 文件到工程根 exports/，方便发给他人对照成片反馈；
 * - 复用 subtitle_axis 的镜头时间轴口径（与综合成片同源），纯只读生成 + 导出，
 *   不改既有出图/合成链路，不调外部模型、不新增依赖。
 */
import { useCallback, useEffect, useState } from "react";
import { ClipboardList, Download } from "lucide-react";
import { api } from "../../../lib/api";
import { Button, Card, SectionTitle, toast } from "../../../components/ui";
import {
  exportFileName,
  sheetSummary,
  type ReviewSheetResult,
} from "../../../lib/reviewSheet";

export function ReviewSheetCard({ episodeId }: { episodeId: string }) {
  const [sheet, setSheet] = useState<ReviewSheetResult | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState<"" | "md" | "html">("");

  const load = useCallback(async () => {
    if (!episodeId) return;
    setBusy(true);
    setErr("");
    try {
      const r = await api.reviewSheetBuild(episodeId);
      setSheet(r);
    } catch (e) {
      setErr(`生成审片清单失败：${String(e instanceof Error ? e.message : e)}`);
    } finally {
      setBusy(false);
    }
  }, [episodeId]);

  useEffect(() => {
    void load();
  }, [load]);

  const doExport = async (format: "md" | "html") => {
    if (!episodeId || exporting) return;
    setExporting(format);
    try {
      const out = await api.reviewSheetExport(episodeId, format);
      setSheet(out);
      toast({
        tone: "ok",
        text: `已导出审片清单（${out.count} 镜）到 ${format === "md" ? "Markdown" : "HTML"}：${exportFileName(out.path)}`,
      });
    } catch (e) {
      toast({ tone: "err", text: `导出审片清单失败：${String(e instanceof Error ? e.message : e)}` });
    } finally {
      setExporting("");
    }
  };

  return (
    <Card className="space-y-3 rounded-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SectionTitle
          extra={
            <span className="flex items-center gap-2 text-micro text-ink-500">
              <ClipboardList size={14} />
              {sheet ? sheetSummary(sheet) : busy ? "生成中…" : "—"}
            </span>
          }
        >
          审片清单外发（G-26）
        </SectionTitle>
        <span className="flex items-center gap-1.5">
          <Button size="sm" variant="outline" disabled={!!exporting || !sheet} onClick={() => void doExport("md")}>
            <Download size={12} className="mr-1" />
            {exporting === "md" ? "导出中…" : "导出 Markdown"}
          </Button>
          <Button size="sm" variant="outline" disabled={!!exporting || !sheet} onClick={() => void doExport("html")}>
            <Download size={12} className="mr-1" />
            {exporting === "html" ? "导出中…" : "导出 HTML"}
          </Button>
        </span>
      </div>

      <div className="text-micro leading-4 text-ink-500">
        每镜一行：镜号 / 时间码（起-止）/ 内容摘要 / 台词 / 反馈输入位；时间码复用字幕轴同一套镜头时间轴口径，纯本地只读生成。
      </div>

      {err ? <div className="text-micro text-[var(--color-signal-err)]">{err}</div> : null}

      {sheet && sheet.rows.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-micro">
            <thead>
              <tr className="text-left text-ink-500">
                <th className="border border-ink-800 px-2 py-1 font-normal">镜</th>
                <th className="border border-ink-800 px-2 py-1 font-normal">时间码</th>
                <th className="border border-ink-800 px-2 py-1 font-normal">内容摘要</th>
                <th className="border border-ink-800 px-2 py-1 font-normal">台词</th>
                <th className="border border-ink-800 px-2 py-1 font-normal">反馈</th>
              </tr>
            </thead>
            <tbody>
              {sheet.rows.map((r) => (
                <tr key={r.shot_id || r.index}>
                  <td className="border border-ink-800 px-2 py-1 tabular-nums text-ink-200">{r.shot_no}</td>
                  <td className="border border-ink-800 px-2 py-1 font-mono text-ink-300 whitespace-nowrap">{r.timecode}</td>
                  <td className="border border-ink-800 px-2 py-1 text-ink-200" title={r.summary}>{r.summary}</td>
                  <td className="border border-ink-800 px-2 py-1 text-ink-400" title={r.dialogue}>{r.dialogue || "—"}</td>
                  <td className="border border-ink-800 px-2 py-1">
                    <input
                      className="w-full rounded border border-ink-800 bg-ink-900 px-1.5 py-0.5 text-micro text-ink-100 placeholder:text-ink-600 focus:border-ink-500 focus:outline-none"
                      placeholder="写意见（通过 / 打回 + 说明）"
                      defaultValue={r.feedback}
                      aria-label={`镜${r.shot_no}反馈`}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : !busy && !err ? (
        <div className="text-micro text-ink-500">本集还没有镜头：先去分镜页拆镜后再来看审片清单。</div>
      ) : null}

      {sheet?.path ? (
        <div className="border-t border-ink-800 pt-2 text-micro text-ink-400">
          最近导出：{sheet.path}
        </div>
      ) : null}
    </Card>
  );
}
