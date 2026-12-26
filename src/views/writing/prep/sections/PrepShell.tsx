/**
 * 立项与设定页 · 右侧主体（提示条 + 全局设定 + 故事梗概/分集规划左右分栏）。
 */
import type { PrepPage } from "../usePrepPage";
import { PrepPlanCard } from "./PrepPlanCard";
import { PrepSettingBar } from "./PrepSettingBar";
import { PrepStoryCard } from "./PrepStoryCard";

export function PrepShell({ page }: { page: PrepPage }) {
  const { project, episodes, state, derived, actions, onGotoScript } = page;

  return (
    <section className="f2-panel col-start-2 flex min-h-0 min-w-0 flex-col overflow-y-auto">
      <div className="space-y-3 p-3">
        {state.err ? (
          <div className="rounded-md bg-ink-900/70 px-3 py-2 text-micro leading-5 text-ink-100">{state.err}</div>
        ) : null}
        {state.info ? (
          <div className="rounded-md bg-ink-850/60 px-3 py-2 text-micro leading-5 text-ink-300">{state.info}</div>
        ) : null}

        {/* —— 全局设定：题材调性 / 目标平台 / 一句话梗概（项目级输入，aid 项目配置页无此区，暂寄此处） —— */}
        <PrepSettingBar
          genre={state.genre}
          platform={state.platform}
          brief={state.brief}
          onGenreChange={state.setGenre}
          onPickGenre={(v) => {
            state.setGenre(v);
            void actions.applyBase({ genre: v });
          }}
          onPlatformChange={state.setPlatform}
          onPickPlatform={(v) => {
            state.setPlatform(v);
            void actions.applyBase({ platform: v });
          }}
          onBriefChange={state.setBrief}
        />

        {/* —— 下部：左「总策划案（梗概 + 卖点）」右「全剧分集大纲」（PRD 页面 2 的左右分栏） —— */}
        <div className="grid items-start gap-3 xl:grid-cols-2">
          <PrepStoryCard
            savedTopic={String(project?.topic ?? "")}
            topicDraft={state.topicDraft}
            sellingDraft={state.sellingDraft}
            hasTopic={derived.hasTopic}
            busy={state.busy}
            savedTopicStatus={derived.savedTopicStatus}
            onTopicChange={state.setTopicDraft}
            onSellingChange={state.setSellingDraft}
            onSaveStory={() => void actions.saveStory()}
          />

          {state.step === "plan" ? (
            <PrepPlanCard
              episodeCount={episodes.length}
              hasPlan={derived.hasPlan}
              epCount={state.epCount}
              planDraft={state.planDraft}
              planParsed={derived.planParsed}
              planIssues={derived.planIssues}
              planBlocked={derived.planBlocked}
              genPlanBlocked={derived.genPlanBlocked}
              genPlanBlockedHint={derived.genPlanBlockedHint}
              planFormatText={derived.planFormatText}
              busy={state.busy}
              onEpCount={state.setEpCount}
              onPlanDraft={state.setPlanDraft}
              onGenPlan={() => void actions.genPlanDraft()}
              onApplyPlan={() => void actions.applyPlan()}
              onEditRow={actions.editPlanRow}
              onAppendRow={actions.appendPlanRow}
              onGotoScript={onGotoScript}
            />
          ) : null}
        </div>
      </div>
    </section>
  );
}