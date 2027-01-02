/**
 * 立项与设定页 · 顶部操作栏（纯渲染，props 进 props 出）。
 */
import { ArrowRight } from "lucide-react";
import { Button } from "../../../../components/ui";

export function PrepHeader({
  episodeCount,
  onNext,
}: {
  episodeCount: number;
  onNext: () => void;
}) {
  return (
    <div className="f2-band f2-band-page gap-2 px-3 py-2">
      <span className="text-micro text-ink-400">
        {episodeCount > 0 ? `已建 ${episodeCount} 集` : "未建集"}
      </span>
      <span className="min-w-2 flex-1" />
      <Button
        size="sm"
        variant="primary"
        disabled={episodeCount === 0}
        title={episodeCount ? "带着已定的分集大纲去写本集剧本" : "先按规划建集，才有剧集可写"}
        onClick={onNext}
      >
        下一步：剧本创作 <ArrowRight size={12} />
      </Button>
    </div>
  );
}
