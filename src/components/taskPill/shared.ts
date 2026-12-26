/** TaskPill 共用：已读本地存储、状态/类型元信息、时刻格式化（不依赖 React） */
import {
  AlertCircle,
  AudioLines,
  Ban,
  CheckCircle2,
  Clock3,
  FileText,
  Film,
  Image as ImageIcon,
  Loader2,
  Scissors,
} from "lucide-react";
import { JOB_PENDING } from "../../lib/jobctx";

export const PENDING = JOB_PENDING;

/** 已读落本地：角标只数「还没读过的待处理/失败」，读一条减一条 */
export const READ_KEY = "f2.mc.read.v1";

export function loadSeen(): Set<string> {
  try {
    const raw = window.localStorage.getItem(READ_KEY);
    const arr: unknown = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(arr) ? arr.map((x) => String(x)) : []);
  } catch {
    return new Set();
  }
}

export function saveSeen(ids: Iterable<string>) {
  try {
    window.localStorage.setItem(READ_KEY, JSON.stringify([...ids].slice(-500)));
  } catch {
    /* 存不下不影响本期显示 */
  }
}

export type Tone = "ok" | "err" | "run" | "wait" | "idle";

export const KIND_META: Record<string, { label: string; Icon: typeof Film }> = {
  image: { label: "出图", Icon: ImageIcon },
  video: { label: "生视频", Icon: Film },
  tts: { label: "配音", Icon: AudioLines },
  compose: { label: "合成", Icon: Scissors },
  shots: { label: "拆镜", Icon: FileText },
};

export const STATUS_META: Record<string, { text: string; Icon: typeof Film; tone: Tone }> = {
  queued: { text: "排队", Icon: Clock3, tone: "wait" },
  running: { text: "执行中", Icon: Loader2, tone: "run" },
  action_required: { text: "待确认", Icon: Clock3, tone: "wait" },
  awaiting_review: { text: "待验收", Icon: Clock3, tone: "wait" },
  pending: { text: "待处理", Icon: Clock3, tone: "wait" },
  completed: { text: "完成", Icon: CheckCircle2, tone: "ok" },
  failed: { text: "失败", Icon: AlertCircle, tone: "err" },
  canceled: { text: "已取消", Icon: Ban, tone: "idle" },
  cancelled: { text: "已取消", Icon: Ban, tone: "idle" },
};

export const TONE_TEXT: Record<Tone, string> = {
  ok: "text-signal-ok",
  err: "text-signal-err",
  run: "text-ink-100",
  wait: "text-ink-300",
  idle: "text-ink-600",
};

/** 一条消息的时刻：结束优先，其次开始，最后创建 */
export function dayTime(ts: number) {
  if (!ts) return "";
  const d = new Date(ts);
  const hm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay ? hm : `${d.getMonth() + 1}-${String(d.getDate()).padStart(2, "0")} ${hm}`;
}
