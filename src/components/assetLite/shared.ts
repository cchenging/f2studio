/* 角色与场景页三个非角色子页的类型、常量与纯工具函数（从 AssetLite.tsx 外提）。 */

export type LiteKind = "location" | "prop" | "video";

export interface LiteRow {
  id: string;
  name: string;
  /** 卡片副标题：描述首段 */
  sub: string;
  img?: string;
  /** 有参考图即就绪 */
  ready: boolean;
  desc: string;
  prompt: string;
  /** 后端 prompt_ready：能不能出图（提示词或设定非空），语义不动 */
  promptReady: boolean;
  /** 提示词是否已填：自动分析的唯一依据 */
  anchorReady: boolean;
  photoCount: number;
  missing: string[];
  noImg: boolean;
  noPrompt: boolean;
  unhandled: boolean;
  /** 仅 video：本地文件路径 */
  videoPath?: string;
  /** 仅 video：pose / camera / action */
  tags: string;
  durationSec: number;
}

export interface Slot {
  key: string;
  label: string;
}

/** 视角槽位：刻度点与「补视角」共用同一套顺序，四子页里只有本页画刻度 */
export const VIEW_SLOTS: Record<"location" | "prop", Slot[]> = {
  location: [
    { key: "wide", label: "全景" },
    { key: "angle45", label: "45° 侧" },
    { key: "reverse", label: "反打" },
    { key: "detail", label: "局部" },
    { key: "face", label: "氛围" },
  ],
  prop: [
    { key: "front", label: "正面" },
    { key: "side", label: "侧面" },
    { key: "back", label: "背面" },
    { key: "detail", label: "细节" },
    { key: "face", label: "特写" },
  ],
};

export const VIDEO_TAGS: Slot[] = [
  { key: "pose", label: "角色动态神态" },
  { key: "camera", label: "运镜" },
  { key: "action", label: "动作" },
];

export const KIND_LABEL: Record<LiteKind, string> = { location: "场景", prop: "道具", video: "参考视频" };

export const TITLE: Record<LiteKind, { title: string; empty: string }> = {
  location: {
    title: "场景与多视角",
    empty: "还没有场景：点右上「新建」，或在项目设定页生成时会一起产出",
  },
  prop: {
    title: "道具与商品",
    empty: "还没有道具：点右上「新建」，或在项目设定页生成时会一起产出",
  },
  video: {
    title: "参考视频库",
    empty: "还没有参考视频：点右上「导入视频」，选本地 mp4 即可",
  },
};

export function errText(e: unknown, n = 90): string {
  return String(e instanceof Error ? e.message : e).slice(0, n);
}

export function fmtDur(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return "";
  const s = Math.round(sec);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** 保存 / 选中类动作沉成剧组群的一条系统消息（设计 §9.3） */
export function crewNote(text: string) {
  window.dispatchEvent(new CustomEvent("f2-crew-note", { detail: { text, at: Date.now() } }));
}

/** 聚焦胶囊：选中卡片 / 切页时告诉侧栏「现在看的是谁」 */
export function focusOn(kind: LiteKind, name: string | null) {
  window.dispatchEvent(new CustomEvent("f2-focus", { detail: name ? { kind: KIND_LABEL[kind], name } : null }));
}
