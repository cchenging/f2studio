/**
 * G-08 跨集批量下发的浏览器预览桩：无 Tauri 时给出一致的返回形状，
 * 真实影响面统计与改写只在 Rust 侧执行。
 */

const CHAR_FIELDS = [
  "name",
  "role",
  "gender",
  "identity",
  "personality",
  "goal",
  "appearance",
  "sheet_prompt",
  "look_json",
  "voice",
];

export function hitCharacterApply<T>(cmd: string, args?: Record<string, unknown>): Promise<T> | undefined {
  if (cmd === "character_apply_preview") {
    const patch = (args?.patch ?? {}) as Record<string, unknown>;
    const fields = CHAR_FIELDS.filter((k) => typeof patch[k] === "string");
    const newAnchor = String(patch.sheet_prompt ?? patch.appearance ?? "").trim();
    return Promise.resolve({
      episodes: 1,
      shots: 0,
      rewritten: 0,
      skipped: 0,
      char_changed: fields.length > 0,
      changed_fields: fields,
      old_anchor: "",
      old_anchors: [],
      new_anchor: newAnchor,
      needs_change: fields.length > 0,
    } as unknown as T);
  }
  if (cmd === "character_apply_all") {
    const patch = (args?.patch ?? {}) as Record<string, unknown>;
    const fields = CHAR_FIELDS.filter((k) => typeof patch[k] === "string");
    if (fields.length === 0) {
      return Promise.resolve({
        ok: false,
        message: "当前内容与库里一致，且没有镜头含旧外观锚点，无需下发",
      } as unknown as T);
    }
    return Promise.resolve({
      ok: true,
      change_id: `mock_apply_${Date.now()}`,
      episodes: 1,
      shots: 0,
      rewritten: 0,
      skipped: 0,
      char_changed: true,
      changed_fields: fields,
      summary: "浏览器预览模式：未真正写库（仅演示流程）",
    } as unknown as T);
  }
  if (cmd === "character_apply_undo") {
    return Promise.resolve({
      ok: true,
      conflict: false,
      message: "浏览器预览模式：已模拟撤销",
      restored_shots: 0,
    } as unknown as T);
  }
  return undefined;
}
