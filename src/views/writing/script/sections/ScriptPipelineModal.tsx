/**
 * 剧本正文页 · 批量处理抽屉：按作用域勾步骤、选范围（本集 / 全季）、续跑与重做、执行与中止、结果表。
 * 纯渲染：props 进、事件出，无 api 调用。
 */
import { Loader2, Sparkles, Square } from "lucide-react";
import type { Dispatch, SetStateAction } from "react";
import type { Episode } from "../../../../lib/api";
import { PIPELINE_STEPS, summarize, type GateInfo, type StepKey, type StepResult } from "../../../../lib/pipeline";
import { SCOPE_META, scoped } from "../../../../lib/scope";
import type { PipeRange } from "../../../../lib/writing/shared";
import { Badge, Button, Modal } from "../../../../components/ui";
import { BlockedHint } from "../../../../components/BlockedHint";
import { SubmitForecast } from "../../../../components/SubmitForecast";

export function ScriptPipelineModal({
  open,
  onClose,
  episodes,
  episode,
  epText,
  pipeSteps,
  setPipeSteps,
  pipeRange,
  setPipeRange,
  pipeRedo,
  setPipeRedo,
  pipeRunning,
  pipeMsg,
  pipeResults,
  paused,
  batchBlocked,
  pickedCount,
  onStart,
  onTogglePause,
  onAbort,
}: {
  open: boolean;
  onClose: () => void;
  episodes: Episode[];
  episode: Episode | null;
  epText: string;
  pipeSteps: Record<StepKey, boolean>;
  setPipeSteps: Dispatch<SetStateAction<Record<StepKey, boolean>>>;
  pipeRange: PipeRange;
  setPipeRange: (r: PipeRange) => void;
  pipeRedo: boolean;
  setPipeRedo: (v: boolean) => void;
  pipeRunning: boolean;
  pipeMsg: string;
  pipeResults: StepResult[];
  paused: boolean;
  batchBlocked: string | null;
  pickedCount: number;
  onStart: () => void;
  onTogglePause: () => void;
  onAbort: () => void;
}) {
  return (
    <Modal open={open} size="xl" title="批量处理" onClose={onClose}>
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-micro font-medium text-ink-300">批量执行</span>
          <span className="text-micro text-ink-400">按勾选顺序执行；已定稿的集不覆盖正文；参考图未确认停在分镜前。各步骤细节见按钮 tooltip。</span>
          {pipeRunning && pipeMsg ? <Badge tone="accent">{pipeMsg}</Badge> : null}
        </div>

        {/* 步骤按作用域分组：项目级做一次、门控、剧集级每集 —— 「这步跑几次」写在分组头上，不再靠每颗按钮上的徽章去猜 */}
        <div className="space-y-2">
          {(["project", "gate", "episode"] as const).map((sc) => {
            const rows = PIPELINE_STEPS.filter((s) => s.scope === sc);
            if (rows.length === 0) return null;
            return (
              <div key={sc} className="space-y-1">
                <div className="flex flex-wrap items-baseline gap-1">
                  <span className="text-micro font-medium text-ink-300">{SCOPE_META[sc].label}</span>
                  <span className="text-micro text-ink-500">{SCOPE_META[sc].hint}</span>
                </div>
                <div className="flex flex-wrap gap-1">
                  {rows.map((s) => {
                    const on = pipeSteps[s.key];
                    return (
                      <button
                        key={s.key}
                        type="button"
                        title={s.desc}
                        disabled={pipeRunning}
                        onClick={() => setPipeSteps((v) => ({ ...v, [s.key]: !v[s.key] }))}
                        className={
                          (on
                            ? "rounded bg-emerald-950/30 text-emerald-300"
                            : "rounded bg-ink-950/40 text-ink-500 hover:text-ink-300") +
                          " px-2 py-1 text-micro"
                        }
                      >
                        {on ? "+ " : ""}
                        {s.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>

        {/* 范围：卡片单选，与上方剧集选择器联动，选当前集时写明是哪一集 */}
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <button
            type="button"
            disabled={pipeRunning || !episode}
            onClick={() => setPipeRange("episode")}
            title={episode ? `只跑 ${epText}` : "当前没有选中剧集"}
            className={
              pipeRange === "episode"
                ? "rounded-md bg-emerald-950/20 px-3 py-2 text-left"
                : "rounded-md bg-ink-950/40 px-3 py-2 text-left"
            }
          >
            <div className="flex items-center gap-1 text-body font-medium text-ink-100">
              <span className={pipeRange === "episode" ? "text-emerald-400" : "text-ink-600"}>{pipeRange === "episode" ? "(x)" : "( )"}</span>
              {scoped("episode", "只跑", "")}：{epText}
            </div>
            <div className="mt-0.5 text-micro text-ink-500">与上方选中的剧集一致；勾了「分集规划」也只是更新集表，不改跑哪一集</div>
          </button>
          <button
            type="button"
            disabled={pipeRunning}
            onClick={() => setPipeRange("all")}
            title={`跑完全部 ${episodes.length} 集`}
            className={
              pipeRange === "all"
                ? "rounded-md bg-emerald-950/20 px-3 py-2 text-left"
                : "rounded-md bg-ink-950/40 px-3 py-2 text-left"
            }
          >
            <div className="flex items-center gap-1 text-body font-medium text-ink-100">
              <span className={pipeRange === "all" ? "text-emerald-400" : "text-ink-600"}>{pipeRange === "all" ? "(x)" : "( )"}</span>
              跑完全季：共 {episodes.length} 集
            </div>
            <div className="mt-0.5 text-micro text-ink-500">从第 1 集顺序跑到最后一集，连续两集全挂会自动停</div>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label
            className="flex items-center gap-1 text-micro text-ink-400"
            title="默认不重做已完成的内容：已有大纲 / 正文 / 分镜一律跳过（续跑语义，从失败那一步继续）。勾上才会按新上游重算并覆盖。"
          >
            <input
              type="checkbox"
              className="h-3.5 w-3.5 accent-ember-500"
              checked={pipeRedo}
              disabled={pipeRunning}
              onChange={(e) => setPipeRedo(e.target.checked)}
            />
            重做已完成步骤（默认续跑，不覆盖）
          </label>
          <Button
            size="sm"
            variant="primary"
            disabled={pipeRunning || !!batchBlocked}
            title={batchBlocked ?? `按上面的范围执行 ${pickedCount} 种步骤（每集 ×${pipeRange === "all" ? episodes.length : 1}）`}
            onClick={onStart}
          >
            {pipeRunning ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
            {pipeRunning ? "执行中…" : `执行 ${pickedCount} 种步骤（每集 ×${pipeRange === "all" ? episodes.length : 1}）`}
          </Button>
          {pipeRunning ? (
            <Button
              size="sm"
              variant="outline"
              title={paused ? "继续执行（从当前节点往下跑）" : "暂停：当前节点跑完后停住，不会中途截断一个 LLM 调用"}
              onClick={onTogglePause}
            >
              {paused ? "继续" : "暂停"}
            </Button>
          ) : null}
          {/* P0-3 禁用原因内联：灰按钮旁直接写首条原因，不靠悬停 */}
          <BlockedHint reason={batchBlocked} truncate />
          {/* P0-2 提交预告：批量执行按步骤×集数调用文本通道，先写清通道与量级 */}
          <SubmitForecast kind="text" tasks={pickedCount * (pipeRange === "all" ? episodes.length : 1)} unit="条调用" />
          <Button size="sm" disabled={!pipeRunning} title={pipeRunning ? "在当前镜头/当前集结束后停止" : "当前没有正在执行的任务"} onClick={onAbort}>
            <Square size={12} /> 中止
          </Button>
          {!pipeRunning && pipeResults.length ? <span className="text-micro text-ink-500">{summarize(pipeResults)}</span> : null}
        </div>

        {(() => {
          // 门控失败要显眼：直接列「还差谁」，并说明续跑不会重跑已完成步骤
          const gates = pipeResults.filter((r) => r.gate && !r.ok);
          if (gates.length === 0) return null;
          return (
            <div className="space-y-1 rounded-md bg-ink-900/70 px-3 py-2 text-micro leading-5 text-ink-100">
              {gates.map((r) => {
                const g = r.gate as GateInfo;
                return (
                  <div key={`${g.episode_id}-gate`}>
                    <div className="font-medium">
                      第 {g.episode_no} 集 · 参考图未确认（已采用参考图 {g.confirmed}/{g.total}），已停在分镜前
                    </div>
                    <div className="text-ink-300">
                      还差：{g.pending.map((p) => p.name).join("、") || "—"}
                      {g.unbound > 0 ? `；另有 ${g.unbound} 个镜头未绑定角色（门控无从判定）` : ""}
                    </div>
                    <div className="text-ink-400">
                      判定依据：{g.basis}（不看 ref_images）。补完参考图后直接点「执行」即可从这一步续跑，本集已有的大纲 / 正文不会重跑；
                      分镜页镜头卡的「定妆」抽屉里也能就地完成。
                    </div>
                  </div>
                );
              })}
            </div>
          );
        })()}

        {pipeResults.length ? (
          <div className="max-h-40 overflow-auto rounded-md bg-ink-950/40 p-2">
            <table className="w-full text-micro">
              <thead>
                <tr className="text-ink-400">
                  <th className="py-0.5 pr-2 text-left font-normal">集</th>
                  <th className="py-0.5 pr-2 text-left font-normal">步骤</th>
                  <th className="py-0.5 pr-2 text-left font-normal">结果</th>
                  <th className="py-0.5 text-left font-normal">明细</th>
                </tr>
              </thead>
              <tbody>
                {pipeResults.map((r, i) => (
                  <tr key={i} className="">
                    <td className="py-0.5 pr-2 font-mono text-ink-500">{r.episodeNo ? String(r.episodeNo).padStart(2, "0") : "—"}</td>
                    <td className="py-0.5 pr-2 text-ink-300">{r.label}</td>
                    <td className={r.ok ? "py-0.5 pr-2 text-emerald-400" : "py-0.5 pr-2 text-ember-300"}>{r.ok ? "OK" : "失败"}</td>
                    <td className="py-0.5 text-ink-400">{r.detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {pipeResults
              .filter((r) => r.step === "review" && r.rawText)
              .map((r, i) => (
                <details key={`review-${i}`} className="mt-2 pt-2">
                  <summary className="cursor-pointer text-micro text-ink-300">展开连戏审查报告（{r.rawText!.length} 字）</summary>
                  <pre className="whitespace-pre-wrap text-micro text-ink-300">{r.rawText}</pre>
                </details>
              ))}
          </div>
        ) : null}
      </div>
    </Modal>
  );
}