/**
 * NF-13 团队角色视图单测：前端纯函数 + 命令/页面接入契约静态扫描。
 * 跑法：node --test scripts/tests/team_role.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
fs.mkdirSync(path.join(root, "temp"), { recursive: true });
const esbuild = path.join(root, "node_modules", "esbuild", "bin", "esbuild");
const out = path.join(root, "temp", "nf13_team_role.cjs");
execSync(`node "${esbuild}" src/lib/teamRole.ts --bundle --format=cjs --platform=node --outfile="${out}"`, {
  cwd: root,
  stdio: "pipe",
});
const mod = createRequire(import.meta.url)(out);
const {
  DEFAULT_ROLE_PREF,
  ROLE_LABEL,
  isRoleFilterOn,
  isFlowTabVisible,
  isWorkspaceVisible,
  filterVisible,
  roleLabel,
  roleSummary,
  normalizeRolePref,
} = mod;
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

test("默认偏好是导演：空可见清单 = 不过滤，任何步骤都可见", () => {
  assert.equal(DEFAULT_ROLE_PREF.role, "director");
  assert.deepEqual(DEFAULT_ROLE_PREF.visible_flow_tabs, []);
  assert.equal(isRoleFilterOn(DEFAULT_ROLE_PREF), false);
  for (const t of ["config", "script", "assets", "storyboard", "final"]) {
    assert.equal(isFlowTabVisible(DEFAULT_ROLE_PREF, t), true, `导演应可见 ${t}`);
  }
  for (const w of ["writing", "casting", "art", "storyboard", "shoot", "jobs", "compose", "skills", "settings"]) {
    assert.equal(isWorkspaceVisible(DEFAULT_ROLE_PREF, w), true, `导演应可见 ${w}`);
  }
  assert.equal(roleLabel(DEFAULT_ROLE_PREF), "导演");
});

test("编剧角色：只留写作步骤与写作工作区", () => {
  const writer = normalizeRolePref({ role: "writer" });
  assert.equal(isRoleFilterOn(writer), true);
  assert.equal(isFlowTabVisible(writer, "config"), true);
  assert.equal(isFlowTabVisible(writer, "script"), true);
  assert.equal(isFlowTabVisible(writer, "assets"), false);
  assert.equal(isFlowTabVisible(writer, "storyboard"), false);
  assert.equal(isFlowTabVisible(writer, "final"), false);
  assert.equal(isWorkspaceVisible(writer, "writing"), true);
  assert.equal(isWorkspaceVisible(writer, "compose"), false);
  assert.equal(roleLabel(writer), "编剧");
  // 过滤工作区列表：只剩 writing，顺序保持
  const all = ["projects", "writing", "casting", "art", "storyboard", "shoot", "jobs", "compose", "skills", "settings"];
  assert.deepEqual(filterVisible(all, (x) => x, writer), ["writing"]);
});

test("normalizeRolePref 归一：未知角色回落导演，缺字段按角色兜底", () => {
  const bad = normalizeRolePref({ role: "alien" });
  assert.equal(bad.role, "director");
  assert.deepEqual(bad.visible_flow_tabs, []);
  const raw = normalizeRolePref({ role: "writer" });
  assert.deepEqual(raw.visible_flow_tabs, ["config", "script"], "writer 缺字段时按词表兜底");
  assert.deepEqual(raw.visible_workspaces, ["writing"]);
  // 前端显式给了清单就以清单为准
  const custom = normalizeRolePref({ role: "writer", visible_flow_tabs: ["script"], visible_workspaces: ["writing"] });
  assert.deepEqual(custom.visible_flow_tabs, ["script"]);
  // null / 非对象
  assert.equal(normalizeRolePref(null).role, "director");
  assert.equal(normalizeRolePref(undefined).role, "director");
});

test("roleSummary 与角色文案：全流程 / 只看 N 步", () => {
  assert.equal(roleSummary(DEFAULT_ROLE_PREF), "导演 · 全流程");
  const writer = normalizeRolePref({ role: "writer" });
  assert.equal(roleSummary(writer), "编剧 · 只看 2 步");
  assert.equal(roleLabel({ role: "nope" }), "nope", "未知角色原样显示，不吞掉");
  assert.equal(ROLE_LABEL.writer, "编剧");
});

test("后端命令与前端客户端接入契约齐全", () => {
  const rs = read("src-tauri/src/team_role.rs");
  for (const c of ["team_role_get", "team_role_set"]) {
    assert.ok(rs.includes(`pub fn ${c}`), `Rust 缺命令 ${c}`);
  }
  assert.ok(rs.includes("f2studio.team_role"), "缺 FORMAT 口径");
  assert.ok(rs.includes("prefs/team_role.json") || rs.includes('join("prefs")') || rs.includes("FILE_NAME"), "缺本地落盘路径");
  for (const fn of ["fn visible_workspaces", "fn visible_flow_tabs", "fn norm_role", "fn read_pref", "fn write_pref"]) {
    assert.ok(rs.includes(fn), `Rust 缺函数 ${fn}`);
  }
  // 不新增账号体系 / 不调外部模型
  assert.ok(!rs.includes("reqwest") && !rs.includes("http"), "角色模块不应发起网络请求");
  assert.ok(!rs.includes("login") && !rs.includes("token"), "角色模块不应含账号体系");
  const main = read("src-tauri/src/main.rs");
  assert.ok(main.includes("mod team_role;"), "main.rs 未注册模块");
  assert.ok(main.includes("team_role::team_role_get") && main.includes("team_role::team_role_set"), "main.rs 未注册命令");
  const client = read("src/lib/api/clients/prefs.ts");
  assert.ok(client.includes("team_role_get") && client.includes("team_role_set"), "前端客户端未接命令");
  const api = read("src/lib/api.ts");
  assert.ok(api.includes("prefs"), "api.ts 未合并 prefs 客户端");
});

test("界面按角色过滤：流程条 / 侧栏 / 设置页 / 外壳均已接入", () => {
  const flow = read("src/components/FlowTabs.tsx");
  assert.ok(flow.includes("isFlowTabVisible"), "流程条未按角色过滤");
  assert.ok(flow.includes("FLOW_TABS.filter"), "流程条应在 FLOW_TABS 上过滤");
  assert.ok(flow.includes("rolePref"), "FlowTabs 缺 rolePref 入参");
  const bar = read("src/app/sections/FlowBarArea.tsx");
  assert.ok(bar.includes("rolePref"), "FlowBarArea 未透传 rolePref");
  const app = read("src/App.tsx");
  assert.ok(app.includes("rolePref={rolePref}"), "App 未把 rolePref 传给流程条/侧栏");
  const side = read("src/components/Sidebar.tsx");
  assert.ok(side.includes("isWorkspaceVisible"), "侧栏未按角色过滤");
  assert.ok(side.includes('w.key === "settings"'), "设置入口必须始终保留（便于切回角色）");
  const shell = read("src/app/useAppShell.ts");
  assert.ok(shell.includes("teamRoleGet"), "外壳启动未读角色偏好");
  assert.ok(shell.includes("f2-team-role"), "外壳未监听角色变更事件");
  const panel = read("src/views/settings/panels/TeamRolePanel.tsx");
  assert.ok(panel.includes("teamRoleSet"), "角色面板未提交角色");
  assert.ok(panel.includes("f2-team-role"), "角色面板未广播角色变更");
  const setting = read("src/views/settings/SettingsShell.tsx");
  assert.ok(setting.includes("TeamRolePanel"), "设置页未挂团队角色面板");
  assert.ok(setting.includes('key: "role"'), "设置分组缺团队角色");
});
