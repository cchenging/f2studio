/** 单条消息行：真缩略图 + 目标/状态两行 + 类型/耗时/时刻 + 取消与重试 */
import { Ban, Clock3, FileText, RotateCw } from "lucide-react";
import { cn } from "../../../lib/utils";
import { RunBar } from "../../RunBar";
import {
  JOB_ACTIVE,
  ctxLine,
  ctxPath,
  etaOfJob,
  etaSuffix,
  fmtDur,
  jobElapsedSec,
  targetLine,
  thumbUrl,
  type JobRow,
} from "../../../lib/jobctx";
import { KIND_META, PENDING, STATUS_META, TONE_TEXT, dayTime, type Tone } from "../shared";

export function FeedRow({
  row,
  ts,
  avgSec,
  now,
  busy,
  seen,
  onMarkRead,
  onCancel,
  onRetry,
}: {
  row: JobRow;
  ts: number;
  avgSec: Record<string, number>;
  now: number;
  busy: string;
  seen: Set<string>;
  onMarkRead: (ids: string[]) => void;
  onCancel: (id: string) => void;
  onRetry: (id: string) => void;
}) {
                const id = String(row.id);
                const st = String(row.status ?? "");
                const meta = STATUS_META[st] ?? { text: st || "任务", Icon: Clock3, tone: "wait" as Tone };
                const kindMeta = KIND_META[String(row.kind ?? "")] ?? {
                  label: String(row.kind ?? "任务"),
                  Icon: FileText,
                };
                const StatusIcon = meta.Icon;
                const KindIcon = kindMeta.Icon;
                const err = String(row.error_message ?? row.error ?? "");
                const isActive = JOB_ACTIVE.has(st);
                const isPend = PENDING.has(st);
                const thumb = thumbUrl(row);
                const sec = jobElapsedSec(row, now);
                const eta = etaOfJob(row, avgSec, now);
                const title = targetLine(row);
                const where = ctxPath(row);
                const fullWhere = ctxLine(row);
                const isUnread = (isPend || st === "failed") && !seen.has(id);
  return (
                  <div
                    key={id}
                    className={cn(
                      "group relative mx-2 flex gap-3 rounded-card px-2 py-2 hover:bg-white/5",
                      isUnread && "cursor-pointer bg-white/[0.07]",
                    )}
                    title={[title, fullWhere].filter(Boolean).join(" · ") || meta.text}
                    onClick={() => {
                      if (isUnread) onMarkRead([id]);
                    }}
                  >
                    {/* 未读：左侧一条细标志；点一下这条就算读过，角标跟着减 */}
                    {isUnread ? (
                      <span
                        className={cn(
                          "absolute bottom-2 left-0 top-2 w-[3px] rounded-full",
                          st === "failed" ? "bg-signal-err" : "bg-ink-300",
                        )}
                      />
                    ) : null}
                    {/* 真缩略图：产物图 / 该镜静帧；没有就退回状态图标，不用小图标冒充图片 */}
                    <div className="relative h-14 w-14 shrink-0 overflow-hidden rounded-md bg-ink-950">
                      {thumb ? (
                        <img src={thumb} alt="" className="h-full w-full object-cover" loading="lazy" />
                      ) : (
                        <span className="grid h-full w-full place-items-center">
                          <KindIcon size={16} className="text-ink-600" />
                        </span>
                      )}
                      {isActive ? (
                        <span className="absolute inset-0 grid place-items-center bg-ink-950/55">
                          <StatusIcon size={16} className={cn(TONE_TEXT[meta.tone], st === "running" && "animate-spin")} />
                        </span>
                      ) : null}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="min-w-0 truncate text-body font-medium leading-4 text-ink-100">
                          {title || kindMeta.label}
                        </span>
                        {/* 跑着的行：状态位换成秒级进度文字，细条在其下横跨文字区；不再重复「执行中」 */}
                        {isActive ? (
                          <span className="ml-auto shrink-0 text-micro leading-none text-ink-200 tabular-nums">
                            {st === "running"
                              ? `${sec === null ? kindMeta.label + "中" : `${kindMeta.label}中 · ${fmtDur(sec)}`}${etaSuffix(eta)}`
                              : eta.sec != null
                                ? `${meta.text} · 约 ${fmtDur(eta.sec)}`
                                : meta.text}
                          </span>
                        ) : (
                          <span className={cn("ml-auto shrink-0 text-micro leading-none", TONE_TEXT[meta.tone])}>{meta.text}</span>
                        )}
                      </div>
                      <div className="mt-1 truncate text-micro leading-4 text-ink-400">{where || "归属未记录"}</div>
                      <div className="mt-1 flex items-center gap-1.5 text-micro leading-none text-ink-500 tabular-nums">
                        <span className="inline-flex items-center gap-1">
                          <KindIcon size={11} className="text-ink-600" />
                          {kindMeta.label}
                        </span>
                        {sec !== null && !isActive ? <span>· 耗时 {fmtDur(sec)}</span> : null}
                        <span>· {dayTime(ts)}</span>
                        <span className="ml-auto flex shrink-0 items-center gap-1">
                          {isActive ? (
                            <button
                              type="button"
                              disabled={busy === id}
                              onClick={(e) => {
                                e.stopPropagation();
                                void onCancel(id);
                              }}
                              title="取消这个任务"
                              aria-label="取消任务"
                              className="f2-focus rounded p-0.5 text-ink-500 opacity-0 hover:text-signal-err group-hover:opacity-100 disabled:opacity-40"
                            >
                              <Ban size={12} />
                            </button>
                          ) : null}
                          {isPend || st === "failed" ? (
                            <button
                              type="button"
                              disabled={busy === id}
                              onClick={(e) => {
                                e.stopPropagation();
                                void onRetry(id);
                              }}
                              title="按原请求参数重试"
                              aria-label="重试任务"
                              className="f2-focus rounded p-0.5 text-ink-500 hover:text-ink-100 disabled:opacity-40"
                            >
                              <RotateCw size={12} />
                            </button>
                          ) : null}
                        </span>
                      </div>
                      {isActive ? <RunBar job={row} avgSec={avgSec} now={now} showText={false} className="pt-1.5" /> : null}
                      {st === "failed" && err ? (
                        <p className="mt-1 break-words text-micro leading-4 text-signal-err/80">{err.slice(0, 90)}</p>
                      ) : null}
                    </div>
                  </div>
  );
}
