/**
 * 角色技能分配（设置页 §4 / 生效链路 §5）。
 *
 * 三个约定：
 *   ① 推荐值只来自 `roles.ts::ROLES`，这里不另存一份；
 *   ② 覆盖值落 `localStorage["f2studio.crew.skills"]`，形如 `{ [role]: string[] }`，
 *      **只存与推荐不同的角色**（一致就删 key），避免「改了推荐值却不生效」；
 *   ③ 坏数据（非 JSON / 非对象 / 值不是数组 / 含未知 stage）一律回落推荐，
 *      并把原因以 `warn` 返回给面板，不静默吞掉。
 *
 * 生效口径：`effectiveSkills(role) = 推荐 ∩ 覆盖值`；`disabledStages()` 是所有角色
 * 被禁用阶段的并集，前端透传给后端 `skill_off`（scene 维度无法区分角色，见 §9 已知边界）。
 */
import { ROLES, SKILL_STAGES, roleOf, type SkillStage } from "./roles";

/** 覆盖值存放键（设置页 / 技能中心与 runner 共用，别写第二处字面量） */
export const SKILL_PREF_KEY = "f2studio.crew.skills";

/** 系统必需阶段：任何角色覆盖都不能把它关掉，避免破坏剧组窗口意图解析 */
export const SYSTEM_STAGES: readonly SkillStage[] = ["crew_intent"];

export type SkillOverrides = Record<string, SkillStage[]>;

export interface LoadResult {
  overrides: SkillOverrides;
  /** 非空表示读到的数据有问题、已回落推荐；面板据此显示黄条 */
  warn: string;
}

export interface SaveResult {
  ok: boolean;
  warn?: string;
}

/** 与推荐的偏离情况（面板显示「偏离推荐 · 少 N 个包 / 多 N 个包」） */
export interface Deviation {
  deviated: boolean;
  missing: number;
  extra: number;
}

function store(): Storage | null {
  try {
    const s = (globalThis as { localStorage?: Storage }).localStorage;
    return s ?? null;
  } catch {
    // 隐私模式 / 禁用本地存储：按推荐值工作，不抛错
    return null;
  }
}

const isStage = (v: string): v is SkillStage => (SKILL_STAGES as readonly string[]).includes(v);

/** 某角色的推荐技能包（未登记角色返回空数组） */
export function recommendedSkills(role: string): SkillStage[] {
  return roleOf(role)?.skills.slice() ?? [];
}

/** 过滤掉未知 stage 并去重，保持传入顺序 */
export function sanitizeSkills(list: readonly unknown[]): SkillStage[] {
  const out: SkillStage[] = [];
  for (const raw of list) {
    const k = String(raw ?? "").trim();
    if (!isStage(k)) continue;
    if (!out.includes(k)) out.push(k);
  }
  return out;
}

const sameSet = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((x) => b.includes(x));

/** 读覆盖值：坏数据回落推荐 + 返回 warn */
export function loadOverrides(): LoadResult {
  const s = store();
  if (!s) return { overrides: {}, warn: "浏览器禁用了本地存储：技能分配无法保存，按推荐值生效" };

  let raw: string | null = null;
  try {
    raw = s.getItem(SKILL_PREF_KEY);
  } catch {
    return { overrides: {}, warn: "读取技能分配失败（本地存储不可用），按推荐值生效" };
  }
  if (!raw) return { overrides: {}, warn: "" };

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { overrides: {}, warn: "技能分配数据损坏（不是合法 JSON），已回落推荐值" };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { overrides: {}, warn: "技能分配数据格式不对（应为 { 角色: 技能包数组 }），已回落推荐值" };
  }

  const overrides: SkillOverrides = {};
  const warns: string[] = [];
  const dropped: string[] = [];
  for (const [role, value] of Object.entries(parsed as Record<string, unknown>)) {
    // 未登记角色一律忽略，不报错（§5.4）
    if (!roleOf(role)) continue;
    if (!Array.isArray(value)) {
      warns.push(`「${roleOf(role)?.name ?? role}」的技能分配不是数组，已回落推荐`);
      continue;
    }
    for (const item of value) {
      const k = String(item ?? "").trim();
      if (k && !isStage(k) && !dropped.includes(k)) dropped.push(k);
    }
    overrides[role] = sanitizeSkills(value);
  }
  if (dropped.length) warns.push(`丢弃未知技能包：${dropped.join("、")}`);
  return { overrides, warn: warns.join("；") };
}

/** 写覆盖值：与推荐一致的角色不留 key（全一致时直接删键） */
export function saveOverrides(next: Record<string, readonly unknown[]>): SaveResult {
  const s = store();
  if (!s) return { ok: false, warn: "浏览器禁用了本地存储：技能分配没保存" };

  const clean: SkillOverrides = {};
  for (const [role, list] of Object.entries(next)) {
    if (!roleOf(role)) continue;
    const kept = sanitizeSkills(list);
    if (sameSet(kept, recommendedSkills(role))) continue;
    clean[role] = kept;
  }
  try {
    if (Object.keys(clean).length) s.setItem(SKILL_PREF_KEY, JSON.stringify(clean));
    else s.removeItem(SKILL_PREF_KEY);
  } catch {
    return { ok: false, warn: "写入本地存储失败（可能是隐私模式或空间不足）" };
  }
  return { ok: true };
}

/** 还原推荐：给角色就只清那个角色，不给就整组清空 */
export function resetOverrides(role?: string): SaveResult {
  if (role && !roleOf(role)) return { ok: false, warn: `未登记的角色：${role}` };

  const s = store();
  if (!s) return { ok: false, warn: "浏览器禁用了本地存储：技能分配没保存" };
  if (!role) {
    try {
      s.removeItem(SKILL_PREF_KEY);
      return { ok: true };
    } catch {
      return { ok: false, warn: "清除技能分配失败（本地存储不可用）" };
    }
  }

  const { overrides } = loadOverrides();
  delete overrides[role];
  return saveOverrides(overrides);
}

/** 生效集合 = 推荐 ∩ 覆盖值；没有覆盖值就是推荐全集（保持推荐顺序） */
export function effectiveSkills(role: string): SkillStage[] {
  const rec = recommendedSkills(role);
  if (!rec.length) return [];
  const allow = loadOverrides().overrides[role];
  if (!allow) return rec;
  return rec.filter((s) => allow.includes(s));
}

/** 是否偏离推荐：少几个包（禁用）/ 多几个包（覆盖值里有推荐之外的 stage） */
export function isDeviated(role: string): Deviation {
  const rec = recommendedSkills(role);
  const allow = loadOverrides().overrides[role];
  const eff = effectiveSkills(role);
  const missing = rec.filter((s) => !eff.includes(s)).length;
  const extra = (allow ?? rec).filter((s) => !rec.includes(s)).length;
  return { deviated: missing > 0 || extra > 0, missing, extra };
}

/**
 * 所有角色「被禁用」阶段的并集（按 SKILL_STAGES 顺序、天然去重），
 * 供前端透传 `skill_off`。注意：后端 scene 维度只看 stage，不看角色，
 * 所以一个 stage 只要被任一角色禁用，该 stage 的注入就会关掉。
 */
export function disabledStages(): SkillStage[] {
  const { overrides } = loadOverrides();
  const off = new Set<SkillStage>();
  for (const r of ROLES) {
    const allow = overrides[r.station];
    if (!allow) continue;
    for (const s of r.skills) {
      if (!allow.includes(s)) off.add(s);
    }
  }
  return SKILL_STAGES.filter((s) => !SYSTEM_STAGES.includes(s) && off.has(s));
}

/** 技能中心卡片开关：与角色分配共用同一份 localStorage 偏好（同一口径） */
export function isStageEnabled(stage: SkillStage): boolean {
  return !disabledStages().includes(stage);
}

/**
 * 全局启禁某个内置 stage：写回同一份 `f2studio.crew.skills` 覆盖表。
 * 禁用 = 从所有角色的生效集合里移除；启用 = 恢复所有推荐该 stage 的角色。
 * 系统阶段（crew_intent）拒绝关闭，避免破坏意图解析。
 */
export function setStageEnabled(stage: SkillStage, enabled: boolean): SaveResult {
  if (!isStage(stage)) return { ok: false, warn: `未登记的技能包：${stage}` };
  if (!enabled && SYSTEM_STAGES.includes(stage)) {
    return { ok: false, warn: `${stage} 是系统必需阶段，不能禁用` };
  }
  const { overrides } = loadOverrides();
  const next: Record<string, SkillStage[]> = { ...overrides };
  for (const r of ROLES) {
    if (!enabled) {
      if (r.skills.includes(stage)) {
        next[r.station] = effectiveSkills(r.station).filter((s) => s !== stage);
      }
    } else if (r.skills.includes(stage)) {
      const cur = effectiveSkills(r.station);
      if (!cur.includes(stage)) next[r.station] = sanitizeSkills([...cur, stage]);
    }
  }
  return saveOverrides(next);
}

/** 某角色是否还有覆盖值（面板用来显示「套用推荐」按钮） */
export function hasOverride(role: string): boolean {
  return !!loadOverrides().overrides[role];
}