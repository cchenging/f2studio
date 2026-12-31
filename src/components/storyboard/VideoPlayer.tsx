/**
 * VideoPlayer：自绘控件的视频播放器（替换原生 controls）。
 *
 * 为什么自己画：原生 controls 在桌面端样式不可控、进度条很细、和暗色界面割裂，
 * 且没有倍速/全屏入口。这里保留完整交互：点击画面播放暂停、进度可拖、
 * 空格播放暂停、← → 快退/快进 5 秒、音量、倍速、全屏。
 * 切镜键位让给播放器（← → 是快进快退），切镜走 Shift + ← → 或胶片条。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ExternalLink,
  Maximize2,
  Pause,
  Play,
  Repeat,
  SkipBack,
  SkipForward,
  StepBack,
  StepForward,
  Volume2,
  VolumeX,
} from "lucide-react";
import { cn } from "../../lib/utils";

const RATES = [0.5, 1, 1.25, 1.5, 2];

function fmt(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function VideoPlayer({
  src,
  /** 氛围背景图（工作台传入本镜静帧）：画面两侧留白由它模糊铺满，抖音/YouTube 式 */
  ambSrc,
  className,
  onError,
  /** 独立窗口用：视频高度撑满容器，而不是按弹窗 92vh 计算 */
  fullHeight = false,
  /** 2026-12-28：打开即自动播放（滚轮切镜预览用；静音起步避免吵） */
  autoPlay = false,
  /** 2026-12-28 第八轮：16:9 预览口比例切换（工作台视图用；默认锁 16:9） */
  ratio = "16/9",
}: {
  src: string;
  ambSrc?: string;
  className?: string;
  onError?: () => void;
  fullHeight?: boolean;
  autoPlay?: boolean;
  ratio?: string;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const boxRef = useRef<HTMLDivElement | null>(null);
  /** 2026-12-28 视觉重做：按舞台实测高度反推播放器宽度，16:9 画面在舞台里精确居中 */
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [stageH, setStageH] = useState(0);
  /** 视频自然宽高比（元数据到达后写入；ratio="auto" 原始比例时使用） */
  const [natRatio, setNatRatio] = useState("16/9");
  useEffect(() => {
    const el = stageRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setStageH(el.clientHeight));
    ro.observe(el);
    setStageH(el.clientHeight);
    return () => ro.disconnect();
  }, []);
  const effRatio = ratio === "auto" ? natRatio : ratio;
  const ratioNum = Number(effRatio.split("/")[0]);
  const ratioDen = Number(effRatio.split("/")[1]) || 1;
  const [playing, setPlaying] = useState(false);
  const [cur, setCur] = useState(0);
  const [dur, setDur] = useState(0);
  // 2026-12-28 用户追问「显示的功能要全都实现」：手动点开预览默认不静音，
  // 只有滚轮切镜的 autoPlay 才静音起步（浏览器自动播放策略要求）。
  const [muted, setMuted] = useState(false);
  /** 2026-12-28 用户拍板：倍速默认 1×（原默认 0.5× 是审片慢放习惯，用户明确要求默认正常速度） */
  const [rateIdx, setRateIdx] = useState(1);
  const [loop, setLoop] = useState(false);

  // 换片重置
  useEffect(() => {
    setMuted(autoPlay);
    setPlaying(false);
    setCur(0);
    setDur(0);
  }, [src, autoPlay]);

  // 自动播放：换片后直接播（浏览器要求静音才允许自动播；音量按钮一点恢复声音）
  useEffect(() => {
    if (!autoPlay) return;
    const v = videoRef.current;
    if (!v) return;
    v.playbackRate = RATES[1];
    void v.play().catch(() => undefined);
  }, [autoPlay, src]);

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

  const jump = (delta: number) => {
    const v = videoRef.current;
    if (!v) return;
    v.currentTime = Math.min(Math.max(0, v.currentTime + delta), v.duration || 0);
    setCur(v.currentTime);
  };

  /** 逐帧：按 30fps 估半步进（视频帧率未知，桌面审片够用） */
  const stepFrame = (dir: 1 | -1) => {
    const v = videoRef.current;
    if (!v) return;
    v.pause();
    v.currentTime = Math.min(Math.max(0, v.currentTime + dir / 30), v.duration || 0);
    setCur(v.currentTime);
  };

  const toggleLoop = () => {
    const v = videoRef.current;
    if (!v) return;
    v.loop = !v.loop;
    setLoop(v.loop);
  };

  const goPictureInPicture = async () => {
    const v = videoRef.current;
    if (!v) return;
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else await v.requestPictureInPicture();
    } catch {
      /* WebView2 不支持就静默 */
    }
  };

  const goFullscreen = () => {
    const box = boxRef.current;
    if (!box) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else void box.requestFullscreen?.();
  };

  /** 双击画面 = 全屏/退出（原生播放器习惯） */
  const onDoubleClick = () => goFullscreen();

  const pct = dur > 0 ? (cur / dur) * 100 : 0;

  return (
    <div
      ref={stageRef}
      className={cn("relative flex items-center justify-center", className ?? "h-full w-full")}
      style={{ maxHeight: "100%", minHeight: 0 }}
    >
      {/* 氛围模糊层：本镜静帧放大铺满 + 高斯模糊 + 提饱和，垫在画面卡片下面。 */}
      {ambSrc ? (
        <>
          <img
            src={ambSrc}
            alt=""
            aria-hidden
            style={{
              position: "absolute",
              inset: 0,
              width: "100%",
              height: "100%",
              objectFit: "cover",
              transform: "scale(1.25)",
              filter: "blur(48px) saturate(1.5)",
              opacity: 0.55,
              pointerEvents: "none",
            }}
          />
          <div
            style={{
              position: "absolute",
              inset: 0,
              background: "rgba(0,0,0,0.35)",
              pointerEvents: "none",
            }}
          />
        </>
      ) : null}
      <div
        ref={boxRef}
        className="group relative overflow-hidden rounded border border-ink-800 bg-black"
        style={{
          maxWidth: "100%",
          maxHeight: "100%",
          aspectRatio: effRatio,
          width: stageH > 0 ? `min(100%, ${stageH * ratioNum / ratioDen}px)` : "100%",
        }}
      >
      {/* 16:9 预览口（2026-12-28 用户拍板）：宽度自适应、比例默认锁 16:9；
          视频 object-contain 不拉伸，竖片左右留黑边，控制条永远贴在画面底边可见。 */}
      <div
        className="relative mx-auto w-full bg-black"
        style={{ aspectRatio: effRatio, maxHeight: "100%" }}
      >
        <video
          ref={videoRef}
          key={src}
          src={src}
          className="block h-full w-full bg-black object-contain"
          playsInline
          preload="metadata"
          onClick={toggle}
          onDoubleClick={onDoubleClick}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onLoadedMetadata={(e) => {
            const v = e.currentTarget;
            setDur(v.duration || 0);
            if (v.videoWidth > 0 && v.videoHeight > 0) setNatRatio(`${v.videoWidth}/${v.videoHeight}`);
          }}
          onTimeUpdate={(e) => setCur(e.currentTarget.currentTime)}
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
      <div className="absolute inset-x-0 bottom-0 flex flex-wrap items-center gap-1.5 bg-gradient-to-t from-black/85 to-transparent px-2 pb-1.5 pt-6 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
        <button
          type="button"
          onClick={toggle}
          aria-label={playing ? "暂停" : "播放"}
          className="f2-focus flex h-7 w-7 shrink-0 items-center justify-center rounded text-ink-100 hover:text-white"
        >
          {playing ? <Pause size={14} /> : <Play size={14} />}
        </button>

        <button
          type="button"
          onClick={() => jump(-10)}
          aria-label="快退 10 秒"
          title="快退 10 秒"
          className="f2-focus flex h-7 w-7 shrink-0 items-center justify-center rounded text-ink-200 hover:text-white"
        >
          <SkipBack size={13} />
        </button>
        <button
          type="button"
          onClick={() => jump(10)}
          aria-label="快进 10 秒"
          title="快进 10 秒"
          className="f2-focus flex h-7 w-7 shrink-0 items-center justify-center rounded text-ink-200 hover:text-white"
        >
          <SkipForward size={13} />
        </button>
        <button
          type="button"
          onClick={() => stepFrame(-1)}
          aria-label="上一帧"
          title="上一帧（暂停微调）"
          className="f2-focus flex h-7 w-7 shrink-0 items-center justify-center rounded text-ink-200 hover:text-white"
        >
          <StepBack size={13} />
        </button>
        <button
          type="button"
          onClick={() => stepFrame(1)}
          aria-label="下一帧"
          title="下一帧（暂停微调）"
          className="f2-focus flex h-7 w-7 shrink-0 items-center justify-center rounded text-ink-200 hover:text-white"
        >
          <StepForward size={13} />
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
          onClick={toggleLoop}
          aria-label={loop ? "取消循环" : "循环播放"}
          title={loop ? "循环：开" : "循环：关"}
          className={cn(
            "f2-focus flex h-7 w-7 shrink-0 items-center justify-center rounded",
            loop ? "text-ember-400" : "text-ink-200 hover:text-white",
          )}
        >
          <Repeat size={13} />
        </button>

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
          onClick={() => void goPictureInPicture()}
          aria-label="画中画"
          title="画中画（悬浮小窗）"
          className="f2-focus flex h-7 w-7 shrink-0 items-center justify-center rounded text-ink-200 hover:text-white"
        >
          <ExternalLink size={13} />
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
      </div>
    </div>
  );
}
