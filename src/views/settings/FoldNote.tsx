/**
 * 折叠说明（卡片优先、文字最少）：默认收起，只在行末放一个 14px ChevronDown + 「说明」。
 * 展开/收起只用 transform 与 opacity —— 不做高度动画，也不引 extra 动效。
 */
import { useState } from "react";
import { ChevronDown } from "lucide-react";

export function FoldNote({ text, label = "说明" }: { text: string; label?: string }) {
  const [open, setOpen] = useState(false);

  return (
    <div className="min-w-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        title={open ? "收起说明" : "展开说明"}
        className="f2-focus ml-auto flex items-center gap-1 text-micro leading-none text-ink-500 transition-colors hover:text-ink-300"
      >
        <ChevronDown
          size={14}
          strokeWidth={1.5}
          className={"shrink-0 transition-[transform,opacity] " + (open ? "rotate-180" : "rotate-0")}
        />
        {label}
      </button>
      {open ? (
        <p className="mt-1 text-body leading-5 text-ink-400 transition-[transform,opacity]">{text}</p>
      ) : null}
    </div>
  );
}