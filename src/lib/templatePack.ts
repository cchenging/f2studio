/**
 * G-23 模板与预设包 · 前端纯函数（风格/设定骨架/分镜模板由后端抽取，技能偏好在前端落地）。
 *
 * 技能偏好沿用 `f2studio.crew.skills` 的覆盖值口径：只存与推荐不同的角色，
 * 避免模板导入后「改了推荐值却不生效」。
 */
import { ROLES, SKILL_STAGES, type SkillStage } from "./crew/roles";
import { loadOverrides, saveOverrides } from "./crew/skillPrefs";

export interface ImportedPackResult {
  ok?: boolean;
  project_id?: string;
  title?: string;
  counts?: { characters?: number; locations?: number; props?: number; shots?: number };
  skill_prefs?: Record<string, unknown>;
  message?: string;
}

const isStage = (v: unknown): v is SkillStage => typeof v === "string" && (SKILL_STAGES as readonly string[]).includes(v);

/** 导出前取当前技能偏好覆盖值（只保留已登记角色 + 合法 stage） */
export function skillPrefsForExport(): Record<string, SkillStage[]> {
  const { overrides } = loadOverrides();
  const out: Record<string, SkillStage[]> = {};
  for (const role of ROLES) {
    const v = overrides[role.station];
    if (!v) continue;
    const kept = v.filter(isStage);
    if (kept.length) out[role.station] = kept;
  }
  return out;
}

/** 清洗模板包里的技能偏好：丢弃未知角色/未知 stage，空数组保留（表示全禁用） */
export function sanitizePackSkillPrefs(raw: unknown): Record<string, SkillStage[]> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const stations = new Set<string>(ROLES.map((r) => r.station));
  const out: Record<string, SkillStage[]> = {};
  for (const [role, list] of Object.entries(raw as Record<string, unknown>)) {
    if (!stations.has(role) || !Array.isArray(list)) continue;
    const kept: SkillStage[] = [];
    for (const item of list) {
      if (isStage(item) && !kept.includes(item)) kept.push(item);
    }
    out[role] = kept;
  }
  return out;
}

/** 导入后回写技能偏好；返回是否落地成功与提示 */
export function applyPackSkillPrefs(raw: unknown): { ok: boolean; warn?: string; applied: number } {
  const clean = sanitizePackSkillPrefs(raw);
  const r = saveOverrides(clean);
  return { ok: r.ok, warn: r.warn, applied: Object.keys(clean).length };
}

/** 给界面的一句汇总（导出/导入共用） */
export function templateSummary(counts?: ImportedPackResult["counts"]): string {
  const c = counts ?? {};
  return `角色 ${c.characters ?? 0} / 场景 ${c.locations ?? 0} / 道具 ${c.props ?? 0} / 分镜 ${c.shots ?? 0}`;
}
