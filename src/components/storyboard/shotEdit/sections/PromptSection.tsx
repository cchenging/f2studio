/** ⑤ 提示词：来源标记决定重建时会不会被模型输出覆盖（D3） */
import { useState } from "react";
import type React from "react";
import { Loader2, RefreshCw, Sparkles } from "lucide-react";
import { Button, Field, Textarea } from "../../../ui";
import { api, type Project, type Shot } from "../../../../lib/api";
import { checkReworkInstruction } from "../../../../lib/shotRework";

export function PromptSection({
  editing,
  setEditing,
  project,
  pbBusy,
  previewShotPrompt,
  onReworkDone,
}: {
  editing: Partial<Shot> | null;
  setEditing: React.Dispatch<React.SetStateAction<Partial<Shot> | null>>;
  project: Project | null;
  pbBusy: string;
  previewShotPrompt: (kind: "image" | "video") => unknown;
  onReworkDone?: () => Promise<void> | void;
}) {
  const [instruction, setInstruction] = useState("");
  const [reworkBusy, setReworkBusy] = useState(false);
  const [reworkMsg, setReworkMsg] = useState("");
  const rework = async () => {
    const sid = String(editing?.id ?? "").trim();
    const hint = checkReworkInstruction(instruction);
    if (hint) {
      setReworkMsg(hint);
      return;
    }
    setReworkBusy(true);
    setReworkMsg("");
    try {
      const res = await api.shotReworkPrompt(sid, instruction);
      if (!res.written) {
        setReworkMsg(res.skipped || res.message || "手改稿未覆盖");
        await onReworkDone?.();
        return;
      }
      await api.imageGenerate(sid, undefined, undefined, undefined, true);
      setInstruction("");
      setReworkMsg(`已按这句话只重出第 ${Number(editing?.index_no)} 镜，其余镜头未动`);
      await onReworkDone?.();
    } catch (e) {
      setReworkMsg(`单镜返工失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setReworkBusy(false);
    }
  };

  return (
        <section className="space-y-2">
          <h4 className="text-micro font-medium tracking-wider text-ink-500">提示词</h4>
          {/* G-28：镜头内一句话返工（只重建该镜提示词并重出该镜图） */}
          <div className="space-y-1 rounded-ctl border border-ink-800 bg-ink-900/40 p-2">
            <div className="flex items-center gap-1.5 text-micro text-ink-300">
              <Sparkles size={12} /> 一句话改这一镜
              <span className="text-ink-500">例：「把这镜改成黄昏」；其余镜头不动</span>
            </div>
            <div className="flex items-center gap-1.5">
              <input
                value={instruction}
                disabled={reworkBusy || !editing?.id}
                onChange={(e) => setInstruction(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void rework();
                }}
                placeholder="把这镜改成黄昏 / 特写俯拍 / 夜色雨中…"
                className="min-w-0 flex-1 rounded-ctl border border-ink-700 bg-ink-950 px-2 py-1 text-body text-ink-100 placeholder:text-ink-600"
              />
              <Button
                size="sm"
                variant="primary"
                disabled={reworkBusy || !editing?.id}
                onClick={() => void rework()}
                title="只重建该镜提示词并重出该镜图，不批量、不动其它镜头"
              >
                {reworkBusy ? <Loader2 size={12} className="animate-spin" /> : null}
                {reworkBusy ? "返工中…" : "改这一镜"}
              </Button>
            </div>
            {reworkMsg ? <div className="text-micro text-ink-400">{reworkMsg}</div> : null}
          </div>
          <Field label="出图提示词" hint={`画风前缀会自动加在最前：${String(project?.style_prompt ?? "（未设置）")}`}>
            <div className="mb-1 flex items-center gap-2 text-micro">
              {Number(editing?.prompt_auto ?? 1) === 0 ? (
                <>
                  <span className="rounded border border-sky-700/60 bg-sky-950/40 px-1.5 py-0.5 text-sky-300">手改 · 重拆不覆盖</span>
                  <button
                    type="button"
                    className="text-ink-400 underline decoration-dotted hover:text-ink-200"
                    onClick={() => setEditing((s) => ({ ...(s ?? {}), prompt_auto: 1 }))}
                  >
                    改回自动
                  </button>
                </>
              ) : (
                <span className="rounded border border-ink-700 bg-ink-900/60 px-1.5 py-0.5 text-ink-400">自动 · 重拆会覆盖</span>
              )}
            </div>
            <div className="mb-1 flex flex-wrap items-center gap-2 text-micro">
              <Button
                size="sm"
                variant="ghost"
                className="h-6 px-2 text-micro"
                disabled={!editing?.id || pbBusy !== ""}
                onClick={() => void previewShotPrompt("image")}
                title={
                  !editing?.id
                    ? "先保存镜头，再重组提示词"
                    : "按七段结构（主体 / 造型 / 动作表情 / 场景陈设 / 景别构图 / 光位 / 画风）重新组装出图提示词：先预览七段与字数，确认后才写入"
                }
              >
                {pbBusy === "image" ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}{" "}
                重组提示词
              </Button>
              <span className="text-ink-500">
                先预览再写入；这段是「手改」时组装器不会覆盖
              </span>
            </div>
            <Textarea
              rows={4}
              value={String(editing?.prompt ?? "")}
              onChange={(e) =>
                // 人手敲过就转成「手改」，否则下一次重拆会把它静默冲掉
                setEditing((s) => ({ ...(s ?? {}), prompt: e.target.value, prompt_auto: 0 }))
              }
            />
          </Field>
          <Field label="生视频提示词" hint="写运镜方向与速度、动作起止、物理细节；留空则生视频时回落上面的出图提示词">
            <div className="mb-1 flex items-center gap-2 text-micro">
              {Number(editing?.video_prompt_auto ?? 1) === 0 ? (
                <>
                  <span className="rounded border border-sky-700/60 bg-sky-950/40 px-1.5 py-0.5 text-sky-300">手改 · 重拆不覆盖</span>
                  <button
                    type="button"
                    className="text-ink-400 underline decoration-dotted hover:text-ink-200"
                    onClick={() => setEditing((s) => ({ ...(s ?? {}), video_prompt_auto: 1 }))}
                  >
                    改回自动
                  </button>
                </>
              ) : (
                <span className="rounded border border-ink-700 bg-ink-900/60 px-1.5 py-0.5 text-ink-400">自动 · 重拆会覆盖</span>
              )}
            </div>
            <div className="mb-1 flex flex-wrap items-center gap-2 text-micro">
              <Button
                size="sm"
                variant="ghost"
                className="h-6 px-2 text-micro"
                disabled={!editing?.id || pbBusy !== ""}
                onClick={() => void previewShotPrompt("video")}
                title={
                  !editing?.id
                    ? "先保存镜头，再重组提示词"
                    : "按生视频结构（主体 / 动作 / 情绪 / 机位运动 / 时长 / 排除项）重新组装：先预览字数，确认后才写入"
                }
              >
                {pbBusy === "video" ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}{" "}
                重组提示词
              </Button>
              <span className="text-ink-500">先预览再写入；留空时生视频会回落出图提示词</span>
            </div>
            <Textarea
              rows={4}
              value={String(editing?.video_prompt ?? "")}
              onChange={(e) =>
                setEditing((s) => ({ ...(s ?? {}), video_prompt: e.target.value, video_prompt_auto: 0 }))
              }
            />
          </Field>
        </section>
  );
}
