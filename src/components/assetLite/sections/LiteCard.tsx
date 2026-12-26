import { assetUrl } from "../../../lib/api";
import { cn } from "../../../lib/utils";
import { stateLabel } from "../../../lib/assetState";
import { RunBar } from "../../RunBar";
import { ViewDots } from "../ViewDots";
import { fmtDur, type LiteKind, type LiteRow } from "../shared";

/** 资产卡片：参考图 / 视频封面 + 视角刻度 + 状态点 + 运行进度。 */
export function LiteCard({
  r,
  kind,
  canGen,
  rowState,
  openId,
  openOne,
  runOf,
  avgSec,
  now,
}: {
  r: LiteRow;
  kind: LiteKind;
  canGen: boolean;
  rowState: (r: LiteRow) => any;
  openId: string;
  openOne: (r: LiteRow) => void;
  runOf: (id: string) => any;
  avgSec: any;
  now: any;
}) {
  return (
              <article
                role="button"
                tabIndex={0}
                title={`查看「${r.name}」`}
                onClick={() => openOne(r)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    openOne(r);
                  }
                }}
                className={cn(
                  "f2-focus group cursor-pointer rounded-card bg-ink-900 p-4 transition-colors",
                  openId === r.id ? "bg-ink-850" : "hover:bg-ink-850",
                )}
              >
                <div className="relative aspect-[4/5] w-full overflow-hidden rounded-card bg-ink-950">
                  {kind === "video" && r.videoPath ? (
                    <video
                      src={assetUrl(r.videoPath)}
                      preload="metadata"
                      muted
                      playsInline
                      className="h-full w-full object-cover"
                    />
                  ) : r.img ? (
                    <img src={assetUrl(r.img)} alt="" className="h-full w-full object-cover" loading="lazy" />
                  ) : (
                    /* 空槽：虚线 + 刻度点 + 一句实话，不是坏掉的灰块 */
                    <div className="flex h-full w-full flex-col items-center justify-center gap-2 rounded-card border border-dashed border-white/12">
                      <ViewDots count={0} total={5} className="opacity-60" />
                      <span className="text-micro text-ink-600">还没有参考图</span>
                    </div>
                  )}

                  {/* 名称托底：只在有图时需要 */}
                  {(r.img || r.videoPath) && (
                    <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-ink-950/85 to-transparent p-2 pt-6">
                      <span className="block truncate text-body font-medium text-ink-100">{r.name}</span>
                    </div>
                  )}

                  {/* 视角刻度：左下角一排 4px 方点 */}
                  {canGen ? <ViewDots count={Math.min(r.photoCount, 5)} className="absolute bottom-2 left-2" /> : null}

                  {kind === "video" && r.durationSec > 0 ? (
                    <span className="absolute bottom-2 right-2 rounded-tag bg-ink-950/80 px-1 text-micro tabular-nums text-ink-300">
                      {fmtDur(r.durationSec)}
                    </span>
                  ) : null}

                  {/* 状态：文字 + 状态点，不用色块 pill */}
                  <span className="absolute right-2 top-2 inline-flex items-center gap-1 text-micro text-ink-400">
                    <span className={cn("h-1.5 w-1.5 rounded-full", r.ready ? "bg-ember-500" : "bg-ink-600")} />
                    {kind === "video"
                      ? r.ready
                        ? "已入库"
                        : "文件缺失"
                      : r.ready
                        ? "已采用参考图"
                        : stateLabel(rowState(r))}
                  </span>
                </div>

                {!(r.img || r.videoPath) ? (
                  <div className="mt-2 truncate text-body font-medium text-ink-100">{r.name}</div>
                ) : null}
                {r.sub ? <div className="mt-0.5 truncate text-micro text-ink-500">{r.sub}</div> : null}
                {runOf(r.id) ? <RunBar job={runOf(r.id)} avgSec={avgSec} now={now} className="pt-1.5" verb="出图中" /> : null}
              </article>
  );
}
