/**
 * 技能包页 · 阶段列表：主信息（技能名 + 一句话），路径与加载状态为次级信息。
 */
import { Badge } from "../../../components/ui";
import type { SkillList } from "../../../lib/api";
import { cn } from "../../../lib/utils";
import { STAGE_NOTE, fileNo, injectNote } from "../shared";

export function SkillList({
  items,
  stage,
  derivedStage,
  onStage,
}: {
  items: SkillList["items"];
  stage: string;
  derivedStage: string;
  onStage: (s: string) => void;
}) {
  return (
    <div className="max-h-[calc(100vh-160px)] w-[300px] shrink-0 space-y-0.5 overflow-y-auto pr-1">
      {items.map((it) => {
        const on = it.stage === stage;
        const injected = it.stage === derivedStage;
        const note = injectNote(it.stage);
        return (
          <button
            key={it.stage}
            onClick={() => onStage(it.stage)}
            title={
              injected
                ? `${STAGE_NOTE[it.stage] ?? it.file} —— 本阶段生成时会注入这一条。${note}`
                : `${note}（次级：本阶段流程不会用到，改了不影响当前这次生成）`
            }
            className={cn(
              "f2-focus flex w-full items-start gap-2 rounded-md px-2.5 py-1.5 text-left transition-colors",
              on
                ? "bg-ink-850"
                : "hover:bg-ink-850/60",
              // 本阶段实际注入的条目用琥珀底提亮，一眼能从列表里挑出来（无线框口径）
              injected && "bg-amber-950/40",
            )}
          >
            <span className={cn("mt-0.5 shrink-0 font-mono text-micro", on ? "text-ember-400" : "text-ink-600")}>
              {fileNo(it.file)}
            </span>
            <span className="min-w-0 flex-1">
              {/* 主信息：技能名 + 一句话说明 */}
              <span className="flex items-center gap-1.5">
                <span
                  className={cn(
                    "truncate text-body font-medium",
                    injected ? "text-amber-300" : on ? "text-ink-100" : "text-ink-400",
                  )}
                >
                  {it.title || it.file}
                </span>
                {injected ? (
                  <Badge tone="warn" className="shrink-0 px-1 py-0 text-micro">
                    本阶段注入
                  </Badge>
                ) : null}
              </span>
              <span className="mt-0.5 block truncate text-micro text-ink-500">
                {STAGE_NOTE[it.stage] ?? "阶段方法论"}
              </span>
              {/* 次级信息：文件名（小字、弱色） */}
              <span className="mt-0.5 flex items-center gap-1.5">
                <span className="truncate font-mono text-micro text-ink-500">{it.file}</span>
                <Badge tone={it.loaded ? "ok" : "err"} className="shrink-0 px-1 py-0 text-micro">
                  {it.loaded ? "已加载" : "缺失"}
                </Badge>
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
}