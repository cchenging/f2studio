// 角色技能分配单测（设置页 spec §4/§5）：node --test scripts/tests/*.test.mjs
//
// 与 parse_plan.test.mjs 同一套做法：esbuild（node 直接调 JS 入口，不用 npx）把 src/lib/crew/skillPrefs.ts 转 cjs 再 require，
// 零新增依赖、不改生产代码。localStorage 在 node 里不存在，测试自己塞一个内存实现，
// 模块里的 store() 是懒取的，所以只要在 require 之前挂上就行。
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
const outFile = path.join(outDir, "skill_prefs_test.cjs");
// 需要 --bundle：skillPrefs.ts 依赖 ./roles（推荐值唯一来源），不打包会 require 到不存在的 .js
execSync(`node node_modules/esbuild/bin/esbuild src/lib/crew/skillPrefs.ts --bundle --format=cjs --platform=node --outfile="${outFile}"`, {
  cwd: root,
  stdio: "pipe",
});

// 内存版 localStorage（键 → 字符串），与浏览器同名 API 一致
const mem = new Map();
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => void mem.set(k, String(v)),
  removeItem: (k) => void mem.delete(k),
  clear: () => mem.clear(),
};

const require = createRequire(import.meta.url);
const prefs = require(outFile);
const { SKILL_PREF_KEY } = prefs;

beforeEach(() => {
  mem.clear();
});

const seed = (obj) => mem.set(SKILL_PREF_KEY, typeof obj === "string" ? obj : JSON.stringify(obj));

test("effectiveSkills = 推荐 ∩ 覆盖值，保持推荐顺序", () => {
  // writer 推荐：topic / setting / plan / outline / script
  seed({ writer: ["script", "setting", "video"] });
  // video 不在推荐里 → 被交集过滤；顺序跟推荐走
  assert.deepEqual(prefs.effectiveSkills("writer"), ["setting", "script"]);

  mem.clear();
  assert.deepEqual(prefs.effectiveSkills("writer"), ["topic", "setting", "plan", "outline", "script"]);
  // 全部禁用 → 空集（只留 00-common）
  seed({ writer: [] });
  assert.deepEqual(prefs.effectiveSkills("writer"), []);
});

test("isDeviated 报告少几个包 / 多几个包", () => {
  mem.clear();
  assert.deepEqual(prefs.isDeviated("writer"), { deviated: false, missing: 0, extra: 0 });

  seed({ writer: ["setting", "script", "video"] });
  const d = prefs.isDeviated("writer");
  assert.equal(d.deviated, true);
  assert.equal(d.missing, 3, "topic / plan / outline 被禁用");
  assert.equal(d.extra, 1, "video 不在推荐里，算多出来的一个");

  // 未登记角色：不算偏离、也没有生效集合
  assert.deepEqual(prefs.effectiveSkills("nobody"), []);
  assert.equal(prefs.isDeviated("nobody").deviated, false);
});

test("坏数据一律回落推荐并给出 warn", () => {
  // 非 JSON
  seed("{不是 json");
  let r = prefs.loadOverrides();
  assert.deepEqual(r.overrides, {});
  assert.match(r.warn, /损坏/);
  assert.deepEqual(prefs.effectiveSkills("writer").length, 5);

  // JSON 但不是对象（数组）
  seed('["script"]');
  r = prefs.loadOverrides();
  assert.deepEqual(r.overrides, {});
  assert.match(r.warn, /格式不对/);

  // 值不是数组
  seed({ writer: "script" });
  r = prefs.loadOverrides();
  assert.deepEqual(r.overrides, {});
  assert.match(r.warn, /不是数组/);

  // 含未知 stage：丢弃未知项但保留合法项
  seed({ writer: ["script", "no_such_stage", "image"] });
  r = prefs.loadOverrides();
  assert.deepEqual(r.overrides.writer, ["script", "image"]);
  assert.match(r.warn, /未知技能包/);
  assert.match(r.warn, /no_such_stage/);

  // 未登记角色：静默忽略，不报错
  mem.clear();
  seed({ nobody: ["script"] });
  r = prefs.loadOverrides();
  assert.deepEqual(r.overrides, {});
  assert.equal(r.warn, "");
});

test("disabledStages 取所有角色禁用项并集，按固定顺序去重", () => {
  // producer 禁 plan，writer 也禁 plan；writer 再禁 setting；av 禁 image
  seed({
    producer: ["crew_intent"],
    writer: ["script", "outline", "topic"],
    av: ["video"],
  });
  const off = prefs.disabledStages();
  assert.deepEqual(off, ["setting", "plan", "image"]);
  assert.equal(new Set(off).size, off.length, "不许有重复项");

  mem.clear();
  assert.deepEqual(prefs.disabledStages(), [], "没覆盖值就没有禁用项");
});

test("saveOverrides 与推荐一致时不留 key，resetOverrides 只清指定角色", () => {
  const rec = prefs.recommendedSkills("writer");
  const r = prefs.saveOverrides({ writer: rec });
  assert.equal(r.ok, true);
  assert.equal(mem.has(SKILL_PREF_KEY), false, "与推荐一致应直接删键");

  prefs.saveOverrides({ writer: ["script"], av: ["video"] });
  assert.deepEqual(prefs.loadOverrides().overrides, { writer: ["script"], av: ["video"] });

  assert.equal(prefs.resetOverrides("writer").ok, true);
  assert.deepEqual(prefs.loadOverrides().overrides, { av: ["video"] });

  assert.equal(prefs.resetOverrides().ok, true);
  assert.equal(mem.has(SKILL_PREF_KEY), false, "整组还原应删键");
  // 未登记角色：报错而不是静默成功
  assert.equal(prefs.resetOverrides("nobody").ok, false);
});