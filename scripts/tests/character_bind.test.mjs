// 镜头 → 角色绑定规则单测：node --test scripts/tests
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
const outFile = path.join(outDir, "characterBinding_test.cjs");
execSync(`node node_modules/esbuild/bin/esbuild src/lib/characterBinding.ts --format=cjs --platform=node --outfile="${outFile}"`, {
  cwd: root,
  stdio: "pipe",
});
const require = createRequire(import.meta.url);
const {
  buildCharacterIndex,
  parseCharacterIds,
  stringifyCharacterIds,
  bindingText,
  bindCharacters,
  bindShotCharacterIds,
  planCharacterRebind,
} = require(outFile);

const chars = [
  { id: "c_lin", name: "林渡" },
  { id: "c_su", name: "苏晚" },
  { id: "c_chen", name: "陈小满" },
];

test("按名字长度降序建索引，空名 / 空 id 跳过", () => {
  const idx = buildCharacterIndex([...chars, { id: "", name: "空id" }, { id: "x", name: "  " }]);
  assert.deepEqual(idx.map((e) => e.name), ["陈小满", "林渡", "苏晚"]);
  assert.equal(idx[0].id, "c_chen");
});

test("同名角色只认第一个", () => {
  const idx = buildCharacterIndex([
    { id: "a", name: "林渡" },
    { id: "b", name: "林渡" },
  ]);
  assert.equal(idx.length, 1);
  assert.equal(idx[0].id, "a");
});

test("描述与台词都参与匹配，同一角色只记一次", () => {
  const idx = buildCharacterIndex(chars);
  const r = bindCharacters("林渡端着保温箱，苏晚跟在后面。林渡：快走。", idx);
  assert.deepEqual(r.ids, ["c_lin", "c_su"]);
  assert.deepEqual(r.names, ["林渡", "苏晚"]);
});

test("长名优先并遮蔽，短名不会重复吃同一段文字", () => {
  const idx = buildCharacterIndex([
    { id: "c_short", name: "小满" },
    { id: "c_long", name: "陈小满" },
  ]);
  const r = bindCharacters("陈小满把订单拍在桌上", idx);
  assert.deepEqual(r.ids, ["c_long"], "命中「陈小满」后「小满」不能再命中");
});

test("台词里有名字也算出场", () => {
  const shot = { description: "近景 手部动作", dialogue: "苏晚：这单我送" };
  assert.equal(bindingText(shot), "近景 手部动作 苏晚：这单我送");
  assert.equal(bindShotCharacterIds(shot, buildCharacterIndex(chars)), JSON.stringify(["c_su"]));
});

test("没有命中 / 空文本 / 空角色表 → 空数组（写库是 \"[]\"，不猜）", () => {
  const idx = buildCharacterIndex(chars);
  assert.deepEqual(bindCharacters("镜头里只有一只猫", idx).ids, []);
  assert.deepEqual(bindCharacters("   ", idx).ids, []);
  assert.deepEqual(bindCharacters("林渡", []).ids, []);
  assert.equal(bindShotCharacterIds({ description: "", dialogue: "" }, idx), "[]");
});

test("parseCharacterIds 容忍脏数据", () => {
  assert.deepEqual(parseCharacterIds('["a"," b "]'), ["a", "b"]);
  assert.deepEqual(parseCharacterIds(""), []);
  assert.deepEqual(parseCharacterIds(null), []);
  assert.deepEqual(parseCharacterIds("null"), []);
  assert.deepEqual(parseCharacterIds('{"a":1}'), []);
  assert.deepEqual(parseCharacterIds("oops"), []);
});

test("stringifyCharacterIds 去重去空", () => {
  assert.equal(stringifyCharacterIds(["a", "a", " ", "b"]), JSON.stringify(["a", "b"]));
  assert.equal(stringifyCharacterIds([]), "[]");
});

test("回填计划默认只补空绑定", () => {
  const shots = [
    { id: "s1", index_no: 1, description: "林渡站在门口", dialogue: "", character_ids: null },
    { id: "s2", index_no: 2, description: "苏晚递过订单", dialogue: "", character_ids: '["c_lin"]' },
    { id: "s3", index_no: 3, description: "空镜 街道", dialogue: "" },
  ];
  const plan = planCharacterRebind(shots, chars);
  assert.equal(plan.toWrite, 1, "只有第 1 镜需要写");
  assert.equal(plan.already, 1, "第 2 镜已有绑定，跳过");
  assert.deepEqual(plan.noMatch, [3], "第 3 镜一个角色都没匹配上");
  assert.equal(plan.noCharacters, false);

  const r1 = plan.rows.find((r) => r.shot_id === "s1");
  assert.equal(r1.reason, "write");
  assert.deepEqual(r1.ids, ["c_lin"]);
  assert.deepEqual(r1.current, []);
  assert.equal(plan.rows.find((r) => r.shot_id === "s2").write, false);
});

test("onlyUnbound=false 才允许覆盖已有绑定", () => {
  const shots = [{ id: "s1", index_no: 1, description: "林渡和苏晚", dialogue: "", character_ids: '["c_su"]' }];
  const keep = planCharacterRebind(shots, chars);
  assert.equal(keep.toWrite, 0);
  const over = planCharacterRebind(shots, chars, { onlyUnbound: false });
  assert.equal(over.toWrite, 1);
  assert.deepEqual(over.rows[0].ids, ["c_lin", "c_su"]);
});

test("角色表为空 → 整体不执行", () => {
  const plan = planCharacterRebind([{ id: "s1", index_no: 1, description: "林渡", dialogue: "" }], []);
  assert.equal(plan.noCharacters, true);
  assert.equal(plan.toWrite, 0);
  assert.equal(plan.rows[0].reason, "no-characters");
  assert.deepEqual(plan.noMatch, [], "没有角色时不算「没匹配上」");
});