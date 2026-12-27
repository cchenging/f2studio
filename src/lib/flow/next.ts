import type { FlowFacts, FlowStep, FlowStepKey } from "./types";

/**
 * 推荐下一步：优先「已经开工但没做完」的阶段，其次第一个未完成的阶段。
 * 这样用户写了一半正文又没拆镜时，推荐的是分镜，而不是把他推回去重写剧本。
 */
export function pickNextStep(f: FlowFacts, steps: FlowStep[]): FlowStepKey | null {
  if (f.hasCompose) return null;
  const open = steps.filter((s) => !s.lock);
  // 分镜制作进行中（有素材产出但没齐）优先推分镜制作
  if (f.shotTotal > 0 && (f.imageOk > 0 || f.videoOk > 0 || f.audioOk > 0) && f.canCompose > 0) return "compose";
  if (f.shotTotal > 0) return "shoot";
  if (f.hasScript) return "storyboard";
  if (f.assetsReady > 0) return "storyboard";
  if (f.hasEpisode) return "writing";
  return open[0]?.key ?? null;
}

/**
 * 阶段的中文名 —— 全站唯一术语源。
 *
 * 每条必须与 components/FlowTabs.tsx 里 FLOW_TABS 的 label 逐字一致：
 * 顶栏流程条上写「剧本创作」，任何提示 / toast / 回填条就只能写「剧本创作」，
 * 不许再出现「编剧」「写剧本」「摄制」这类同义别名。
 * 2026-12-24 P0：casting→「角色与场景」、storyboard/shoot→「分镜制作」、compose→「合成出片」。
 */
export const FLOW_LABEL: Record<FlowStepKey, string> = {
  writing: "剧本创作",
  casting: "角色与场景",
  storyboard: "分镜制作",
  shoot: "分镜制作",
  compose: "合成出片",
};

/**
 * 锁定 toast 的统一文案。
 *
 * 每条锁定 reason 本身都写清了「缺什么 + 先去哪儿」，这里不再追加去向，
 * 否则提示会变成「先在『编剧』写好…，请先到『剧本』」这种把同一句话说两遍的文案。
 * 只有极少数没带去向的 reason 才补一句兜底，保证用户总能知道下一步点哪里。
 */
export function lockToastText(label: string, reason: string, nextKey?: FlowStepKey | null): string {
  const head = `「${label}」暂不可进入——${reason}`;
  if (reason.includes("先")) return `${head}。`;
  const where = nextKey ? `请先到「${FLOW_LABEL[nextKey]}」` : "请先补齐上游内容";
  return `${head}。${where}。`;
}
