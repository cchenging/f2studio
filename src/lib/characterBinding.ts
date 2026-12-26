/**
 * 镜头 → 角色（`shot.character_ids`）的绑定规则纯函数层。
 *
 * 为什么单独抽一层：
 * 1. 门禁（`episode_readiness`）、采用回流（`adopt_asset_db`）、参考集（`build_reference_set`）
 *    三条链路都以 `shot.character_ids` 为前提，这里写错就是整条链路空转；
 * 2. 拆镜写入和历史镜头回填必须用**同一套匹配规则**，否则两者结果对不上；
 * 3. 抽成纯函数才能单测（见 `scripts/tests/character_bind.test.mjs`）。
 *
 * 规则（与拆镜现有行为保持兼容，但补了两个坑）：
 * - 只看 `description`（画面描述）与 `dialogue`（台词）两段文本；
 * - 角色名按**长度降序**匹配，命中后把该片段遮蔽，避免「陈小满」里的「小满」被另一个角色再吃一次；
 * - 同一镜头同一角色只记一次（id 去重）；
 * - 角色表为空 / 文本为空 → 返回空数组，绝不写 "[]" 之外的猜测值。
 */
import type { Character, Shot } from "./api";

/** 角色索引项：已按名字长度降序排列 */
export interface CharEntry {
  name: string;
  id: string;
}

/** 遮蔽字符：不出现在角色名里，用来吃掉已命中的片段 */
const MASK = "\u0001";

/**
 * 建立「角色名 → 角色 id」索引。
 * - 名字与 id 都去空白，任一为空即跳过；
 * - 同名角色只认第一个（与旧实现 `Map` 覆盖行为不同，这里保持确定性与可测）；
 * - 结果按名字长度降序，保证长名优先命中。
 */
export function buildCharacterIndex(chars: Array<Partial<Character>>): CharEntry[] {
  const seen = new Map<string, string>();
  for (const c of chars ?? []) {
    const name = String(c?.name ?? "").trim();
    const id = String(c?.id ?? "").trim();
    if (!name || !id) continue;
    if (!seen.has(name)) seen.set(name, id);
  }
  return Array.from(seen.entries())
    .map(([name, id]) => ({ name, id }))
    .sort((a, b) => b.name.length - a.name.length || a.name.localeCompare(b.name));
}

/** 解析库里的 `character_ids`（JSON 数组字符串）；脏数据当空处理，不抛错 */
export function parseCharacterIds(raw: unknown): string[] {
  const text = String(raw ?? "").trim();
  if (!text) return [];
  try {
    const v = JSON.parse(text);
    if (!Array.isArray(v)) return [];
    return v.map((x) => String(x ?? "").trim()).filter((s) => s.length > 0);
  } catch {
    return [];
  }
}

/** 把 id 数组序列化成库里的格式（空数组也写 "[]"，与旧行为一致） */
export function stringifyCharacterIds(ids: string[]): string {
  const uniq: string[] = [];
  for (const id of ids ?? []) {
    const s = String(id ?? "").trim();
    if (s && !uniq.includes(s)) uniq.push(s);
  }
  return JSON.stringify(uniq);
}

/** 镜头参与匹配的文本：画面描述 + 台词 */
export function bindingText(shot: Partial<Shot>): string {
  return `${String(shot?.description ?? "")} ${String(shot?.dialogue ?? "")}`.trim();
}

/**
 * 在文本里匹配角色。
 * @returns `ids` 命中角色 id（去重、按命中顺序）；`names` 对应角色名（UI 展示用）
 */
export function bindCharacters(
  text: string,
  index: CharEntry[],
): { ids: string[]; names: string[] } {
  const ids: string[] = [];
  const names: string[] = [];
  let rest = String(text ?? "");
  if (!rest.trim() || index.length === 0) return { ids, names };
  for (const e of index) {
    if (!e.name || !rest.includes(e.name)) continue;
    // 命中即遮蔽：短名不会在同一段文字里再吃一次
    rest = rest.split(e.name).join(MASK);
    if (!ids.includes(e.id)) {
      ids.push(e.id);
      names.push(e.name);
    }
  }
  return { ids, names };
}

/** 镜头文本 → character_ids 字符串（拆镜写入用） */
export function bindShotCharacterIds(shot: Partial<Shot>, index: CharEntry[]): string {
  return stringifyCharacterIds(bindCharacters(bindingText(shot), index).ids);
}

export type RebindReason = "write" | "already" | "no-match" | "no-characters";

export interface RebindRow {
  shot_id: string;
  index_no: number;
  /** 本次匹配到的 id */
  ids: string[];
  /** 本次匹配到的角色名 */
  names: string[];
  /** 库里现有的 id */
  current: string[];
  /** 是否要写库 */
  write: boolean;
  reason: RebindReason;
}

export interface RebindPlan {
  rows: RebindRow[];
  /** 需要写库的镜头数 */
  toWrite: number;
  /** 已经有 character_ids、本次跳过（onlyUnbound 时才可能 >0） */
  already: number;
  /** 文本里一个角色都没匹配上的镜头号 */
  noMatch: number[];
  /** 角色表为空：整体无法执行 */
  noCharacters: boolean;
}

/**
 * 生成回填计划（只算不写）。
 *
 * @param opts.onlyUnbound 默认 `true`：只补 `character_ids` 为空的镜头，
 *                        已有绑定一律不动（历史数据被人工改过的情形不该被覆盖）。
 */
export function planCharacterRebind(
  shots: Array<Partial<Shot>>,
  chars: Array<Partial<Character>>,
  opts?: { onlyUnbound?: boolean },
): RebindPlan {
  const onlyUnbound = opts?.onlyUnbound !== false;
  const index = buildCharacterIndex(chars);
  const rows: RebindRow[] = [];
  const noMatch: number[] = [];
  let toWrite = 0;
  let already = 0;

  for (const s of shots ?? []) {
    const current = parseCharacterIds(s?.character_ids);
    const { ids, names } = bindCharacters(bindingText(s), index);
    const indexNo = Number(s?.index_no ?? 0);
    let write = false;
    let reason: RebindReason = "no-match";

    if (index.length === 0) {
      reason = "no-characters";
    } else if (current.length > 0 && onlyUnbound) {
      reason = "already";
      already += 1;
    } else if (ids.length === 0) {
      reason = "no-match";
      noMatch.push(indexNo);
    } else if (current.join(",") === ids.join(",")) {
      reason = "already";
      already += 1;
    } else {
      reason = "write";
      write = true;
      toWrite += 1;
    }

    rows.push({
      shot_id: String(s?.id ?? ""),
      index_no: indexNo,
      ids,
      names,
      current,
      write,
      reason,
    });
  }

  return { rows, toWrite, already, noMatch, noCharacters: index.length === 0 };
}