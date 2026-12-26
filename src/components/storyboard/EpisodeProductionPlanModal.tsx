import { Loader2, RefreshCw } from "lucide-react";
import { Button, Modal } from "../ui";
import { cn } from "../../lib/utils";
import { ACTIONS, actionLabel } from "../../lib/actions";
import { healthWordText } from "../../lib/health/tokens";

/**
 * 本集生产向导（从 StoryboardView 外提）：状态总览 / 按 steps 的待办 / 合成前检查。
 * 计划数据与执行仍由 StoryboardView 持有（loadPlan / runStep），这里只渲染与派发跳转。
 */
export interface EpisodeProductionPlanModalProps {
  planOpen: any;
  planBusy: any;
  planErr: any;
  plan: any;
  episode: any;
  setPlanOpen: any;
  loadPlan: any;
  runStep: any;
}

export function EpisodeProductionPlanModal(props: EpisodeProductionPlanModalProps) {
  const { planOpen, planBusy, planErr, plan, episode, setPlanOpen, loadPlan, runStep } = props;
  /** 待办步骤列表来自计划本身（plan.steps） */
  const steps = plan?.steps;

  return (
  <Modal
    open={planOpen}
    size="lg"
    title={`${ACTIONS.producePlan.label} · 第 ${Number(episode?.index_no ?? 0)} 集`}
    onClose={() => setPlanOpen(false)}
    footer={
      <>
        <Button variant="ghost" disabled={planBusy} onClick={() => setPlanOpen(false)}>
          关闭
        </Button>
        <Button variant="ghost" disabled={planBusy} onClick={() => void loadPlan()}>
          {planBusy ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />} 刷新
        </Button>
        <Button
          variant="primary"
          disabled={!plan?.can_compose}
          onClick={() => {
            setPlanOpen(false);
            window.dispatchEvent(new CustomEvent("f2-goto", { detail: "compose" }));
          }}
          title={plan?.can_compose ? "本集每一镜都能进合成" : "还有镜头不可合成，先按上面的待办补齐"}
        >
          去合成页
        </Button>
      </>
    }
  >
    {planErr ? (
      <div className="rounded border border-red-900/60 bg-red-950/20 px-2 py-1.5 text-micro text-red-300">{planErr}</div>
    ) : null}
    {planBusy && !plan ? (
      <div className="flex items-center gap-2 px-1 py-6 text-note text-ink-400">
        <Loader2 size={14} className="animate-spin" /> 正在统计本集生产状态…
      </div>
    ) : null}

    {plan ? (
      <>
        {/* ① 状态总览 */}
        <div>
          <div className="mb-1 text-micro font-medium tracking-wider text-ink-500">① 状态总览</div>
          <div className="flex flex-wrap gap-1.5 text-micro">
            {[
              ["镜头", plan.stats.total, "neutral"],
              ["分镜齐全", plan.stats.scripted, plan.stats.scripted === plan.stats.total ? "ok" : "warn"],
              ["已绑角色", plan.stats.bound, plan.stats.unbound > 0 ? "warn" : "ok"],
              ["角色就绪", plan.stats.cast_ready, "neutral"],
              ["正式静帧", plan.stats.image_ok, "ok"],
              ["图为草案的静帧", plan.stats.image_draft, plan.stats.image_draft > 0 ? "warn" : "neutral"],
              ["无静帧", plan.stats.no_image, plan.stats.no_image > 0 ? "warn" : "ok"],
              ["已配音", plan.stats.audio_ok, "neutral"],
              ["已生视频", plan.stats.video_ok, "neutral"],
              ["可进合成", `${plan.stats.can_compose}/${plan.stats.total}`, plan.can_compose ? "ok" : "warn"],
            ].map(([label, value, tone]) => (
              <span
                key={String(label)}
                className={cn(
                  "rounded border px-1.5 py-0.5",
                  tone === "ok"
                    ? "border-emerald-900/60 text-emerald-400/90"
                    : tone === "warn"
                      ? "border-amber-900/70 text-amber-400"
                      : "border-ink-700 text-ink-300",
                )}
              >
                {String(label)} {String(value)}
              </span>
            ))}
          </div>
        </div>

        {/* ② 待办（steps） */}
        <div>
          <div className="mb-1 text-micro font-medium tracking-wider text-ink-500">② 待办（按顺序做完即可合成）</div>
          <div className="space-y-1">
            {plan.steps.map((st: any) => (
              <div
                key={st.kind}
                className={cn(
                  "flex flex-wrap items-center gap-2 rounded border px-2 py-1.5 text-micro",
                  st.count === 0 ? "border-ink-800 bg-ink-950/30 text-ink-500" : "border-ink-700 bg-ink-950/50 text-ink-200",
                )}
              >
                <span className="w-[132px] shrink-0">{st.label}</span>
                <span className={st.count === 0 ? "text-emerald-400/80" : "text-amber-400"}>{st.count} 项</span>
                <span className="min-w-0 flex-1 truncate text-ink-500">
                  {st.count === 0
                    ? "已无待办"
                    : st.items.slice(0, 8).map((x: any) => String(x)).join("、") + (st.items.length > 8 ? " …" : "")}
                  {st.blocked && st.reason ? <span className="ml-2 text-amber-500/90">{st.reason}</span> : null}
                </span>
                <Button
                  size="sm"
                  variant="ghost"
                  className="shrink-0"
                  disabled={st.count === 0}
                  onClick={() => runStep(st.kind)}
                  title="跳到本页对应操作（不在这里一键跑完，过程可见可中断）"
                >
                  去做
                </Button>
              </div>
            ))}
          </div>
        </div>

        {/* ③ 合成前检查 */}
        <div
          className={cn(
            "rounded border px-2 py-1.5 text-micro leading-5",
            plan.can_compose
              ? "border-emerald-900/60 bg-emerald-950/20 text-emerald-300"
              : "border-amber-900/70 bg-amber-950/25 text-amber-300",
          )}
        >
          <div className="font-medium">
            ③ 合成前检查：{plan.can_compose ? "本集可以合成" : "还不能合成"}
          </div>
          {plan.can_compose ? (
            <div className="text-emerald-400/80">
              每一镜都有可用素材（有视频，或有不带草案的静帧）。去「合成」页即可渲染成片。
            </div>
          ) : (
            <div>
              不可合成的镜头：
              {plan.shots.filter((s: any) => !s.can_compose).length} 个
              <span className="ml-2">
                （第{" "}
                {plan.shots
                  .filter((s: any) => !s.can_compose)
                  .slice(0, 12)
                  .map((s: any) => Number(s.index_no))
                  .join("、")}
                {plan.shots.filter((s: any) => !s.can_compose).length > 12 ? " 等" : ""}{" "}
                镜）
              </span>
              {plan.blocked ? (
                <div className="text-amber-400/90">
                  门禁未通过：有角色的参考图没补齐，先做上面的「补齐角色提示词 / 生成并采用参考图」。
                </div>
              ) : null}
              <div className="text-amber-500/80">
                提示：{healthWordText("draft_image")}的镜头不进合成；给它补齐参考图后点「
                {actionLabel("genImage", "regen")}」即成正式。
              </div>
            </div>
          )}
        </div>
      </>
    ) : null}
  </Modal>
  );
}
