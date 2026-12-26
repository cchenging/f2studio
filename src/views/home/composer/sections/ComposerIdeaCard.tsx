/**
 * 首页输入条 · 灵感：抽一条后显示一行结论，不撑大输入区。
 */
import { Wand2 } from "lucide-react";
import type { Genre, Idea } from "../../mockHome";

export function ComposerIdeaCard({
  idea,
  genre,
  onUse,
  onReroll,
}: {
  idea: Idea;
  genre: Genre | "";
  onUse: (title: string) => void;
  onReroll: () => void;
}) {
  return (
    <div className="mt-2 rounded-ctl bg-white/[0.02] px-3 py-2.5">
      <div className="flex items-baseline gap-2">
        <h3 className="min-w-0 flex-1 truncate text-body font-medium text-ink-100">{idea.title}</h3>
        <span className="f2-mono shrink-0 text-note text-ink-600">{genre || "随机"}</span>
      </div>
      <p className="mt-1 text-note leading-relaxed text-ink-400">{idea.synopsis}</p>
      <p className="mt-0.5 text-note leading-relaxed text-ink-600">{idea.hook}</p>
      <div className="mt-2 flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => onUse(idea.title)}
          className="f2-focus inline-flex h-7 items-center rounded-ctl px-2.5 text-note text-ink-100 transition-colors hover:bg-white/[0.06] bg-ink-850"
        >
          用这句
        </button>
        <button
          type="button"
          onClick={onReroll}
          className="f2-focus inline-flex h-7 items-center gap-1 rounded-ctl px-2 text-note text-ink-400 transition-colors hover:text-ink-100"
        >
          <Wand2 size={14} strokeWidth={1.5} />
          换一个
        </button>
      </div>
    </div>
  );
}