// 技能中心单测（2027-01-01 整合改造）：纯函数 + 内存 localStorage，不触发真实模型调用
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const outDir = path.join(root, "temp");
fs.mkdirSync(outDir, { recursive: true });
const outFile = path.join(outDir, "skill_center_test.cjs");
const prefsFile = path.join(outDir, "skill_center_prefs_test.cjs");
const iconsFile = path.join(outDir, "skill_icons_test.cjs");
execSync(
  `node node_modules/esbuild/bin/esbuild src/lib/skills/skillCenter.ts --bundle --format=cjs --platform=node --outfile="${outFile}"`,
  { cwd: root, stdio: "pipe" },
);
execSync(
  `node node_modules/esbuild/bin/esbuild src/lib/skills/skillIcons.ts --bundle --format=cjs --platform=node --outfile="${iconsFile}"`,
  { cwd: root, stdio: "pipe" },
);
execSync(
  `node node_modules/esbuild/bin/esbuild src/lib/crew/skillPrefs.ts --bundle --format=cjs --platform=node --outfile="${prefsFile}"`,
  { cwd: root, stdio: "pipe" },
);

const mem = new Map();
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => void mem.set(k, String(v)),
  removeItem: (k) => void mem.delete(k),
  clear: () => mem.clear(),
};

const require = createRequire(import.meta.url);
const sc = require(outFile);
const prefs = require(prefsFile);
const icons = require(iconsFile);

beforeEach(() => mem.clear());

test("内置 12 个阶段都有合理默认元数据（角色/提示词分类/介绍不空白）", () => {
  assert.equal(Object.keys(sc.DEFAULT_BUILTIN).length, 12);
  for (const [stage, def] of Object.entries(sc.DEFAULT_BUILTIN)) {
    assert.ok(def.roles.length > 0, `${stage} 缺角色分类`);
    assert.ok(def.intro.trim(), `${stage} 缺介绍`);
    assert.ok(sc.PROMPT_CATEGORIES.some((c) => c.key === def.promptCategory), `${stage} 提示词分类非法`);
  }
  const m = sc.builtinMeta("video", "08-video.md", "视频提示词方法论", true, {});
  assert.equal(m.source, "builtin");
  assert.equal(m.enabled, true);
  assert.deepEqual(m.roles, ["av"]);
  assert.equal(m.promptCategory, "video");
  assert.equal(m.id, "builtin:video");
  assert.equal(m.author, "F2Studio", "内置作者按实际来源填");
  assert.equal(m.origin, "改编自 zenstory-ai/drama-skills (MIT)", "内置出处按 SOURCE.md 填");
  assert.equal(m.icon, "video", "内置按技能语义映射默认图标");
});

test("启禁持久化，禁用可从 skill_off 反映，可反复重新启用", () => {
  assert.deepEqual(sc.disabledSkillStages(), []);
  assert.equal(sc.toggleSkill("builtin:video", false).enabled, false);
  assert.deepEqual(sc.disabledSkillStages(), ["video"]);
  assert.equal(sc.builtinMeta("video").intro, "视频提示词方法论（五段式 / 首尾帧）", "禁用不应丢默认介绍");
  assert.equal(sc.toggleSkill("builtin:video", true).enabled, true);
  assert.deepEqual(sc.disabledSkillStages(), []);
  // 开关写的是旧 localStorage 同一口径，旧偏好也能映射到卡片
  mem.set("f2studio.crew.skills", JSON.stringify({ av: ["image"] }));
  assert.equal(sc.builtinMeta("video").enabled, false);
  assert.deepEqual(sc.disabledSkillStages(), ["video"]);
  // 系统阶段不可误关
  assert.equal(sc.toggleSkill("builtin:crew_intent", false), null);
  assert.equal(sc.builtinMeta("crew_intent").enabled, true);
});

test("内置元数据可改角色/提示词分类/介绍并持久化", () => {
  const r = sc.updateSkillMeta("builtin:image", {
    roles: ["av", "art", "storyboard"],
    promptCategory: "image",
    intro: "生图技能自定义介绍",
  });
  assert.equal(r.intro, "生图技能自定义介绍");
  const again = sc.builtinMeta("image", "07-image.md", "出图提示词方法论", true);
  assert.equal(again.intro, "生图技能自定义介绍");
  assert.deepEqual(again.roles, ["av", "art", "storyboard"]);
  assert.equal(mem.has(sc.USER_KEY), false, "内置元数据不应写入用户安装表");
});

test("安装技能带完整信息，同名更新，卸载后消失", () => {
  const r = sc.installUserSkill({
    name: "生视频节奏模板",
    intro: "五段式运镜与节奏控制",
    roles: ["av", "storyboard"],
    promptCategory: "video",
    content: "# 生视频节奏模板\n\n镜头 3 秒一转。",
    file: "rhythm.md",
  });
  assert.equal(r.ok, true);
  assert.equal(r.updated, false);
  assert.equal(r.skill.source, "user");
  assert.equal(r.skill.enabled, true);
  assert.deepEqual(r.skill.roles, ["av", "storyboard"]);

  const list = sc.loadUserSkills();
  assert.equal(list.length, 1);
  assert.equal(list[0].promptCategory, "video");

  // 同名更新：内容替换、保留启用状态
  sc.toggleSkill(r.skill.id, false);
  const up = sc.installUserSkill({
    name: "生视频节奏模板",
    intro: "新版介绍",
    roles: ["all", "av"],
    promptCategory: "video",
    content: "# 新版内容",
  });
  assert.equal(up.ok, true);
  assert.equal(up.updated, true);
  assert.equal(up.skill.enabled, false, "同名更新保留原启禁状态");
  assert.equal(sc.loadUserSkills()[0].content, "# 新版内容");
  assert.deepEqual(up.skill.roles, sc.ALL_ROLE_KEYS, "旧 all 角色展开为 7 个具体岗位");

  assert.equal(sc.uninstallUserSkill("builtin:video"), false, "内置技能不可卸载");
  assert.equal(sc.uninstallUserSkill(r.skill.id), true);
  assert.equal(sc.loadUserSkills().length, 0);
});

test("兼容旧用户安装技能数据（缺字段 / roles 为字符串 / source 缺失）", () => {
  mem.set(sc.USER_KEY, JSON.stringify([
    { id: "legacy-1", name: "旧技能", content: "# 旧技能\n内容", roles: "av,storyboard" },
    { id: "user:legacy-2", file: "old.md", content: "# 无名字" },
  ]));
  const list = sc.loadUserSkills();
  assert.equal(list.length, 2);
  assert.equal(list[0].id, "user:legacy-1");
  assert.deepEqual(list[0].roles, ["av", "storyboard"]);
  assert.equal(list[0].promptCategory, "text", "旧 general 提示词分类迁移到文本/剧本");
  assert.equal(list[0].source, "user");
  assert.equal(list[0].author, "本机用户");
  assert.equal(list[0].origin, "用户安装");
  assert.equal(list[0].icon, "pen", "旧数据按提示词分类补默认图标");
  assert.equal(list[1].name, "legacy-2");
  assert.equal(list[1].intro, "用户安装技能（未填写介绍）");
});

test("frontmatter 解析预填安装信息，坏数据不崩", () => {
  const p = sc.parseSkillFile(
    "---\nname: 分镜提示词\nintro: 拆镜与镜头描述\nroles: storyboard, av\nprompt_category: storyboard\n---\n# 正文标题\n\n内容",
    "demo.md",
  );
  assert.equal(p.name, "分镜提示词");
  assert.equal(p.intro, "拆镜与镜头描述");
  assert.deepEqual(p.roles, ["storyboard", "av"]);
  assert.equal(p.promptCategory, "storyboard");
  assert.equal(p.author, "本机用户");
  assert.equal(p.origin, "用户安装");
  assert.equal(p.icon, "clapperboard");
  assert.ok(p.content.includes("# 正文标题"));

  const h = sc.parseSkillFile("# 标题兜底\n\n正文", "my-skill.md");
  assert.equal(h.name, "标题兜底");
  assert.deepEqual(h.roles, sc.ALL_ROLE_KEYS);
  assert.equal(h.promptCategory, "text");
  assert.equal(h.icon, "pen");

  mem.set(sc.META_KEY, "{坏 json");
  mem.set(sc.USER_KEY, "[]");
  assert.deepEqual(sc.loadMeta(), {});
  assert.equal(sc.installUserSkill({ name: "", content: "x" }).ok, false);
  assert.equal(sc.installUserSkill({ name: "x", content: "" }).ok, false);
});

test("设置页技能入口已移除，技能中心单一入口", () => {
  const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
  const shell = read("src/views/settings/SettingsShell.tsx");
  assert.ok(!shell.includes('"crew"'), "SettingsShell 不应残留 crew 分组");
  assert.ok(!shell.includes("CrewSkillPanel"), "SettingsShell 不应引用 CrewSkillPanel");
  assert.ok(!fs.existsSync(path.join(root, "src/views/settings/panels/CrewSkillPanel.tsx")), "CrewSkillPanel 应已删除");
  const view = read("src/views/SkillsView.tsx");
  for (const k of ["SkillCard", "SkillFilters", "SkillDetailModal", "SkillEditModal", "SkillInstallModal"]) {
    assert.ok(view.includes(k), `SkillsView 缺少 ${k}`);
  }
  assert.ok(!view.includes("RoleSkillAssign") && !view.includes("SkillsGuideCard"), "说明卡与岗位技能分配已从页面移除");
  assert.ok(!fs.existsSync(path.join(root, "src/views/skills/sections/RoleSkillAssign.tsx")), "RoleSkillAssign 应已删除");
  assert.ok(!fs.existsSync(path.join(root, "src/views/skills/sections/SkillsGuideCard.tsx")), "SkillsGuideCard 应已删除");
  const core = read("src/lib/api/core.ts");
  assert.ok(core.includes("disabledStages()") && core.includes("SYSTEM_STAGES"), "skill_off 应与旧偏好同口径并保护系统阶段");
});

test("技能正文不可见、卡片无分类标签、分类支持搜索选择", () => {
  const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
  const detail = read("src/views/skills/sections/SkillDetailModal.tsx");
  const card = read("src/views/skills/sections/SkillCard.tsx");
  const install = read("src/views/skills/sections/SkillInstallModal.tsx");
  const data = read("src/views/skills/useSkillsData.ts");
  const actions = read("src/views/skills/useSkillsActions.ts");
  const filters = read("src/views/skills/sections/SkillFilters.tsx");
  const state = read("src/views/skills/useSkillsState.ts");

  // 不展示正文：详情/卡片/安装弹窗无正文、无复制全文、无 skill_preview 拉取
  assert.ok(!detail.includes("<pre") && !detail.includes("text=") && !detail.includes("复制全文"), "详情不得展示正文或复制全文");
  assert.ok(!card.includes("查看内容") && !card.includes("内容预览"), "卡片不得放全文查看入口");
  assert.ok(!install.includes("<pre") && !install.includes("展开预览") && !install.includes("粘贴技能内容"), "安装弹窗不得预览正文");
  assert.ok(!data.includes("skillPreview"), "数据层不得拉取内置技能正文");
  assert.ok(!actions.includes("copyText") && !actions.includes("copyStagePath"), "动作层不得复制正文/单文件路径");

  // 卡片无分类标签、不灰蒙蒙、统一绿色开关
  assert.ok(!card.includes("给谁用：") && !card.includes("提示词：") && !card.includes("roleLabel"), "卡片不得打分类标签");
  assert.ok(!card.includes("opacity-70"), "禁用卡片不应整体灰化");
  const toggle = read("src/views/skills/sections/SkillToggle.tsx");
  assert.ok(toggle.includes("bg-emerald-500") && toggle.includes("bg-ink-700"), "启用开关统一绿色轨道");
  assert.ok(card.includes("SkillToggle") && detail.includes("SkillToggle") && read("src/views/skills/sections/SkillEditModal.tsx").includes("SkillToggle"), "卡片/详情/编辑统一绿色开关");
  assert.ok(card.includes('"内置"') && card.includes('"用户"'), "卡片保留来源小标签");

  // 顶部左列直接列举分类 chips + 搜索框匹配分类名称 + 原筛选不回退 + 无打开目录
  assert.ok(filters.includes("data-f2-category"), "分类应直接列举在顶部");
  assert.ok(!filters.includes("SearchableSelect"), "分类不再藏在下拉里");
  assert.ok(filters.includes("全部来源") && filters.includes("全部状态"), "来源/状态筛选不回退");
  assert.ok(state.includes("promptLabel(s.promptCategory)") && state.includes("...s.roles.map(roleLabel)"), "搜索应匹配分类名称");
  const header = read("src/views/skills/sections/SkillsHeader.tsx").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  assert.ok(!header.includes("打开目录") && header.includes("安装技能"), "右上角去掉打开目录");
  assert.ok(!header.includes("重新读取") && !header.includes("RefreshCw"), "右上角不再有重复刷新按钮");
  assert.ok(!actions.includes("copyDir") && !actions.includes("openDir"), "无打开目录/复制目录死代码");
});

test("技能中心 UI/UX 精简：去冗余文案、4 列窄高卡片、无技术说明", () => {
  const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
  const view = read("src/views/SkillsView.tsx");
  const card = read("src/views/skills/sections/SkillCard.tsx");
  const detail = read("src/views/skills/sections/SkillDetailModal.tsx");
  const edit = read("src/views/skills/sections/SkillEditModal.tsx");
  const install = read("src/views/skills/sections/SkillInstallModal.tsx");
  const header = read("src/views/skills/sections/SkillsHeader.tsx");
  const filters = read("src/views/skills/sections/SkillFilters.tsx");

  // 4 列窄高、等高等宽
  assert.ok(view.includes("xl:grid-cols-4") && view.includes("gap-3"), "桌面端一行 4 列");
  assert.ok(card.includes("h-[176px]") && card.includes("line-clamp-2") && card.includes("p-3.5"), "卡片紧凑、介绍 2 行截断、留白");

  // 冗余文案清理（剥离注释与 title 提示，只查常驻可见文案）
  const visible = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/title="[^"]*"/g, "").replace(/title=\{[^}]*\}/g, "");
  const cardVisible = visible(card);
  for (const word of ["已启用", "已禁用", "本阶段注入", "系统必需", "文件缺失", "软件内置", "内置阶段技能", "用户安装技能", "注入点", "opacity-70"]) {
    assert.ok(!cardVisible.includes(word), `卡片仍残留：${word}`);
  }
  for (const word of ["注入点", "按口径不展示", "已启用", "已禁用", "用户安装技能", "存于用户数据目录"]) {
    assert.ok(!visible(detail).includes(word), `详情仍残留：${word}`);
  }
  for (const word of ["软件内置", "用户安装", "内置 md 文件只读", "禁用后下次生成"]) {
    assert.ok(!visible(edit).includes(word), `编辑仍残留：${word}`);
  }
  for (const word of ["来源：用户安装", "安装前请核对", "不展示正文", "文件头部的"]) {
    assert.ok(!visible(install).includes(word), `安装仍残留：${word}`);
  }
  assert.ok(!visible(header).includes("Badge") && !visible(header).includes("内置"), "页头去计数徽标与重复说明");
  assert.ok(!filters.includes("角色/岗位：") && !filters.includes("提示词分类："), "筛选标签精简");
  assert.ok(!fs.existsSync(path.join(root, "src/views/skills/shared.ts")), "shared.ts 已清理无死代码");
});

test("旧偏好与卡片开关同口径，禁用后下一次请求 skill_off 含对应 stage", () => {
  // 旧设置页写入的偏好：av 角色只剩 image
  mem.set("f2studio.crew.skills", JSON.stringify({ av: ["image"] }));
  assert.deepEqual(prefs.disabledStages(), ["video"]);
  assert.equal(prefs.isStageEnabled("video"), false);
  assert.equal(sc.builtinMeta("video").enabled, false);

  // 卡片重新启用：写回同一份 localStorage 键
  sc.toggleSkill("builtin:video", true);
  assert.deepEqual(prefs.disabledStages(), []);
  assert.equal(prefs.isStageEnabled("video"), true, "重新启用后与推荐一致，覆盖键会被清掉");
  assert.equal(mem.has("f2studio.crew.skills"), false);

  // 卡片禁用再关一次
  prefs.setStageEnabled("video", false);
  assert.deepEqual(prefs.disabledStages(), ["video"]);
  assert.ok(JSON.parse(mem.get("f2studio.crew.skills")).av.includes("image"), "禁用 video 不影响同角色其他技能");
  assert.equal(prefs.setStageEnabled("crew_intent", false).ok, false, "系统阶段不可关闭");
});

test("后端用户技能形状兼容并映射到卡片元数据", () => {
  const m = sc.userSkillToMeta({
    id: "user-abc",
    name: "运镜提示词",
    roles: "av, storyboard",
    prompt_category: "video",
    enabled: false,
    content: "# 运镜\n\n内容",
    created_at: "2027-01-01",
  });
  assert.equal(m.source, "user");
  assert.equal(m.enabled, false);
  assert.deepEqual(m.roles, ["av", "storyboard"]);
  assert.equal(m.promptCategory, "video");
  assert.equal(m.createdAt, "2027-01-01");
  assert.equal(m.author, "本机用户");
  assert.equal(m.origin, "用户安装");
  assert.equal(m.icon, "video");
});

test("分类去冗余：去掉「通用」，只留「全部」+ 具体岗位/提示词分类，旧数据自动迁移", () => {
  const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
  const visible = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/title="[^"]*"/g, "").replace(/title=\{[^}]*\}/g, "");

  // 分类常量：7 个具体岗位 + 6 个具体提示词分类，不含 all / general / 通用
  assert.equal(sc.ROLE_OPTIONS.length, 7);
  assert.equal(sc.ALL_ROLE_KEYS.length, 7);
  assert.equal(sc.PROMPT_CATEGORIES.length, 6);
  for (const r of sc.ROLE_OPTIONS) {
    assert.ok(!["all", "通用"].includes(r.key) && !r.label.includes("通用"), `角色分类残留通用：${r.label}`);
  }
  for (const c of sc.PROMPT_CATEGORIES) {
    assert.notEqual(c.key, "general");
    assert.ok(!c.label.includes("通用"), `提示词分类残留通用：${c.label}`);
  }
  for (const [stage, def] of Object.entries(sc.DEFAULT_BUILTIN)) {
    assert.ok(def.roles.length > 0, `${stage} 缺具体角色`);
    for (const k of def.roles) assert.ok(sc.ALL_ROLE_KEYS.includes(k), `${stage} 角色非法：${k}`);
    assert.ok(sc.PROMPT_CATEGORIES.some((c) => c.key === def.promptCategory), `${stage} 提示词分类非法`);
  }

  // 旧角色/提示词分类迁移：all / 通用 → 7 个具体岗位；general / 通用 → 文本/剧本
  assert.deepEqual(sc.sanitizeRoles(["all"]), sc.ALL_ROLE_KEYS);
  assert.deepEqual(sc.sanitizeRoles(["通用"]), sc.ALL_ROLE_KEYS);
  assert.deepEqual(sc.sanitizeRoles([]), sc.ALL_ROLE_KEYS);
  assert.equal(sc.sanitizePromptCategory("general"), "text");
  assert.equal(sc.sanitizePromptCategory("通用"), "text");
  assert.equal(sc.sanitizePromptCategory(undefined), "text");

  // 旧 localStorage f2studio.skills.meta 兼容迁移，不丢分类、不出现无分类
  mem.set(sc.META_KEY, JSON.stringify({
    "builtin:shot": { name: "分镜", intro: "旧简介", roles: ["all"], promptCategory: "general" },
    "builtin:script": { name: "剧本", intro: "旧简介", roles: ["通用"], promptCategory: "通用" },
  }));
  const shot = sc.builtinMeta("shot", "06-shot.md", "分镜", true);
  assert.deepEqual(shot.roles, sc.ALL_ROLE_KEYS);
  assert.equal(shot.promptCategory, "text");
  const script = sc.builtinMeta("script", "05-script.md", "剧本", true);
  assert.deepEqual(script.roles, sc.ALL_ROLE_KEYS);
  assert.equal(script.promptCategory, "text");

  // 旧用户数据 / 旧 frontmatter 同样迁移
  mem.set(sc.USER_KEY, JSON.stringify([{
    id: "user:old", name: "旧技能", content: "# 旧技能", roles: "all", promptCategory: "general",
  }]));
  const oldUser = sc.loadUserSkills()[0];
  assert.deepEqual(oldUser.roles, sc.ALL_ROLE_KEYS);
  assert.equal(oldUser.promptCategory, "text");
  const fm = sc.parseSkillFile("---\nname: 旧包\nroles: all\nprompt_category: general\n---\n正文");
  assert.deepEqual(fm.roles, sc.ALL_ROLE_KEYS);
  assert.equal(fm.promptCategory, "text");

  // 页面与弹窗无「通用」分类字样、无 general / ["all"] 默认分类
  const uiFiles = [
    "src/views/SkillsView.tsx",
    "src/views/skills/sections/SkillFilters.tsx",
    "src/views/skills/sections/SkillCard.tsx",
    "src/views/skills/sections/SkillDetailModal.tsx",
    "src/views/skills/sections/SkillEditModal.tsx",
    "src/views/skills/sections/SkillInstallModal.tsx",
    "src/views/skills/sections/SkillsHeader.tsx",
  ];
  for (const f of uiFiles) {
    assert.ok(!visible(read(f)).includes("通用"), `${f} 仍出现「通用」分类字样`);
  }
  for (const f of ["src/views/skills/sections/SkillEditModal.tsx", "src/views/skills/sections/SkillInstallModal.tsx"]) {
    assert.ok(!read(f).includes('"general"') && !read(f).includes('["all"]'), `${f} 仍有旧分类默认值`);
  }
  // 筛选行保持「全部」+ 7 角色 + 6 提示词分类，搜索仍匹配分类名
  const filters = read("src/views/skills/sections/SkillFilters.tsx");
  assert.equal((filters.match(/label="全部"/g) || []).length, 2, "角色/提示词各有 1 个「全部」chip");
  assert.ok(filters.includes("{ROLE_OPTIONS.map") && filters.includes("{PROMPT_CATEGORIES.map"), "其余 chips 直接由 7 角色 + 6 提示词分类生成");
  assert.ok(read("src/views/skills/useSkillsState.ts").includes("promptLabel(s.promptCategory)"), "搜索仍匹配分类名");
});

test("技能卡片再改：右上角唯一主操作、紧凑卡填简介/作者/出处、按语义定制图标与自定义", () => {
  const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
  const card = read("src/views/skills/sections/SkillCard.tsx");
  const detail = read("src/views/skills/sections/SkillDetailModal.tsx");
  const edit = read("src/views/skills/sections/SkillEditModal.tsx");
  const install = read("src/views/skills/sections/SkillInstallModal.tsx");
  const header = read("src/views/skills/sections/SkillsHeader.tsx");
  const picker = read("src/views/skills/sections/SkillIconPicker.tsx");
  const view = read("src/views/SkillsView.tsx");

  // 右上角只留唯一主操作「安装技能」，无重复刷新
  const headerVisible = header.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  assert.ok(headerVisible.includes("安装技能") && !headerVisible.includes("重新读取") && !headerVisible.includes("RefreshCw"));
  assert.ok(!view.includes("onReload"), "页面不再传重复刷新回调");

  // 卡片紧凑、填满中间、简介 2 行 + 作者 + 出处 + 图标 + 来源小标 + 绿色开关
  assert.ok(card.includes("h-[176px]") && card.includes("line-clamp-2") && card.includes("flex-1"), "卡片紧凑且简介填充中间");
  for (const word of ["作者：", "出处：", "SkillAvatar", "skill.icon", "skill.author", "skill.origin", "SkillToggle", '"内置"', '"用户"']) {
    assert.ok(card.includes(word), `卡片缺字段：${word}`);
  }
  assert.ok(!card.includes("给谁用：") && !card.includes("提示词："), "卡片仍无分类标签");

  // 详情 / 编辑 / 安装同步展示作者、出处、图标
  for (const [name, s] of [["详情", detail], ["编辑", edit], ["安装", install]]) {
    assert.ok(s.includes("作者") && s.includes("出处") && s.includes("图标"), `${name}弹窗缺作者/出处/图标`);
  }
  assert.ok(detail.includes("SkillAvatar") && edit.includes("SkillIconPicker") && install.includes("SkillIconPicker"));
  assert.ok(picker.includes("SKILL_ICON_KEYS") && picker.includes("自定义 emoji"), "支持预设图标与自定义 emoji");

  // 内置 12 阶段语义图标映射完整、黑白灰 + emerald 风格
  assert.equal(Object.keys(icons.DEFAULT_STAGE_ICON).length, 12);
  for (const [stage, key] of Object.entries(icons.DEFAULT_STAGE_ICON)) {
    assert.ok((icons.SKILL_ICON_KEYS).includes(key), `${stage} 图标非法：${key}`);
  }
  assert.equal(icons.defaultSkillIcon("shot", "storyboard", []), "clapperboard");
  assert.equal(icons.defaultSkillIcon("video", "video", []), "video");
  assert.equal(icons.defaultSkillIcon(undefined, "audio", []), "mic");
  assert.equal(icons.defaultSkillIcon(undefined, "edit", []), "scissors");
  assert.equal(icons.defaultSkillIcon(undefined, "text", ["review"]), "pen");

  // 图标校验：预设 key、自定义 emoji 合法，非法值回落
  assert.equal(icons.sanitizeSkillIcon("clapperboard"), "clapperboard");
  assert.equal(icons.sanitizeSkillIcon("emoji:🎬"), "emoji:🎬");
  assert.equal(icons.sanitizeSkillIcon("emoji:🎬✨"), "emoji:🎬✨");
  assert.equal(icons.sanitizeSkillIcon("<script>"), "");
  assert.equal(icons.sanitizeSkillIcon("emoji:"), "");

  // 内置作者/出处真实默认、简介非空；内置/用户图标可编辑并持久化
  for (const stage of Object.keys(sc.DEFAULT_BUILTIN)) {
    const m = sc.builtinMeta(stage, "", "", true, {});
    assert.equal(m.author, "F2Studio");
    assert.equal(m.origin, "改编自 zenstory-ai/drama-skills (MIT)");
    assert.ok(m.intro.trim().length >= 4, `${stage} 默认简介为空`);
    assert.ok(icons.sanitizeSkillIcon(m.icon), `${stage} 默认图标非法`);
  }
  const edited = sc.updateSkillMeta("builtin:script", {
    author: "张三", origin: "团队内部", icon: "emoji:✍️", intro: "自定义剧本简介",
  });
  assert.equal(edited.author, "张三");
  assert.equal(edited.origin, "团队内部");
  assert.equal(edited.icon, "emoji:✍️");
  assert.equal(sc.builtinMeta("script").icon, "emoji:✍️", "内置图标修改应持久化");
  assert.equal(sc.builtinMeta("script").author, "张三");

  const inst = sc.installUserSkill({
    name: "节奏模板", intro: "控制节奏", roles: ["av"], promptCategory: "video",
    author: "李四", origin: "自制", icon: "emoji:🎞️", content: "# 节奏模板\n内容",
  });
  assert.equal(inst.ok, true);
  assert.equal(inst.skill.author, "李四");
  assert.equal(inst.skill.origin, "自制");
  assert.equal(inst.skill.icon, "emoji:🎞️");
  assert.equal(sc.loadUserSkills()[0].icon, "emoji:🎞️");

  // 作者/出处/图标参与搜索
  assert.ok(read("src/views/skills/useSkillsState.ts").includes("s.author, s.origin"), "搜索应匹配作者与出处");
});

test("彩色本地 logo 头像：15 个离线 SVG 资源、映射完整、坏路径回退、卡片文字对比度", () => {
  const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
  const avatar = read("src/views/skills/sections/SkillIcon.tsx");
  const picker = read("src/views/skills/sections/SkillIconPicker.tsx");
  const card = read("src/views/skills/sections/SkillCard.tsx");
  const detail = read("src/views/skills/sections/SkillDetailModal.tsx");

  // 15 个预设图标都有本地彩色圆角方形 SVG，完全离线、无外链
  assert.equal(icons.SKILL_ICON_KEYS.length, 15);
  assert.equal(icons.SKILL_LOGO_BASE, "/skill-logos");
  for (const key of icons.SKILL_ICON_KEYS) {
    assert.equal(icons.skillLogoUrl(key), `/skill-logos/${key}.svg`);
    const file = path.join(root, "public", "skill-logos", `${key}.svg`);
    assert.ok(fs.existsSync(file), `缺少本地 logo 资源：${file}`);
    const svg = read(`public/skill-logos/${key}.svg`);
    assert.ok(svg.includes("<svg") && svg.includes("rx=\"15\"") && svg.includes("linearGradient"), `${key} 不是彩色圆角方形 logo`);
    assert.ok(!/(?:href|src)=["']https?:|url\(["']?https?:/.test(svg), `${key} 依赖外网链接`);
  }
  assert.equal(icons.skillLogoUrl("emoji:🎬"), null, "自定义 emoji 走覆盖路径而非 SVG");
  assert.ok(icons.skillLogoFallback("clapperboard").startsWith("linear-gradient"), "缺失资源有彩色渐变兜底");

  // 头像组件用彩色 logo + onError 回退，卡片/详情/选择器统一使用
  assert.ok(avatar.includes("<img") && avatar.includes("onError") && avatar.includes("skillLogoUrl") && avatar.includes("skillLogoFallback"), "头像需有本地 logo 与缺失回退");
  assert.ok(avatar.includes("rounded-lg") && avatar.includes("h-8 w-8"), "默认彩色圆角方形头像而非 28x28 单色线性图标");
  assert.ok(card.includes("SkillAvatar") && detail.includes("SkillAvatar") && picker.includes("SkillAvatar"), "卡片/详情/选择器统一头像");
  assert.ok(picker.includes("SKILL_ICON_KEYS") && picker.includes("自定义 emoji"), "预设彩色 logo 与自定义 emoji 覆盖均保留");

  // 卡片文字不写死低对比灰暗色（简介/作者/出处清晰可读）
  assert.ok(card.includes("text-ink-200") && card.includes("text-ink-300"), "简介与作者/出处使用高对比主题色");
  assert.ok(!card.includes("text-ink-500") && !card.includes("text-ink-400"), "卡片不再用低对比灰字");
  assert.ok(!/#[0-9a-fA-F]{3,6}/.test(card), "卡片不写死颜色，跟随主题");
});
