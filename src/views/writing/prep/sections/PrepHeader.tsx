/**
 * 立项与设定页 · 顶部操作栏（纯渲染，props 进 props 出）。
 */
import { ArrowRight } from "lucide-react";
import { Button } from "../../../../components/ui";

export function PrepHeader({
  episodeCount,
  busy,
  hasTopic,
  onNext,
  onAutoPipeline,
}: {
  episodeCount: number;
  busy: string;
  hasTopic: boolean;
  onNext: () => void;
  onAutoPipeline: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-card bg-ink-900/60 px-3 py-2">
      <span className="text-body font-semibold text-ink-100">项目设定</span>
      <span className="text-micro text-ink-500">
        {episodeCount > 0
          ? `已建 ${episodeCount} 集 · 规格与大纲随时可改`
          : "还没建集：填故事梗概 → 生成分集规划 → 按规划建集"}
      </span>
      <span className="min-w-2 flex-1" />
      <Button
        size="sm"
        variant="ghost"
        disabled={episodeCount === 0}
        title={episodeCount ? "带着已定的分集大纲去写本集剧本" : "先按规划建集，才有剧集可写"}
        onClick={onNext}
      >
        下一步：写剧本 <ArrowRight size={12} />
      </Button>
      <Button
        size="sm"
        variant="primary"
        disabled={episodeCount === 0 || busy === "plan" || busy === "apply" || !hasTopic}
        title={
          episodeCount === 0
            ? "先建集：全自动成片要按集往下跑"
            : !hasTopic
              ? "先写并保存故事梗概"
              : "按顺序跑完：每集大纲 → 正文 → 定妆 → 分镜 → 出图 → 生视频（会真实调用模型）"
        }
        onClick={onAutoPipeline}
      >
        全自动成片
      </Button>
    </div>
  );
}