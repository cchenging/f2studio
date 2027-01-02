/**
 * G-19 视频参考本地素材：首/尾帧展示口径（纯函数，无 React/无 io，便于单测）。
 *
 * 后端 `shot_video_refs.frames` 与 `video_generate` 取材同源：界面看到的
 * 「首帧 / 尾帧」就是真实请求里会送进模型的帧，不在前端二次推断。
 */
import type { VideoDurationPlan, VideoFrameOption, VideoFramePick, VideoFramePlan } from "./api/model/production";

/** 首/尾帧来源 → 短标签 */
export const FRAME_SOURCE_LABEL: Record<string, string> = {
  shot: "本镜当前画面",
  next_shot: "下一镜画面",
  explicit: "本地指定",
};

/** 视频通道不支持首/尾帧时的说明（降级必须写明，不静默） */
export const FRAME_MODE_LABEL: Record<string, string> = {
  inline_base64: "本地图内联 Base64",
  local_proxy: "本地代理",
  local_proxy_public: "本地代理（对外地址）",
  ignored: "通道不支持首/尾帧，已忽略",
  none: "未用首/尾帧",
};

export const FRAME_DRIVE_LABEL: Record<string, string> = {
  asset_ref: "按资产参考",
  first_frame: "首帧图（连戏用）",
  first_last: "首尾帧（连戏用）",
  // 旧值兼容标签：参考视频驱动 / 多资产图已从 UI 移除，按按资产参考口径展示
  ref_video: "按资产参考",
  multi_asset: "按资产参考",
};

export function frameSourceLabel(pick: VideoFramePick | null | undefined): string {
  if (!pick) return "未设";
  return FRAME_SOURCE_LABEL[pick.source] ?? pick.label ?? "已选";
}

/** 单个帧瓦片的标题：「首帧 · 本镜当前画面」/「尾帧 · 未设」 */
export function frameTileTitle(which: "first" | "last", pick: VideoFramePick | null | undefined): string {
  const head = which === "first" ? "首帧" : "尾帧";
  return `${head} · ${pick ? frameSourceLabel(pick) : "未设"}`;
}

/** 是否需要用户注意的尾帧提示：仅首尾帧驱动会送尾帧，缺尾帧时明确说只送首帧 */
export function framePlanHint(plan: VideoFramePlan | null | undefined): string {
  if (!plan) return "";
  // 2026-12-27 默认口径：asset_ref（含旧 ref_video/multi_asset）一帧都不送，按资产参考生成
  if (plan.drive !== "first_frame" && plan.drive !== "first_last") {
    return `当前是「${FRAME_DRIVE_LABEL[plan.drive] ?? plan.drive}」驱动：本次不送首/尾帧，按资产参考生成`;
  }
  if (plan.drive !== "first_last") return "当前不是「首尾帧」驱动：本次只送首帧，不送尾帧";
  if (!plan.last) return "首尾帧过渡缺少尾帧：下一镜还没有可用画面，本次只送首帧";
  if (!plan.first) return "本镜还没有当前画面：首帧缺失，只送尾帧";
  return "首尾帧过渡：首帧 → 尾帧会一起送进视频通道";
}

/** 概要（测试与提示用）：首帧/尾帧描述 + 备注 */
export function framePlanSummary(plan: VideoFramePlan | null | undefined): {
  first: string;
  last: string;
  lastEnabled: boolean;
  notes: string[];
} {
  if (!plan) return { first: "未设", last: "未设", lastEnabled: false, notes: [] };
  return {
    first: plan.first ? `${frameSourceLabel(plan.first)} · ${plan.first.name}` : "未设",
    last: plan.last ? `${frameSourceLabel(plan.last)} · ${plan.last.name}` : "未设",
    lastEnabled: plan.drive === "first_last",
    notes: Array.isArray(plan.notes) ? plan.notes : [],
  };
}

/** 时长自适应一句话（结果提示/任务说明用）：空串 = 无需提示 */
export function durationPlanText(d: VideoDurationPlan | null | undefined): string {
  if (!d) return "";
  const req = Number(d.request_sec);
  const want = Number(d.desired_sec);
  if (d.trim_to != null) {
    return `按通道提交 ${req}s，出片后自动裁到 ${Number(d.trim_to)}s（镜头 ${want}s）`;
  }
  if (Number(d.shortfall_sec) > 0) {
    return `按通道上限提交 ${req}s，成片会比镜头（${want}s）短 ${Number(d.shortfall_sec)}s`;
  }
  return `按镜头时长提交 ${req}s`;
}

export function frameModeText(mode: string | null | undefined): string {
  if (!mode) return "";
  return FRAME_MODE_LABEL[mode] ?? mode;
}

/** 选择器分组：保持后端返回顺序（本镜与下一镜 → 本镜候选图 → 资产参考图 → 已指定 → 已导入的本地帧） */
export function groupFrameOptions(options: VideoFrameOption[]): { group: string; items: VideoFrameOption[] }[] {
  const order: string[] = [];
  const map = new Map<string, VideoFrameOption[]>();
  for (const o of options ?? []) {
    const g = String(o.group ?? "").trim() || "本地素材";
    if (!map.has(g)) {
      map.set(g, []);
      order.push(g);
    }
    map.get(g)!.push(o);
  }
  return order.map((group) => ({ group, items: map.get(group)! }));
}
