/**
 * 动作词表（单一事实来源）。
 *
 * 背景：同一个动作在不同页面被叫成不同的名字 —— 出图有「出图 / 文字出图 / 生成提示词 /
 * 先补提示词再出图」，生视频有「批量生视频 / 生视频参考 / 生视频提示词」，任务有
 * 「任务 / 任务中心 / 任务面板」。用户看到的是同一件事，却要重新猜一次。
 *
 * 约束：任何**入口**（按钮、菜单项、操作卡 action、快捷键提示）表达下列动作时，label
 * 一律取本表，禁止在调用点硬编码文案。「批量」不进按钮文案：批量与逐镜是作用域差异，
 * 由所在区域（工具栏 / 逐镜条）表达；只有「重新」取 regen 字段。
 *
 * 不覆盖：状态词（已出图 / 未采用参考图 / 出图中）、说明性长文案、后端返回值。
 */
export type ActionId =
  | "genImage"
  | "genVideo"
  | "fillPrompt"
  | "auditPrompt"
  | "cast"
  | "bindCast"
  | "genVoice"
  | "autoShot"
  | "producePlan"
  | "tasks";

export interface ActionMeta {
  /** 标准入口文案。 */
  label: string;
  /** 悬停说明，供 title / hint 复用。 */
  hint: string;
  /** 重新做一次的变体。 */
  regen?: string;
}

export const ACTIONS: Record<ActionId, ActionMeta> = {
  genImage: {
    label: "出图",
    hint: "按提示词生成画面：静帧 / 三视图 / 场景参考图都走这条",
    regen: "重新出图",
  },
  genVideo: {
    label: "生视频",
    hint: "把静帧送进视频通道生成镜头视频",
    regen: "重新生视频",
  },
  fillPrompt: {
    label: "补提示词",
    hint: "让模型按资产描述写出出图提示词，可手工微调",
  },
  auditPrompt: {
    label: "提示词体检",
    hint: "检查本集镜头的提示词是否齐全、是否过期",
  },
  cast: {
    label: "定妆",
    hint: "给角色出三视图并采用一张作为跨镜外观基准",
    regen: "重新定妆",
  },
  bindCast: {
    label: "按角色名回填关联",
    hint: "按镜头里的角色名，把角色卡与镜头绑定起来",
  },
  genVoice: {
    label: "配音",
    hint: "按台词合成配音，音色取角色卡设置",
    regen: "重新配音",
  },
  autoShot: {
    label: "自动分镜",
    hint: "按已保存正文拆镜，并为每镜写出图与生视频提示词",
  },
  producePlan: {
    label: "本集检查",
    hint: "只看状态与缺口：哪些镜缺资产、哪些没过门禁；要开跑请用「一键成片」",
  },
  tasks: {
    label: "任务",
    hint: "出图 / 视频 / 配音任务的进度、失败原因与重试",
  },
};

/** 取标准入口文案；未登记的 id 直接抛错，避免静默降级成空白按钮。 */
export function actionLabel(id: ActionId, variant?: "base" | "regen"): string {
  const meta = ACTIONS[id];
  if (!meta) throw new Error(`未登记的动作 id：${String(id)}`);
  if (variant === "regen") return meta.regen ?? meta.label;
  return meta.label;
}