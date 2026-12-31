import { useEffect, useState } from "react";
import { Minus, Settings as SettingsIcon, Square, X } from "lucide-react";
import { TaskPill } from "./TaskPill";

/**
 * 顶部自定义窗口栏（PRD §2.1-1）。
 *
 * 高 36px：左应用标识、右任务胶囊 + 窗口控制按钮。
 * `data-tauri-drag-region` 负责拖动；按钮必须 stopPropagation，否则点按钮会变成拖窗口。
 *
 * 安全约定：窗口 API 走 Tauri 的 window 插件（权限已在 capabilities/default.json 显式声明）。
 * 浏览器预览模式（无 Tauri）下整条栏隐藏，避免出现点不动的假按钮。
 */
function callWindow(action: "minimize" | "toggleMaximize" | "close") {
  void (async () => {
    try {
      const mod = await import("@tauri-apps/api/window");
      const w = mod.getCurrentWindow();
      if (action === "minimize") await w.minimize();
      else if (action === "toggleMaximize") await w.toggleMaximize();
      else await w.close();
    } catch (e) {
      // 权限缺失或非 Tauri 环境：退化为提示，不静默失败
      console.warn("[titlebar] 窗口操作失败", action, e);
    }
  })();
}

export function TitleBar({
  onGotoJobs,
  onGotoReview,
  onOpenSettings,
}: {
  onGotoJobs: () => void;
  onGotoReview: () => void;
  onOpenSettings?: () => void;
}) {
  const [isTauri, setIsTauri] = useState(false);

  useEffect(() => {
    setIsTauri(typeof window !== "undefined" && "__TAURI__" in window);
  }, []);

  if (!isTauri) return null;

  return (
    <div
      data-tauri-drag-region
      className="relative z-20 flex h-9 shrink-0 items-center gap-2 bg-ink-950/60 pl-3 pr-0 select-none"
    >
      <span className="pointer-events-none text-micro font-medium tracking-wide text-ink-300">
        F2Studio · frame flow
      </span>

      <span className="min-w-2 flex-1" />

      {/* 任务胶囊：全局在跑什么，一眼看到，点一下进任务中心 */}
      <TaskPill onGoto={onGotoJobs} onGotoReview={onGotoReview} />

      {/* 2026-12-30 用户拍板：设置只留齿轮图标，挪到右上角（窗口控制左侧） */}
      {onOpenSettings ? (
        <button
          type="button"
          title="设置"
          aria-label="设置"
          onMouseDown={(e) => e.stopPropagation()}
          onClick={onOpenSettings}
          className="f2-focus flex h-9 w-9 items-center justify-center text-ink-400 hover:bg-white/10 hover:text-ink-100"
        >
          <SettingsIcon size={14} strokeWidth={1.5} />
        </button>
      ) : null}

      <div className="ml-1 flex items-center">
        <button
          type="button"
          title="最小化"
          onMouseDown={(e) => e.stopPropagation()}
          onClick={() => callWindow("minimize")}
          className="f2-focus flex h-9 w-10 items-center justify-center text-ink-400 hover:bg-white/10 hover:text-ink-100"
        >
          <Minus size={13} />
        </button>
        <button
          type="button"
          title="最大化 / 还原"
          onMouseDown={(e) => e.stopPropagation()}
          onClick={() => callWindow("toggleMaximize")}
          className="f2-focus flex h-9 w-10 items-center justify-center text-ink-400 hover:bg-white/10 hover:text-ink-100"
        >
          <Square size={11} />
        </button>
        <button
          type="button"
          title="关闭"
          onMouseDown={(e) => e.stopPropagation()}
          onClick={() => callWindow("close")}
          className="f2-focus flex h-9 w-10 items-center justify-center text-ink-400 hover:bg-red-600/80 hover:text-white"
        >
          <X size={13} />
        </button>
      </div>
    </div>
  );
}
