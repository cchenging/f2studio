/**
 * 技能图标注册表：黑白灰 + emerald 风格，统一用 lucide 线性图标，
 * 另支持用户自定义 emoji（存为 `emoji:<字符>`）。
 */
import type { SkillStage } from "../crew/roles";

export const SKILL_ICON_KEYS = [
  "sparkles", "pen", "book", "calendar", "list",
  "clapperboard", "image", "video", "mic", "scissors",
  "shield", "palette", "boxes", "briefcase", "bot",
] as const;

export type SkillIconKey = (typeof SKILL_ICON_KEYS)[number];

export const SKILL_ICON_LABELS: Record<SkillIconKey, string> = {
  sparkles: "灵感",
  pen: "剧本",
  book: "设定",
  calendar: "规划",
  list: "大纲",
  clapperboard: "分镜",
  image: "出图",
  video: "生视频",
  mic: "配音",
  scissors: "剪辑",
  shield: "审查",
  palette: "造型",
  boxes: "资产",
  briefcase: "制片",
  bot: "意图",
};

/** 内置 12 阶段默认图标（按技能语义一一映射） */
export const DEFAULT_STAGE_ICON: Record<SkillStage, SkillIconKey> = {
  topic: "sparkles",
  setting: "book",
  costume: "palette",
  plan: "calendar",
  outline: "list",
  script: "pen",
  shot: "clapperboard",
  image: "image",
  video: "video",
  review: "shield",
  asset: "boxes",
  crew_intent: "bot",
};

/** 提示词分类兜底图标 */
export const PROMPT_ICON: Record<string, SkillIconKey> = {
  text: "pen",
  storyboard: "clapperboard",
  image: "image",
  video: "video",
  audio: "mic",
  edit: "scissors",
};

/** 岗位兜底图标 */
export const ROLE_ICON: Record<string, SkillIconKey> = {
  producer: "briefcase",
  writer: "pen",
  art: "palette",
  storyboard: "clapperboard",
  review: "shield",
  av: "video",
  editor: "scissors",
};

export const DEFAULT_SKILL_ICON: SkillIconKey = "sparkles";

/** 本地内置彩色圆角方形 logo（public/skill-logos/*.svg，完全离线，不依赖外网） */
export const SKILL_LOGO_BASE = "/skill-logos";

/** 每个预设图标的兜底底色：SVG 路径缺失/加载失败时仍能显示彩色圆角底座 */
export const SKILL_LOGO_COLORS: Record<SkillIconKey, string> = {
  sparkles: "linear-gradient(135deg,#FF8A4C,#E63956)",
  pen: "linear-gradient(135deg,#FBBF24,#E4651A)",
  book: "linear-gradient(135deg,#6478FF,#3847C8)",
  calendar: "linear-gradient(135deg,#22C1DC,#1B6CE8)",
  list: "linear-gradient(135deg,#2DD4BF,#0D9488)",
  clapperboard: "linear-gradient(135deg,#FF6B7A,#D92D4B)",
  image: "linear-gradient(135deg,#B065FA,#EC4899)",
  video: "linear-gradient(135deg,#6D7CFF,#7C3AED)",
  mic: "linear-gradient(135deg,#FB7185,#E11D48)",
  scissors: "linear-gradient(135deg,#38BDF8,#0284C7)",
  shield: "linear-gradient(135deg,#34D399,#059669)",
  palette: "linear-gradient(135deg,#E879F9,#C026D3)",
  boxes: "linear-gradient(135deg,#60A5FA,#2563EB)",
  briefcase: "linear-gradient(135deg,#FDE047,#D97706)",
  bot: "linear-gradient(135deg,#818CF8,#4338CA)",
};

export function skillLogoUrl(icon: string): string | null {
  if ((SKILL_ICON_KEYS as readonly string[]).includes(icon)) {
    return `${SKILL_LOGO_BASE}/${icon}.svg`;
  }
  return null;
}

export function skillLogoFallback(icon: string): string {
  return SKILL_LOGO_COLORS[icon as SkillIconKey] ?? SKILL_LOGO_COLORS[DEFAULT_SKILL_ICON];
}

/** 合法图标值：预设 key 或 `emoji:<1~4 个字>`；非法值返回空串交调用方回落默认 */
export function sanitizeSkillIcon(v: unknown): string {
  if (typeof v !== "string") return "";
  const s = v.trim();
  if ((SKILL_ICON_KEYS as readonly string[]).includes(s)) return s;
  if (/^emoji:/i.test(s)) {
    const emoji = s.slice(6).trim();
    const chars = Array.from(emoji);
    if (chars.length >= 1 && chars.length <= 4 && !/[\x00-\x1f\x7f]/.test(emoji)) {
      return `emoji:${emoji}`;
    }
  }
  return "";
}

/** 按阶段 → 提示词分类 → 首个角色 → 默认图标的顺序取默认图标 */
export function defaultSkillIcon(
  stage: string | undefined,
  promptCategory: string,
  roles: readonly string[],
): SkillIconKey {
  if (stage && stage in DEFAULT_STAGE_ICON) return DEFAULT_STAGE_ICON[stage as SkillStage];
  if (promptCategory in PROMPT_ICON) return PROMPT_ICON[promptCategory];
  for (const r of roles) if (r in ROLE_ICON) return ROLE_ICON[r];
  return DEFAULT_SKILL_ICON;
}
