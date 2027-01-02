/** 左侧题材选项（9 个） */
export const GENRES = ["恋爱", "悬疑", "复仇", "玄幻", "都市", "校园", "古装", "科幻", "逆袭"] as const;

export type Genre = (typeof GENRES)[number];
