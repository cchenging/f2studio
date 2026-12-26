/**
 * 技能包页 · 全文预览：标题 / 说明 / 绝对路径 / 字数 / 复制全文 / 注入点提示 + 正文。
 */
import { BookOpen, Copy } from "lucide-react";
import { Badge, Button, Card } from "../../../components/ui";
import { STAGE_NOTE, injectNote, joinPath } from "../shared";

export function SkillPreviewCard({
  dir,
  stageKey,
  title,
  file,
  chars,
  text,
  loading,
  injected,
  copied,
  onCopyText,
  onCopyPath,
}: {
  dir: string;
  stageKey: string;
  title: string;
  file: string;
  chars: number;
  text: string;
  loading: boolean;
  injected: boolean;
  copied: boolean;
  onCopyText: () => void;
  onCopyPath: () => void;
}) {
  const fullPath = stageKey ? joinPath(dir, file) : "";

  return (
    <Card className="flex min-w-0 flex-1 flex-col">
      <div className="flex shrink-0 items-start gap-2 px-3.5 py-2.5">
        <BookOpen size={13} className="mt-0.5 shrink-0 text-ink-500" />
        <div className="min-w-0">
          {/* 主信息：技能名 + 一句话说明 */}
          <div className="truncate text-body font-semibold text-ink-100">{title || "未选择阶段"}</div>
          <div className="truncate text-micro text-ink-400">
            {STAGE_NOTE[stageKey] ?? "阶段方法论"}
            {injected ? " · 本阶段生成时会注入" : " · 次级：本阶段不注入"}
          </div>
          {/* 次级信息：绝对路径（小字、弱色、可复制） */}
          <div className="mt-0.5 flex min-w-0 items-center gap-1.5">
            <span className="min-w-0 truncate font-mono text-micro text-ink-500" title={fullPath}>
              {fullPath || "-"}
            </span>
            <button
              className="f2-focus shrink-0 rounded px-1 text-micro text-ink-500 hover:text-ink-300"
              title="复制该阶段 md 的完整路径"
              onClick={onCopyPath}
            >
              <Copy size={10} />
            </button>
            <span className="shrink-0 text-micro text-ink-600">阶段键 {stageKey || "-"}</span>
          </div>
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          <Badge tone="neutral">{chars} 字</Badge>
          <Button size="sm" variant="outline" onClick={onCopyText} disabled={!text}>
            <Copy size={12} />
            {copied ? "已复制" : "复制全文"}
          </Button>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-auto px-3.5 py-3">
        {/* 该阶段到底注入到哪里：口径写实，别让人误以为改了 md 没生效 */}
        {stageKey ? (
          <div className="mb-2 rounded-md bg-ink-850/80 px-2.5 py-1.5 text-micro text-ink-400">
            {injectNote(stageKey)}
          </div>
        ) : null}
        {loading ? (
          <p className="text-micro text-ink-500">读取中…</p>
        ) : text ? (
          <pre className="whitespace-pre-wrap break-words text-body leading-[1.75] text-ink-200">{text}</pre>
        ) : (
          <p className="text-micro text-ink-500">该阶段暂无技能文本，生成时只会带上通用铁律。</p>
        )}
      </div>
    </Card>
  );
}