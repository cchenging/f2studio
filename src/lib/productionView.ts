/**
 * 统一「还缺什么」口径 —— 三个编排器的唯一只读视图。
 *
 * 背景（docs/F2Studio_专业部门与流程.md §四 错位 #6）：
 * 过去「本集生产向导」「合成前缺项清单」「pipeline.ts 九步」各算一套缺口，
 * 其中合成页甚至用 `shot.image_draft === 1` 推断定妆，和管线的
 * `casting_ref | asset_photos.adopted` 判定完全不是一回事。
 *
 * 本模块把 `episode_production_plan`（唯一引擎的只读快照）翻译成人话清单：
 * - `gaps`：给「合成前缺项」用，按缺口类别分组，每条带跳转工作区；
 * - `todos`：给「生产向导」用，直接规范化引擎的 six steps（不另造判定）；
 * - 两者共享同一份 `can_compose` / `blocked` / stats，**不再各自算一遍**。
 *
 * 纯函数、零 API 调用、零 React 依赖 —— 便于单测锁定口径。
 */
import type { EpisodeProductionPlan, ProductionPlanShot, ProductionPlanStep } from "./api";
import type { HealthCode } from "./health/tokens";

/** 缺口条目能跳去的工作区（App.tsx 监听 f2-goto，detail 会经 normalizeWorkspaceKey 归一旧 key）。 */
export type ProductionGoto = "script" | "storyboard" | "assets" | "shoot" | "casting";
export interface ProductionGap {
  key: string;
  label: string;
  detail: string;
  goto: ProductionGoto;
  action: string;
  /** 对应六词表的哪个词：有 code 的缺口点词可展开统一的「不可用原因」解释面板（G-14） */
  code?: HealthCode;
}

export interface ProductionTodo {
  kind: string;
  label: string;
  count: number;
  blocked: boolean;
  reason: string | null;
  items: (string | number)[];
  goto: ProductionGoto;
}

export interface ProductionView {
  /** 合成前缺项（按类别分组） */
  gaps: ProductionGap[];
  /** 生产向导待办（引擎 steps 的只读投影） */
  todos: ProductionTodo[];
  canCompose: boolean;
  blocked: boolean;
  total: number;
}

/** 把镜头序号压成「01 03 05 …」，缺口详情里说明具体是哪几镜 */
export function idxList(rows: Pick<ProductionPlanShot, "index_no">[], max = 8): string {
  const head = rows.slice(0, max).map((s) => String(Number(s.index_no)).padStart(2, "0")).join(" ");
  return rows.length > max ? `${head} …` : head;
}

/** step.kind → 该跳的工作区。与 StoryboardView.runStep 的既有行为一致。 */
const STEP_GOTO: Record<string, ProductionGoto> = {
  rebind: "storyboard",
  anchor: "casting",
  casting: "casting",
  image: "shoot",
  audio: "shoot",
  video: "shoot",
};

/**
 * 合成前缺口：完全从引擎的 stats / shots / steps 推导，
 * 不再读本地 Shot.image_draft 另算一套。
 */
export function deriveGaps(plan: EpisodeProductionPlan, hasScript: boolean): ProductionGap[] {
  const gaps: ProductionGap[] = [];
  const { stats, shots, steps } = plan;

  if (!hasScript) {
    gaps.push({
      key: "script",
      label: "缺正文",
      detail: "本集还没有剧本正文：台词与字幕都无从生成",
      goto: "script",
      action: "去写剧本",
    });
  }

  // 定妆口径唯一真源 = 引擎的 casting step（casting_ref|asset_photos.adopted），
  // 而不是草案静帧标记。草案静帧只作为提示，不作为「缺参考图」的判定。
  const castingStep = steps.find((s) => s.kind === "casting");
  const castingCount = castingStep?.count ?? 0;
  if (castingCount > 0) {
    gaps.push({
      key: "casting",
      // 状态词只取 lib/health/tokens 的 6 个词，别在这里另说一套
      label: `缺参考图 ${castingCount} 人`,
      detail: `有 ${castingCount} 个出场角色还没采用参考图（依据已采用的参考图，不看候选图）：${(castingStep?.items ?? []).slice(0, 8).map(String).join("、") ?? ""}`,
      goto: "casting",
      action: "去角色与场景",
      code: "no_ref",
    });
  }

  const draftShots = shots.filter((s) => s.dims.image === "image_draft");
  if (draftShots.length > 0) {
    gaps.push({
      key: "draft",
      label: `图为草案 ${draftShots.length} 镜`,
      detail: `图为草案，不进合成：${idxList(draftShots)}`,
      goto: "casting",
      action: "去角色与场景",
      code: "draft_image",
    });
  }

  if (stats.no_image > 0) {
    const noFrame = shots.filter((s) => s.dims.image === "no_image" && s.dims.video !== "video_ok");
    gaps.push({
      key: "frame",
      label: `缺静帧 ${stats.no_image} 镜`,
      detail: `既没视频也没静帧，合成时这段是黑的：${idxList(noFrame)}`,
      goto: "shoot",
      action: "去分镜制作",
    });
  }

  const noAudio = shots.filter((s) => s.dims.audio === "no_audio");
  if (noAudio.length > 0) {
    gaps.push({
      key: "audio",
      label: `缺音色 ${noAudio.length} 镜`,
      detail: `有台词但还没有音色，这些片段会静音：${idxList(noAudio)}`,
      goto: "shoot",
      action: "去配音色",
      code: "no_voice",
    });
  }

  const noVideo = stats.total - stats.video_ok;
  if (noVideo > 0) {
    gaps.push({
      key: "video",
      label: `缺视频 ${noVideo} 镜`,
      detail: `这些镜头只能由静帧按时长补：${idxList(shots.filter((s) => s.dims.video !== "video_ok"))}`,
      goto: "shoot",
      action: "去分镜制作",
      code: "no_video",
    });
  }

  return gaps;
}

/** 引擎 steps 的只读投影：只补一个 goto 字段，判定/count/items 全部沿用引擎。 */
export function deriveTodos(plan: EpisodeProductionPlan): ProductionTodo[] {
  return plan.steps.map((st: ProductionPlanStep) => ({
    kind: st.kind,
    label: st.label,
    count: st.count,
    blocked: st.blocked,
    reason: st.reason ?? null,
    items: st.items,
    goto: STEP_GOTO[st.kind] ?? "storyboard",
  }));
}

/** 一次算出两个视图，保证向导与成片页读到的 canCompose/blocked 完全同源。 */
export function deriveProductionView(plan: EpisodeProductionPlan, hasScript: boolean): ProductionView {
  return {
    gaps: deriveGaps(plan, hasScript),
    todos: deriveTodos(plan),
    canCompose: plan.can_compose,
    blocked: plan.blocked,
    total: plan.stats.total,
  };
}
