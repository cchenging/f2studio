/**
 * 立项与设定页 · 「全剧分集大纲」块（生成 → 卡片校准 → 按规划建集 → 下一步）。
 */
import { Loader2, Plus, Save, Sparkles } from "lucide-react";
import { Button, Card, Field, Input, Textarea } from "../../../../components/ui";
import { BlockedHint } from "../../../../components/BlockedHint";
import { SubmitForecast } from "../../../../components/SubmitForecast";
import { NextStep, Pick } from "../../../../components/writing/parts";
import { EP_COUNT_PRESETS } from "../../../../lib/writing/shared";

export function PrepPlanCard({
  episodeCount,
  hasPlan,
  epCount,
  planDraft,
  planParsed,
  planIssues,
  planBlocked,
  genPlanBlocked,
  genPlanBlockedHint,
  planFormatText,
  busy,
  onEpCount,
  onPlanDraft,
  onGenPlan,
  onApplyPlan,
  onEditRow,
  onAppendRow,
  onGotoScript,
}: {
  episodeCount: number;
  hasPlan: boolean;
  epCount: string;
  planDraft: string;
  planParsed: {
    rows: Array<{ index: number; title: string; plot: string; hook: string }>;
    skipped: Array<{ reason: string; line: string }>;
  };
  planIssues: Array<{ message: string }>;
  planBlocked: string | null;
  genPlanBlocked: string | null;
  genPlanBlockedHint: string | null;
  planFormatText: string;
  busy: string;
  onEpCount: (v: string) => void;
  onPlanDraft: (v: string) => void;
  onGenPlan: () => void;
  onApplyPlan: () => void;
  onEditRow: (idx: number, patch: Partial<{ title: string; plot: string; hook: string }>) => void;
  onAppendRow: () => void;
  onGotoScript: () => void;
}) {
  const hasEpisodes = episodeCount > 0;
  const hasDraft = planDraft.trim().length > 0 || planParsed.rows.length > 0 || planParsed.skipped.length > 0;
  return (
    <div className="space-y-3">
      <Card className="space-y-3 p-3">
        {hasEpisodes ? (
          <div className="rounded-md bg-ink-950/40 px-3 py-2 text-micro leading-5 text-ink-400">
            已有 {episodeCount} 集。重新生成规划只会改下方草稿，不会自动覆盖或删除已有剧集；确认后再点「更新剧集」。
          </div>
        ) : null}
        <div className="flex flex-wrap items-end gap-3">
          <Field label="计划集数（只用于生成规划）">
            <div className="flex items-center gap-1">
              <Input className="w-[92px]" value={epCount} onChange={(e) => onEpCount(e.target.value)} inputMode="numeric" />
              {EP_COUNT_PRESETS.map((v) => (
                <Pick key={v} label={`${v} 集`} active={epCount === v} onClick={() => onEpCount(v)} />
              ))}
            </div>
          </Field>
          <Button
            variant="primary"
            disabled={busy === "plan" || !!genPlanBlocked}
            title={genPlanBlocked ?? "生成整季分集规划（只出预览，确认后再落库）"}
            onClick={onGenPlan}
          >
            {busy === "plan" ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
            {busy === "plan" ? "生成中…" : hasEpisodes ? "重新生成分集规划" : "整季生成分集规划"}
          </Button>
          {/* P0-2 提交预告：一次整季规划 = 1 条文本调用 */}
          <SubmitForecast kind="text" tasks={1} unit="条调用" />
          {/* 禁用原因写在按钮旁边：只挂 title 的话用户看不到，会以为「点了没反应」 */}
          <BlockedHint reason={genPlanBlockedHint} truncate />
          {planParsed.rows.length > 0 || busy === "apply" ? (
            <Button
              disabled={busy === "apply" || !!planBlocked}
              title={planBlocked ?? `把下面 ${planParsed.rows.length} 集写入项目（同号视为更新）`}
              onClick={onApplyPlan}
            >
              <Save size={14} />{" "}
              {busy === "apply"
                ? "写入中…"
                : hasEpisodes
                  ? `按规划更新剧集（${planParsed.rows.length} 集）`
                  : `整季按规划建 ${planParsed.rows.length} 集`}
            </Button>
          ) : null}
          {/* P0-3 禁用原因内联：灰按钮旁直接写原因，不靠悬停 */}
          {!hasEpisodes || hasDraft ? <BlockedHint reason={planBlocked} truncate /> : null}
          {hasDraft ? <span className="text-micro text-ink-500">{planFormatText}</span> : null}
        </div>

        {hasEpisodes && !hasDraft ? (
          <p className="text-micro leading-5 text-ink-500">
            当前没有待写入的新规划，已建好的 {episodeCount} 集不受影响。要调整分集时再点「重新生成分集规划」。
          </p>
        ) : null}

        {planIssues.length > 0 ? (
          <div className="rounded-md bg-ink-900/70 px-3 py-2 text-micro leading-5 text-ink-100">
            建集校验发现 {planIssues.length} 个问题，改好才能落库：
            <ul className="mt-1 list-disc pl-5">
              {planIssues.slice(0, 5).map((i, k) => (
                <li key={k}>{i.message}</li>
              ))}
            </ul>
          </div>
        ) : null}

        {/* PRD 页面 2「全剧分集大纲卡片」：一集一张卡，标题 / 剧情 / 钩子都能直接改，底部可追加一集 */}
        {planParsed.rows.length > 0 ? (
          <div className="max-h-[460px] space-y-2 overflow-y-auto pr-1">
            {planParsed.rows.map((r) => (
              <div key={r.index} className="rounded-md bg-ink-950/40 p-2">
                <div className="flex items-center gap-2">
                  <span className="shrink-0 rounded bg-white/8 px-1 py-0.5 text-micro text-ink-300">第 {r.index} 集</span>
                  <Input
                    className="h-7 flex-1 text-micro"
                    defaultValue={r.title}
                    key={`t-${r.index}-${r.title}`}
                    placeholder="本集标题（≤10 字）"
                    onBlur={(e) => onEditRow(r.index, { title: e.target.value })}
                  />
                </div>
                <Textarea
                  rows={2}
                  className="mt-1.5 text-micro leading-5"
                  defaultValue={r.plot}
                  key={`p-${r.index}-${r.plot}`}
                  placeholder="本集剧情一句话"
                  onBlur={(e) => onEditRow(r.index, { plot: e.target.value })}
                />
                <Input
                  className="mt-1.5 h-7 text-micro"
                  defaultValue={r.hook}
                  key={`h-${r.index}-${r.hook}`}
                  placeholder="结尾钩子一句话"
                  onBlur={(e) => onEditRow(r.index, { hook: e.target.value })}
                />
              </div>
            ))}
            <Button size="sm" variant="ghost" onClick={onAppendRow} title="在末尾补一集空白模板，填完点「按规划建集」">
              <Plus size={12} /> 追加一集
            </Button>
          </div>
        ) : null}

        <details className="rounded-md bg-ink-950/30 px-2 py-1">
          <summary className="cursor-pointer text-micro text-ink-400">规划原文（高级：直接改文本，改完自动重新解析）</summary>
          <div className="pt-1.5">
            <Textarea
              rows={10}
              className="font-mono text-micro leading-6"
              value={planDraft}
              onChange={(e) => onPlanDraft(e.target.value)}
              placeholder={"第1集|保温箱渡劫|主角被误认邪修|山门崩塌露出界门\n第2集|误认邪修|执法者追上门|保温箱里掉出灵果"}
            />
          </div>
        </details>
        {planParsed.skipped.length > 0 ? (
          <p className="text-micro text-ink-500">
            跳过 {planParsed.skipped.length} 行：
            {planParsed.skipped
              .slice(0, 3)
              .map((s) => `${s.reason}「${s.line.slice(0, 16)}${s.line.length > 16 ? "…" : ""}」`)
              .join("；")}
          </p>
        ) : null}
      </Card>
      <NextStep
        done={hasPlan}
        doneText={`已建 ${episodeCount} 集，切到「剧本正文」逐集写大纲与正文。`}
        todoText={
          planParsed.rows.length
            ? "规划还没落库：点上方「按规划建集」才算出分集。"
            : "还没有分集规划：先生成或手写规划，再点「按规划建集」。"
        }
        todoHint="先写故事梗概 → 生成分集规划 → 核对每一集 → 按规划建立剧集"
        actionLabel="下一步：剧本创作"
        onClick={onGotoScript}
      />
    </div>
  );
}
