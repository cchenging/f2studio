/**
 * 立项与设定页 · 派生层：纯计算，不发请求、不持状态。
 */
import { useMemo } from "react";
import type { Episode, Project } from "../../../lib/api";
import { describePlanFormat, parsePlanDetailed, validatePlanRows } from "../../../lib/plan";
import { blockedReason } from "../../../lib/scope";
import { STYLE_LIBRARY, type ProjectConfig } from "../../../lib/writing/shared";
import type { PrepState } from "./usePrepState";

export function usePrepDerived({
  project,
  episodes,
  state,
}: {
  project: Project | null;
  episodes: Episode[];
  state: PrepState;
}) {
  const { cfg, styleCat, providers, topicDraft, brief, planDraft, topicOptions, topicPick } = state;

  const currentStyle = STYLE_LIBRARY.find((s) => s.key === ((cfg as ProjectConfig).style_key ?? "")) ?? null;
  const listedStyles = styleCat === "全部" ? STYLE_LIBRARY : STYLE_LIBRARY.filter((s) => s.category === styleCat);

  const noProvider = providers.length === 0;
  const hasTopic = !!String(topicDraft.trim() || project?.topic || "").trim();
  /** 分集规划：只有真的建出集才算完成，规划原文只是草稿。 */
  const hasPlan = episodes.length > 0;

  const planParsed = useMemo(() => parsePlanDetailed(planDraft), [planDraft]);
  const planIssues = useMemo(() => validatePlanRows(planParsed.rows, episodes), [planParsed, episodes]);
  const planBlocked = blockedReason([
    { ok: planParsed.rows.length > 0, hint: "还没有可用规划：先点「生成整季分集规划」，或在下方文本框里手写" },
    {
      ok: planIssues.length === 0,
      hint: `规划有 ${planIssues.length} 个问题待修：${planIssues[0]?.message ?? ""}`,
    },
  ]);

  const genTopicBlocked = blockedReason([
    { ok: !!project, hint: "先在「项目」页新建一个项目" },
    { ok: !noProvider, hint: "还没有可用的文字模型：到「设置」添加一个文字模型" },
  ]);
  /** 当前采用的方案名：topicPick 指向候选数组里的那一项；0（或找不到）表示手写选题。 */
  const adoptedOption = topicPick > 0 ? topicOptions.find((o) => o.index === topicPick) : undefined;

  /** 分集规划按钮的禁用原因（与按钮 title 同源）。 */
  const genPlanBlocked = blockedReason([
    { ok: !!project, hint: "先在「项目」页新建一个项目" },
    { ok: !noProvider, hint: "还没有可用的文字模型：到「设置」添加一个文字模型" },
    { ok: hasTopic, hint: "还没有填写故事梗概：先在上方「故事梗概」写一段并保存" },
  ]);
  /** 禁用原因写在按钮旁边用的另一份文案（入口名不同，保持原文措辞）。 */
  const genPlanBlockedHint = blockedReason([
    { ok: !!project, hint: "先在「首页」立项" },
    { ok: !noProvider, hint: "还没有可用的文字模型：到「设置」配置" },
    { ok: hasTopic, hint: "先在上方「故事梗概」写一段并点「保存故事梗概」" },
  ]);

  /** 故事梗概卡右下角的保存状态一句话。 */
  const savedTopicStatus = (() => {
    const saved = String(project?.topic ?? "");
    const drafted = topicDraft.trim();
    if (!drafted) return "还没写：分集大纲会拒绝生成";
    if (drafted !== saved.trim()) return "有改动未保存：点左边按钮存进项目后才算数";
    return "已保存，分集大纲与正文都按这一段生成";
  })();

  const planFormatText = describePlanFormat(planParsed);

  return {
    currentStyle,
    listedStyles,
    noProvider,
    hasTopic,
    hasPlan,
    planParsed,
    planIssues,
    planBlocked,
    genTopicBlocked,
    adoptedOption,
    genPlanBlocked,
    genPlanBlockedHint,
    savedTopicStatus,
    planFormatText,
    briefText: brief,
  };
}

export type PrepDerived = ReturnType<typeof usePrepDerived>;