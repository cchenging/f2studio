import { Loader2, RefreshCw } from "lucide-react";
import { Badge, Button, Modal } from "../ui";
import { cn } from "../../lib/utils";
import { TASK_ACTIVE, TASK_KIND_LABEL, TASK_RETRYABLE, TASK_STATUS_LABEL, taskTone } from "./taskMeta";
import { ACTIONS, actionLabel } from "../../lib/actions";

/**
 * 任务面板（从 StoryboardView 外提）：出图 / 生视频 / 配音任务队列与失败重试。
 * 任务数据与轮询由 StoryboardView 持有（refreshTasks / cancelTask / retryTask）。
 */
export interface TaskPanelModalProps {
  taskOpen: any;
  taskRows: any;
  taskLoading: any;
  taskErr: any;
  taskAct: any;
  shots: any;
  activeTaskCount: any;
  submittedCount: any;
  setTaskOpen: any;
  refreshTasks: any;
  taskElapsed: any;
  cancelTask: any;
  retryTask: any;
}

export function TaskPanelModal(props: TaskPanelModalProps) {
  const {
    taskOpen,
    taskRows,
    taskLoading,
    taskErr,
    taskAct,
    shots,
    activeTaskCount,
    submittedCount,
    setTaskOpen,
    refreshTasks,
    taskElapsed,
    cancelTask,
    retryTask,
  } = props;

  return (
  <Modal
    open={taskOpen}
    size="lg"
    title={ACTIONS.tasks.label}
    onClose={() => setTaskOpen(false)}
    footer={
      <>
        <Button variant="ghost" onClick={() => setTaskOpen(false)}>
          关闭
        </Button>
        <Button variant="ghost" onClick={() => void refreshTasks()} disabled={taskLoading}>
          {taskLoading ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />} 刷新
        </Button>
        <Button
          variant="primary"
          onClick={() => {
            setTaskOpen(false);
            window.dispatchEvent(new CustomEvent("f2-goto", { detail: "jobs" }));
          }}
          title="去「任务」页看全部任务（含资产类项目级任务）"
        >
          去任务
        </Button>
      </>
    }
  >
    {taskErr ? (
      <div className="rounded border border-red-900/60 bg-red-950/20 px-2 py-1.5 text-micro leading-5 text-red-300">
        {taskErr}
      </div>
    ) : null}

    <div className="flex flex-wrap items-center gap-2 text-micro">
      <span className="rounded border border-ink-700 px-1.5 py-0.5 text-ink-300">
        本集任务 {taskRows.length}
      </span>
      <span className={activeTaskCount > 0 ? "text-ember-400" : "text-ink-500"}>进行中 {activeTaskCount}</span>
      <span className="text-emerald-400/90">
        完成 {taskRows.filter((r: any) => String(r.status ?? "") === "completed").length}
      </span>
      <span className="text-red-400/90">
        失败 {taskRows.filter((r: any) => ["failed", "action_required"].includes(String(r.status ?? ""))).length}
      </span>
      {submittedCount > 0 ? <span className="text-ink-500">刚提交 {submittedCount}（等回执）</span> : null}
      <span className="ml-auto text-ink-600">有进行中的任务时每 2.5s 自动刷新；完成后镜头卡自动更新</span>
    </div>

    {taskRows.length === 0 ? (
      <div className="rounded border border-dashed border-ink-800 px-2 py-6 text-center text-micro text-ink-500">
        本集还没有任务。点镜头上的「出图任务 / 视频任务 / 配音任务」提交后，这里会实时显示进度。
      </div>
    ) : (
      <div className="space-y-1">
        {taskRows.slice(0, 40).map((r: any) => {
          const st = String(r.status ?? "");
          const sid = String(r.scope_shot_id ?? r.shot_id ?? "");
          const idx = shots.find((x: any) => String(x.id) === sid)?.index_no;
          const err1 = String(r.error_message ?? "").trim();
          const det = String(r.error_detail ?? "").trim();
          return (
            <div
              key={r.id}
              className={cn(
                "flex flex-wrap items-center gap-2 rounded border px-2 py-1.5 text-micro",
                st === "failed" || st === "action_required"
                  ? "border-red-900/60 bg-red-950/15"
                  : TASK_ACTIVE.has(st)
                    ? "border-ink-700 bg-ink-950/50"
                    : "border-ink-800 bg-ink-950/30",
              )}
            >
              <span className="w-[96px] shrink-0 text-ink-200">{TASK_KIND_LABEL[String(r.kind ?? "")] ?? "任务"}</span>
              <span className="w-[68px] shrink-0 text-ink-500">{idx ? `第${Number(idx)}镜` : "—"}</span>
              <Badge tone={taskTone(st)}>{TASK_STATUS_LABEL[st] ?? (st || "—")}</Badge>
              <span className="w-[52px] shrink-0 text-ink-600">{taskElapsed(r)}</span>
              <span className="min-w-0 flex-1 truncate text-ink-500" title={det || err1}>
                {st === "completed" ? "已完成" : err1 || det || (TASK_ACTIVE.has(st) ? "执行中…" : "—")}
              </span>
              {TASK_ACTIVE.has(st) && st === "queued" ? (
                <Button
                  size="sm"
                  variant="ghost"
                  className="shrink-0"
                  disabled={taskAct === r.id}
                  onClick={() => void cancelTask(r)}
                >
                  取消
                </Button>
              ) : null}
              {TASK_RETRYABLE.has(st) ? (
                <Button
                  size="sm"
                  variant="ghost"
                  className="shrink-0 text-amber-400/90 hover:text-amber-300"
                  disabled={taskAct === r.id}
                  onClick={() => void retryTask(r)}
                  title="按 request_json 原参数重放这次任务"
                >
                  {taskAct === r.id ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />} 重试
                </Button>
              ) : null}
            </div>
          );
        })}
      </div>
    )}
  </Modal>
  );
}
