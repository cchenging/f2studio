/**
 * 角色与场景 · 页面对象组装
 *
 * P3 拆分（只做代码移动，不改业务判断）：
 *  - ./useCastingState.ts         状态声明 + 数据加载/门禁/覆盖名单/深链承接
 *  - ./useCastingDerived.ts       出场判定、过滤、当前角色、展示槽位派生值
 *  - ./useCastingDraft.ts         抽屉草稿回填与副作用
 *  - ./useCastingSheetActions.ts  提示词/三视图/定妆计划
 *  - ./useCastingImageActions.ts  出图、定妆、采用、上传
 *  - ./useCastingMiscActions.ts   新建角色、音色、出场名单、跳转、抽屉开启
 *
 * sections 层只接 props，不直接调 api；页面壳 CastingView 只做组装。
 */
import { useCastingState } from "./useCastingState";
import { useCastingDerived } from "./useCastingDerived";
import { useCastingDraft } from "./useCastingDraft";
import { useCastingSheetActions } from "./useCastingSheetActions";
import { useCastingImageActions } from "./useCastingImageActions";
import { useCastingMiscActions } from "./useCastingMiscActions";

export function useCastingPage() {
  const s = useCastingState();
  const d = useCastingDerived(s);
  const draft = useCastingDraft(s, d);
  const sheet = useCastingSheetActions(s, d);
  const image = useCastingImageActions(s, d);
  const misc = useCastingMiscActions(s, d, sheet.persistSheet);

  return { ...s, ...d, ...draft, ...sheet, ...image, ...misc };
}

/** 页面对象类型：sections 用 Pick<CastingPage, ...> 声明自己需要的那部分。 */
export type CastingPage = ReturnType<typeof useCastingPage>;