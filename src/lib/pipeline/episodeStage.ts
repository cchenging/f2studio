import { api, type Character, type Episode, type LlmResult, type Project, type SettingPayload, type Shot } from "../api";
import { contentHash } from "../hash";

/* -------------------------------------------------------------- 单集执行 */

/**
 * 单集执行的分段开关（只影响「跑哪几段」，不改任何一段内部逻辑）：
 * - `"script"`：只跑大纲 + 正文（供 runProject 的第二段用，此时还没定稿锁可言）；
 * - `"produce"`：只跑定妆门控 + 分镜/出图/生视频（兼容旧调用：一次做完所有下游）；
 * - `"shots"`：只跑定妆门控 + 分镜，不跑出图/生视频（供 runProject 拆分后的「审查前」段用）；
 * - `"media"`：只跑出图/生视频，不跑定妆门控/分镜（供 runProject 拆分后的「审查后」段用）；
 * - `"all"`（默认）：全跑 —— **不传时行为与改造前完全一致**。
 */
export type EpisodePhase = "script" | "produce" | "shots" | "media" | "all";

/**
 * 变更台账：**批量/自动化路径同样要记账**。
 *
 * 2026-12-16 之前记账只写在手点路径（WritingView / StoryboardView / SettingPanel），
 * 而用户实际生产走的是批量流水线与导入 —— 结果 working_changes 长期 0 行，
 * 前端「已修改 N 处，点击【按新意见重做】」根本没有数据源。
 */
export async function recordChange(input: {
  resourceType: "episode" | "shot" | "project";
  resourceId: string;
  field: string;
  changeType: string;
  summary: string;
  before: string;
  after: string;
  resourcePath: string;
}) {
  if (input.before === input.after) return;
  try {
    await api.wcRecord({
      resourceType: input.resourceType,
      resourceId: input.resourceId,
      field: input.field,
      changeType: input.changeType,
      summary: input.summary,
      oldText: input.before,
      newText: input.after,
      baseVersion: contentHash(input.before),
      resourcePath: input.resourcePath,
      source: "pipeline",
    });
  } catch (e) {
    // 台账失败不阻塞生产，但绝不静默 —— 否则下次还是「表里 0 行、没人知道为什么」
    console.warn("[pipeline] 变更台账写入失败", input.resourceType, input.resourceId, input.field, e);
  }
}

/** 版本快照：批量生成也要留可回退的一版（此前只有手点保存 / 单点 AI 生成才有 version）。 */
export async function snapshotEpisode(episode: Episode, note: string, body: { outline?: string; script?: string }) {
  if (!String(body.outline ?? "").trim() && !String(body.script ?? "").trim()) return;
  try {
    await api.scriptVersionSave({
      projectId: String(episode.project_id),
      episodeId: String(episode.id),
      outline: body.outline,
      script: body.script,
      kind: "history",
      source: "ai_generate",
      title: String(episode.title ?? ""),
      note,
      episodeNo: Number(episode.index_no),
    });
  } catch (e) {
    console.warn("[pipeline] 版本快照失败", String(episode.id), e);
  }
}
