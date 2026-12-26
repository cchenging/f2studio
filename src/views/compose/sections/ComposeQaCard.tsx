/**
 * NF-14 成片质量自检报告（PRD 7.4，最小可用版）：
 * - 渲染后用 ffprobe / ffmpeg 自动输出质检报告：时长、黑帧、静音段、字幕越界；
 * - 每条问题可点：跳到成片时间点（页内所有 <video> 同步 seek）+ 跳到对应工作区；
 * - 复用现有 ffmpeg / ffprobe 与字幕对轴口径（subtitle_axis）；
 * - 纯本地只读，不调外部模型、不新增依赖。
 */
import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { Button, Card } from "../../../components/ui";
import { api } from "../../../lib/api";
import {
  allClean,
  categoryCounts,
  durationLine,
  issueLine,
  issueSpan,
  reportSummary,
  sortedIssues,
  type ComposeQaReport,
  type QaIssue,
} from "../../../lib/composeQa";

export interface ComposeQaCardProps {
  episodeId: string;
  projectId?: string;
  /** 刚渲染出成片时传它的路径（不传则读 episode.compose_path） */
  videoPath?: string;
  /** 合成结果变化（渲染完成）时的刷新计数，变了就自动重跑质检 */
  refreshKey?: number | string;
}

/** 跳到成片时间点：页内所有 <video> 同步 seek（成片预览 / 片段预览都吃这一下）。 */
function seekAll(sec: number) {
  const at = Number.isFinite(sec) && sec > 0 ? sec : 0;
  document.querySelectorAll("video").forEach((v) => {
    try {
      v.currentTime = at;
    } catch {
      /* 未就绪时忽略，不打断页面 */
    }
  });
  const first = document.querySelector("video") as HTMLVideoElement | null;
  if (first) {
    try {
      void first.play().catch(() => undefined);
    } catch {
      /* 忽略自动播放被拒 */
    }
  }
}

export function ComposeQaCard({ episodeId, projectId, videoPath, refreshKey }: ComposeQaCardProps) {
  const [data, setData] = useState<ComposeQaReport | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!episodeId) return;
    setBusy(true);
    setErr("");
    try {
      const r = await api.composeQaReport(episodeId, videoPath);
      setData(r);
    } catch (e) {
      setData(null);
      setErr(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(false);
    }
  }, [episodeId, videoPath]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const issues = sortedIssues(data);
  const clean = allClean(data);
  const counts = categoryCounts(data);

  const jump = (i: QaIssue) => {
    const at = Number(i.start_sec ?? 0) || 0;
    if (at > 0 || i.category === "duration" || i.category === "subtitle") seekAll(at);
    // 字体/画面类问题也能跳去对应工作区处理
    if (i.goto && i.goto !== "compose") {
      window.dispatchEvent(new CustomEvent("f2-goto", { detail: i.goto }));
    } else if (i.goto === "compose" && String(projectId ?? "").trim() === "") {
      // 仍在合成页时只 seek，不折腾工作区
    }
  };

  return (
    <Card className="space-y-2 rounded-card p-5">
      <div className="flex h-10 flex-wrap items-center gap-2">
        <span className="text-body font-medium text-ink-200">成片质量自检</span>
        <Button size="sm" variant="outline" disabled={busy} title="重新跑一遍成片质检（ffprobe / ffmpeg）" onClick={() => void load()}>
          <RefreshCw size={12} strokeWidth={1.5} /> {busy ? "质检中…" : "重新质检"}
        </Button>
        <span className="text-micro text-ink-500">{reportSummary(data)}</span>
        {err ? <span className="text-micro text-ink-500">{err}</span> : null}
      </div>

      {data ? (
        <div className="flex flex-wrap items-center gap-2 text-micro">
          <span className={data.duration_ok ? "text-[var(--color-signal-ok)]" : "text-[var(--color-signal-warn)]"}>
            {durationLine(data)}
          </span>
          {counts.map((c) => (
            <span
              key={c.category}
              className="rounded-tag bg-ink-900/60 px-2 py-0.5 text-ink-400"
              title={`${c.label} ${c.count} 项`}
            >
              {c.label} {c.count}
            </span>
          ))}
          {data.checked_at ? <span className="text-ink-500">· {String(data.checked_at)}</span> : null}
        </div>
      ) : null}

      {clean ? (
        <p className="text-micro text-[var(--color-signal-ok)]">{reportSummary(data)}</p>
      ) : null}

      {issues.length > 0 ? (
        <div className="space-y-1">
          {issues.map((i, n) => (
            <button
              key={`${i.code}-${i.start_sec}-${n}`}
              type="button"
              title={`跳到成片 ${issueSpan(i)} 查看`}
              onClick={() => jump(i)}
              className="f2-focus flex w-full items-start gap-2 rounded bg-ink-950/40 px-2 py-1.5 text-left text-micro text-ink-300 transition-colors hover:bg-white/[0.06]"
            >
              <AlertTriangle size={12} className="mt-0.5 shrink-0 text-[var(--color-signal-warn)]" />
              <span className="min-w-0 flex-1">
                <span className="mr-2 text-ink-500">{issueSpan(i)}</span>
                {issueLine(i)}
              </span>
              <span className="shrink-0 text-ink-500">跳过去 →</span>
            </button>
          ))}
        </div>
      ) : null}

      <p className="text-micro text-ink-500">
        口径：时长对比 ffprobe 实测与字幕对轴总时长（容差 1s）；黑帧用 blackdetect（≥0.4s）；静音段用 silencedetect（≥1.5s / -35dB）；
        字幕越界复用逐句对轴（超片尾 / 重叠 / 过短 / 过长）。纯本地只读，不改库。
      </p>
    </Card>
  );
}
