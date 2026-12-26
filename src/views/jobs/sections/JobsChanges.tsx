/**
 * 待确认变更 tab：全项目跨集的 AI 改动台账，逐条接受或回退。
 *
 * 纯渲染：数据与动作全部走 props，这里不调 api、不持有业务状态。
 */
import { Check, ChevronDown, ChevronRight, Loader2, Undo2 } from "lucide-react";
import type { WorkingChange } from "../../../lib/api";
import { Button, Card, EmptyState } from "../../../components/ui";
import { fmtTime } from "../../../lib/utils";
import { clipText, wcScope } from "../shared";

export function JobsChanges(p: {
  wcRows: WorkingChange[];
  wcOpen: boolean;
  onToggle: () => void;
  wcBusyId: string;
  wcNotice: string;
  onAccept: (id: string) => void;
  onReject: (id: string) => void;
}) {
  const { wcRows, wcOpen, onToggle, wcBusyId, wcNotice, onAccept, onReject } = p;

  return (
    <>
      {/* 待确认变更 tab：全项目跨集，AI 改过的正文 / 世界观 / 画面描述逐条接受或回退 */}
      <div className="text-micro text-ink-500">AI 改过的内容，逐条接受或回退（全项目汇总）</div>

      {wcNotice ? <div className="rounded-md bg-ink-900/60 px-3 py-2 text-micro leading-5 text-ink-300">{wcNotice}</div> : null}

      {wcRows.length === 0 ? (
        <EmptyState title="没有待确认的变更" desc="AI 改过的正文 / 世界观 / 画面描述都会先记在这里，逐条接受或回退后才会落定" />
      ) : (
        <Card className="overflow-hidden">
          <button
            type="button"
            className="f2-focus flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-ink-850/40"
            onClick={onToggle}
            title={wcOpen ? "收起变更列表" : "展开变更列表"}
          >
            {wcOpen ? <ChevronDown size={14} className="text-ink-500" /> : <ChevronRight size={14} className="text-ink-500" />}
            <span className="text-body font-medium text-ink-200">待确认的变更 {wcRows.length} 条</span>
          </button>
          {wcOpen ? (
            <div className="">
              {wcRows.map((c) => {
                const id = String(c.id);
                const busy = wcBusyId === id;
                return (
                  <div key={id} className="flex items-start gap-3 px-3 py-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 text-body text-ink-200">
                        <span className="font-medium">{wcScope(c)}</span>
                        <span className="text-micro text-ink-600">{fmtTime(c.created_at)}</span>
                        {c.source ? <span className="text-micro text-ink-600">{String(c.source)}</span> : null}
                      </div>
                      {c.summary ? (
                        <div className="mt-0.5 text-micro leading-5 text-ink-400" title={String(c.summary)}>
                          {clipText(c.summary)}
                        </div>
                      ) : null}
                      {/* 旧值 → 新值：只截断 80 字，纯文本展示 */}
                      <div className="mt-1 flex flex-wrap items-start gap-x-2 gap-y-0.5 text-micro leading-5">
                        <span className="text-ink-500">旧值</span>
                        <span className="min-w-0 break-all text-ink-400">{clipText(c.old_text)}</span>
                      </div>
                      <div className="flex flex-wrap items-start gap-x-2 gap-y-0.5 text-micro leading-5">
                        <span className="text-ember-500/90">新值</span>
                        <span className="min-w-0 break-all text-ink-300">{clipText(c.new_text)}</span>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1 pt-0.5">
                      <Button size="sm" variant="outline" disabled={busy} title="保留这次 AI 修改" onClick={() => onAccept(id)}>
                        {busy ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />} 接受
                      </Button>
                      <Button size="sm" variant="ghost" disabled={busy} title="还原成修改前的内容" onClick={() => onReject(id)}>
                        <Undo2 size={12} /> 回退
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : null}
        </Card>
      )}
    </>
  );
}