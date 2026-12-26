import { useCallback, useEffect, useRef, useState } from "react";
import { api, assetUrl } from "../../lib/api";
import { toast } from "../../components/ui";
import { TASK_ACTIVE, TASK_KIND_LABEL } from "../../components/storyboard/taskMeta";
import { ACTIONS, actionLabel } from "../../lib/actions";
import type { TaskRowLite, UseShotTasksDeps } from "./useShotTasksTypes";

/** 任务队列：提交标记、任务表、轮询与「刚跑完」自动刷新 */
export function useShotTaskQueue(deps: UseShotTasksDeps) {
  const { episode, shots, load, loadCastAgg, castOpen, castFocus, setZoom } = deps;

  /** 已提交、后端还在跑的任务：key = `<kind>:<shotId>`，值为提交时间 */
  const [submitted, setSubmitted] = useState<Record<string, number>>({});
  const [taskOpen, setTaskOpen] = useState(false);
  const [taskRows, setTaskRows] = useState<TaskRowLite[]>([]);
  const [taskErr, setTaskErr] = useState("");
  const [taskLoading, setTaskLoading] = useState(false);
  const [taskAct, setTaskAct] = useState("");
  /** 上一轮任务状态（用于识别「刚跑完」→ 自动刷新镜头卡与定妆抽屉） */
  const prevTaskStatus = useRef<Record<string, string>>({});

const refreshTasks = useCallback(async () => {
  if (!episode?.id) {
    setTaskRows([]);
    return;
  }
  try {
    const rows = (await api.taskList(episode.id, 80)) as unknown as TaskRowLite[];
    setTaskRows(rows);
    setTaskErr("");
  } catch (e) {
    setTaskErr(`读取任务失败：${String(e)}`);
  }
}, [episode?.id]);

const markSubmitted = useCallback((key: string) => {
  setSubmitted((m) => ({ ...m, [key]: Date.now() }));
}, []);

const clearSubmitted = useCallback((key: string) => {
  setSubmitted((m) => {
    if (!(key in m)) return m;
    const c = { ...m };
    delete c[key];
    return c;
  });
}, []);

function isSubmitted(kind: string, shotId: string) {
  return !!submitted[`${kind}:${shotId}`];
}

// 进页面/切集时先拉一次，让顶栏「任务 N」角标与面板一打开就有数据
useEffect(() => {
  void refreshTasks();
}, [refreshTasks]);

// 有活跃任务 / 有刚提交的任务 / 面板开着时轮询，其余时刻不白白打后端
useEffect(() => {
  const hasActive = taskRows.some((r) => TASK_ACTIVE.has(String(r.status ?? "")));
  if (!taskOpen && !hasActive && Object.keys(submitted).length === 0) return;
  const t = window.setInterval(() => void refreshTasks(), 2500);
  return () => window.clearInterval(t);
}, [taskOpen, taskRows, submitted, refreshTasks]);

// 任务刚跑完（active → completed/failed）→ 自动刷新镜头卡（图片/视频徽章、封面）与定妆抽屉
useEffect(() => {
  const prev = prevTaskStatus.current;
  const finished: TaskRowLite[] = [];
  for (const r of taskRows) {
    const cur = String(r.status ?? "");
    const old = prev[r.id] ?? "";
    if (old && TASK_ACTIVE.has(old) && !TASK_ACTIVE.has(cur)) finished.push(r);
  }
  prevTaskStatus.current = Object.fromEntries(taskRows.map((r) => [r.id, String(r.status ?? "")]));
  if (finished.length === 0) return;
  void load();
  if (castOpen) void loadCastAgg(castFocus);
  for (const r of finished) {
    const sid = String(r.scope_shot_id ?? r.shot_id ?? "");
    const idx = shots.find((s) => String(s.id) === sid)?.index_no;
    const label = TASK_KIND_LABEL[String(r.kind ?? "")] ?? "任务";
    if (String(r.status ?? "") === "completed") {
      const path = String(r.result_path ?? r.output_path ?? "");
      toast({
        tone: "ok",
        text: `${label}完成${idx ? `（第 ${Number(idx)} 镜）` : ""}：镜头卡已刷新`,
        action:
          path && !/\.(mp4|mov|webm|mkv)$/i.test(path)
            ? { label: "查看", onClick: () => setZoom({ items: [{ src: assetUrl(path), caption: label }], index: 0 }) }
            : undefined,
      });
    } else {
      toast({
        tone: "err",
        text: `${label}失败${idx ? `（第 ${Number(idx)} 镜）` : ""}：${String(r.error_message ?? r.error_detail ?? "详情见任务面板").slice(0, 120)}`,
        action: { label: ACTIONS.tasks.label, onClick: () => setTaskOpen(true) },
      });
    }
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
}, [taskRows]);

  return {
    submitted, setSubmitted, taskOpen, setTaskOpen, taskRows, setTaskRows, taskErr, setTaskErr,
    taskLoading, setTaskLoading, taskAct, setTaskAct, prevTaskStatus,
    refreshTasks, markSubmitted, clearSubmitted, isSubmitted,
  };
}

export type ShotTaskQueue = ReturnType<typeof useShotTaskQueue>;
