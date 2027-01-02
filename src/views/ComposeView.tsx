import { useCallback } from "react";
import { api } from "../lib/api";
import { Button, EmptyState, SectionTitle } from "../components/ui";
import { useComposePage } from "./compose/useComposePage";
import { gotoWorkspace } from "./compose/shared";
import { ComposeGapBanner } from "./compose/sections/ComposeGapBanner";
import { ComposeStage } from "./compose/sections/ComposeStage";
import { ComposeShotsTable } from "./compose/sections/ComposeShotsTable";
import { ComposeHistory } from "./compose/sections/ComposeHistory";
import { ComposeSidePanel } from "./compose/sections/ComposeSidePanel";
import { SubtitleAxisCard } from "./compose/sections/SubtitleAxisCard";
import { DialogueTriCheckCard } from "./compose/sections/DialogueTriCheckCard";
import { ReworkPackCard } from "./compose/sections/ReworkPackCard";
import { ProjectHealthCard } from "./compose/sections/ProjectHealthCard";
import { ComposeQaCard } from "./compose/sections/ComposeQaCard";
import { TimelineEditCard } from "./compose/sections/TimelineEditCard";
import { EpisodeInsightCard } from "./compose/sections/EpisodeInsightCard";
import { WorkOrderCard } from "./compose/sections/WorkOrderCard";
import { ConsistencyBoardCard } from "./compose/sections/ConsistencyBoardCard";
import { ReviewSheetCard } from "./compose/sections/ReviewSheetCard";

export function ComposeView({ focus }: { focus?: "audio" | "final" } = {}) {
  const { episode, state, derived, actions, load } = useComposePage(focus);

  /** 打开目录：浏览器预览模式下 api 会自行失败，这里吞掉即可（与拆前一致） */
  const openDirectory = useCallback((dir: string) => {
    if (dir) void api.openDirectory(dir).catch(() => undefined);
  }, []);

  /** 缩略图定位条：高亮该行并滚到「逐镜设置」里对应的那一行 */
  const focusShot = useCallback((id: string) => {
    state.setFocusShotId(id);
    const panel = document.getElementById("compose-shot-settings") as HTMLDetailsElement | null;
    if (panel) panel.open = true;
    requestAnimationFrame(() => {
      document.getElementById(`shotrow-${id}`)?.scrollIntoView({ block: "center", behavior: "smooth" });
    });
  }, [state.setFocusShotId]);

  if (!episode) {
    return <div className="rounded-card px-6 py-14 text-center text-body text-ink-500 bg-ink-850">先选一集剧集。</div>;
  }

  /** episode 上的上次成片字段（重开应用照样能看到上一次产出） */
  const lastCompose = episode.compose_path
    ? {
        path: String(episode.compose_path),
        at: String(episode.compose_at ?? ""),
        durationSec: Number(episode.compose_duration_sec ?? 0),
        voiceShots: Number(episode.compose_voice_shots ?? 0),
        subtitle: Number(episode.compose_subtitle ?? 0) === 1,
      }
    : null;

  return (
    <div className="space-y-3">
      {/* 2027-01-01：空标题带并入统一工具带（pageBand 固定 44px），剧集说明保留 */}
      <SectionTitle
        pageBand
        extra={
          <span className="shrink-0 text-micro text-ink-500">
            {episode ? `第${Number(episode.index_no)}集 · ${String(episode.title ?? "")}` : "未选剧集"}（剧集级 · 只合成这一集）
          </span>
        }
      />

      {state.shots.length === 0 ? (
        <EmptyState
          title="没有可合成的镜头"
          desc="这一集还没有镜头，所以暂时无片可合。先回「分镜制作」把正文拆成镜头。"
          action={
            <Button size="sm" variant="primary" onClick={() => gotoWorkspace("storyboard")}>
              去分镜建镜头
            </Button>
          }
        />
      ) : (
        <>
          {/* 合成前缺项横幅（标注 1）：整条可点，展开才看逐条缺项与跳转按钮 */}
          <ComposeGapBanner
            plan={state.plan}
            gaps={derived.gaps}
            activeCount={derived.active.length}
            open={state.gapBannerOpen}
            onToggle={() => state.setGapBannerOpen((v) => !v)}
          />

          <div className="grid grid-cols-1 gap-3 xl:grid-cols-[62fr_38fr]">
            {/* 左段：逐镜时间轴（主工作区） */}
            <div className="space-y-3">
              <ComposeStage
                previewAnchor={state.previewAnchor}
                resultAnchor={state.resultAnchor}
                flash={state.flash}
                result={state.result}
                previewUrl={derived.previewUrl}
                active={derived.active}
                focusShotId={state.focusShotId}
                onFocusShot={focusShot}
                err={state.err}
                busy={state.busy}
                imagedCount={derived.imagedCount}
                includeVoice={state.opts.includeVoice}
                silentShots={derived.silentShots}
                onOpenDirectory={openDirectory}
              />

              <details id="compose-shot-settings" className="rounded-card bg-ink-900/45 p-3">
                <summary className="cursor-pointer text-body font-medium text-ink-200">
                  逐镜修改（可选）：字幕时间、镜头顺序、单镜画面和配音
                </summary>
                <p className="mt-1 text-micro leading-5 text-ink-500">
                  精修某镜时再展开；点击上方缩略图会自动打开并定位到对应镜头。
                </p>
                <div className="mt-3 space-y-3">
                  {/* G-22：字幕逐句对轴 —— 复用 G-20 逐句时间码，微调起止时间并即时预览，保存后合成直接采用 */}
                  <SubtitleAxisCard episodeId={episode.id} previewUrl={derived.previewUrl} />
                  <TimelineEditCard episodeId={episode.id} shots={state.shots} onChanged={() => void load()} />
                  {/* 批次4-B：逐镜时间轴 —— 转场 / 字幕 / 音效下放到每一镜，覆盖整集默认 */}
                  <ComposeShotsTable
                    shots={state.shots}
                    skip={state.skip}
                    setSkip={state.setSkip}
                    drafts={state.drafts}
                    setDrafts={state.setDrafts}
                    updateShotField={actions.updateShotField}
                    commitDraft={actions.commitDraft}
                    resetTimeline={actions.resetTimeline}
                    customTransitionCount={derived.customTransitionCount}
                    hideSubtitleCount={derived.hideSubtitleCount}
                    sfxShotCount={derived.sfxShotCount}
                    focusShotId={state.focusShotId}
                    previewRef={state.previewRef}
                    total={derived.total}
                    readyCount={derived.readyCount}
                    imagedCount={derived.imagedCount}
                    active={derived.active}
                    voiced={derived.voiced}
                    production={derived.production}
                    plan={state.plan}
                  />
                </div>
              </details>

              <ComposeHistory
                composeState={derived.composeState}
                composeText={derived.composeText}
                composeDetail={derived.composeBadNode?.detail ?? ""}
                lastCompose={lastCompose}
                hasResult={!!state.result}
                onOpenDirectory={openDirectory}
              />
            </div>

            {/* 右段：合成参数栏（「音画同步」的聚焦落点：参数 + 合成按钮） */}
            <ComposeSidePanel
              controlAnchor={state.controlAnchor}
              flash={state.flash}
              opts={state.opts}
              setOpts={state.setOpts}
              bgmAssets={state.bgmAssets}
              blockReason={derived.blockReason}
              planBlocked={derived.planBlocked}
              busy={state.busy}
              episodeIndex={episode ? Number(episode.index_no) : null}
              activeCount={derived.active.length}
              total={derived.total}
              readyCount={derived.readyCount}
              imagedCount={derived.imagedCount}
              runCompose={actions.runCompose}
              cancelCompose={actions.cancelCompose}
              result={state.result}
            />
          </div>

          <details className="rounded-card bg-ink-900/45 p-3">
            <summary className="cursor-pointer text-body font-medium text-ink-200">
              检查与数据（可选）：成片质量、费用、耗时、返工和导出审片清单
            </summary>
            <p className="mt-1 text-micro leading-5 text-ink-500">
              辅助检查，不影响出片；有问题再展开。
            </p>
            <div className="mt-3 space-y-3">
              {/* G-24：单集累计数据洞察（复用 cost.rs 与 job/shot 数据） */}
              <EpisodeInsightCard episodeId={episode.id} />
              {/* NF-01：单集开工单（预计调用/耗时/必经/可跳过 + 跑完回填实际值） */}
              <WorkOrderCard episodeId={episode.id} />
              {/* NF-02：镜头一致性看板（同角色全部出图缩略一屏 · 差异高亮 · 一键重出该镜） */}
              <ConsistencyBoardCard projectId={String(episode.project_id ?? "")} episodeId={episode.id} />
              {/* NF-06：台词-字幕-配音三方对齐表（任一列变更即标红未同步） */}
              <DialogueTriCheckCard episodeId={episode.id} />
              {/* NF-04：一键返工包（审片反馈按镜聚合 · 成本护栏确认后一次性提交重出） */}
              <ReworkPackCard projectId={String(episode.project_id ?? "")} episodeId={episode.id} />
              {/* G-26：审片清单外发（每镜一行 · 时间码/摘要/反馈位 · 导出 md / html 发给他人对照成片） */}
              <ReviewSheetCard episodeId={episode.id} />
              {/* NF-03：项目健康分（五步流程加权 0-100 分 · 失分原因可点击跳到失分处） */}
              <ProjectHealthCard projectId={String(episode.project_id ?? "")} episodeId={episode.id} />
              {/* NF-14：成片质量自检（ffprobe/ffmpeg 输出时长 / 黑帧 / 静音段 / 字幕越界，逐项可跳转） */}
              <ComposeQaCard
                episodeId={episode.id}
                projectId={String(episode.project_id ?? "")}
                videoPath={state.result?.path || episode.compose_path || ""}
                refreshKey={state.result?.path || ""}
              />
            </div>
          </details>
        </>
      )}
    </div>
  );
}
