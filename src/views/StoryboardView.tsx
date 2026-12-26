/**
 * 分镜页（P3 拆分后）
 *
 * 装配层：状态 / 数据 / 派生 / 动作由 views/storyboard/useStoryboard* 提供，
 * 渲染由 views/storyboard/sections/StoryboardShell 承担；本文件只做装配与空态。
 */
import { StoryboardShell } from "./storyboard/sections/StoryboardShell";
import { useStoryboardPage } from "./storyboard/useStoryboardPage";

export function StoryboardView() {
  const p = useStoryboardPage();
  const { episode } = p;

  /* 没有选剧集时分镜页无事可做：只给一句话，不渲染整套工具栏 */
  if (!episode) {
    return <div className="rounded-card border border-dashed border-ink-800 px-6 py-14 text-center text-note text-ink-500">先选一集剧集。</div>;
  }

  return <StoryboardShell {...p} episode={episode} />;
}
