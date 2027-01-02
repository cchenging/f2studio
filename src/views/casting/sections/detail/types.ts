// 抽屉定妆图展示卡的类型契约。

/** 三视图/参考图展示槽位：与父层 slotItems 同构 */
export type SlotItem = {
  key: string;
  label: string;
  path?: string;
  refMode?: "edits" | "text_only" | string;
  refFrom?: string;
  adopted?: boolean;
};

/* ---- 图片展示（定妆图 / 三视图 / 已采用参考图） ---- */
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
  onAdopt: (path: string, key?: string) => void;
};
