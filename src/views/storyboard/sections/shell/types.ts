/**
 * 分镜页 · 渲染区 props 契约（原 StoryboardShell 的 Props，拆组件后共用一份）。
 */
import type { Episode } from "../../../../lib/api";
import type { StoryboardPage } from "../../useStoryboardPage";

/** 渲染区拿到的一定是有剧集的分镜页（无剧集的分支在 StoryboardView 里就返回了） */
export type ShellProps = Omit<StoryboardPage, "episode"> & { episode: Episode };