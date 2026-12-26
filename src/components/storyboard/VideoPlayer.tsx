/**
 * VideoPlayer：自绘控件的视频播放器（替换原生 controls）。
 *
 * 为什么自己画：原生 controls 在桌面端样式不可控、进度条很细、和暗色界面割裂，
 * 且没有倍速/全屏入口。这里保留完整交互：点击画面播放暂停、进度可拖、
 * 空格播放暂停、← → 快退/快进 5 秒、音量、倍速、全屏。
 * 切镜键位让给播放器（← → 是快进快退），切镜走 Shift + ← → 或胶片条。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Maximize2, Pause, Play, Volume2, VolumeX } from "lucide-react";
import { cn } from "../../lib/utils";

const RATES = [1, 1.25, 1.5, 2];

function fmt(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function VideoPlayer({
  src,
  className,
  onError,
}: {
  src: string;
  className?: string;
  onError?: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [cur, setCur] = useState(0);
  const [dur, setDur] = useState(0);
  const [muted, setMuted] = useState(false);
  const [rateIdx, setRateIdx] = useState(0);

  // 换片重置
  useEffect(() => {
    setPlaying(false);
    setCur(0);
    setDur(0);
  }, [src]);

  const toggle = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) void v.play().catch(() => onError?.());
    else v.pause();
  }, [onError]);

  // 键盘：空格播放暂停，← → 快退/快进 5 秒
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const v = videoRef.current;
      if (!v) return;
      const tag = (e.target as HTMLElement | null)?.tagName ?? "";
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      // Shift + ←/→ 是弹窗层的切镜快捷键，播放器不抢
      if (e.shiftKey) return;
      if (e.key === " ") {
        e.preventDefault();
        toggle();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        v.currentTime = Math.max(0, v.currentTime - 5);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        v.currentTime = Math.min(v.duration || 0, v.currentTime + 5);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggle]);

  const seek = (e: React.MouseEvent<HTMLDivElement>) => {
    const v = videoRef.current;
    const el = e.currentTarget;
    if (!v || !dur) return;
    const rect = el.getBoundingClientRect();
    const ratio = Math.min(Math.max((e.clientX - rect.left) / rect.width, 0), 1);
    v.currentTime = ratio * dur;
    setCur(v.currentTime);
  };

  const cycleRate = () => {
    const next = (rateIdx + 1) % RATES.length;
    setRateIdx(next);
    if (videoRef.current) videoRef.current.playbackRate = RATES[next];
  };

  const goFullscreen = () => {
    const box = boxRef.current;
    if (!box) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else void box.requestFullscreen?.();
  };

  const pct = dur > 0 ? (cur / dur) * 100 : 0;

  return (
    <div ref={boxRef} className={cn("group relative overflow-hidden rounded border border-ink-800 bg-black", className)}>
      <video
        ref={videoRef}
        key={src}
        src={src}
        className="block max-h-[62vh] w-full bg-black"
        playsInline
        preload="metadata"
        onClick={toggle}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onTimeUpdate={(e) => setCur(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => setDur(e.currentTarget.duration || 0)}
        onEnded={() => setPlaying(false)}
        onError={() => onError?.()}
      />

      {/* 中央播放按钮：暂停时显示 */}
      {!playing ? (
        <button
          type="button"
          aria-label="播放"
          onClick={toggle}
          className="f2-focus absolute left-1/2 top-1/2 flex h-14 w-14 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-white/90 text-ink-950 shadow-lg transition hover:bg-white"
        >
          <Play size={22} className="ml-0.5" />
        </button>
      ) : null}

      {/* 控制条 */}
      <div className="absolute inset-x-0 bottom-0 flex items-center gap-2 bg-gradient-to-t from-black/85 to-transparent px-2 pb-1.5 pt-6 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
        <button
          type="button"
          onClick={toggle}
          aria-label={playing ? "暂停" : "播放"}
          className="f2-focus flex h-7 w-7 shrink-0 items-center justify-center rounded text-ink-100 hover:text-white"
        >
          {playing ? <Pause size={14} /> : <Play size={14} />}
        </button>

        <span className="shrink-0 text-micro tabular-nums text-ink-200">
          {fmt(cur)} / {fmt(dur)}
        </span>

        <div
          className="relative h-3 min-w-0 flex-1 cursor-pointer"
          onClick={seek}
          title="点击跳转"
        >
          <div className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-white/25" />
          <div
            className="absolute left-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-ember-500"
            style={{ width: `${pct}%` }}
          />
        </div>

        <button
          type="button"
          onClick={() => {
            const v = videoRef.current;
            if (!v) return;
            v.muted = !v.muted;
            setMuted(v.muted);
          }}
          aria-label={muted ? "取消静音" : "静音"}
          className="f2-focus flex h-7 w-7 shrink-0 items-center justify-center rounded text-ink-200 hover:text-white"
        >
          {muted ? <VolumeX size={14} /> : <Volume2 size={14} />}
        </button>

        <button
          type="button"
          onClick={cycleRate}
          className="f2-focus shrink-0 rounded px-1 text-micro tabular-nums text-ink-200 hover:text-white"
          title="倍速"
        >
          {RATES[rateIdx]}×
        </button>

        <button
          type="button"
          onClick={goFullscreen}
          aria-label="全屏"
          className="f2-focus flex h-7 w-7 shrink-0 items-center justify-center rounded text-ink-200 hover:text-white"
        >
          <Maximize2 size={13} />
        </button>
      </div>
    </div>
  );
}