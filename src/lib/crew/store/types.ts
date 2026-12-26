export type MsgRole = "boss" | "crew" | "system";

export type MsgStatus = "pending" | "running" | "awaiting" | "done" | "failed" | "canceled" | "skipped";

export type MsgKind = "ask" | "reply" | "broadcast" | "result" | "confirm" | "job";

/** 反向操作句柄：kind 决定用哪条既有命令回退，id 是回退目标（如上一版正文） */
export interface UndoRef {
  kind: string;
  id: string;
}

export interface Msg {
  id: string;
  role: MsgRole;
  kind: MsgKind;
  text: string;
  status: MsgStatus;
  risk?: string;
  action?: string;
  args?: Record<string, unknown>;
  /** 关联的 job / run，用于 JobStrip 高亮 */
  jobId?: string;
  refKind?: string;
  refId?: string;
  parentId?: string;
  createdAt: string;
  /** 后端原文摘要（失败时用它，不吞错） */
  error?: string;
  /**
   * 花费记账（spec §7）：undefined = 这个动作不计花费；null = 计了但拿不到单价；
   * 数字 = 估算金额（元）。随消息落 `meta_json.est_cost`，重启后还能看到。
   */
  cost?: number | null;
  /** 反向操作句柄：只有可逆动作（actions.undoable）才有，没有就不给「撤销」按钮 */
  undo?: UndoRef;
  /** 已经撤销过：按钮消失、气泡标「已撤销」，重启后仍保持 */
  undone?: boolean;
}

export interface CrewState {
  msgs: Msg[];
  loading: boolean;
  hasMore: boolean;
  /** 正在跑的动作 id（消息 id），同一时刻只允许一个 */
  busyId: string | null;
  /** P7：任务列表与 run 快照并入店，界面不再自己轮询 */
  tasks: Record<string, unknown>[];
  run: Record<string, unknown> | null;
  error?: string;
}
