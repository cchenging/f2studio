/**
 * 成片导出规格。
 *
 * 存在的理由：`compose_render` 只认死 1080x1920/30fps（前端写死），用户没有「预览版 / 正式版」
 * 的选择，也不知道成片落在哪个目录。这里把规格收成一份纯数据，界面只读它，避免各处再写一遍宽高。
 */
export type ExportProfile = "preview720" | "final1080";

export type ExportSpec = {
  key: ExportProfile;
  /** 界面文案 */
  label: string;
  width: number;
  height: number;
  fps: number;
  /** 一句话说明用途，写在选项后面 */
  note: string;
};

export const EXPORT_SPECS: ExportSpec[] = [
  {
    key: "preview720",
    label: "720P 预览版",
    width: 720,
    height: 1280,
    fps: 30,
    note: "快速出片看节奏，文件小",
  },
  {
    key: "final1080",
    label: "1080P 成片",
    width: 1080,
    height: 1920,
    fps: 30,
    note: "发布用，竖屏 9:16",
  },
];

/** 默认档：和现有行为保持一致（1080x1920），避免升级后成片规格突然变 */
export const DEFAULT_PROFILE: ExportProfile = "final1080";

export function isExportProfile(x: unknown): x is ExportProfile {
  return x === "preview720" || x === "final1080";
}

export function specOf(p: ExportProfile | string | undefined): ExportSpec {
  const key = isExportProfile(p) ? p : DEFAULT_PROFILE;
  return EXPORT_SPECS.find((s) => s.key === key) ?? EXPORT_SPECS[1];
}

/** 成片文件名里的规格标记，便于用户区分两份产物 */
export function profileTag(p: ExportProfile | string | undefined): string {
  return specOf(p).key === "preview720" ? "720p" : "1080p";
}
