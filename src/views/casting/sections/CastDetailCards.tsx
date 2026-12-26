// 抽屉上半段四张卡：封面概览 / 定妆（三视图）/ 描述与提示词 / 小传。
// P3 拆分自 views/CastingView.tsx，只移动不改逻辑；状态与 handler 全部由父层注入。
// P3 二次拆分：四张卡各自独立成文件（./detail/*），本文件只做再导出，外部 import 路径不变。
export type { SlotItem, CoverCardProps, CastSheetCardProps, AnchorCardProps, BioData, BioCardProps } from "./detail/types";
export { CoverCard } from "./detail/CoverCard";
export { CastSheetCard } from "./detail/CastSheetCard";
export { AnchorCard } from "./detail/AnchorCard";
export { BioCard } from "./detail/BioCard";
