/**
 * 合成前缺项横幅：整条可点，展开才看逐条缺项与跳转按钮。纯渲染，无 api 调用。
 */
import { AlertTriangle, ChevronDown } from "lucide-react";
import type { EpisodeProductionPlan } from "../../../lib/api";
import type { ProductionGap } from "../../../lib/productionView";
import { Button, Card } from "../../../components/ui";
import { ReasonChip } from "../../../components/health/UnavailableReason";
import { cn } from "../../../lib/utils";
import { GOTO_LABEL, gotoWorkspace } from "../shared";

export interface ComposeGapBannerProps {
  plan: EpisodeProductionPlan | null;
  gaps: ProductionGap[];
  activeCount: number;
  open: boolean;
  onToggle: () => void;
}

export function ComposeGapBanner({ plan, gaps, activeCount, open, onToggle }: ComposeGapBannerProps) {
  return (
    <Card className={cn("px-3 py-2", plan && gaps.length === 0 && "bg-emerald-950/15")}>
      <button
        type="button"
        aria-expanded={open}
        title={open ? "收起缺项明细" : "展开缺项明细"}
        onClick={onToggle}
        className="flex w-full items-center gap-2 text-left"
      >
        <span
          className={cn(
            "h-1.5 w-1.5 shrink-0 rounded-full",
            !plan ? "bg-ink-500" : gaps.length === 0 ? "bg-emerald-400" : "bg-ink-300",
          )}
        />
        <span
          className={cn(
            "text-micro font-medium",
            !plan ? "text-ink-400" : gaps.length === 0 ? "text-emerald-400" : "text-ink-200",
          )}
        >
          {!plan ? "合成前缺项 · 核验中…" : gaps.length === 0 ? "素材齐了" : `合成前缺项 · ${gaps.length} 类待补`}
        </span>
        <span className="ml-auto flex shrink-0 items-center gap-1 text-micro text-ink-500">
          {open ? "收起" : "展开"}
          <ChevronDown size={12} className={cn("transition-transform", open && "rotate-180")} />
        </span>
      </button>
      {open ? (
        <div className="mt-2 pt-2">
          {!plan ? (
            <p className="text-micro leading-4 text-ink-500">正在核对本集就绪状态…</p>
          ) : gaps.length === 0 ? (
            <p className="text-micro leading-4 text-emerald-400">
              纳入合成的 {activeCount} 个镜头都有静帧/视频与配音，可以直接合成。
            </p>
          ) : (
            <div className="space-y-1.5">
              {gaps.map((g) => (
                <div key={g.key} className="flex items-start gap-2 rounded bg-ink-950/40 px-2 py-1.5">
                  <AlertTriangle size={12} className="mt-0.5 shrink-0 text-ink-300" />
                  <div className="min-w-0 flex-1">
                    <div className="text-micro font-medium text-ink-200">
                      {g.code ? (
                        // G-14：缺口对应的状态词可点，展开同一个「不可用原因」解释面板
                        <ReasonChip code={g.code} label={g.label} fix={() => gotoWorkspace(g.goto)} />
                      ) : (
                        g.label
                      )}
                    </div>
                    <div className="text-micro leading-4 text-ink-500">{g.detail}</div>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    className="shrink-0"
                    title={`跳到「${GOTO_LABEL[g.goto]}」工作区处理`}
                    onClick={() => gotoWorkspace(g.goto)}
                  >
                    {g.action}
                  </Button>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : null}
    </Card>
  );
}