/**
 * 分镜制作页 · 共享层（P3 拆分：只做代码移动）
 *
 * 产线定义、范围口径、任务行收敛与文案工具，均为纯函数/常量，不含 React 状态。
 */
import { type Shot } from "../../lib/api";
import { type TaskRowLite } from "../../lib/tasks";

/* ------------------------------------------------------------------ *
 * 深链键：分镜页写、分镜制作页读一次就删（id 只表达一次意图，不做持久状态）
 * ------------------------------------------------------------------ */
export const SHOOT_FOCUS_KEY = "f2studio.shootFocus";

/** 跳工作区：全局约定，App.tsx 监听 f2-goto 事件（detail 是工作区 key 字符串）。 */
export function gotoWorkspace(key: string) {
  window.dispatchEvent(new CustomEvent("f2-goto", { detail: key }));
}

/* ------------------------------------------------------------------ *
 * task_list 返回 Record<string, unknown>[]：逐字段安全收敛，禁止 any / 断言
 * ------------------------------------------------------------------ */
export function strOf(v: unknown): string | null {
  if (typeof v === "string") return v;
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  return null;
}

export function numOf(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  return null;
}

/** 把后端 job 行收敛成 TaskRowLite：缺字段就是 null，不猜默认值。 */
export function toTaskRow(r: Record<string, unknown>): TaskRowLite {
  return {
    id: strOf(r.id) ?? "",
    kind: strOf(r.kind),
    status: strOf(r.status),
    scope_shot_id: strOf(r.scope_shot_id),
    shot_id: strOf(r.shot_id),
    error_code: strOf(r.error_code),
    error_message: strOf(r.error_message),
    error_detail: strOf(r.error_detail),
    output_path: strOf(r.output_path),
    result_path: strOf(r.result_path),
    attempt: numOf(r.attempt),
    started_at: strOf(r.started_at),
    created_at: strOf(r.created_at),
    finished_at: strOf(r.finished_at),
    request_json: strOf(r.request_json),
  };
}

export function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** 9:16 产物卡的 kind 判定：图和视频/音频的占位表现不同。 */
export function isMediaKind(kind: string): boolean {
  return /^(video|audio)$/i.test(kind);
}

/** 一镜某类产物是否真有文件（null / 空串 / 纯空白都算没有）。 */
export function hasPath(p: string | null | undefined): boolean {
  return String(p ?? "").trim() !== "";
}

/** 这一镜有没有台词：无台词镜头不产生配音任务，也不占配音产线的额度。 */
export function hasDialogue(s: Shot): boolean {
  return String(s.dialogue ?? "").trim() !== "";
}

/* ------------------------------------------------------------------ *
 * 三条产线：静帧 / 视频 / 配音
 *
 * 专业流程里它们是三条并行产线，不是同一张表里的三列（见
 * docs/F2Studio_专业部门与流程.md 阶段 4）。这里的 tab 只切换「聚焦」：
 * 强调哪一列、哪个按钮是主操作，**不隐藏镜头行**——全貌始终在表里。
 * 收窄成清单是另一件事，由「只看该产线待办」那个勾选负责。
 * ------------------------------------------------------------------ */
export type LineKey = "image" | "video" | "voice";

export const LINE_KEYS: LineKey[] = ["image", "video", "voice"];

export const LINE_META: Record<LineKey, { label: string; desc: string; title: string }> = {
  image: {
    label: "静帧",
    desc: "纯文字出图：按提示词与角色外观硬约束画，不吃参考图。缺参考图时先回角色与场景。",
    title: "静帧产线：每镜一张 9:16 画面；人物一致性靠提示词里的外观硬约束，没取到参考图的会标「图为草案」，不进合成",
  },
  video: {
    label: "视频",
    desc: "需要 video 通道；没有静帧的镜头建议先出图。",
    title: "视频产线：按生视频提示词给每镜生成一段视频；通常最慢，进度看任务面板",
  },
  voice: {
    label: "配音",
    desc: "只对有台词的镜头；无台词镜头不占额度。",
    title: "配音产线：只给有台词的镜头合成音频；音色按 角色 > 项目默认 > 全局参数 逐级回落",
  },
};

/** 某条产线在这一镜上是否已经产出（配音产线的产物是 audio_path）。 */
export function lineDone(s: Shot, key: LineKey): boolean {
  if (key === "video") return hasPath(s.video_path);
  if (key === "voice") return hasPath(s.audio_path);
  return hasPath(s.image_path);
}

/** 某条产线在这一镜上是否还欠产物；配音产线只算有台词的镜头（无台词不占额度）。 */
export function linePending(s: Shot, key: LineKey): boolean {
  if (key === "voice") return hasDialogue(s) && !hasPath(s.audio_path);
  return !lineDone(s, key);
}

/* ------------------------------------------------------------------ *
 * 范围选择器（新增控件 · 视觉稿标注 11）
 *
 * 三档：全项目（默认）/ 本集 / 全部项目。
 * - 全项目：当前项目下**所有集**的镜头排队执行（默认口径）
 * - 本集：只排当前选中集（老行为）
 * - 全部项目：跨项目所有集
 *
 * 门禁按集独立放行：某一集分镜齐即可为该集出图，其它集不互相阻塞。
 * ------------------------------------------------------------------ */
export type ScopeKey = "project" | "episode" | "all";

export const SCOPE_LABEL: Record<ScopeKey, string> = {
  project: "全项目",
  episode: "本集",
  all: "全部项目",
};

/** 范围内某一集的元信息：集号 / 标题 / 所属项目（EP 徽标与范围文案都读它） */
export interface EpMeta {
  id: string;
  index: number;
  title: string;
  projectId: string;
  projectTitle: string;
}

/**
 * 取数据的并发上限：范围跨多集时要按集各查一次，一次全打会挤爆桌面端 IPC 队列
 * （分批取，见 mapLimit）。
 */
export const SCOPE_FETCH_CONCURRENCY = 4;

/** 限流并发映射：批内并发上限 limit，结果按输入顺序返回（单项失败由调用方判空） */
export async function mapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const out: R[] = [];
  let cursor = 0;
  const worker = async () => {
    while (cursor < items.length) {
      const i = cursor++;
      out[i] = await fn(items[i], i);
    }
  };
  const n = Math.max(1, Math.min(limit, items.length));
  await Promise.all(Array.from({ length: n }, () => worker()));
  return out;
}

/** 镜头的角色 id 列表（定妆率现算用；脏数据不当成「有角色」） */
export function shotCharIds(s: Shot): string[] {
  try {
    const v: unknown = JSON.parse(String(s.character_ids ?? "[]"));
    if (!Array.isArray(v)) return [];
    return v.map((x) => String(x).trim()).filter(Boolean);
  } catch {
    return [];
  }
}

/**
 * 任务行的镜头标签：范围跨多集时带上 EP，否则「第 4 镜」在多集里指代不清。
 * 镜头已删 / 不是镜头类任务 → 空串（界面显示「—」，不瞎猜）。
 */
export function taskShotLabel(
  shots: Shot[],
  epById: Record<string, EpMeta>,
  row: TaskRowLite,
  withEp: boolean,
): string {
  const sid = String(row.scope_shot_id ?? row.shot_id ?? "");
  if (!sid) return "";
  const hit = shots.find((s) => String(s.id) === sid);
  if (!hit) return "";
  const ep = epById[String(hit.episode_id)];
  const base = `第${Number(hit.index_no)}镜`;
  return withEp && ep ? `EP${ep.index} ${base}` : base;
}

/* ------------------------------------------------------------------ *
 * 统计卡：plan.stats 还没到手时一律「—」，不拿本地估算糊弄
 * ------------------------------------------------------------------ */
