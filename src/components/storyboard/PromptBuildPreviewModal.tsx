import { Loader2, RefreshCw } from "lucide-react";
import { Button, Modal } from "../ui";
import { cn } from "../../lib/utils";

/**
 * 提示词重组预览（从 StoryboardView 外提）：dry_run 结果（七段结构 / 字数 / 被截断的段 / 体检告警），
 * 确认后才写入。数据由 pbPreview 持有，写入走 commitShotPrompt。
 */
export interface PromptBuildPreviewModalProps {
  pbOpen: any;
  pbPreview: any;
  pbBusy: any;
  pbErr: any;
  editing: any;
  setPbOpen: any;
  setPbErr: any;
  commitShotPrompt: any;
}

export function PromptBuildPreviewModal(props: PromptBuildPreviewModalProps) {
  const { pbOpen, pbPreview, pbBusy, pbErr, editing, setPbOpen, setPbErr, commitShotPrompt } = props;

  return (
  <Modal
    open={pbOpen && !!pbPreview}
    size="lg"
    title={`重组预览 · ${pbPreview?.target === "video" ? "生视频" : "出图"}提示词 · 第 ${Number(
      pbPreview?.index_no ?? editing?.index_no ?? 0,
    )} 镜`}
    onClose={() => {
      if (pbBusy === "") {
        setPbOpen(false);
        setPbErr("");
      }
    }}
    footer={
      <>
        <Button
          variant="ghost"
          disabled={pbBusy !== ""}
          onClick={() => {
            setPbOpen(false);
            setPbErr("");
          }}
        >
          取消
        </Button>
        <Button variant="primary" disabled={pbBusy !== ""} onClick={() => void commitShotPrompt()}>
          {pbBusy !== "" ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}{" "}
          {pbPreview?.target === "video" ? "确认写入并生视频" : pbPreview?.target === "image" ? "确认写入并出图" : "确认写入"}
        </Button>
      </>
    }
  >
    {pbPreview ? (
      <>
        <p className="text-micro leading-5 text-ink-400">
          这里只是预览，<span className="text-amber-300">还没有写入</span>。点右侧按钮 = 写回提示词并
          {pbPreview?.target === "video" ? "提交生视频任务" : "提交出图任务"}；
          若这段是「手改」稿（prompt_auto=0），后端会拒绝覆盖、只提示原因，不会提交任务。
        </p>

        {/* 用户视角结论放在最前：下面那一堆字数/区间/裁剪是技术细节，不必逐条读懂 */}
        <div
          className={
            pbPreview.checks.ok && pbPreview.missing_anchor.length === 0
              ? "rounded-card border border-emerald-900/60 bg-emerald-950/20 px-2.5 py-2 text-note text-emerald-300"
              : "rounded-card border border-amber-900/70 bg-amber-950/20 px-2.5 py-2 text-note text-amber-300"
          }
        >
          {pbPreview.checks.ok && pbPreview.missing_anchor.length === 0
            ? "这版提示词可以直接写入：字数落在区间内，没有缺素材的角色。"
            : pbPreview.missing_anchor.length > 0
              ? `建议先补素材再写入：${pbPreview.missing_anchor.join("、")} 还没有提示词，写进去出图也会漂。`
              : "这版提示词有告警：写入不会失败，但出图效果可能不稳，细节见下方。"}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-micro">
          <span
            className={cn(
              "rounded border px-1.5 py-0.5",
              pbPreview.checks.ok
                ? "border-emerald-900/60 text-emerald-400/90"
                : "border-amber-900/70 text-amber-400",
            )}
          >
            {pbPreview.len} 字 / 目标 {pbPreview.band.min}-{pbPreview.band.max}
          </span>
          <span className="text-ink-500">
            体检区间 {pbPreview.checks.min}-{pbPreview.checks.max} 字
          </span>
          <span className="text-ink-500">
            画风提示词{pbPreview.style_applied ? "已带" : "未设置（项目里没填 style_prompt）"}
          </span>
          {pbPreview.stale ? (
            <span className="text-amber-400/90" title="组装快照与当前素材不一致：字段改过但还没重装">
              快照已过期
            </span>
          ) : null}
          {pbPreview.missing_anchor.length > 0 ? (
            <span className="text-red-400" title="这些角色还没有提示词，出图会漂">
              缺提示词：{pbPreview.missing_anchor.join("、")}
            </span>
          ) : null}
        </div>

        {pbPreview.checks.issues.length > 0 ? (
          <div className="rounded border border-red-900/60 bg-red-950/20 px-2 py-1.5 text-micro leading-5 text-red-300">
            <div className="font-medium">硬告警（写入后仍会保留，建议先补素材）</div>
            <ul className="list-disc pl-4">
              {pbPreview.checks.issues.map((x: any, i: any) => (
                <li key={`${x}-${i}`}>{x}</li>
              ))}
            </ul>
          </div>
        ) : null}

        {pbPreview.checks.warnings.length > 0 ? (
          <div className="rounded border border-amber-900/70 bg-amber-950/20 px-2 py-1.5 text-micro leading-5 text-amber-300">
            <div className="font-medium">体检告警</div>
            <ul className="list-disc pl-4">
              {pbPreview.checks.warnings.map((x: any, i: any) => (
                <li key={`${x}-${i}`}>{x}</li>
              ))}
            </ul>
          </div>
        ) : null}

        {pbPreview.trimmed.length > 0 ? (
          <div className="rounded border border-ink-700 bg-ink-950/40 px-2 py-1.5 text-micro leading-5 text-ink-300">
            <div className="font-medium text-ink-200">超上限被裁剪的段</div>
            <ul className="list-disc pl-4">
              {pbPreview.trimmed.map((t: any) => (
                <li key={`${t.key}-${t.from}`}>
                  {pbPreview.parts.find((p: any) => p.key === t.key)?.label ?? t.key}：{t.from} 字 → {t.to} 字
                  （丢弃 {t.dropped} 字）
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        <div className="space-y-1">
          <div className="text-micro font-medium tracking-wider text-ink-500">
            七段结构（顺序即拼装顺序，空段不参与拼接）
          </div>
          {pbPreview.parts.map((p: any) => (
            <div
              key={p.key}
              className={cn(
                "rounded border px-2 py-1 text-micro leading-5",
                p.text ? "border-ink-800 bg-ink-950/30" : "border-dashed border-ink-800 text-ink-600",
                p.fallback ? "text-ink-400" : "",
              )}
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-ink-300">{p.label}</span>
                <span className="text-ink-600">{p.len} 字</span>
                {p.fallback ? <span className="text-amber-500/80">回落素材</span> : null}
                <span className="text-ink-700" title={`取材：${p.sources.join(" / ")}`}>
                  {p.sources.join(" · ")}
                </span>
              </div>
              <div className="whitespace-pre-wrap break-words text-ink-200">
                {p.text || "（这段没素材，拼接时会跳过）"}
              </div>
            </div>
          ))}
        </div>

        <div className="space-y-1">
          <div className="text-micro font-medium tracking-wider text-ink-500">最终提示词</div>
          <div className="max-h-40 overflow-auto whitespace-pre-wrap break-words rounded border border-ink-800 bg-ink-950/40 px-2 py-1.5 text-micro leading-5 text-ink-200">
            {pbPreview.prompt || "（空）"}
          </div>
        </div>

        {pbErr ? (
          <div className="rounded border border-red-900/60 bg-red-950/20 px-2 py-1.5 text-micro text-red-300">
            {pbErr}
          </div>
        ) : null}
      </>
    ) : null}
  </Modal>
  );
}
