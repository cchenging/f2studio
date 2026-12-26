import { ScopeKey } from "./types";

export const KIND_LABEL: Record<string, string> = { image: "出图", video: "生视频", tts: "配音", compose: "合成" };

export const STATUS_LABEL: Record<string, string> = {
  queued: "排队中",
  running: "执行中",
  action_required: "需处理",
  completed: "已完成",
  failed: "失败",
  cancelled: "已取消",
};

export const ACTIVE = new Set(["queued", "running"]);

/** 需要人看一眼的行：失败 + 需人工处理（含上游缺密钥/内容审核等 action_required） */
export const PROBLEM = new Set(["failed", "action_required"]);

export const RETRYABLE = new Set(["failed", "action_required", "cancelled"]);

export const SCOPE_LABEL: Record<ScopeKey, string> = {
  project: "全项目（默认）",
  episode: "本集",
  all: "全部项目",
};

export const SCOPE_HINT: Record<ScopeKey, string> = {
  project: "当前项目下所有集的任务，含项目级任务（角色 / 道具 / 场景出图等）",
  episode: "只看当前选中集的任务；项目级任务不计入本集",
  all: "所有项目的任务，跨项目一张账",
};

export const VIEW_LABEL: Record<string, string> = {
  front: "正面",
  side: "3/4 侧",
  back: "背面",
  face: "面部特写",
  detail: "细节特写",
};

export const TYPE_LABEL: Record<string, string> = { character: "角色", prop: "道具", location: "场景" };

/** 变更台账的字段中文名（resource_type 只有 episode / shot / project 三种） */
export const WC_RES: Record<string, string> = { episode: "剧集", shot: "镜头", project: "项目" };

export const WC_FIELD: Record<string, string> = { outline: "大纲", script: "正文", world: "世界观", description: "画面描述" };
