// G-03 项目词典入口增量测试：后端命令注册 + mock 读写闭环 + 前端接线
import { test } from "node:test";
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
const outFile = path.join(outDir, "glossaryEntry_test.cjs");
execSync(
  `node node_modules/esbuild/bin/esbuild src/lib/mock/invokeHandlers/db.ts --bundle --format=cjs --platform=node --outfile="${outFile}"`,
  { cwd: root, stdio: "pipe" },
);

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: () => null,
  get length() {
    return store.size;
  },
};
const require = createRequire(import.meta.url);
const { hitDb } = require(outFile);
const KEY = "f2studio.mockdb.v1";
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");

test("Rust 侧注册 glossary_get / glossary_set，且只写 project.glossary", () => {
  const main = read("src-tauri/src/main.rs");
  assert.ok(main.includes("storage::glossary_get"));
  assert.ok(main.includes("storage::glossary_set"));
  const storage = read("src-tauri/src/storage.rs");
  assert.ok(storage.includes('"glossary": serialized'), "写库必须落 project.glossary 列");
});

test("前端 API 客户端暴露 glossaryGet / glossarySet", () => {
  const src = read("src/lib/api/clients/project.ts");
  assert.ok(src.includes('invoke<Record<string, unknown>>("glossary_get"'));
  assert.ok(src.includes('invoke<Record<string, unknown>>("glossary_set"'));
});

test("设置页新增「项目词典」分组并挂载编辑面板", () => {
  const shell = read("src/views/settings/SettingsShell.tsx");
  assert.ok(shell.includes('key: "glossary"'));
  assert.ok(shell.includes('<GlossaryPanel />'));
  const panel = read("src/views/settings/panels/GlossaryPanel.tsx");
  assert.ok(panel.includes("api.glossaryGet"));
  assert.ok(panel.includes("api.glossarySet"));
  assert.ok(panel.includes("applyGlossary"));
});

test("mock 读写闭环：空词典 → 写入结构化词典 → 读回一致", async () => {
  store.set(KEY, JSON.stringify({ project: [{ id: "p1", title: "测试项目" }] }));
  assert.deepEqual(await hitDb("glossary_get", { project_id: "p1" }), {});
  const entry = {
    style_terms: ["国漫厚涂"],
    appearance_terms: ["黑色直发"],
    rewrite_rules: [{ intent: "性感", render: "修身剪裁" }],
    banned_terms: ["精致"],
  };
  const saved = await hitDb("glossary_set", { project_id: "p1", glossary: entry });
  assert.deepEqual(saved, entry);
  assert.deepEqual(await hitDb("glossary_get", { project_id: "p1" }), entry);
});

test("mock 容错：坏 JSON / 非对象 / 不存在项目都不吞掉或误写", async () => {
  store.set(KEY, JSON.stringify({ project: [{ id: "p1", glossary: "{not json" }] }));
  assert.deepEqual(await hitDb("glossary_get", { project_id: "p1" }), {});
  assert.deepEqual(await hitDb("glossary_get", { project_id: "missing" }), {});
  await assert.rejects(() => hitDb("glossary_set", { project_id: "p1", glossary: [] }), /JSON 对象/);
  await assert.rejects(() => hitDb("glossary_set", { project_id: "missing", glossary: {} }), /项目不存在/);
});
