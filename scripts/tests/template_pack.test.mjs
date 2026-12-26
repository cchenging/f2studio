// G-23 模板与预设包单测：前端纯函数 + 后端/前端接入契约静态扫描。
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
const out = path.join(root, "temp", "g23_templatePack.cjs");
execSync(`node "${esbuild}" src/lib/templatePack.ts --bundle --format=cjs --platform=node --outfile="${out}"`, {
  cwd: root,
  stdio: "pipe",
});

// 极简 localStorage 模拟
const mem = new Map();
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: (k) => mem.delete(k),
};
const tp = createRequire(import.meta.url)(out);
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

test("技能偏好导出只取已登记角色和合法 stage", () => {
  mem.clear();
  mem.set("f2studio.crew.skills", JSON.stringify({
    writer: ["topic", "script", "bogus"],
    ghost: ["plan"],
  }));
  assert.deepEqual(tp.skillPrefsForExport(), { writer: ["topic", "script"] });
  mem.clear();
  assert.deepEqual(tp.skillPrefsForExport(), {});
});

test("模板技能偏好清洗：丢弃未知角色/阶段、去重、保留空数组", () => {
  assert.deepEqual(tp.sanitizePackSkillPrefs({
    writer: ["script", "script", "unknown", 123],
    editor: [],
    unknownRole: ["plan"],
  }), { writer: ["script"], editor: [] });
  assert.deepEqual(tp.sanitizePackSkillPrefs(null), {});
  assert.deepEqual(tp.sanitizePackSkillPrefs([]), {});
});

test("模板导入回写技能偏好并返回落地数量", () => {
  mem.clear();
  const r = tp.applyPackSkillPrefs({ writer: ["topic", "plan"], bogus: ["script"] });
  assert.equal(r.ok, true);
  assert.equal(r.applied, 1);
  assert.deepEqual(JSON.parse(mem.get("f2studio.crew.skills")), { writer: ["topic", "plan"] });
  const r2 = tp.applyPackSkillPrefs({});
  assert.equal(r2.applied, 0);
  assert.equal(mem.has("f2studio.crew.skills"), false);
});

test("模板摘要文案覆盖四类骨架", () => {
  assert.equal(tp.templateSummary({ characters: 2, locations: 1, props: 3, shots: 5 }),
    "角色 2 / 场景 1 / 道具 3 / 分镜 5");
  assert.equal(tp.templateSummary(undefined), "角色 0 / 场景 0 / 道具 0 / 分镜 0");
});

test("接入契约：后端命令注册 + API 客户端 + 设置页挂载一致", () => {
  const main = read("src-tauri/src/main.rs");
  const client = read("src/lib/api/clients/project.ts");
  const ui = read("src/views/settings/panels/StoragePanel.tsx");
  assert.ok(main.includes("mod template_pack;"));
  assert.ok(main.includes("template_pack::template_pack_export"));
  assert.ok(main.includes("template_pack::template_pack_import"));
  assert.ok(client.includes('"template_pack_export"'));
  assert.ok(client.includes('"template_pack_import"'));
  assert.ok(ui.includes("api.templatePackExport("));
  assert.ok(ui.includes("api.templatePackImport("));
  assert.ok(ui.includes("applyPackSkillPrefs("));
});

test("模板包格式与字段口径（风格/设定骨架/分镜模板/技能偏好）", () => {
  const rs = read("src-tauri/src/template_pack.rs");
  assert.ok(rs.includes('pub const PACK_FORMAT: &str = "f2studio.project_template"'));
  for (const key of ["style", "setting_skeleton", "shot_template", "skill_prefs"]) {
    assert.ok(rs.includes(`"${key}"`), `模板包应包含 ${key}`);
  }
  const skeleton = rs.slice(rs.indexOf("let skeleton_keys"), rs.indexOf("// 分镜模板"));
  const shotKeys = rs.slice(rs.indexOf("let shot_keys"), rs.indexOf("let mut rows = db::list"));
  assert.ok(!skeleton.includes("ref_images"), "设定骨架不得导出参考图路径");
  assert.ok(!shotKeys.includes("image_path"), "分镜模板不得导出产物路径");
});
