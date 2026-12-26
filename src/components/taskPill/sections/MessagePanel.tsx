/** 消息中心浮层：头部计数与全部已读 / 消息流 / 底部去合成与任务 */
import { Bell, Clapperboard, Search, X } from "lucide-react";
import { ACTIONS } from "../../../lib/actions";
import { Stat } from "../Stat";
import { FeedRow } from "./FeedRow";
import type { JobRow } from "../../../lib/jobctx";

export function MessagePanel({
  stats,
  unread,
  tip,
  feed,
  seen,
  busy,
  now,
  avgSec,
  onClose,
  onMarkAllRead,
  onMarkRead,
  onCancel,
  onRetry,
  onGoto,
  onGotoReview,
}: {
  stats: { running: number; queued: number; pending: number; failed: number };
  unread: number;
  tip: string;
  feed: { row: JobRow; ts: number }[];
  seen: Set<string>;
  busy: string;
  now: number;
  avgSec: Record<string, number>;
  onClose: () => void;
  onMarkAllRead: () => void;
  onMarkRead: (ids: string[]) => void;
  onCancel: (id: string) => void;
  onRetry: (id: string) => void;
  onGoto: () => void;
  onGotoReview: () => void;
}) {
  return (
    <div className="absolute right-0 top-[calc(100%+8px)] z-50 w-[300px] overflow-hidden rounded-card bg-ink-900 shadow-2xl ring-1 ring-white/10">
          <div className="flex items-center gap-2 border-b border-white/5 px-3 py-2">
            <Bell size={13} className="shrink-0 text-ink-400" />
            <span className="text-micro font-medium text-ink-200">消息中心</span>
            <span className="ml-1 flex items-center gap-2 text-micro leading-none text-ink-500">
              <Stat n={stats.running + stats.queued} tone="run" label="运行" spin={stats.running > 0} />
              <Stat n={stats.pending} tone="wait" label="待处理" />
              <Stat n={stats.failed} tone="err" label="失败" />
            </span>
            <span className="ml-auto flex shrink-0 items-center gap-2">
              {unread > 0 ? (
                <button
                  type="button"
                  onClick={onMarkAllRead}
                  title="把待处理和失败的消息都标为已读"
                  className="f2-focus rounded px-1 py-0.5 text-micro leading-none text-ink-400 hover:bg-white/10 hover:text-ink-100"
                >
                  全部已读
                </button>
              ) : null}
              <button
                type="button"
                onClick={onClose}
                className="f2-focus rounded p-0.5 text-ink-500 hover:text-ink-200"
                aria-label="关闭"
              >
                <X size={13} />
              </button>
            </span>
          </div>

          <div className="max-h-[400px] overflow-y-auto py-1">
            {feed.length === 0 ? (
              <p className="px-4 py-8 text-center text-micro leading-5 text-ink-500">
                还没有消息。
                <br />
                去任一步骤点生成，这里会有播报。
              </p>
            ) : (
              feed.map(({ row, ts }) => (
                <FeedRow
                  key={String(row.id)}
                  row={row}
                  ts={ts}
                  avgSec={avgSec}
                  now={now}
                  busy={busy}
                  seen={seen}
                  onMarkRead={onMarkRead}
                  onCancel={onCancel}
                  onRetry={onRetry}
                />
              ))
            )}
          </div>
          {tip ? <p className="px-3 pb-1 text-micro text-ink-300/90">{tip}</p> : null}

          <div className="grid grid-cols-2 gap-2 border-t border-white/5 px-2 py-2">
            <button
              type="button"
              onClick={() => {
                onClose();
                onGotoReview();
              }}
              className="f2-focus inline-flex items-center justify-center gap-1 rounded-md bg-white/5 px-3 py-1.5 text-micro text-ink-300 hover:text-ink-100"
            >
              <Clapperboard size={12} /> 合成
            </button>
            <button
              type="button"
              onClick={() => {
                onClose();
                onGoto();
              }}
              className="f2-focus inline-flex items-center justify-center gap-1 rounded-md bg-white/8 px-3 py-1.5 text-micro text-ink-200 hover:bg-white/14"
            >
              <Search size={12} /> {ACTIONS.tasks.label}
            </button>
          </div>
        </div>
  );
}
