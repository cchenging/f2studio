/**
 * G-21 时间轴编辑（最小可用）：原生 HTML5 拖拽重排 + 单镜时长 + 局部重渲。
 * 重排/时长直接改 shot.index_no / duration_sec，整片合成沿用既有 compose 逻辑；
 * 局部重渲复用 compose_render_core 的 only_shot_id 分支，产物独立不覆盖整集成片。
 */
import { useCallback, useEffect, useState } from "react";
import { GripVertical, Play, RefreshCw } from "lucide-react";
import { api, assetUrl, type Shot } from "../../../lib/api";
import { Badge, Button, Card, toast } from "../../../components/ui";
import {
  durationNote,
  moveShot,
  sanitizeDuration,
  shiftShot,
  timelineSummary,
} from "../../../lib/timelineEdit";

export interface TimelineEditCardProps {
  episodeId: string;
  shots: Shot[];
  /** 改完顺序/时长后通知合成页重新拉取镜头 */
  onChanged: () => void;
}

export function TimelineEditCard({ episodeId, shots, onChanged }: TimelineEditCardProps) {
  const [order, setOrder] = useState<string[]>([]);
  const [durations, setDurations] = useState<Record<string, number>>({});
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [busyId, setBusyId] = useState("");
  const [rerenderPath, setRerenderPath] = useState("");
  const [rerenderNote, setRerenderNote] = useState("");

  useEffect(() => {
    setOrder(shots.map((s) => s.id));
    const d: Record<string, number> = {};
    for (const s of shots) d[s.id] = Number(s.duration_sec ?? 3);
    setDurations(d);
  }, [shots]);

  const byId = new Map(shots.map((s) => [s.id, s]));
  const rows = order.map((id) => byId.get(id)).filter((s): s is Shot => !!s);

  const applyOrder = useCallback(
    async (next: string[]) => {
      const before = order;
      setOrder(next);
      try {
        await api.timelineReorder(episodeId, next);
        toast({ tone: "ok", text: `时间轴顺序已保存：${next.length} 镜` });
        onChanged();
      } catch (e) {
        setOrder(before);
        toast({ tone: "err", text: `重排失败：${String(e instanceof Error ? e.message : e)}` });
      }
    },
    [episodeId, order, onChanged],
  );

  const commitDuration = useCallback(
    async (shot: Shot) => {
      const key = shot.id;
      const raw = drafts[key];
      if (raw === undefined) return;
      setDrafts((d) => {
        const next = { ...d };
        delete next[key];
        return next;
      });
      const val = sanitizeDuration(raw, Number(shot.duration_sec ?? 3));
      const before = durations[key];
      setDurations((d) => ({ ...d, [key]: val }));
      try {
        const r = await api.timelineSetDuration(shot.id, val);
        setDurations((d) => ({ ...d, [key]: r.duration_sec }));
        toast({ tone: "ok", text: `第 ${shot.index_no} 镜时长 ${r.duration_sec}s${r.effective_sec !== r.duration_sec ? `（成片生效 ${r.effective_sec}s）` : ""}` });
        onChanged();
      } catch (e) {
        setDurations((d) => ({ ...d, [key]: before }));
        toast({ tone: "err", text: `时长保存失败：${String(e instanceof Error ? e.message : e)}` });
      }
    },
    [drafts, durations, onChanged],
  );

  const doRerender = async (shot: Shot) => {
    setBusyId(shot.id);
    try {
      const r = await api.timelineRerenderShot(shot.id);
      setRerenderPath(r.path);
      setRerenderNote(r.note || `第 ${shot.index_no} 镜局部重渲完成`);
      toast({ tone: "ok", text: `第 ${shot.index_no} 镜局部重渲完成（不影响整集成片）` });
    } catch (e) {
      const m = String(e instanceof Error ? e.message : e);
      setRerenderNote(`局部重渲失败：${m}`);
      toast({ tone: "err", text: `局部重渲失败：${m}`, ttl: 9000 });
    } finally {
      setBusyId("");
    }
  };

  return (
    <Card className="p-3" data-timeline-edit>
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <span className="text-micro font-medium text-ink-300">时间轴编辑（重排 / 单镜时长 / 局部重渲）</span>
        <Badge tone="neutral" data-timeline-count>{rows.length} 镜</Badge>
      </div>
      <p className="mb-2 text-micro leading-4 text-ink-500" data-timeline-summary>
        {timelineSummary(order, durations)}
      </p>
      <div className="max-h-[280px] overflow-y-auto rounded bg-ink-850">
        {rows.length === 0 ? (
          <div className="px-2 py-3 text-center text-micro text-ink-600">这一集还没有镜头</div>
        ) : (
          rows.map((s, i) => {
            const hasAudio = !!(s.audio_path && Number(s.audio_duration ?? 0) > 0);
            const dur = durations[s.id] ?? Number(s.duration_sec ?? 3);
            return (
              <div
                key={s.id}
                draggable
                data-timeline-row={s.id}
                data-timeline-index={i}
                data-timeline-order={i + 1}
                className="flex items-center gap-1.5 border-t border-ink-800/60 px-1.5 py-1 text-micro"
                onDragStart={() => setDragFrom(i)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  if (dragFrom !== null && dragFrom !== i) {
                    void applyOrder(moveShot(order, dragFrom, i));
                  }
                  setDragFrom(null);
                }}
                onDragEnd={() => setDragFrom(null)}
              >
                <GripVertical size={12} className="shrink-0 text-ink-600" />
                <span className="w-9 font-mono text-ink-400">#{i + 1}</span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-ink-200" title={String(s.dialogue ?? "")}>
                    {String(s.dialogue ?? "").trim() || `第 ${s.index_no} 镜`}
                  </div>
                  <div className="text-ink-600" title={durationNote(hasAudio, dur)}>
                    {hasAudio ? "有配音" : "无配音"} · 设定 {dur.toFixed(2)}s
                  </div>
                </div>
                <button type="button" className="rounded bg-ink-800 px-1 text-ink-400" title="上移" data-tl-shift={`${i}:-1`} onClick={() => void applyOrder(shiftShot(order, i, -1))}>↑</button>
                <button type="button" className="rounded bg-ink-800 px-1 text-ink-400" title="下移" data-tl-shift={`${i}:+1`} onClick={() => void applyOrder(shiftShot(order, i, 1))}>↓</button>
                <input
                  type="number"
                  step="0.1"
                  min="0.5"
                  max="30"
                  className="h-6 w-16 rounded bg-ink-950 px-1 text-micro text-ink-200"
                  data-tl-duration={s.id}
                  value={drafts[s.id] ?? dur.toFixed(2)}
                  onChange={(e) => setDrafts((d) => ({ ...d, [s.id]: e.target.value }))}
                  onBlur={() => void commitDuration(s)}
                  onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
                />
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={!!busyId}
                  data-tl-rerender={s.id}
                  onClick={() => void doRerender(s)}
                >
                  {busyId === s.id ? <RefreshCw size={10} className="animate-spin" /> : <Play size={10} />} 重渲
                </Button>
              </div>
            );
          })
        )}
      </div>
      {rerenderPath ? (
        <div className="mt-2 rounded bg-black p-1" data-tl-preview>
          <video src={assetUrl(rerenderPath)} controls playsInline preload="metadata" className="h-[150px] w-full object-contain" data-tl-video />
          <div className="mt-1 text-micro text-ink-500" data-tl-preview-note>{rerenderNote}</div>
        </div>
      ) : rerenderNote ? (
        <div className="mt-2 text-micro text-ink-500" data-tl-preview-note>{rerenderNote}</div>
      ) : null}
    </Card>
  );
}
