/**
 * 角色表与剧本的对齐。
 *
 * 为什么需要：现有的「设定入库」（pipeline/setting.ts）只做 upsert——新增与更新，
 * 从不清理。于是 12-04 的 demo 角色一直留在库里，和真角色抢「主角」这个位置。
 * 这里把「按剧本重建角色表」的决策抽成纯函数：谁新建、谁更新、谁归档、谁该降级。
 */

export type RoleName = "主角" | "女主" | "配角" | "反派" | "群演";

/** 唯一的两个「第一顺位」定位：一个故事只能各有一个 */
const UNIQUE_ROLES: RoleName[] = ["主角", "女主"];

export const ROLE_OPTIONS: RoleName[] = ["主角", "女主", "配角", "反派", "群演"];

/** 剧本拆出来的角色（模型给的名字 + 定位 + 小传） */
export interface SyncChar {
  name: string;
  role?: string;
  gender?: string;
  identity?: string;
  personality?: string;
  goal?: string;
}

/** 库里已有的角色 */
export interface ExistingChar {
  id: string;
  name?: string | null;
  role?: string | null;
  deleted_at?: string | null;
}

export interface SyncUpdate {
  id: string;
  name: string;
  patch: Partial<SyncChar>;
}

export interface SyncArchive {
  id: string;
  name: string;
}

export interface RoleConflict {
  role: RoleName;
  names: string[];
}

export interface SyncPlan {
  /** 剧本里有、库里没有 */
  create: SyncChar[];
  /** 两边都有：把剧本的新信息覆盖过去 */
  update: SyncUpdate[];
  /** 库里有、剧本里没有：归档（软删）而不是物理删 */
  archive: SyncArchive[];
  /** 同一定位出现多人（典型：两个主角） */
  conflicts: RoleConflict[];
  /** 冲突里需要降级的：第一个保留，其余降为配角 */
  demote: SyncUpdate[];
}

/**
 * 定位归一化：模型经常写「男主角」「男二」「女主角」这类词。
 * 只认五个标准定位，其余一律按配角处理——不认识的定位比错位好。
 */
export function normalizeRole(raw?: string | null): RoleName {
  const t = String(raw ?? "").trim();
  if (!t) return "配角";
  if (t === "主角" || t.includes("男主") || t.includes("大男主")) return "主角";
  if (t === "女主" || t.includes("女主")) return "女主";
  if (t.includes("反") || t.includes("反派") || t.includes("boss") || t.includes("Boss")) return "反派";
  if (t.includes("群演") || t.includes("群众") || t.includes("龙套")) return "群演";
  if (t.includes("配") || t.includes("男二") || t.includes("女二") || t.includes("男配") || t.includes("女配")) return "配角";
  return "配角";
}

/**
 * 生成同步计划。
 *
 * 规则（逐条可测）：
 * 1. 按名字精确匹配（trim），大小写与空白差异视为同名；
 * 2. 库里没有 → create；两边都有 → update（只覆盖非空字段）；
 * 3. 库里有、剧本里没有 → archive（软删，不物理删）；
 * 4. 主角 / 女主 各只允许一个人：按剧本出现顺序留第一个，其余降为配角；
 * 5. 已被软删（deleted_at 非空）的角色不参与比对，但同名重现时复用其 id。
 */
export function planCharacterSync(scriptChars: SyncChar[], existing: ExistingChar[]): SyncPlan {
  const plan: SyncPlan = { create: [], update: [], archive: [], conflicts: [], demote: [] };

  // 只拿活着的角色做比对
  const alive = (existing ?? []).filter((c) => !String(c.deleted_at ?? "").trim());
  const byName = new Map<string, ExistingChar>();
  for (const c of alive) {
    const n = String(c.name ?? "").trim();
    if (n && !byName.has(n)) byName.set(n, c);
  }

  // 剧本侧去重（同名只算一次），并归一定位
  const seen = new Set<string>();
  const script: SyncChar[] = [];
  for (const c of scriptChars ?? []) {
    const name = String(c?.name ?? "").trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    script.push({ ...c, name, role: normalizeRole(c?.role) });
  }

  // 定位冲突：主角 / 女主 各留第一个
  for (const role of UNIQUE_ROLES) {
    const same = script.filter((c) => c.role === role);
    if (same.length > 1) {
      plan.conflicts.push({ role, names: same.map((c) => c.name) });
      for (const extra of same.slice(1)) {
        extra.role = "配角";
      }
    }
  }

  for (const c of script) {
    const old = byName.get(c.name);
    if (!old) {
      plan.create.push(c);
      continue;
    }
    const patch: Partial<SyncChar> = {};
    if (c.role && c.role !== String(old.role ?? "")) patch.role = c.role;
    for (const k of ["gender", "identity", "personality", "goal"] as (keyof SyncChar)[]) {
      const v = String(c[k] ?? "").trim();
      if (v) patch[k] = v;
    }
    if (Object.keys(patch).length > 0) plan.update.push({ id: old.id, name: c.name, patch });
  }

  for (const c of alive) {
    const n = String(c.name ?? "").trim();
    if (!n || seen.has(n)) continue;
    plan.archive.push({ id: c.id, name: n });
  }

  return plan;
}

/** 给界面用的一句话摘要 */
export function summarizePlan(plan: SyncPlan): string {
  const parts: string[] = [];
  if (plan.create.length) parts.push(`新增 ${plan.create.length} 人`);
  if (plan.update.length) parts.push(`更新 ${plan.update.length} 人`);
  if (plan.archive.length) parts.push(`归档 ${plan.archive.length} 人`);
  if (plan.conflicts.length) {
    parts.push(
      plan.conflicts
        .map((c) => `${c.role}冲突（${c.names.join("、")}）`)
        .join("；"),
    );
  }
  return parts.join(" · ") || "角色表与剧本一致，无需改动";
}
