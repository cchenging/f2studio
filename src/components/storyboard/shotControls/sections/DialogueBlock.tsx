/** 台词：字数统计 + 失焦落库 */
import { useEffect, useState } from "react";
import type { Shot } from "../../../../lib/api";

export function DialogueBlock({
  shot,
  onPatch,
}: {
  shot: Shot;
  onPatch: (patch: Partial<Shot>) => void;
}) {
  // 台词本地态：与描述一致，失焦落库
  const [line, setLine] = useState(String(shot.dialogue ?? ""));
  useEffect(() => setLine(String(shot.dialogue ?? "")), [shot.id, shot.dialogue]);
  return (
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2">
            <span className="w-14 shrink-0 text-note text-ink-500">台词</span>
            <span className="ml-auto text-note tabular-nums text-ink-600">{line.length} 字</span>
          </div>
          <textarea
            className="f2-focus min-h-[48px] w-full resize-y rounded-md border border-ink-800 bg-ink-950/60 px-2 py-1.5 text-note leading-5 text-ink-100"
            rows={2}
            value={line}
            placeholder="这一镜人物说什么（空镜可留空）"
            onChange={(e) => setLine(e.target.value)}
            onBlur={() => {
              if (line !== String(shot.dialogue ?? "")) onPatch({ dialogue: line });
            }}
          />
        </div>
  );
}
