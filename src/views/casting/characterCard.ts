/**
 * 社区风格「角色信息卡」：一个文本框、固定行格式「字段名：值」（全角冒号）。
 * 每行都落到 character 表已有列或 look_json 已有键，不引入无法持久化的假字段。
 *
 * 与「生图提示词」的去重口径：第 9 行「身份锁」不复制 sheet_prompt 全文，
 * 只指向左侧唯一来源（sheet_prompt），保存角色卡不写 sheet_prompt，避免两份相同内容互相覆盖。
 */
import { normalizeGender, parseLook, stringifyLook, type Look } from "../../lib/look";

export const CHARACTER_CARD_FIELDS = [
  "姓名",
  "性别",
  "年龄",
  "定位",
  "公开身份",
  "外貌",
  "性格",
  "核心动机",
  "身份锁",
] as const;

export type CharacterCardField = (typeof CHARACTER_CARD_FIELDS)[number];

/** 与 character 表字段同构的最小行形状 */
export type CharacterCardRow = {
  name?: string | null;
  gender?: string | null;
  role?: string | null;
  identity?: string | null;
  appearance?: string | null;
  personality?: string | null;
  goal?: string | null;
  sheet_prompt?: string | null;
  look_json?: string | null;
};

/** 身份锁行只做来源指引，不复制提示词全文 */
export const ANCHOR_LINK_TEXT = "身份锁：见左侧「生图提示词」（唯一来源，保存提示词即生效）";

const genderText = (raw: unknown) => {
  const g = normalizeGender(raw);
  return g === "male" ? "男" : g === "female" ? "女" : g === "other" ? "其他" : "";
};

/** 库里一行 → 固定行格式文本（重开原样读回） */
export function serializeCharacterCard(row?: CharacterCardRow | null): string {
  const look = parseLook(row?.look_json);
  const values: Record<CharacterCardField, string> = {
    姓名: String(row?.name ?? "").trim(),
    性别: genderText(row?.gender) || genderText(look.gender),
    年龄: look.age,
    定位: String(row?.role ?? "").trim(),
    公开身份: String(row?.identity ?? "").trim(),
    外貌: String(row?.appearance ?? "").trim(),
    性格: String(row?.personality ?? "").trim(),
    核心动机: String(row?.goal ?? "").trim(),
    身份锁: "",
  };
  const lines = CHARACTER_CARD_FIELDS.filter((k) => k !== "身份锁").map((k) => `${k}：${values[k]}`);
  lines.push(ANCHOR_LINK_TEXT);
  return lines.join("\n");
}

/** 文本框 → 固定行字段；只认白名单键，忽略手打的多余行与身份锁指引行 */
export function parseCharacterCard(text: string): Record<CharacterCardField, string> {
  const out = Object.fromEntries(CHARACTER_CARD_FIELDS.map((k) => [k, ""])) as Record<CharacterCardField, string>;
  for (const line of String(text ?? "").split(/\r?\n/)) {
    const m = line.match(/^\s*([^：:]+)[：:]\s*(.*)$/);
    if (!m) continue;
    const key = m[1].trim() as CharacterCardField;
    if (!(key in out)) continue;
    out[key] = m[2].trim();
  }
  return out;
}

/** 把角色卡字段映射到 character 列 + look_json；保留既有 look 六项必填与 sheet_prompt 唯一锚点 */
export function cardToCharacterPatch(text: string, current?: CharacterCardRow | null) {
  const f = parseCharacterCard(text);
  const g = normalizeGender(f.性别);
  const look: Look = parseLook(current?.look_json);
  if (g) look.gender = g;
  if (f.年龄) look.age = f.年龄;
  return {
    name: f.姓名,
    gender: g || normalizeGender(current?.gender) || "",
    role: f.定位,
    identity: f.公开身份,
    personality: f.性格,
    goal: f.核心动机,
    appearance: f.外貌 || String(current?.appearance ?? "").trim(),
    look_json: stringifyLook(look),
  };
}
