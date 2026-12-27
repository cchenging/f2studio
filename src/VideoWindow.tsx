/**
 * 独立视频播放窗口的前端入口（2026-12-27）。
 *
 * 主窗口点「独立窗口」→ Rust 开新 WebviewWindow 加载 index.html，
 * 并在 initialization_script 里注入 window.__F2_VIDEO = { src, title }；
 * main.tsx 检测到该标记就只渲染这个播放器，不进主应用（避免多窗口抢数据库/项目状态）。
 */
import { useEffect, useState } from "react";
import { VideoPlayer } from "./components/storyboard/VideoPlayer";

export interface VideoWindowInit {
  src: string;
  title?: string;
}

declare global {
  interface Window {
    __F2_VIDEO?: VideoWindowInit | null;
    __f2SetVideo?: (src: string) => void;
  }
}

export function VideoWindow({ init }: { init: VideoWindowInit }) {
  const [src, setSrc] = useState(init.src);
  const [title, setTitle] = useState(init.title || "视频预览");

  useEffect(() => {
    document.title = `${title} · F2Studio`;
  }, [title]);

  useEffect(() => {
    // 已开着的窗口再次点「独立窗口」→ Rust 侧 eval 换源
    window.__f2SetVideo = (next: string) => {
      if (next) setSrc(next);
    };
    return () => {
      delete window.__f2SetVideo;
    };
  }, []);

  return (
    <div className="flex h-screen w-screen flex-col bg-black">
      <div className="flex shrink-0 items-center gap-2 px-3 py-1.5 text-note text-ink-300">
        <span className="truncate">{title}</span>
        <span className="flex-1" />
        <span className="text-micro text-ink-500">双击画面全屏 · 空格播放/暂停 · ← → 快退快进</span>
      </div>
      <div className="min-h-0 flex-1 px-2 pb-2">
        <VideoPlayer src={src} className="h-full" fullHeight />
      </div>
    </div>
  );
}
