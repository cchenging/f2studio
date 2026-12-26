/**
 * NF-13 团队角色视图（PRD 7.4，最小可用版）：按角色（导演 / 编剧 / 后期）过滤界面元素，
 * 只显示该角色关心的步骤。纯本地偏好设置（后端 `prefs/team_role.json`），
 * 不调外部模型、不新增依赖、不新增账号体系。
 */

export type TeamRoleKey = "director" | "writer";

export interface TeamRoleOption {
  key: string;
  label: string;
  desc: string;
}

export interface TeamRolePref {
  format?: string;
  version?: number;
  role: string;
  /** 空数组 = 不过滤（导演看全流程） */
  visible_workspaces: string[];
  /** 空数组 = 不过滤 */
  visible_flow_tabs: string[];
  updated_at?: string;
}

/** 默认偏好：导演（全流程，等同不过滤） */
export const DEFAULT_ROLE_PREF: TeamRolePref = {
  role: "director",
  visible_workspaces: [],
  visible_flow_tabs: [],
};

/** 角色 → 中文名（后端词表未拉到时的兜底） */
export const ROLE_LABEL: Record<string, string> = {
  director: "导演",
  writer: "编剧",
};

/** 角色过滤是否「在生效」（非空域列表才滤；空 = 全流程） */
export function isRoleFilterOn(pref?: TeamRolePref | null): boolean {
  return Boolean(pref && pref.visible_flow_tabs && pref.visible_flow_tabs.length > 0);
}

/** 该流程标签是否对当前角色可见（空列表 = 全可见） */
export function isFlowTabVisible(pref: TeamRolePref | null | undefined, tab: string): boolean {
  const list = pref?.visible_flow_tabs ?? [];
  if (list.length === 0) return true;
  return list.includes(tab);
}

/** 该工作区是否对当前角色可见（空列表 = 全可见） */
export function isWorkspaceVisible(pref: TeamRolePref | null | undefined, ws: string): boolean {
  const list = pref?.visible_workspaces ?? [];
  if (list.length === 0) return true;
  return list.includes(ws);
}

/** 按可见性过滤一组对象（保持原顺序） */
export function filterVisible<T>(items: T[], pick: (it: T) => string, pref: TeamRolePref | null | undefined): T[] {
  const list = pref?.visible_workspaces ?? [];
  if (list.length === 0) return items;
  return items.filter((it) => list.includes(pick(it)));
}

/** 当前角色名（兜底导演） */
export function roleLabel(pref?: TeamRolePref | null): string {
  const k = String(pref?.role ?? "director").trim() || "director";
  return ROLE_LABEL[k] ?? k;
}

/** 设置页展示用的一句话：当前角色 + 可见步骤数（导演显示「全流程」） */
export function roleSummary(pref?: TeamRolePref | null, roles?: TeamRoleOption[] | null): string {
  const k = String(pref?.role ?? "director").trim() || "director";
  const hit = (roles ?? []).find((r) => r.key === k);
  const label = hit?.label ?? ROLE_LABEL[k] ?? k;
  if (!isRoleFilterOn(pref)) return `${label} · 全流程`;
  return `${label} · 只看 ${pref!.visible_flow_tabs.length} 步`;
}

/** 规范化读到的偏好（未知角色 → director；字段缺失按角色兜底为对应可见清单） */
export function normalizeRolePref(raw: unknown): TeamRolePref {
  const r = (raw ?? {}) as Partial<TeamRolePref>;
  const role = String(r.role ?? "").trim();
  const known = role === "director" || role === "writer";
  const key = known ? role : "director";
  return {
    format: r.format,
    version: r.version,
    role: key,
    visible_workspaces: Array.isArray(r.visible_workspaces)
      ? r.visible_workspaces.map(String)
      : visibleWorkspacesOfRole(key),
    visible_flow_tabs: Array.isArray(r.visible_flow_tabs)
      ? r.visible_flow_tabs.map(String)
      : visibleFlowTabsOfRole(key),
    updated_at: r.updated_at,
  };
}

/** 角色 → 可见工作区（空 = 不过滤；与后端 team_role.rs 词表一致） */
export function visibleWorkspacesOfRole(role: string): string[] {
  return role === "writer" ? ["writing"] : [];
}

/** 角色 → 可见流程标签（空 = 不过滤；与后端 team_role.rs 词表一致） */
export function visibleFlowTabsOfRole(role: string): string[] {
  return role === "writer" ? ["config", "script"] : [];
}
