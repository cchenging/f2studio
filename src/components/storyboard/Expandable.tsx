import { useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { cn } from "../../lib/utils";

/** 长文本块：默认折叠 2 行，可展开看全文 */
export function Expandable({
  text,
  label,
  tone = "normal",
  lines = 2,
  mono = false,
}: {
  text: string;
  label?: string;
  tone?: "normal" | "dim";
  lines?: number;
  mono?: boolean;
}) {
  const [open, setOpen] = useState(false);
  if (!text.trim()) return <p className="text-note text-ink-400">—</p>;
  return (
    <div>
      {label ? <span className="mr-1 text-note font-medium text-ink-500">{label}</span> : null}
      <span
        className={cn(
          "break-words whitespace-pre-wrap text-note leading-6",
          tone === "dim" ? "text-ink-400" : "text-ink-200",
          mono && "font-mono text-note",
          !open && (lines === 2 ? "line-clamp-2" : lines === 3 ? "line-clamp-3" : "line-clamp-4"),
        )}
      >
        {text}
      </span>
      {text.length > 60 ? (
        <button
          type="button"
          className="f2-focus ml-1 inline-flex items-center gap-0.5 text-note text-ember-400 hover:text-ember-300"
          onClick={() => setOpen((v) => !v)}
        >
          {open ? "收起" : "展开"}
          {open ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
        </button>
      ) : null}
    </div>
  );
}