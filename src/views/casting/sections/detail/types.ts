// 抽屉上半段四张卡的类型契约（P3 拆分自 sections/CastDetailCards.tsx，只移动不改逻辑）。
import type { Character } from "../../../../lib/api";

/** 三视图槽位：与父层 slotItems 同构 */
export type SlotItem = {
  key: string;
  label: string;
  path?: string;
  photoId?: string;
  refMode?: "edits" | "text_only" | string;
  refFrom?: string;
  adopted?: boolean;
};

/* ---- ① 封面概览：参考图 + 状态 + 视角刻度 ---- */
export type CoverCardProps = {
  name: string;
  role: string;
  adoptedPath: string;
  viewN: number;
  viewM: number;
  anchorReady: boolean;
  /** G-17 造型必填完整度：已填项 / 6 项必填 */
  lookFilled?: number;
  lookTotal?: number;
};

/* ---- 定妆（三视图） ---- */
export type CastSheetCardProps = {
  name: string;
  adopted: boolean;
  castingBusy: boolean;
  castingProg: string;
  sheetBusy: boolean;
  refBusy: boolean;
  viewCount: number;
  slots: SlotItem[];
  /** G-17 造型不完整时的阻断语；非空则禁用出图按钮并显示原因 */
  lookBlock?: string;
  onGenCasting: () => void;
  onGenRef: () => void;
  onOpenViews: () => void;
  onUploadStill: () => void;
  onZoom: (src: string, caption: string) => void;
  onAdopt: (path: string, photoId?: string) => void;
};

/* ---- 描述与提示词 ---- */
export type AnchorCardProps = {
  anchor: string;
  adopted: boolean;
  castingBusy: boolean;
  sheetBusy: boolean;
  /** G-17 造型不完整时的阻断语；非空则禁用保存/出图并显示原因 */
  lookBlock?: string;
  onAnchor: (v: string) => void;
  onReimport: () => void;
  onSave: () => void;
  onGenCasting: () => void;
};

/* ---- 小传 ---- */
export type BioData = Partial<Pick<Character, "name" | "role" | "gender" | "identity" | "personality" | "goal">>;

export type BioCardProps = {
  statusKey?: string;
  bio: BioData | null;
  onBio: (fn: (s: BioData | null) => BioData) => void;
  onSave: () => void;
};