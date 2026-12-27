import type { FlowFacts } from "./types";

export type FlowTabKey = "config" | "script" | "assets" | "storyboard" | "final";
export type FlowTabState = "done" | "doing" | "todo";

/**
 * 顶栏五格只表达五步真实产出，不能出现「上游没做完，下游却打勾」。
 * 中间的「分镜制作」同时包含拆镜、出图、配音和生视频，所以这一格做完必须四类产物真实齐全。
 */
export function flowTabStates(f: FlowFacts): Record<FlowTabKey, FlowTabState> {
  /**
   * 「角色与场景」只看本页产物（角色/场景资产是否就绪），不再看镜头绑定。
   * 2026-12-27 用户确认：资产只管资产这一块；镜头没绑角色属于分镜页自己的事。
   */
  const assetDone = f.assetsTotal > 0 && f.assetsReady >= f.assetsTotal;
  const shotDone = f.shotTotal > 0 && f.imageOk >= f.shotTotal && f.videoOk >= f.shotTotal && f.audioOk >= f.shotTotal;
  const composeStale = f.staleKeys.some((key) => key === "images" || key === "videos" || key === "compose");
  return {
    config: f.hasEpisode ? "done" : "todo",
    script: f.hasScript ? "done" : f.hasEpisode ? "doing" : "todo",
    assets: assetDone ? "done" : f.assetsReady > 0 ? "doing" : "todo",
    storyboard: shotDone && assetDone ? "done" : f.shotTotal > 0 ? "doing" : "todo",
    final: f.hasCompose && !composeStale ? "done" : f.canCompose > 0 || f.hasCompose ? "doing" : "todo",
  };
}
