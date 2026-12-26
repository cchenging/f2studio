/**
 * 剧本正文页 · 本集正文：默认「分场阅读」（PRD 页面 3 的场次卡片 + 台词气泡），一键可切回「原文编辑」直接改字。
 */
import { cn } from "../../../../../lib/utils";
import { Badge, Card, Textarea } from "../../../../../components/ui";
import type { ScriptEditorProps } from "./types";

export function ScriptBodyCard({
  script,
  setScript,
  setDirty,
  locked,
  scriptView,
  setScriptView,
  scriptScenes,
}: Pick<
  ScriptEditorProps,
  "script" | "setScript" | "setDirty" | "locked" | "scriptView" | "setScriptView" | "scriptScenes"
>) {
  return (
    <Card className="p-3">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <span className="text-micro font-medium text-ink-300">本集正文</span>
        <span className="text-micro text-ink-500">
          {script.replace(/\s/g, "").length} 字 · {scriptScenes.length} 场 ·{" "}
          {(() => {
            const n = script.replace(/\s/g, "").length;
            const sec = Math.round(n / 3.3); // 约 200 字/分钟
            const tone = sec > 120 ? "text-amber-400" : sec < 25 ? "text-ink-500" : "text-emerald-400/80";
            return <span className={tone}>≈ {sec} 秒{tone === "text-amber-400" ? "（偏长）" : sec < 25 ? "（偏短）" : ""}</span>;
          })()}
        </span>
        {locked ? <Badge tone="ok">已定稿</Badge> : null}
        <div className="ml-auto flex overflow-hidden rounded bg-ink-850">
          <button
            type="button"
            className={cn("px-2 py-1 text-micro", scriptView === "scene" ? "bg-ink-800 text-ink-100" : "text-ink-400 hover:text-ink-200")}
            onClick={() => setScriptView("scene")}
          >
            分场阅读
          </button>
          <button
            type="button"
            className={cn("px-2 py-1 text-micro", scriptView === "raw" ? "bg-ink-800 text-ink-100" : "text-ink-400 hover:text-ink-200")}
            onClick={() => setScriptView("raw")}
          >
            原文编辑
          </button>
        </div>
      </div>

      {scriptView === "raw" ? (
        <Textarea
          rows={24}
          readOnly={locked}
          className={locked ? "text-ink-400" : undefined}
          value={script}
          onChange={(e) => {
            setScript(e.target.value);
            setDirty(true);
          }}
          placeholder={"场景一 山门 · 夜 · 外\n\n外卖员（扛着保温箱）：您点的渡劫套餐到了。"}
        />
      ) : scriptScenes.length === 0 ? (
        <div className="rounded-md bg-ink-950/40 px-3 py-6 text-center text-micro text-ink-500">
          还没有正文：点上方「生成正文」，或切到「原文编辑」直接粘贴。
        </div>
      ) : (
        <div className="space-y-2">
          {scriptScenes.map((sc, i) => (
            <div key={i} className="rounded-md bg-ink-950/40 p-3">
              <div className="mb-1.5 flex items-center gap-2">
                <Badge tone="neutral">{i + 1}</Badge>
                <span className="text-micro font-medium text-ink-200">{sc.title || `第 ${i + 1} 场`}</span>
              </div>
              <div className="space-y-1.5">
                {sc.beats.map((b, j) =>
                  b.kind === "line" ? (
                    <div key={j} className="flex flex-wrap items-baseline gap-2">
                      <span className="shrink-0 text-micro font-medium text-ember-300">{b.who}</span>
                      <span className="rounded-md bg-white/6 px-2 py-1 text-body leading-6 text-ink-100">{b.text}</span>
                    </div>
                  ) : (
                    <p key={j} className="text-micro leading-5 text-ink-400">
                      {b.text}
                    </p>
                  ),
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}