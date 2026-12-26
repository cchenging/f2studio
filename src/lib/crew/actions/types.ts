import type { UndoRef } from "../store";

export type Risk = "read" | "mutate" | "costly" | "destructive";

/** 动作需要的上下文，缺一不可执行（缺了就反问，不猜） */
export type NeedKey = "project" | "episode" | "shot" | "task" | "asset" | "script";

export interface ArgSpec {
  key: string;
  label: string;
  type: "string" | "number" | "boolean";
  required?: boolean;
}

/** 执行动作时能拿到的现场：当前集、当前镜、失败任务、切集与派单回调 */
export interface CrewCtx {
  projectId: string;
  episodeId: string;
  /** 当前选中镜（工作区选中时由宿主注入），没有就是空串 */
  shotId: string;
  /** 当前集序号，用于「第 3 集」这类指代 */
  episodeNo: number;
  /** 最近一屏任务，用于挑失败项 */
  tasks: Record<string, unknown>[];
  /** 切集（episode.switch 只改上下文，不动数据） */
  switchEpisode: (no: number) => void;
  /** 全自动开关的真实状态：关闭时不得自动派单（宿主注入） */
  autoRun?: boolean;
  /** 全自动派单（P6 接入；未接入或开关关闭时 run.auto 拒绝执行） */
  dispatchAuto?: (scope: "episode" | "season") => Promise<string>;
}

export interface ActionResult {
  ok: boolean;
  /** 一句人话，直接落在消息气泡里 */
  text: string;
  /** 花费估算（元）；null = 无法估算，确认卡显示「花费未知」 */
  cost?: number | null;
  /** 反向操作句柄：只有真能回退的动作才给（配合 CrewAction.undoable） */
  undo?: UndoRef;
  data?: unknown;
}

export type ActionArgs = Record<string, unknown>;

export interface CrewAction {
  id: string;
  label: string;
  risk: Risk;
  needs?: NeedKey[];
  args?: ArgSpec[];
  /** 结果消息是否给「撤销」入口 */
  undoable?: boolean;
  /**
   * costly / destructive 的确认卡文案：必须写清「几镜/几张 + 花多少」或「花费未知」。
   * 允许异步 —— 镜数与单价都要现查现场。
   */
  confirmText?: (ctx: CrewCtx, args: ActionArgs, cost?: number | null) => string | Promise<string>;
  /** 确认卡与结果消息统一记的估算花费（元）；null = 已估算但拿不到单价 */
  estimate?: (ctx: CrewCtx, args: ActionArgs) => Promise<number | null>;
  run: (ctx: CrewCtx, args: ActionArgs) => Promise<ActionResult>;
}
