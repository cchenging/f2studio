import { useCallback, useEffect, useMemo, useState } from "react";
import { Clapperboard, Copy, GripVertical, Film, AlertTriangle } from "lucide-react";
import { api, isTauri, type ComposeResult, type Shot } from "../lib/api";
import { pickAudioFile } from "../lib/pickFile";
import { useApp } from "../store";
import { Badge, Button, Card, EmptyState, Field, Input, SectionTitle, Select } from "../components/ui";
import { cn, fmtDuration } from "../lib/utils";

interface ComposeOpts {
  voice: string;
  rate: number;
  subtitle: boolean;
  subtitleStyle: "srt" | "ass";
  bgmVolume: number;
  bgmPath: string;
  includeVoice: boolean;
  transition: "cut" | "fade";
}

const DEFAULT_OPTS: ComposeOpts = {
  voice: "云希-青年男声",
  rate: 1,
  subtitle: true,
  subtitleStyle: "srt",
  bgmVolume: 0.25,
  bgmPath: "",
  includeVoice: true,
  transition: "cut",
};

/** 配音尾巴留白，和后端 compose_render 的 +0.15s 保持一致 */
const VOICE_TAIL = 0.15;

/** 镜头在成片里实际占的时长：有配音按配音时长反推，没有就回落 duration_sec */
function shotDuration(s: Shot) {
  const adur = Number(s.audio_duration ?? 0);
  if (s.audio_path && adur > 0) return Math.min(30, Math.max(0.5, adur + VOICE_TAIL));
  return Math.min(12, Math.max(0.5, Number(s.duration_sec ?? 3)));
}

function srtTime(sec: number) {
  const ms = Math.max(0, Math.round(sec * 1000));
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const r = ms % 1000;
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${p(h)}:${p(m)}:${p(s)},${p(r, 3)}`;
}

/**
 * 按镜头的成片时长累加铺 SRT：时间轴和后端合成时用的时间轴同源，
 * 这样字幕才会跟画面同步；正文交给后端落盘成真 srt 文件再烧进画面。
 */
function buildSrt(shots: Shot[]) {
  let cursor = 0;
  const out: string[] = [];
  let idx = 1;
  for (const s of shots) {
    const dur = shotDuration(s);
    const line = String(s.dialogue ?? "").trim();
    if (line) {
      // 一句台词里用「——」分角色/分句时，按字数均分这一段的时间
      const parts = line.split("——").map((x) => x.trim()).filter(Boolean);
      const totalChars = parts.reduce((n, p) => n + p.length, 0) || 1;
      let t = cursor;
      for (const p of parts) {
        const span = (dur * p.length) / totalChars;
        out.push(`${idx++}\n${srtTime(t)} --> ${srtTime(t + span)}\n${p}\n`);
        t += span;
      }
    }
    cursor += dur;
  }
  return out.join("\n");
}

export function ComposeView() {
  const { episode, project, reloadEpisodes } = useApp();
  const [shots, setShots] = useState<Shot[]>([]);
  const [skip, setSkip] = useState<Record<string, boolean>>({});
  const [opts, setOpts] = useState<ComposeOpts>(DEFAULT_OPTS);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ComposeResult | null>(null);
  const [err, setErr] = useState("");
  const [audioMsg, setAudioMsg] = useState("");
  /** 素材库里的 BGM 列表（与手填路径双通道） */
  const [bgmAssets, setBgmAssets] = useState<{ id: string; name?: string | null; path?: string | null }[]>([]);

  const load = useCallback(async () => {
    if (!episode) {
      setShots([]);
      return;
    }
    const rows = await api.list<Shot>("shot", "episode_id", episode.id);
    rows.sort((a, b) => Number(a.index_no) - Number(b.index_no));
    setShots(rows);
  }, [episode?.id]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    void (async () => {
      try {
        setBgmAssets((await api.mediaList("bgm")) as never);
      } catch {
        setBgmAssets([]);
      }
    })();
  }, []);

  const active = useMemo(() => shots.filter((s) => !skip[s.id]), [shots, skip]);
  /** 成片总时长按「每镜头实际占用时长」累加，与后端合成时间轴同源 */
  const total = active.reduce((n, s) => n + shotDuration(s), 0);
  const srt = useMemo(() => (opts.subtitle ? buildSrt(active) : ""), [active, opts.subtitle]);
  const readyCount = active.filter((s) => s.video_path).length;
  const imagedCount = active.filter((s) => s.image_path).length;
  const voiced = active.filter((s) => s.audio_path);
  const silentShots = active.filter((s) => !s.audio_path);
  /** P6-2：草案镜头（出图时没有定妆照）一律不进合成，这里提前让用户看见 */
  const draftShots = active.filter((s) => Number(s.image_draft ?? 0) === 1);

  const runCompose = useCallback(async () => {
    if (!episode || busy) return;
    setBusy(true);
    setErr("");
    setResult(null);
    try {
      // 字幕正文交给后端落盘成真 srt 再烧录；关闭烧字幕时整段不传
      const srtText = opts.subtitle ? buildSrt(active) : "";
      const r = await api.composeRender(episode.id, {
        width: 1080,
        height: 1920,
        fps: 30,
        srtText: srtText || undefined,
        bgmPath: opts.bgmPath.trim() || undefined,
        bgmVolume: opts.bgmVolume,
        subtitle: opts.subtitle,
        includeVoice: opts.includeVoice,
        transition: opts.transition,
        subtitleStyle: opts.subtitleStyle,
      });
      setResult(r);
      void load();
      // 成片已回写 episode：刷新一次，让「历史成片」立刻显示这次的产出（重开应用也读同一批字段）
      if (episode) void reloadEpisodes(episode.project_id);
    } catch (e) {
      setErr(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(false);
    }
  }, [episode?.id, busy, load, active, opts, reloadEpisodes]);

  /** 孤儿音频清理：先体检（幂等、不删），确认后才真删 */
  const cleanupAudio = useCallback(async () => {
    setAudioMsg("");
    try {
      const dry = await api.audioCleanupOrphans(true);
      if (dry.orphans === 0) {
        setAudioMsg(`没有孤儿配音（目录内 ${dry.referenced} 个仍被引用），无需清理。`);
        return;
      }
      const list = dry.files.slice(0, 5).map((f) => f.path.split(/[\\/]/).pop()).join("、");
      const ok = window.confirm(
        `发现 ${dry.orphans} 个孤儿配音文件（共 ${(dry.bytes_total / 1024 / 1024).toFixed(1)} MB）：\n${list}${dry.orphans > 5 ? " …" : ""}\n\n这些文件没有任何镜头引用，删除后不可恢复（进回收站）。确认删除？`,
      );
      if (!ok) {
        setAudioMsg(`已取消，保留 ${dry.orphans} 个孤儿文件。`);
        return;
      }
      const done = await api.audioCleanupOrphans(false);
      setAudioMsg(`已删除 ${done.deleted} 个孤儿配音，释放 ${(done.freed_bytes / 1024 / 1024).toFixed(1)} MB。`);
    } catch (e) {
      setAudioMsg(`清理失败：${String(e instanceof Error ? e.message : e)}`);
    }
  }, []);

  if (!episode) {
    return <div className="rounded-lg border border-dashed border-ink-800 px-6 py-14 text-center text-[12.5px] text-ink-500">先选一集剧集。</div>;
  }

  return (
    <div className="space-y-3">
      <SectionTitle
        extra={
          <span className="text-[12px] text-ink-500">
            {episode ? `第${Number(episode.index_no)}集 · ${String(episode.title ?? "")}` : "未选剧集"}（剧集级 · 只合成这一集）
          </span>
        }
      >
        成片
      </SectionTitle>

      {shots.length === 0 ? (
        <EmptyState title="没有可合成的镜头" desc="先到「分镜」工作区建镜头，成片区按镜头顺序硬拼，不提供时间线。" />
      ) : (
        <div className="grid grid-cols-1 gap-3 xl:grid-cols-[240px_minmax(0,1fr)_260px]">
          {/* 左列：镜头序列 */}
          <Card className="flex max-h-[calc(100vh-210px)] flex-col overflow-hidden">
            <div className="border-b border-ink-800 px-3 py-2 text-[12px] font-medium text-ink-300">
              镜头序列 · {active.length}/{shots.length}
            </div>
            <div className="flex-1 overflow-y-auto">
              {shots.map((s) => {
                const off = !!skip[s.id];
                return (
                  <div
                    key={s.id}
                    className={cn(
                      "flex items-center gap-1.5 border-b border-ink-800/70 px-2 py-1.5 text-[12px]",
                      off ? "opacity-40" : "hover:bg-ink-850/60",
                    )}
                  >
                    <GripVertical size={12} className="shrink-0 text-ink-700" />
                    <input
                      type="checkbox"
                      checked={!off}
                      onChange={(e) => setSkip((m) => ({ ...m, [s.id]: !e.target.checked }))}
                      className="accent-[#e08a3c]"
                    />
                    <span className="w-6 shrink-0 font-mono text-[12px] text-ink-500">{String(Number(s.index_no)).padStart(2, "0")}</span>
                    <span className="min-w-0 flex-1 truncate text-ink-300">{String(s.description ?? "未命名")}</span>
                    {s.audio_path ? <span className="shrink-0 rounded bg-[#2a3320] px-1 text-[11px] text-[#9dc484]">配音</span> : null}
                    {Number(s.image_draft ?? 0) === 1 ? (
                      <span
                        className="shrink-0 rounded border border-amber-800/70 bg-amber-950/40 px-1 text-[11px] text-amber-300"
                        title="草案 · 参考待绑定：出图时没有定妆照，这张静帧不进合成"
                      >
                        草案
                      </span>
                    ) : null}
                    <span className="shrink-0 text-[12px] text-ink-400">{shotDuration(s).toFixed(1)}s</span>
                  </div>
                );
              })}
            </div>
            <div className="border-t border-ink-800 px-3 py-2 text-[12px] text-ink-500">
              合计 {fmtDuration(total)} · 已出视频 {readyCount} · 有静帧 {imagedCount} · 已配音 {voiced.length}/{active.length}
              {draftShots.length > 0 ? (
                <span className="text-amber-400"> · 草案 {draftShots.length}（不进合成）</span>
              ) : null}
            </div>
          </Card>

          {/* 中：预览 + 字幕 */}
          <div className="space-y-3">
            <Card className="mx-auto flex aspect-[9/16] w-full max-w-[300px] flex-col items-center justify-center bg-ink-950">
              {result?.audio_stats ? (
        <Card className="space-y-1.5 p-2.5">
          <div className="flex flex-wrap items-center gap-2 text-[12px]">
            <span className="font-medium text-ink-300">音频来源</span>
            <Badge tone="accent">视频原音 {result.audio_stats.video_native} 镜</Badge>
            <Badge tone="ok">配音 {result.audio_stats.tts} 镜</Badge>
            <Badge tone="neutral">静音 {result.audio_stats.none} 镜</Badge>
            {result.bgm_asset_name ? <span className="text-ink-500">BGM：{result.bgm_asset_name}</span> : null}
          </div>
          <div className="flex flex-wrap gap-1">
            {(result.audio_sources ?? []).map((a) => (
              <span
                key={a.idx}
                title={
                  a.source === "video_native" ? "第" + a.idx + "镜：视频原音" : a.source === "tts" ? "第" + a.idx + "镜：配音" : "第" + a.idx + "镜：静音"
                }
                className={
                  a.source === "video_native"
                    ? "rounded border border-indigo-800/70 bg-indigo-950/30 px-1.5 py-0.5 text-[10.5px] text-indigo-300"
                    : a.source === "tts"
                      ? "rounded border border-emerald-800/70 bg-emerald-950/30 px-1.5 py-0.5 text-[10.5px] text-emerald-300"
                      : "rounded border border-ink-800 bg-ink-950/40 px-1.5 py-0.5 text-[10.5px] text-ink-500"
                }
              >
                {String(a.idx).padStart(2, "0")}
                {a.source === "video_native" ? "原音" : a.source === "tts" ? "配音" : "静音"}
              </span>
            ))}
          </div>
        </Card>
      ) : null}

      {result ? (
                <div className="w-full px-4 text-center">
                  <Film size={26} className="mx-auto text-[#e08a3c]" />
                  <p className="mt-2 text-[12px] text-ink-200">合成完成 · {result.shots} 段（视频 {result.videos ?? 0} / 静帧 {result.images ?? 0}）/ {fmtDuration(result.duration_sec)}</p>
                  <p className="mt-1 text-[11.5px] text-ink-400">
                    流 {result.nb_streams ?? "-"} · {result.video_codec ?? "-"} + {result.audio_codec ?? "-"} · 配音 {result.voice_shots ?? 0} 段
                    {result.mean_volume_db != null ? ` · ${result.mean_volume_db.toFixed(1)} dB` : ""}
                  </p>
                  {result.subtitle_burned ? <p className="mt-0.5 text-[11.5px] text-[#8fbf7f]">字幕已烧进画面（{result.subtitle_style ?? "srt"}）</p> : null}
                  <p className="mt-0.5 text-[11.5px] text-ink-400">
                    {result.transition === "fade" ? `淡入淡出 ${result.fade_sec ?? 0}s` : "硬切"}
                    {result.timeline_sec != null && result.transition === "fade"
                      ? ` · 各段合计 ${result.timeline_sec.toFixed(1)}s − 重叠`
                      : ""}
                  </p>
                  {result.duration_synced ? (
                    <p className="mt-0.5 text-[11.5px] text-[#8fbf7f]">已把 {result.duration_synced} 个镜头的时长列对齐到配音口径</p>
                  ) : null}
                  {Number(result.draft_excluded_count ?? 0) > 0 ? (
                    <div className="mt-1 rounded border border-amber-900/70 bg-amber-950/25 px-2 py-1 text-[11.5px] leading-4 text-amber-300">
                      已排除 {result.draft_excluded_count} 个草案镜头（参考待绑定，不进合成）：
                      {(result.draft_excluded ?? [])
                        .slice(0, 8)
                        .map((d) => `第${String(Number(d.index_no)).padStart(2, "0")}镜`)
                        .join("、")}
                      {(result.draft_excluded ?? []).length > 8 ? " …" : ""}
                    </div>
                  ) : null}
                  {result.subtitle_file ? <p className="mt-0.5 break-all font-mono text-[11px] leading-4 text-ink-600">字幕: {result.subtitle_file}</p> : null}
                  <p className="mt-1 break-all font-mono text-[11.5px] leading-4 text-ink-500">{result.path}</p>
                  <Button size="sm" variant="outline" className="mt-2" onClick={() => void navigator.clipboard?.writeText(result.path)}>
                    <Copy size={12} /> 复制路径
                  </Button>
                </div>
              ) : (
                <div className="text-center">
                  <Clapperboard size={26} className="mx-auto text-ink-700" />
                  <p className="mt-2 text-[12px] text-ink-500">{busy ? "正在调用 ffmpeg 合成…" : "顺序预览：合成后此处显示产出路径"}</p>
                  <p className="mt-1 text-[12px] text-ink-400">{imagedCount}/{active.length} 个镜头已有静帧</p>
                </div>
              )}
            </Card>

            {err ? (
              <Card className="border-[#7a3b2e]/70 bg-[#2a1a16]/40 p-3">
                <div className="flex items-start gap-2 text-[12px] leading-5 text-[#e8a68c]">
                  <AlertTriangle size={13} className="mt-0.5 shrink-0" />
                  <span className="whitespace-pre-wrap break-all">{err}</span>
                </div>
              </Card>
            ) : null}

            <Card className="p-3">
              <div className="mb-1.5 flex items-center justify-between">
                <span className="text-[12px] font-medium text-ink-300">字幕预览（{opts.subtitleStyle.toUpperCase()}）</span>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    void navigator.clipboard?.writeText(srt);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1500);
                  }}
                >
                  <Copy size={12} /> {copied ? "已复制" : "复制"}
                </Button>
              </div>
              <pre className="max-h-[190px] overflow-auto rounded border border-ink-800 bg-ink-950 p-2 font-mono text-[12px] leading-5 text-ink-400">
{srt || "（无字幕：已关闭或镜头无台词）"}
              </pre>
            </Card>

            {/* 历史成片：来自 episode 的 compose_* 字段，重开应用照样能看到上一次成片 */}
            {episode.compose_path ? (
              <Card className="p-3">
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-[12px] font-medium text-ink-300">历史成片</span>
                  <span className="text-[11.5px] text-ink-500">{String(episode.compose_at ?? "")}</span>
                </div>
                <p className="break-all font-mono text-[11.5px] leading-4 text-ink-400">{String(episode.compose_path)}</p>
                <p className="mt-1 text-[11.5px] text-ink-500">
                  {Number(episode.compose_duration_sec ?? 0).toFixed(1)}s · 流 {Number(episode.compose_streams ?? 0)} · 配音 {Number(episode.compose_voice_shots ?? 0)} 段 ·{" "}
                  {Number(episode.compose_subtitle ?? 0) === 1 ? "已烧字幕" : "无字幕"}
                </p>
                <Button size="sm" variant="outline" className="mt-2" onClick={() => void navigator.clipboard?.writeText(String(episode.compose_path))}>
                  <Copy size={12} /> 复制成片路径
                </Button>
              </Card>
            ) : null}
          </div>

          {/* 右：参数 */}
          <Card className="space-y-2.5 p-3">
            <div className="text-[12px] font-medium text-ink-300">合成参数</div>
            <Field label="配音音色">
              <Input value={opts.voice} onChange={(e) => setOpts((o) => ({ ...o, voice: e.target.value }))} />
            </Field>
            <Field label={`语速 ${opts.rate.toFixed(2)}x`}>
              <input type="range" min={0.5} max={2} step={0.05} value={opts.rate} onChange={(e) => setOpts((o) => ({ ...o, rate: Number(e.target.value) }))} className="w-full accent-[#e08a3c]" />
            </Field>
            <Field label={`BGM 音量 ${Math.round(opts.bgmVolume * 100)}%`}>
              <input type="range" min={0} max={1} step={0.05} value={opts.bgmVolume} onChange={(e) => setOpts((o) => ({ ...o, bgmVolume: Number(e.target.value) }))} className="w-full accent-[#e08a3c]" />
            </Field>
            <Field label="BGM（从素材库选，或手填路径；留空不混）">
              <Select
                className="mb-1.5 h-7 w-full text-[12px]"
                value={bgmAssets.some((a) => String(a.id) === opts.bgmPath) ? opts.bgmPath : ""}
                onChange={(e) => setOpts((o) => ({ ...o, bgmPath: e.target.value }))}
                title={bgmAssets.length === 0 ? "素材库为空，去资产页「音频素材」导入" : "选一条素材库里的 BGM（写入素材 id，合成时解析成路径）"}
              >
                <option value="">
                  {bgmAssets.length === 0 ? "素材库为空，去资产页导入" : "（不使用素材库）"}
                </option>
                {bgmAssets.map((m) => (
                  <option key={String(m.id)} value={String(m.id)}>
                    {String(m.name ?? m.path ?? m.id)}
                  </option>
                ))}
              </Select>
              <div className="flex items-center gap-1.5">
                <Input
                  className="flex-1"
                  placeholder="D:\\music\\bgm.mp3"
                  value={opts.bgmPath}
                  onChange={(e) => setOpts((o) => ({ ...o, bgmPath: e.target.value }))}
                />
                <Button
                  size="sm"
                  variant="outline"
                  title="用系统文件选择框挑一个音频文件"
                  onClick={() =>
                    void (async () => {
                      const f = await pickAudioFile("选择 BGM");
                      if (f) setOpts((o) => ({ ...o, bgmPath: f }));
                    })()
                  }
                >
                  选择文件…
                </Button>
              </div>
            </Field>
            <Field label="转场">
              <Select value={opts.transition} onChange={(e) => setOpts((o) => ({ ...o, transition: e.target.value as ComposeOpts["transition"] }))}>
                <option value="cut">硬切</option>
                <option value="fade">淡入淡出</option>
              </Select>
            </Field>
            <Field label="字幕格式">
              <Select value={opts.subtitleStyle} onChange={(e) => setOpts((o) => ({ ...o, subtitleStyle: e.target.value as ComposeOpts["subtitleStyle"] }))}>
                <option value="srt">SRT（纯文本）</option>
                <option value="ass">ASS（带样式）</option>
              </Select>
            </Field>
            <div className="flex items-center justify-between rounded border border-ink-800 px-2 py-1.5">
              <span className="text-[12px] text-ink-300">烧字幕</span>
              <input type="checkbox" checked={opts.subtitle} onChange={(e) => setOpts((o) => ({ ...o, subtitle: e.target.checked }))} className="accent-[#e08a3c]" />
            </div>
            <div className="flex items-center justify-between rounded border border-ink-800 px-2 py-1.5">
              <span className="text-[12px] text-ink-300">混入配音</span>
              <input type="checkbox" checked={opts.includeVoice} onChange={(e) => setOpts((o) => ({ ...o, includeVoice: e.target.checked }))} className="accent-[#e08a3c]" />
            </div>
            {opts.includeVoice && silentShots.length > 0 ? (
              <div className="rounded border border-[#7a6b2e]/60 bg-[#241f14]/40 px-2 py-1.5 text-[11.5px] leading-4 text-[#d8c48c]">
                {silentShots.length} 个镜头无配音，合成后这些片段静音：
                <span className="font-mono"> {silentShots.slice(0, 8).map((s) => String(Number(s.index_no)).padStart(2, "0")).join(" ")}</span>
                {silentShots.length > 8 ? " …" : ""}
              </div>
            ) : null}
            <div className="space-y-1.5 border-t border-ink-800 pt-2">
              <Button
                variant="primary"
                className="w-full"
                disabled={busy || !isTauri() || !episode}
                title={
                  !isTauri()
                    ? "浏览器预览模式无法调用 ffmpeg，请在桌面版合成"
                    : !episode
                      ? "当前没有选中剧集：先在顶栏选一集"
                      : active.length === 0
                        ? "没有可用镜头：先到「分镜」拆镜并出图/生视频"
                        : `合成第${Number(episode.index_no)}集 MP4（${active.length} 段，约 ${Math.round(total)} 秒）`
                }
                onClick={() => void runCompose()}
              >
                <Clapperboard size={14} /> {busy ? "合成中…" : `合成第${episode ? Number(episode.index_no) : "N"}集`}
              </Button>
              <Button variant="outline" className="w-full" onClick={() => alert("导出素材包（片段/配音轨/SRT/镜头清单 JSON）将在后续批次接入。")}>
                导出素材包
              </Button>
              <Button
                variant="ghost"
                className="w-full"
                disabled={!isTauri()}
                title="注意：这是全库操作，会扫描所有剧集的参考关系，清理没有被任何镜头引用的配音文件（与当前选中的集无关）"
                onClick={() => void cleanupAudio()}
              >
                清理孤儿配音文件（全库）
              </Button>
              {audioMsg ? <p className="text-[11.5px] leading-4 text-ink-500">{audioMsg}</p> : null}
              <p className="text-[11.5px] leading-relaxed text-ink-400">
                {isTauri() ? "按镜头顺序拼接：已生视频的镜头用视频片段，其余用静帧按时长补，统一 1080×1920 / 30fps H.264 后输出到应用数据目录 exports。" : "浏览器预览模式无法调用 ffmpeg，请在桌面版合成。"}
              </p>
            </div>
            <div className="flex flex-wrap gap-1">
              <Badge tone="neutral">单段 ≤12s</Badge>
              <Badge tone="neutral">{opts.transition === "cut" ? "硬切" : "淡入淡出"}</Badge>
              {readyCount >= active.length ? (
                <Badge tone="ok">全部为视频片段</Badge>
              ) : imagedCount + readyCount >= active.length ? (
                <Badge tone="neutral">{active.length - readyCount} 段由静帧补入</Badge>
              ) : (
                <Badge tone="warn">缺 {active.length - readyCount - imagedCount} 段素材</Badge>
              )}
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}