/**
 * 分镜制作页 · 区块 5 · 任务面板 Modal（P3 拆分：只做代码移动）
 *
 * 纯展示，props 进 props 出，无 api 调用。
 */
import {
  Loader2,
  RefreshCw,
  RotateCcw,
  XCircle,
} from "lucide-react";
import {
  TASK_ACTIVE,
  TASK_KIND_LABEL,
  TASK_RETRYABLE,
  TASK_STATUS_LABEL,
  taskElapsed,
  taskTone,
  shotIndexLabel,
} from "../../../lib/tasks";
import {
  Badge,
  Button,
  Card,
  Modal,
} from "../../../components/ui";
import { cn } from "../../../lib/utils";
import { ACTIONS } from "../../../lib/actions";
import { gotoWorkspace } from "../shared";
import type { ShootData } from "../useShootData";
import type { ShootActions } from "../useShootActions";
import type { ShootDerived } from "../useShootDerived";

type Props = Pick<ShootData, 
    "activeCount"
    | "jobs"
    | "refreshTasks"
    | "setTaskOpen"
    | "shots"
    | "taskAct"
    | "taskErr"
    | "taskOpen"
    | "taskRows"
  > &
  Pick<ShootActions, "cancelTask" | "retryTask">;

export function TaskPanelModal(p: Props) {
  const { activeCount, jobs, refreshTasks, setTaskOpen, shots, taskAct, taskErr, taskOpen, taskRows, cancelTask, retryTask } = p;

  return (
    <>
      <Modal
        open={taskOpen}
        size="xl"
        title={ACTIONS.tasks.label}
        onClose={() => setTaskOpen(false)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setTaskOpen(false)}>
              关闭
            </Button>
            <Button variant="ghost" onClick={() => void refreshTasks()}>
              <RefreshCw size={14} /> 刷新
            </Button>
            <Button
              variant="primary"
              title="去「生成记录」页看全部任务（含资产类项目级任务）"
              onClick={() => {
                setTaskOpen(false);
                gotoWorkspace("jobs");
              }}
            >
              打开生成记录
            </Button>
          </>
        }
      >
        {taskErr ? (
          <div className="rounded bg-red-950/20 px-2 py-1.5 text-micro leading-5 text-red-300">
            {taskErr}
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-2 text-micro">
          <span className="rounded px-1.5 py-0.5 text-ink-300 bg-ink-850">本集任务 {taskRows.length}</span>
          <span className={activeCount > 0 ? "text-ember-400" : "text-ink-500"}>进行中 {activeCount}</span>
          <span className="text-emerald-400/90">
            完成 {taskRows.filter((r) => String(r.status ?? "") === "completed").length}
          </span>
          <span className="text-red-400/90">
            失败 {taskRows.filter((r) => ["failed", "action_required"].includes(String(r.status ?? ""))).length}
          </span>
          <span className="ml-auto text-ink-600">有进行中的任务或面板打开时每 2.5s 自动刷新；任务完成会刷新镜头表</span>
        </div>

        {taskRows.length === 0 ? (
          <div className="rounded px-2 py-6 text-center text-micro text-ink-500 bg-ink-850">
            本集还没有任务。点镜头行上的「出图 / 视频 / 配音」提交后，这里会实时显示进度、失败原因与重试入口。
          </div>
        ) : (
          <Card className="overflow-hidden">
            <table className="w-full text-body">
              <thead className="bg-ink-800 text-micro text-ink-500">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">类型</th>
                  <th className="w-[72px] px-3 py-2 text-left font-medium">镜号</th>
                  <th className="w-[92px] px-3 py-2 text-left font-medium">状态</th>
                  <th className="w-[72px] px-3 py-2 text-left font-medium">耗时</th>
                  <th className="px-3 py-2 text-left font-medium">错误摘要</th>
                  <th className="px-3 py-2 text-right font-medium">操作</th>
                </tr>
              </thead>
              <tbody>
                {taskRows.slice(0, 40).map((r) => {
                  const st = String(r.status ?? "");
                  const active = TASK_ACTIVE.has(st);
                  const who = shotIndexLabel(shots, r);
                  const errMsg = String(r.error_message ?? "").trim();
                  const detail = String(r.error_detail ?? "").trim();
                  return (
                    <tr key={r.id} className="align-top hover:bg-ink-850/60">
                      <td className="px-3 py-2 text-ink-200">{TASK_KIND_LABEL[String(r.kind ?? "")] ?? "任务"}</td>
                      <td className="px-3 py-2 text-ink-500">{who || "—"}</td>
                      <td className="px-3 py-2">
                        <Badge tone={taskTone(st)}>
                          {active ? <Loader2 size={10} className="mr-1 inline animate-spin" /> : null}
                          {TASK_STATUS_LABEL[st] ?? (st || "—")}
                        </Badge>
                      </td>
                      <td className="px-3 py-2 font-mono text-ink-500">{taskElapsed(r)}</td>
                      <td className="px-3 py-2 text-ink-400">
                        {st === "completed" ? (
                          <span className="text-emerald-400/80">已完成</span>
                        ) : errMsg || detail ? (
                          <div
                            className={cn("truncate", st === "failed" || st === "action_required" ? "text-amber-500/90" : "")}
                            title={detail || errMsg}
                          >
                            {errMsg || detail}
                          </div>
                        ) : (
                          <span className="text-ink-600">{active ? "执行中…" : "—"}</span>
                        )}
                        {Number(r.attempt ?? 0) > 1 ? (
                          <div className="mt-0.5 text-micro text-ink-600">第 {Number(r.attempt ?? 0)} 次尝试</div>
                        ) : null}
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap">
                        {TASK_RETRYABLE.has(st) ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={taskAct === r.id}
                            title="按这条任务留下的 request_json 原参数重放"
                            onClick={() => void retryTask(r)}
                          >
                            {taskAct === r.id ? (
                              <Loader2 size={12} className="animate-spin" />
                            ) : (
                              <RotateCcw size={12} />
                            )}{" "}
                            重试
                          </Button>
                        ) : null}
                        {active || st === "action_required" ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={taskAct === r.id}
                            title={st === "running" ? "执行中的任务只能标记取消，上游可能已计费" : "取消这条任务"}
                            onClick={() => void cancelTask(r)}
                          >
                            <XCircle size={12} /> 取消
                          </Button>
                        ) : null}
                        {!TASK_RETRYABLE.has(st) && !active && st !== "action_required" ? (
                          <span className="text-micro text-ink-600">—</span>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Card>
        )}

        {taskRows.length > 40 ? (
          <p className="text-micro text-ink-600">只显示最近 40 条；全量请到「生成记录」页。</p>
        ) : null}
      </Modal>
    </>
  );
}
