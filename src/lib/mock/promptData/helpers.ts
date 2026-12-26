import type { MockDb } from "../db";

/* ------------------------------------------------------------------ *
 * P7-2 提示词组装器（浏览器预览模式兜底）
 * 结构、段序、字数口径对齐后端 prompt_build.rs::build；
 * 差异：预览版不做超长截断（trimmed 恒为空），也不做提示词去重之外的改写。
 * ------------------------------------------------------------------ */

export const PROMPT_BAND: Record<"image" | "video", { min: number; max: number }> = {
  image: { min: 110, max: 190 },
  video: { min: 60, max: 120 },
};

/** 出场角色提示词：按 shot.character_ids 取，空提示词的角色只留姓名（进 missing_anchor） */
export function mockPromptChars(
  db: MockDb,
  shot: Record<string, unknown>,
): { name: string; anchor: string }[] {
  let ids: string[] = [];
  try {
    const v = JSON.parse(String(shot.character_ids ?? "[]"));
    if (Array.isArray(v)) ids = v.map((x) => String(x).trim()).filter(Boolean);
  } catch {
    ids = [];
  }
  const rows = db["character"] ?? [];
  return ids.map((id) => {
    const ch = rows.find((r) => String(r.id) === id) ?? {};
    return {
      name: String(ch.name ?? "").trim(),
      anchor: String(ch.sheet_prompt ?? "").trim() || String(ch.appearance ?? "").trim(),
    };
  });
}

/** 项目画风提示词：shot → episode → project.style_prompt */
export function mockPromptStyle(db: MockDb, shot: Record<string, unknown>): string {
  const ep = (db["episode"] ?? []).find((r) => String(r.id) === String(shot.episode_id ?? ""));
  const proj = (db["project"] ?? []).find((r) => String(r.id) === String(ep?.project_id ?? ""));
  return String(proj?.style_prompt ?? "").trim();
}

/** 造型状态 JSON → 一句话（只取 state 文本） */
export function mockPromptCastState(shot: Record<string, unknown>): string {
  try {
    const v = JSON.parse(String(shot.cast_state ?? "[]"));
    if (!Array.isArray(v)) return "";
    return v
      .map((x) => String((x as Record<string, unknown>)?.state ?? "").trim())
      .filter(Boolean)
      .join("，");
  } catch {
    return "";
  }
}
