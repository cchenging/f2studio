/**
 * G-22 字幕逐句对轴：逐句时间轴校对界面。
 *
 * 数据来源：`subtitle_axis_cues` —— 优先复用 G-20 的 `shot.audio_tracks` 逐句时间码，
 * 没有配音分轨的镜头回退到「—— 分句 + 按字数均分」；界面上每句可微调起止时间，
 * 保存后 `compose_render` 直接采用这份 SRT，不再需要「错了整片重渲」。
 * 即时预览：把当前轴转成 WebVTT 挂在播放器上（零中间文件），或烧进成片前 12 秒。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Captions, Play, RotateCcw, Save } from "lucide-react";
import { api, assetUrl } from "../../../lib/api";
import { Badge, Button, Card, toast } from "../../../components/ui";
import {
  axisStateText,
  cuesToVtt,
  cueSourceLabel,
  formatSec,
  nudgeCue,
  validateLocalCues,
  type SubtitleAxisResult,
  type SubtitleCue,
} from "../../../lib/subtitleAxis";

export interface SubtitleAxisCardProps {
  episodeId: string;
  /** 已有成片的可播地址（合成结果），没有时播放器不显示 */
  previewUrl: string;
}

export function SubtitleAxisCard({ episodeId, previewUrl }: SubtitleAxisCardProps) {
  const [axis, setAxis] = useState<SubtitleAxisResult | null>(null);
  const [cues, setCues] = useState<SubtitleCue[]>([]);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [previewPath, setPreviewPath] = useState("");
  const [previewNote, setPreviewNote] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  /** 输入草稿：数字框逐键输入时不被 formatSec 抢焦点，但合法值即时更新 cues → VTT 预览同步刷新 */
  const [timeDrafts, setTimeDrafts] = useState<Record<string, string>>({});
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const load = useCallback(async () => {
    if (!episodeId) return;
    try {
      const r = await api.subtitleAxisCues(episodeId);
      setAxis(r);
      setCues(r.cues);
      setErr("");
      setMsg(r.note);
    } catch (e) {
      setErr(`读取字幕轴失败：${String(e instanceof Error ? e.message : e)}`);
    }
  }, [episodeId]);

  useEffect(() => {
    void load();
  }, [load, reloadKey]);

  /** 新一轮合成产出了新成片：清掉旧烧录预览，播放器回到最新成片 + 当前 VTT 轴 */
  useEffect(() => {
    setPreviewPath("");
    setPreviewNote("");
  }, [previewUrl]);

  /** 当前轴的 WebVTT：blob URL 挂 <track>，界面改一个数字就即时更新，不落盘 */
  const vttText = useMemo(() => cuesToVtt(cues), [cues]);
  const [vttUrl, setVttUrl] = useState("");
  useEffect(() => {
    if (!cues.length) {
      setVttUrl("");
      return;
    }
    const url = URL.createObjectURL(new Blob([vttText], { type: "text/vtt" }));
    setVttUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [vttText, cues.length]);

  const localErrs = useMemo(() => validateLocalCues(cues, axis?.total_sec ?? 0), [cues, axis?.total_sec]);
  const edited = cues.some((c) => c.source === "manual");

  const draftKey = (index: number, field: "start_sec" | "end_sec") => `${index}:${field}`;

  const editTime = (index: number, field: "start_sec" | "end_sec", raw: string) => {
    setTimeDrafts((d) => ({ ...d, [draftKey(index, field)]: raw }));
    const v = Number(raw);
    // 输入过程中只要解析出有限数字就即时更新轴，VTT 预览跟着改，不必等失焦
    if (raw.trim() !== "" && Number.isFinite(v)) {
      setCues((rows) =>
        rows.map((c) =>
          c.index === index
            ? { ...c, [field]: Math.round(v * 100) / 100, source: "manual" }
            : c,
        ),
      );
    }
  };

  const commitTime = (index: number, field: "start_sec" | "end_sec") => {
    const key = draftKey(index, field);
    setTimeDrafts((d) => {
      const next = { ...d };
      delete next[key];
      return next;
    });
    const raw = timeDrafts[key];
    if (raw === undefined) return;
    const v = Number(raw);
    const val = raw.trim() !== "" && Number.isFinite(v) ? Math.round(v * 100) / 100 : 0;
    setCues((rows) =>
      rows.map((c) => (c.index === index ? { ...c, [field]: val, source: "manual" } : c)),
    );
  };

  const doNudge = (index: number, field: "start_sec" | "end_sec", delta: number) => {
    setCues((rows) => nudgeCue(rows, index, field, delta, axis?.total_sec ?? 0));
  };

  const doSave = async () => {
    if (localErrs.length) {
      setErr(localErrs.join("；"));
      toast({ tone: "err", text: `字幕轴还没法保存：${localErrs[0]}` });
      return;
    }
    setBusy(true);
    setErr("");
    try {
      const r = await api.subtitleAxisSave(episodeId, cues);
      setAxis(r);
      setCues(r.cues);
      setMsg(`已保存人工对轴：${r.cue_count} 句（合成将采用这份逐句时间轴）`);
      toast({ tone: "ok", text: `字幕逐句对轴已保存：${r.cue_count} 句` });
    } catch (e) {
      const m = String(e instanceof Error ? e.message : e);
      setErr(`保存失败：${m}`);
      toast({ tone: "err", text: `保存字幕轴失败：${m}`, ttl: 9000 });
    } finally {
      setBusy(false);
    }
  };

  const doReset = async () => {
    setBusy(true);
    setErr("");
    try {
      const r = await api.subtitleAxisReset(episodeId);
      setAxis(r);
      setCues(r.cues);
      setPreviewPath("");
      setPreviewNote("");
      setMsg(`已恢复自动派生：${r.cue_count} 句`);
      toast({ tone: "ok", text: "已恢复自动对轴" });
    } catch (e) {
      setErr(`恢复自动失败：${String(e instanceof Error ? e.message : e)}`);
    } finally {
      setBusy(false);
    }
  };

  const doPreview = async (burn: boolean) => {
    if (localErrs.length) {
      setErr(localErrs.join("；"));
      return;
    }
    setBusy(true);
    setErr("");
    try {
      const r = await api.subtitleAxisPreview(episodeId, cues, burn);
      setPreviewNote(r.preview_note || r.note);
      if (r.preview_path) setPreviewPath(r.preview_path);
      setMsg(burn ? r.preview_note : `即时预览已更新：${r.cue_count} 句（VTT 挂在播放器上）`);
      if (!burn) toast({ tone: "ok", text: `已按当前轴刷新预览：${r.cue_count} 句字幕` });
    } catch (e) {
      setErr(`即时预览失败：${String(e instanceof Error ? e.message : e)}`);
    } finally {
      setBusy(false);
    }
  };

  const jumpTo = (sec: number) => {
    const v = videoRef.current;
    if (!v) return;
    v.currentTime = Math.max(0, sec);
    void v.play().catch(() => undefined);
  };

  const playerSrc = previewPath ? assetUrl(previewPath) : previewUrl;

  return (
    <Card className="p-3" data-subtitle-axis>
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-micro font-medium text-ink-300">
          <Captions size={12} className="text-ink-400" /> 字幕逐句对轴
        </span>
        <Badge tone={axis?.source === "saved" ? "accent" : "neutral"} data-subtitle-axis-source={axis?.source ?? ""}>
          {axis?.source === "saved" ? "人工对轴" : "自动派生"}
        </Badge>
      </div>
      <p className="mb-2 text-micro leading-4 text-ink-500">
        逐句校对起止时间：带配音分轨的镜头直接复用 G-20 的真实逐句时间码，其余按字数均分。
        微调后保存，合成会采用这份轴而不是整片重渲；「即时预览」把当前轴挂到播放器字幕轨上。
      </p>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-1.5">
        <span className="text-micro text-ink-400" data-subtitle-axis-state>{axisStateText(axis)}</span>
        {edited ? <span className="text-micro text-amber-300" data-subtitle-axis-edited>有未保存微调</span> : null}
        {axis?.stale ? <span className="text-micro text-amber-300" data-subtitle-axis-stale>轴已过期</span> : null}
      </div>
      <div className="mb-2 text-micro leading-4 text-ink-500" data-subtitle-axis-note>{msg}</div>
      {err ? (
        <div className="mb-2 rounded bg-red-950/40 px-2 py-1 text-micro leading-4 text-red-300" data-subtitle-axis-error>
          {err}
        </div>
      ) : null}
      {localErrs.length ? (
        <div className="mb-2 rounded bg-amber-950/30 px-2 py-1 text-micro leading-4 text-amber-300" data-subtitle-axis-errors>
          {localErrs.join("；")}
        </div>
      ) : null}

      <div className="max-h-[300px] overflow-y-auto rounded bg-ink-850">
        {cues.length === 0 ? (
          <div className="px-2 py-4 text-center text-micro text-ink-600" data-subtitle-cue-empty>
            这一集还没有可校对的字幕句：先到分镜里填台词，或给镜头配音生成逐句时间码
          </div>
        ) : (
          <table className="w-full table-fixed text-micro">
            <thead className="sticky top-0 bg-ink-850 text-ink-400">
              <tr>
                <th className="w-[6%] px-1 py-1 text-left font-medium">句</th>
                <th className="w-[40%] px-1 py-1 text-left font-medium">正文 / 镜号</th>
                <th className="w-[18%] px-1 py-1 text-left font-medium">起点 (s)</th>
                <th className="w-[18%] px-1 py-1 text-left font-medium">止点 (s)</th>
                <th className="w-[18%] px-1 py-1 text-left font-medium">操作</th>
              </tr>
            </thead>
            <tbody>
              {cues.map((c) => (
                <tr
                  key={`${c.shot_id}-${c.index}`}
                  data-subtitle-cue={c.index}
                  data-cue-shot={c.shot_no}
                  data-cue-source={c.source}
                  data-cue-start={formatSec(c.start_sec)}
                  data-cue-end={formatSec(c.end_sec)}
                  data-cue-text={c.text}
                  className="border-t border-ink-800/60 align-top"
                >
                  <td className="px-1 py-1 font-mono text-ink-400">{c.index}</td>
                  <td className="px-1 py-1">
                    <div className="break-all text-ink-200" title={c.text}>{c.text}</div>
                    <div className="mt-0.5 text-ink-600">
                      第 {c.shot_no} 镜 · {c.speaker || "旁白"} · {cueSourceLabel(c.source)}
                    </div>
                  </td>
                  <td className="px-1 py-1">
                    <input
                      type="number"
                      step="0.05"
                      min="0"
                      className="h-6 w-full rounded bg-ink-950 px-1 text-micro text-ink-200"
                      value={timeDrafts[draftKey(c.index, "start_sec")] ?? formatSec(c.start_sec)}
                      data-cue-edit-start={c.index}
                      onChange={(e) => editTime(c.index, "start_sec", e.target.value)}
                      onBlur={() => commitTime(c.index, "start_sec")}
                    />
                    <div className="mt-0.5 flex gap-0.5">
                      <button type="button" className="rounded bg-ink-800 px-1 text-ink-400" data-cue-nudge={`${c.index}:start:-`} onClick={() => doNudge(c.index, "start_sec", -0.1)}>−0.1</button>
                      <button type="button" className="rounded bg-ink-800 px-1 text-ink-400" data-cue-nudge={`${c.index}:start:+`} onClick={() => doNudge(c.index, "start_sec", 0.1)}>+0.1</button>
                    </div>
                  </td>
                  <td className="px-1 py-1">
                    <input
                      type="number"
                      step="0.05"
                      min="0"
                      className="h-6 w-full rounded bg-ink-950 px-1 text-micro text-ink-200"
                      value={timeDrafts[draftKey(c.index, "end_sec")] ?? formatSec(c.end_sec)}
                      data-cue-edit-end={c.index}
                      onChange={(e) => editTime(c.index, "end_sec", e.target.value)}
                      onBlur={() => commitTime(c.index, "end_sec")}
                    />
                    <div className="mt-0.5 flex gap-0.5">
                      <button type="button" className="rounded bg-ink-800 px-1 text-ink-400" data-cue-nudge={`${c.index}:end:-`} onClick={() => doNudge(c.index, "end_sec", -0.1)}>−0.1</button>
                      <button type="button" className="rounded bg-ink-800 px-1 text-ink-400" data-cue-nudge={`${c.index}:end:+`} onClick={() => doNudge(c.index, "end_sec", 0.1)}>+0.1</button>
                    </div>
                  </td>
                  <td className="px-1 py-1">
                    <button
                      type="button"
                      className="rounded bg-ink-800 px-1.5 py-0.5 text-ink-300"
                      data-cue-jump={c.index}
                      data-cue-jump-sec={formatSec(c.start_sec)}
                      onClick={() => jumpTo(c.start_sec)}
                    >
                      <Play size={10} className="mr-0.5 inline" />预览
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <Button size="sm" variant="primary" disabled={busy || !cues.length} data-subtitle-save onClick={() => void doSave()}>
          <Save size={12} /> 保存对轴
        </Button>
        <Button size="sm" variant="outline" disabled={busy} data-subtitle-reset onClick={() => void doReset()}>
          <RotateCcw size={12} /> 恢复自动
        </Button>
        <Button size="sm" variant="outline" disabled={busy || !cues.length} data-subtitle-preview onClick={() => void doPreview(false)}>
          即时预览
        </Button>
        <Button size="sm" variant="ghost" disabled={busy || !cues.length} data-subtitle-burn-preview onClick={() => void doPreview(true)}>
          烧录预览片段
        </Button>
        <span className="text-micro text-ink-600" data-subtitle-axis-busy={busy ? "1" : "0"}>{busy ? "处理中…" : ""}</span>
      </div>

      <div className="mt-2 rounded bg-black p-1" data-subtitle-player-wrap>
        {playerSrc ? (
          <video
            ref={videoRef}
            src={playerSrc}
            controls
            playsInline
            preload="metadata"
            className="h-[180px] w-full object-contain"
            data-subtitle-player
            data-subtitle-player-src={previewPath ? "burn" : "compose"}
          >
            {vttUrl ? <track kind="subtitles" src={vttUrl} srcLang="zh" label="逐句对轴" default data-subtitle-vtt-track /> : null}
          </video>
        ) : (
          <div className="flex h-[80px] items-center justify-center text-micro text-ink-600" data-subtitle-player-empty>
            还没有成片：合成后可在这里按句跳转，字幕轨会即时套用当前轴
          </div>
        )}
        <div className="mt-1 hidden" data-subtitle-vtt>{vttText}</div>
        <div className="mt-1 text-micro text-ink-500" data-subtitle-preview-note>{previewNote}</div>
      </div>
    </Card>
  );
}
