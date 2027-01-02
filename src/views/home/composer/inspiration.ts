/**
 * 首页灵感按钮：连续「换一个」的创作切入角度轮换与模型原文清洗（纯函数，不含固定灵感文案）。
 * 实际内容一律来自当前已选文本大模型，浏览器预览模式不提供假文案。
 */
export const INSPIRATION_ANGLES = [
  "强钩子开局：前 3 秒先给不可逆的危机或反常画面",
  "身份反差：主角前后身份与处境落差带来的爽点与误会",
  "悬疑反转：埋一个看似无害的细节，前三集逐层翻盘",
  "情感拉扯：关系与利益绑定，逼主角在情义与目的间取舍",
  "规则代价：主角的能力或金手指有明确限制与反噬代价",
  "题材混搭：把熟悉题材放进反常识的职业或场景里",
] as const;

export function inspirationAngle(seq: number): string {
  return INSPIRATION_ANGLES[Math.abs(Math.trunc(seq)) % INSPIRATION_ANGLES.length];
}

/** 清洗模型原文：去代码围栏与引导语、统一换行、限长以适配项目想法输入框 */
export function cleanInspiration(raw: string, maxLen = 600): string {
  let t = String(raw ?? "").trim();
  t = t.replace(/^```(?:[\w-]*)\s*\n?/, "").replace(/\n?```\s*$/, "").trim();
  t = t.replace(/^(?:(?:以下是|下面是)[：:]?|(?:创作灵感|项目灵感)[：:]?)\s*/i, "").trim();
  t = t.replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n");
  return t.slice(0, maxLen).trim();
}
