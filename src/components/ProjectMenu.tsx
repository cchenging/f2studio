/**
 * 2026-12-29 导航重构：项目内右上角「⋯」小菜单。
 *
 * 常驻内容：任务（jobs）/ 技能包（skills）/ 切换项目（回项目列表 projects-list）。
 * 进入前由 App 的 openProjectMenu 记住「当前项目 + 当前步骤」（store.inProject），
 * 从全局页返回会回到同一项目同一步骤（防丢项目）。
 */
import { useEffect, useRef, useState } from "react";
import { FolderKanban, MoreHorizontal, Sparkles, Wand2 } from "lucide-react";

export function ProjectMenu({
  onPick,
}: {
  /** 选了什么：jobs = 任务，skills = 技能包，switch = 切换项目（回项目列表） */
  onPick: (what: "jobs" | "skills" | "switch") => void;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  // 点外面 / Esc 收起
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const pick = (what: "jobs" | "skills" | "switch") => {
    setOpen(false);
    onPick(what);
  };

  return (
    <div className="relative" ref={wrapRef}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        title="更多：任务 / 技能包 / 切换项目"
        aria-label="更多"
        className="f2-focus inline-flex h-7 w-7 items-center justify-center rounded-tag border border-[var(--f2-glass-line)] text-[var(--f2-t3)] transition-colors hover:border-[var(--f2-t3)] hover:text-[var(--f2-t1)]"
      >
        <MoreHorizontal size={15} strokeWidth={1.5} />
      </button>
      {open ? (
        <div
          role="menu"
          aria-label="项目菜单"
          className="absolute right-0 top-[calc(100%+4px)] z-[70] w-40 overflow-hidden rounded-card border border-ink-800 bg-ink-900 p-1 shadow-2xl"
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => pick("jobs")}
            className="f2-focus flex h-8 w-full items-center gap-2 rounded-ctl px-2 text-note text-ink-200 transition-colors hover:bg-ink-800 hover:text-ink-100"
          >
            <Sparkles size={14} strokeWidth={1.5} className="text-ink-400" />
            任务
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => pick("skills")}
            className="f2-focus flex h-8 w-full items-center gap-2 rounded-ctl px-2 text-note text-ink-200 transition-colors hover:bg-ink-800 hover:text-ink-100"
          >
            <Wand2 size={14} strokeWidth={1.5} className="text-ink-400" />
            技能包
          </button>
          <div className="my-1 h-px bg-ink-800" />
          <button
            type="button"
            role="menuitem"
            onClick={() => pick("switch")}
            className="f2-focus flex h-8 w-full items-center gap-2 rounded-ctl px-2 text-note text-ink-200 transition-colors hover:bg-ink-800 hover:text-ink-100"
          >
            <FolderKanban size={14} strokeWidth={1.5} className="text-ink-400" />
            切换项目
          </button>
        </div>
      ) : null}
    </div>
  );
}
