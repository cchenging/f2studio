/** 连戏：承接上一镜尾帧开关，条件不足时禁用并说明原因 */
import { Link2 } from "lucide-react";
import type { Shot } from "../../../../lib/api";
import { cn } from "../../../../lib/utils";
import { Row } from "../Row";
import { chainReady } from "../../shotView";

export function ChainRow({
  shot,
  index,
  shots,
  onPatch,
}: {
  shot: Shot;
  index: number;
  shots: Shot[];
  onPatch: (patch: Partial<Shot>) => void;
}) {
  const canChain = chainReady(shots, index);
  const chainOn = Number(shot.chain_prev ?? 0) === 1;
  return (
        <Row label="连戏" hint="承接上一镜尾帧：生视频时用上一镜的最后画面当本镜首帧">
          <button
            type="button"
            role="switch"
            aria-checked={chainOn}
            disabled={!canChain}
            onClick={() => onPatch({ chain_prev: chainOn ? 0 : 1 })}
            title={canChain ? "承接上一镜尾帧" : "上一镜还没有动态视频"}
            className={cn(
              "f2-focus inline-flex h-6 w-11 shrink-0 items-center rounded-full border px-0.5 transition-colors",
              chainOn && canChain ? "border-ember-500/50 bg-ember-500/30" : "border-ink-700 bg-ink-950/60",
              !canChain ? "opacity-45" : "",
            )}
          >
            <span
              className={cn(
                "h-5 w-5 rounded-full bg-ink-200 transition-transform",
                chainOn && canChain ? "translate-x-5" : "translate-x-0",
              )}
            />
          </button>
          <span className="inline-flex items-center gap-1 text-note text-ink-500">
            <Link2 size={11} />
            {canChain ? (chainOn ? "承接上一镜尾帧" : "本镜独立起幅") : "上一镜还没有动态视频"}
          </span>
        </Row>
  );
}
