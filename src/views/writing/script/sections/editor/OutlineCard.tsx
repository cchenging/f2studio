/**
 * 剧本正文页 · 本集大纲：收成编辑器上方的可折叠条，展开才编辑；收起时正文吃满宽度（对齐 aid 剧本页）。
 */
import { ChevronDown } from "lucide-react";
import { cn } from "../../../../../lib/utils";
import { Badge, Card, Textarea } from "../../../../../components/ui";
import type { ScriptEditorProps } from "./types";

export function OutlineCard({
  outline,
  setOutline,
  setDirty,
  locked,
  outlineOpen,
  setOutlineOpen,
}: Pick<ScriptEditorProps, "outline" | "setOutline" | "setDirty" | "locked" | "outlineOpen" | "setOutlineOpen">) {
  return (
    <Card className="overflow-hidden p-0">
      <button
        type="button"
        className="flex w-full items-center gap-2 px-3 py-2 text-left"
        onClick={() => setOutlineOpen(!outlineOpen)}
        title={outlineOpen ? "收起大纲，让正文吃满宽度" : "展开大纲编辑"}
      >
        <ChevronDown size={14} className={cn("shrink-0 text-ink-500 transition-transform", outlineOpen ? "" : "-rotate-90")} />
        <span className="text-body font-semibold text-ink-100">本集大纲</span>
        <span className="text-micro text-ink-500">
          {outline.replace(/\s/g, "").length} 字 · {outline.split("\n").filter((l) => l.trim()).length} 个节拍
        </span>
        {locked ? <Badge tone="ok">已定稿</Badge> : null}
        <span className="ml-auto shrink-0 text-micro text-ink-500">{outlineOpen ? "收起" : "展开编辑"}</span>
      </button>
      {outlineOpen ? (
        <div className="px-3 pb-3">
          <Textarea
            rows={12}
            className="font-mono text-micro leading-6"
            readOnly={locked}
            value={outline}
            onChange={(e) => {
              setOutline(e.target.value);
              setDirty(true);
            }}
            placeholder={"1. 主角接到跨界面订单\n2. 误闯山门被当邪修\n3. 用保温箱反杀"}
          />
        </div>
      ) : null}
    </Card>
  );
}