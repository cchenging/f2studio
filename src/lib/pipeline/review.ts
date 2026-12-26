import { api, type Character, type Episode, type LlmResult, type Project, type SettingPayload, type Shot } from "../api";
import { baseInputs, errText, labelOf } from "./shared";
import type { PipelineOpts, StepResult } from "./shared";

/* -------------------------------------------------------------- 连戏审查（项目级，出图前） */

/**
 * 审查输入的纯拼装函数：把「全季剧本 + 全季分镜」拼成 llm.rs 的 review 分支能直接读的两段文本/JSON。
 * - scripts：按集号升序，每集一块，分隔符固定 `--- 第N集 ---`（与 joinLockedScripts 同构）；
 * - shots_json：按「集号 → 镜号」排序的 JSON 数组，每镜带 episode_index / index_no / scene /
 *   description / dialogue / image_prompt / video_prompt，后端据此逐条定位并核对。
 * 纯函数、无副作用，便于单测直接断言拼接结果。
 */
export function buildReviewInputs(
  episodes: Episode[],
  shots: Shot[],
): { scripts: string; shots_json: string } {
  const ordered = [...episodes].sort((a, b) => Number(a.index_no) - Number(b.index_no));
  const scripts = ordered
    .filter((e) => String(e.script ?? "").trim().length > 0)
    .map((e) => {
      const no = Number(e.index_no);
      const label = Number.isFinite(no) ? `第${no}集` : String(e.title ?? "未编号集");
      return `--- ${label} ---\n\n${String(e.script ?? "").trim()}`;
    })
    .join("\n\n");

  const episodeNoById = new Map(ordered.map((e) => [String(e.id), Number(e.index_no)]));
  const episodeTitleById = new Map(ordered.map((e) => [String(e.id), String(e.title ?? "")]));
  const reviewShots = shots
    .filter((s) => !s.deleted_at)
    .slice()
    .sort((a, b) => {
      const ea = episodeNoById.get(String(a.episode_id)) ?? 0;
      const eb = episodeNoById.get(String(b.episode_id)) ?? 0;
      if (ea !== eb) return ea - eb;
      return Number(a.index_no) - Number(b.index_no);
    })
    .map((s) => {
      const no = episodeNoById.get(String(s.episode_id));
      // scene 不是 Shot 的独立文本列；后端/旧数据可能带 scene 文案，优先取它，否则用标题占位。
      const scene = String((s as unknown as { scene?: string }).scene ?? "").trim();
      const rawPrompt = String(s.prompt ?? "");
      return {
        episode_index: no ?? 0,
        episode_title: episodeTitleById.get(String(s.episode_id)) ?? "",
        index_no: Number(s.index_no),
        scene: scene || episodeTitleById.get(String(s.episode_id)) || "",
        description: String(s.description ?? ""),
        dialogue: String(s.dialogue ?? ""),
        image_prompt: String((s as unknown as { image_prompt?: string }).image_prompt ?? rawPrompt),
        video_prompt: String((s as unknown as { video_prompt?: string }).video_prompt ?? s.video_prompt ?? ""),
      };
    });

  return { scripts, shots_json: JSON.stringify(reviewShots) };
}

/**
 * 项目级连戏审查：收集所有集的正文与分镜，调一次 `review` 场景。
 * 返回纯文本报告放进 `rawText`，不写任何新表/新列（后端 agent 正在改 db.rs，这里只承载文本）。
 */
export async function runReview(
  opts: PipelineOpts & {
    episodes: Episode[];
    onEvent?: (ev: Record<string, unknown>) => void;
  },
): Promise<StepResult> {
  const { project, providerId, episodes, shouldStop, onProgress, onEvent } = opts;
  try {
    if (shouldStop?.()) {
      return { step: "review", label: labelOf("review"), ok: false, detail: "已中止" };
    }
    onProgress?.("全季连戏审查：收集剧本与分镜");
    // shot 表没有 project_id 列（只有 episode_id），按集批量取，避免 N 次往返串成一次失败。
    const allShots = (
      await Promise.all(
        episodes.map((e) => api.list<Shot>("shot", "episode_id", String(e.id))),
      )
    ).flat();
    const { scripts, shots_json } = buildReviewInputs(episodes, allShots);
    onProgress?.("全季连戏审查：模型核对中（出图前）");
    const r = await api.generate(
      "review",
      { ...baseInputs(project), scripts, shots_json },
      providerId,
      onEvent,
    );
    const text = String(r.text ?? "").trim();
    return {
      step: "review",
      label: labelOf("review"),
      ok: r.ok && text.length > 0,
      detail: r.ok
        ? `连戏审查报告已生成（${text.length} 字，见明细）`
        : `连戏审查调用失败：${r.parse_error ?? r.finish_reason ?? "上游未返回正文"}`,
      rawText: text,
    };
  } catch (e) {
    return {
      step: "review",
      label: labelOf("review"),
      ok: false,
      detail: `连戏审查失败：${errText(e)}`,
    };
  }
}
