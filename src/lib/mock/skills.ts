import type { SkillItem, SkillList, SkillPreview } from "../api";

/**
 * 浏览器预览模式的技能包兜底：直接读源码目录里的 .md 原文。
 * 桌面版仍以 Rust 的 skill_list / skill_preview 为准（那才是运行期真实生效的文本）。
 */
export const RAW_SKILLS = import.meta.glob("../../../src-tauri/resources/skills/*.md", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;
/** 文件名 → 原文，key 只留文件名，例如 10-asset.md */
export function rawSkill(file: string): string {
  for (const [path, text] of Object.entries(RAW_SKILLS)) {
    if (path.endsWith(`/${file}`)) return String(text ?? "").trim();
  }
  return "";
}
/** 与 Rust STAGES 保持一致：阶段键 → 文件名 */
export const SKILL_FILES: [string, string][] = [
  ["topic", "01-topic.md"],
  ["setting", "02-setting.md"],
  ["plan", "03-plan.md"],
  ["outline", "04-outline.md"],
  ["script", "05-script.md"],
  ["shot", "06-shot.md"],
  ["image", "07-image.md"],
  ["video", "08-video.md"],
  ["review", "09-review.md"],
  ["asset", "10-asset.md"],
];
export function mockSkillList(): SkillList {
  const items: SkillItem[] = SKILL_FILES.map(([stage, file]) => {
    const text = rawSkill(file);
    const title =
      text
        .split(/\r?\n/)
        .find((l) => l.trimStart().startsWith("#"))
        ?.replace(/^#+/, "")
        .trim() || file;
    return { stage, file, title, loaded: !!text };
  });
  return { dir: "（浏览器预览：读取源码副本 src-tauri/resources/skills）", count: items.length, items };
}
export function mockSkillPreview(stage: string): SkillPreview {
  const key = stage.trim().toLowerCase();
  const hit = SKILL_FILES.find(([s]) => s === key);
  const common = rawSkill("00-common.md");
  const own = hit ? rawSkill(hit[1]) : "";
  const text = [common, own].filter(Boolean).join("\n\n");
  return { stage, chars: text.length, text };
}
