/**
 * 技能中心数据层：内置技能包元数据 + 用户安装技能 + 启禁持久化。
 *
 * 设计口径（最小扩展）：
 * - 内置技能文本仍是 `src-tauri/resources/skills/*.md`（只读、改 md 需重启），
 *   这里只持久化「角色/用途分类、提示词分类、介绍、启用状态」等元数据；
 * - 用户安装的技能（.md 文本 + 安装前填好的名称/分类/介绍）落 localStorage，
 *   兼容旧数据：缺字段、roles 为字符串、source 缺失都能读回并补默认值；
 * - 启禁与旧 `f2studio.crew.skills` 同口径，真实影响 skill_off；
 * - 分类不含模糊的「通用」：角色必归到至少一个具体岗位，提示词必归到具体分类，
 *   旧数据里的 all / general 在读回时自动迁移；
 * - 作者 / 出处 / 图标：内置按 SOURCE.md 如实填，用户技能默认「本机用户 / 用户安装」，
 *   均可在编辑/安装弹窗修改并持久化。
 */
import { ROLES, SKILL_NAME, type SkillStage } from "../crew/roles";
import { isStageEnabled, setStageEnabled, disabledStages } from "../crew/skillPrefs";
import { defaultSkillIcon, sanitizeSkillIcon } from "./skillIcons";

export const META_KEY = "f2studio.skills.meta";
export const USER_KEY = "f2studio.skills.user";

/** 内置技能作者与出处（依据 src-tauri/resources/skills/SOURCE.md） */
export const BUILTIN_AUTHOR = "F2Studio";
export const BUILTIN_ORIGIN = "改编自 zenstory-ai/drama-skills (MIT)";
export const USER_AUTHOR = "本机用户";
export const USER_ORIGIN = "用户安装";

export type SkillSource = "builtin" | "user";
export type PromptCategory = "text" | "storyboard" | "image" | "video" | "audio" | "edit";

export const PROMPT_CATEGORIES: { key: PromptCategory; label: string }[] = [
  { key: "text", label: "文本 / 剧本" },
  { key: "storyboard", label: "分镜" },
  { key: "image", label: "生图" },
  { key: "video", label: "生视频" },
  { key: "audio", label: "配音" },
  { key: "edit", label: "剪辑" },
];

/** 全部具体岗位（「全部」筛选仅代表不筛选，不作为分类归属） */
export const ALL_ROLE_KEYS: string[] = ROLES.map((r) => r.station);
export const ROLE_OPTIONS: { key: string; label: string }[] = ROLES.map((r) => ({ key: r.station, label: r.name }));
export const DEFAULT_PROMPT_CATEGORY: PromptCategory = "text";

export interface SkillMeta {
  /** builtin:<stage> 或 user:<id> */
  id: string;
  name: string;
  intro: string;
  /** 角色/用途分类（给谁用），可多选 */
  roles: string[];
  promptCategory: PromptCategory;
  /** 作者（内置默认 F2Studio，用户默认本机用户） */
  author: string;
  /** 出处（内置按 SOURCE.md，用户默认用户安装） */
  origin: string;
  /** 图标 key 或 `emoji:<字符>` */
  icon: string;
  enabled: boolean;
  source: SkillSource;
  /** 内置阶段键（仅 builtin） */
  stage?: string;
  /** 内置文件名 / 用户安装原始文件名 */
  file?: string;
  /** 用户安装技能的完整 Markdown 内容 */
  content?: string;
  createdAt?: string;
}

export interface InstallInput {
  name: string;
  intro: string;
  roles: string[];
  promptCategory: PromptCategory;
  author?: string;
  origin?: string;
  icon?: string;
  content: string;
  file?: string;
}

export interface InstallResult {
  ok: boolean;
  skill?: SkillMeta;
  /** 同名技能已存在时为更新 */
  updated?: boolean;
  warn?: string;
}

/** 内置 12 个阶段的合理默认元数据：不空白、不丢角色归属 */
export const DEFAULT_BUILTIN: Record<SkillStage, { roles: string[]; promptCategory: PromptCategory; intro: string }> = {
  topic: { roles: ["producer", "writer"], promptCategory: "text", intro: "选题 · 核心矛盾引擎与三选一方案" },
  setting: { roles: ["writer", "art"], promptCategory: "text", intro: "设定 · 世界观 / 人物 / 道具 / 场景" },
  costume: { roles: ["art"], promptCategory: "image", intro: "造型 · 提示词（跨镜不换脸）" },
  plan: { roles: ["producer", "writer"], promptCategory: "text", intro: "分集规划 · 整季骨架与自动建集" },
  outline: { roles: ["writer"], promptCategory: "text", intro: "单集大纲 · 8-14 个节拍" },
  script: { roles: ["writer"], promptCategory: "text", intro: "剧本正文 · 单集 800-1200 字" },
  shot: { roles: ["storyboard"], promptCategory: "storyboard", intro: "分镜 · 镜头表与出图 / 生视频提示词" },
  image: { roles: ["av", "art"], promptCategory: "image", intro: "出图提示词方法论（逐镜出图）" },
  video: { roles: ["av"], promptCategory: "video", intro: "视频提示词方法论（五段式 / 首尾帧）" },
  review: { roles: ["review"], promptCategory: "text", intro: "审查 · 花钱前连戏自查清单" },
  asset: { roles: ["art"], promptCategory: "image", intro: "角色资产设定板（定妆参考）" },
  crew_intent: { roles: ["producer"], promptCategory: "text", intro: "意图解析 · 一句话映射到动作目录" },
};

function store(): Storage | null {
  try {
    return (globalThis as { localStorage?: Storage }).localStorage ?? null;
  } catch {
    return null;
  }
}

function readJson(key: string): unknown {
  const s = store();
  if (!s) return null;
  try {
    const raw = s.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeJson(key: string, v: unknown): boolean {
  const s = store();
  if (!s) return false;
  try {
    s.setItem(key, JSON.stringify(v));
    return true;
  } catch {
    return false;
  }
}

const ROLE_KEYS = new Set(ALL_ROLE_KEYS);

/** 旧「通用」提示词分类迁移到「文本 / 剧本」，未知值同样回落，保证不出现无分类 */
export function sanitizePromptCategory(v: unknown): PromptCategory {
  if (v === "general" || v === "通用") return DEFAULT_PROMPT_CATEGORY;
  return PROMPT_CATEGORIES.some((c) => c.key === v) ? (v as PromptCategory) : DEFAULT_PROMPT_CATEGORY;
}

/**
 * 兼容旧数据：roles 可能是字符串 / 逗号串 / 数组；
 * 旧「all / 通用」展开为全部 7 个具体岗位，空或全非法也回落 7 个岗位，保证至少 1 个具体角色。
 */
export function sanitizeRoles(v: unknown): string[] {
  const arr = Array.isArray(v) ? v : typeof v === "string" ? v.split(/[,，\s]+/) : [];
  const out: string[] = [];
  for (const raw of arr) {
    const k = String(raw ?? "").trim();
    if (k === "all" || k === "通用") {
      for (const r of ALL_ROLE_KEYS) if (!out.includes(r)) out.push(r);
      continue;
    }
    if (!ROLE_KEYS.has(k) || out.includes(k)) continue;
    out.push(k);
  }
  return out.length ? out : ALL_ROLE_KEYS.slice();
}

function sanitizeMeta(raw: unknown, id: string): SkillMeta | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  return {
    id,
    name: String(o.name ?? ""),
    intro: String(o.intro ?? ""),
    roles: sanitizeRoles(o.roles),
    promptCategory: sanitizePromptCategory(o.promptCategory),
    author: String(o.author ?? "").trim() || USER_AUTHOR,
    origin: String(o.origin ?? "").trim() || USER_ORIGIN,
    icon: sanitizeSkillIcon(o.icon),
    enabled: o.enabled !== false,
    source: o.source === "user" ? "user" : "builtin",
    stage: o.stage ? String(o.stage) : undefined,
    file: o.file ? String(o.file) : undefined,
    content: typeof o.content === "string" ? o.content : undefined,
    createdAt: o.createdAt ? String(o.createdAt) : undefined,
  };
}

/** 读元数据覆盖表（坏数据回落空表，不抛错） */
export function loadMeta(): Record<string, SkillMeta> {
  const parsed = readJson(META_KEY);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
  const out: Record<string, SkillMeta> = {};
  for (const [id, v] of Object.entries(parsed as Record<string, unknown>)) {
    const m = sanitizeMeta(v, id);
    if (m) out[id] = m;
  }
  return out;
}

export function saveMeta(meta: Record<string, SkillMeta>): boolean {
  return writeJson(META_KEY, meta);
}

/** 内置技能默认元数据 + 用户覆盖 */
export function builtinMeta(
  stage: string,
  file = "",
  title = "",
  loaded = true,
  overrides: Record<string, SkillMeta> = loadMeta(),
): SkillMeta {
  const id = `builtin:${stage}`;
  const def = DEFAULT_BUILTIN[stage as SkillStage] ?? {
    roles: ALL_ROLE_KEYS.slice(),
    promptCategory: DEFAULT_PROMPT_CATEGORY,
    intro: `内置阶段技能：${title || SKILL_NAME[stage as SkillStage] || stage}`,
  };
  const ov = overrides[id];
  return {
    id,
    name: ov?.name?.trim() || title || SKILL_NAME[stage as SkillStage] || stage,
    intro: ov?.intro?.trim() || def.intro,
    roles: ov ? sanitizeRoles(ov.roles) : def.roles,
    promptCategory: ov ? sanitizePromptCategory(ov.promptCategory) : def.promptCategory,
    author: ov?.author?.trim() || BUILTIN_AUTHOR,
    origin: ov?.origin?.trim() || BUILTIN_ORIGIN,
    icon: sanitizeSkillIcon(ov?.icon) || defaultSkillIcon(stage, def.promptCategory, def.roles),
    // 内置技能启禁 = 旧 localStorage[f2studio.crew.skills] 的同一口径，真正影响 skill_off
    enabled: isStageEnabled(stage as SkillStage),
    source: "builtin",
    stage,
    file,
    createdAt: ov?.createdAt,
  };
}

/** 后端用户技能 → 前端卡片统一形状（兼容缺字段/旧字段） */
export interface BackendUserSkill {
  id: string;
  name?: string;
  intro?: string;
  roles?: unknown;
  prompt_category?: unknown;
  promptCategory?: unknown;
  author?: string;
  origin?: string;
  icon?: string;
  enabled?: boolean;
  source?: string;
  file?: string;
  created_at?: string;
  createdAt?: string;
  content?: string;
}

export function userSkillToMeta(u: BackendUserSkill): SkillMeta {
  const cat = u.prompt_category ?? u.promptCategory;
  return {
    id: u.id,
    name: String(u.name ?? "").trim() || u.id.replace(/^user:/, ""),
    intro: String(u.intro ?? "").trim() || "用户安装技能（未填写介绍）",
    roles: sanitizeRoles(u.roles),
    promptCategory: sanitizePromptCategory(cat),
    author: String(u.author ?? "").trim() || USER_AUTHOR,
    origin: String(u.origin ?? "").trim() || USER_ORIGIN,
    icon: sanitizeSkillIcon(u.icon) || defaultSkillIcon(undefined, sanitizePromptCategory(cat), sanitizeRoles(u.roles)),
    enabled: u.enabled !== false,
    source: "user",
    file: u.file,
    content: String(u.content ?? ""),
    createdAt: u.created_at || u.createdAt,
  };
}

/** 用户安装技能列表：兼容旧数据（缺 name/roles/intro/source 仍可读回） */
export function loadUserSkills(overrides: Record<string, SkillMeta> = loadMeta()): SkillMeta[] {
  const parsed = readJson(USER_KEY);
  const rawList = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === "object" && Array.isArray((parsed as Record<string, unknown>).items)
      ? ((parsed as Record<string, unknown>).items as unknown[])
      : [];
  const out: SkillMeta[] = [];
  for (let i = 0; i < rawList.length; i++) {
    const o = rawList[i];
    if (!o || typeof o !== "object" || Array.isArray(o)) continue;
    const r = o as Record<string, unknown>;
    const id = String(r.id ?? `user:legacy-${i + 1}`).startsWith("user:")
      ? String(r.id)
      : `user:${String(r.id ?? `legacy-${i + 1}`)}`;
    const ov = overrides[id];
    const content = String(r.content ?? "");
    if (!content.trim() && !ov?.content?.trim()) continue;
    out.push({
      id,
      name: ov?.name?.trim() || String(r.name ?? "").trim() || id.replace(/^user:/, ""),
      intro: ov?.intro?.trim() || String(r.intro ?? "").trim() || "用户安装技能（未填写介绍）",
      roles: ov ? ov.roles : sanitizeRoles(r.roles ?? r.role),
      promptCategory: ov ? sanitizePromptCategory(ov.promptCategory) : sanitizePromptCategory(r.promptCategory),
      author: ov?.author?.trim() || String(r.author ?? "").trim() || USER_AUTHOR,
      origin: ov?.origin?.trim() || String(r.origin ?? "").trim() || USER_ORIGIN,
      icon: sanitizeSkillIcon(ov?.icon) || sanitizeSkillIcon(r.icon) ||
        defaultSkillIcon(undefined, sanitizePromptCategory(ov?.promptCategory ?? r.promptCategory), sanitizeRoles(ov?.roles ?? r.roles ?? r.role)),
      enabled: ov ? ov.enabled : r.enabled !== false,
      source: "user",
      file: ov?.file || (r.file ? String(r.file) : undefined),
      content: ov?.content || content,
      createdAt: ov?.createdAt || (r.createdAt ? String(r.createdAt) : undefined),
    });
  }
  return out;
}

export function saveUserSkills(list: SkillMeta[]): boolean {
  return writeJson(USER_KEY, list);
}

/** 更新任意技能（内置/用户安装）的元数据；内置文件只读，只写元数据表 */
export function updateSkillMeta(
  id: string,
  patch: Partial<Pick<SkillMeta, "name" | "intro" | "roles" | "promptCategory" | "author" | "origin" | "icon" | "enabled">>,
): SkillMeta | null {
  const meta = loadMeta();
  const users = loadUserSkills(meta);
  const user = users.find((u) => u.id === id);
  const builtinStage = id.startsWith("builtin:") ? id.slice("builtin:".length) : "";
  if (!user && !builtinStage) return null;

  const base: SkillMeta = user
    ? user
    : builtinMeta(builtinStage, "", "", true, meta);
  const next: SkillMeta = {
    ...base,
    ...patch,
    id,
    source: base.source,
    enabled: user ? (patch.enabled ?? base.enabled) : base.enabled,
    roles: patch.roles ? sanitizeRoles(patch.roles) : base.roles,
    promptCategory: patch.promptCategory ? sanitizePromptCategory(patch.promptCategory) : base.promptCategory,
    author: patch.author !== undefined ? (patch.author.trim() || base.author) : base.author,
    origin: patch.origin !== undefined ? (patch.origin.trim() || base.origin) : base.origin,
    icon: patch.icon !== undefined ? (sanitizeSkillIcon(patch.icon) || base.icon) : base.icon,
  };
  // 内置技能只持久化元数据（介绍/分类），启禁走 skillPrefs 同一口径
  if (!user && patch.enabled !== undefined && patch.enabled !== base.enabled) {
    const r = setStageEnabled(builtinStage as SkillStage, patch.enabled);
    if (!r.ok) return null;
  }
  meta[id] = next;
  if (!saveMeta(meta)) return null;
  if (user) {
    const idx = users.findIndex((u) => u.id === id);
    users[idx] = { ...next, content: user.content, file: user.file, createdAt: user.createdAt };
    saveUserSkills(users);
  }
  return next;
}

/** 单独切启禁（内置写 skillPrefs 同一口径，用户安装写本地/后端） */
export function toggleSkill(id: string, enabled: boolean): SkillMeta | null {
  if (id.startsWith("builtin:")) {
    const stage = id.slice("builtin:".length) as SkillStage;
    if (!DEFAULT_BUILTIN[stage]) return null;
    const r = setStageEnabled(stage, enabled);
    return r.ok ? builtinMeta(stage) : null;
  }
  return updateSkillMeta(id, { enabled });
}

/** 安装用户技能：同名（忽略大小写）更新，否则新增；安装前信息由调用方展示 */
export function installUserSkill(input: InstallInput): InstallResult {
  const name = String(input.name ?? "").trim();
  const content = String(input.content ?? "").trim();
  if (!name) return { ok: false, warn: "请填写技能名称" };
  if (!content) return { ok: false, warn: "请选择 .md 文件或粘贴技能内容" };

  const meta = loadMeta();
  const users = loadUserSkills(meta);
  const roles = sanitizeRoles(input.roles);
  const promptCategory = sanitizePromptCategory(input.promptCategory);
  const existed = users.find((u) => u.name.toLowerCase() === name.toLowerCase());
  const id = existed?.id ?? `user:${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const skill: SkillMeta = {
    id,
    name,
    intro: String(input.intro ?? "").trim() || "用户安装技能（未填写介绍）",
    roles,
    promptCategory,
    author: String(input.author ?? "").trim() || USER_AUTHOR,
    origin: String(input.origin ?? "").trim() || USER_ORIGIN,
    icon: sanitizeSkillIcon(input.icon) || defaultSkillIcon(undefined, promptCategory, roles),
    enabled: existed ? existed.enabled : true,
    source: "user",
    file: String(input.file ?? "").trim() || undefined,
    content,
    createdAt: existed?.createdAt ?? new Date().toISOString(),
  };
  const next = existed ? users.map((u) => (u.id === id ? skill : u)) : [...users, skill];
  if (!saveUserSkills(next)) return { ok: false, warn: "本地存储不可用，安装失败" };
  // 同步清理旧元数据覆盖，避免旧的启禁/分类压过新安装信息
  delete meta[id];
  saveMeta(meta);
  return { ok: true, skill, updated: !!existed };
}

/** 卸载用户安装技能（内置不可卸载） */
export function uninstallUserSkill(id: string): boolean {
  if (!id.startsWith("user:")) return false;
  const meta = loadMeta();
  const users = loadUserSkills(meta);
  const next = users.filter((u) => u.id !== id);
  if (next.length === users.length) return false;
  delete meta[id];
  saveMeta(meta);
  return saveUserSkills(next);
}

/**
 * 解析用户导入的 .md 头部元数据（YAML frontmatter 或首个 # 标题）：
 * 安装前可据此预填名称 / 介绍 / 角色分类 / 提示词分类，用户仍可修改再确认。
 */
export function parseSkillFile(text: string, fileName = ""): {
  name: string;
  intro: string;
  roles: string[];
  promptCategory: PromptCategory;
  author: string;
  origin: string;
  icon: string;
  content: string;
} {
  const raw = String(text ?? "").trim();
  let body = raw;
  let front: Record<string, string> = {};
  const fm = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(raw);
  if (fm) {
    body = raw.slice(fm[0].length).trim();
    for (const line of fm[1].split(/\r?\n/)) {
      const m = /^([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(line.trim());
      if (m) front[m[1].toLowerCase()] = m[2].trim().replace(/^["']|["']$/g, "");
    }
  }
  const heading = body.split(/\r?\n/).find((l) => l.trimStart().startsWith("#"))?.replace(/^#+/, "").trim() ?? "";
  const baseName = fileName.replace(/\.(md|markdown|txt)$/i, "").trim();
  const name = front.name || heading || baseName || "未命名技能";
  const intro = front.intro || front.description || "";
  const roles = front.roles || front.role ? sanitizeRoles(front.roles || front.role) : ALL_ROLE_KEYS.slice();
  const cat = front.prompt_category || front.category;
  const promptCategory = sanitizePromptCategory(cat);
  return {
    name,
    intro,
    roles,
    promptCategory,
    author: front.author?.trim() || USER_AUTHOR,
    origin: front.origin?.trim() || USER_ORIGIN,
    icon: sanitizeSkillIcon(front.icon) || defaultSkillIcon(undefined, promptCategory, roles),
    content: body || raw,
  };
}

/** 卡片上被禁用的内置 stage（与 skill_off 同源，来自 skillPrefs） */
export function disabledSkillStages(): string[] {
  return disabledStages();
}
