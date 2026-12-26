import { assetUrl } from "../../../lib/api";
import { cn } from "../../../lib/utils";
import { stateLabel } from "../../../lib/assetState";
import { ViewDots } from "../ViewDots";
import { fmtDur, type LiteKind, type LiteRow } from "../shared";

/** 抽屉段一：封面与状态。 */
export function DrawerCover({
  openRow,
  kind,
  canGen,
  rowState,
}: {
  openRow: LiteRow;
  kind: LiteKind;
  canGen: boolean;
  rowState: (r: LiteRow) => any;
}) {
  return (
    <>
              <div className="relative aspect-[4/5] w-full overflow-hidden rounded-card bg-ink-950">
                {kind === "video" && openRow.videoPath ? (
                  <video src={assetUrl(openRow.videoPath)} controls preload="metadata" className="h-full w-full object-contain" />
                ) : openRow.img ? (
                  <img src={assetUrl(openRow.img)} alt="" className="h-full w-full object-cover" />
                ) : (
                  <div className="flex h-full w-full flex-col items-center justify-center gap-2 rounded-card border border-dashed border-white/12">
                    <ViewDots count={0} total={5} className="opacity-60" />
                    <span className="text-micro text-ink-600">还没有参考图</span>
                  </div>
                )}
                {canGen ? <ViewDots count={Math.min(openRow.photoCount, 5)} className="absolute bottom-2 left-2" /> : null}
              </div>

              <div className="mt-3 flex items-center gap-2 text-micro tabular-nums text-ink-500">
                <span className={cn("h-1.5 w-1.5 rounded-full", openRow.ready ? "bg-ember-500" : "bg-ink-600")} />
                <span>
                  {openRow.ready ? (kind === "video" ? "已入库" : "已采用参考图") : kind === "video" ? "文件缺失" : "待出图"}
                </span>
                {canGen ? <span>· 视角 {openRow.photoCount}</span> : null}
                {canGen ? <span>· {stateLabel(rowState(openRow))}</span> : null}
                {kind === "video" && openRow.durationSec > 0 ? <span>· {fmtDur(openRow.durationSec)}</span> : null}
              </div>
    </>
  );
}
