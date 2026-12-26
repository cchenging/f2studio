// 项目词典（L3）纯函数单测：容错解析 / 稳定序列化 / 计数 / 预览。
// 禁止 npx（PowerShell 执行策略挡 .ps1 shim），统一用 node 直接跑 esbuild 的 JS 入口。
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
const outFile = path.join(outDir, "glossary_test.cjs");
execSync(`node node_modules/esbuild/bin/esbuild src/lib/glossary.ts --bundle --format=cjs --platform=node --outfile="${outFile}"`, {
  cwd: root,
  stdio: "pipe",
});
const require = createRequire(import.meta.url);
const { parseGlossary, toGlossaryText, countGlossary, describeRewrite, isGlossaryTextValid } = require(outFile);

test("parseGlossary：空 / null / undefined / 坏 JSON 一律回落为空词典，不抛错", () => {
  const empty = { style_terms: [], appearance_terms: [], rewrite_rules: [], banned_terms: [] };
  assert.deepEqual(parseGlossary(""), empty);
  assert.deepEqual(parseGlossary(null), empty);
  assert.deepEqual(parseGlossary(undefined), empty);
  assert.deepEqual(parseGlossary("   "), empty);
  assert.deepEqual(parseGlossary("{ not json"), empty);
  assert.deepEqual(parseGlossary("123"), empty);
  assert.deepEqual(parseGlossary("null"), empty);
});

test("parseGlossary：缺省字段补齐为空数组", () => {
  const r = parseGlossary('{"style_terms":["厚涂"]}');
  assert.deepEqual(r.style_terms, ["厚涂"]);
  assert.deepEqual(r.appearance_terms, []);
  assert.deepEqual(r.rewrite_rules, []);
  assert.deepEqual(r.banned_terms, []);
});

test("parseGlossary：去空、去首尾空白、去重（保留首次出现顺序）", () => {
  const r = parseGlossary(
    JSON.stringify({
      style_terms: [" 厚涂 ", "厚涂", "", "   ", 42, null, "赛璐璐"],
      appearance_terms: ["短发", "短发", " 短发 "],
      banned_terms: ["精致", "精致", " 高级感 "],
    }),
  );
  assert.deepEqual(r.style_terms, ["厚涂", "赛璐璐"]);
  assert.deepEqual(r.appearance_terms, ["短发"]);
  assert.deepEqual(r.banned_terms, ["精致", "高级感"]);
});

test("parseGlossary：rewrite_rules 过滤缺 intent / render 的项，note 可选", () => {
  const r = parseGlossary(
    JSON.stringify({
      rewrite_rules: [
        { intent: "性感", render: "修身剪裁，腰线流畅", note: " 谨慎 " },
        { intent: "", render: "有渲染" },
        { intent: "有意图", render: "  " },
        { intent: "清纯", render: "素色穿搭" },
        { intent: 1, render: "x" },
        null,
        "bad",
      ],
    }),
  );
  assert.deepEqual(r.rewrite_rules, [
    { intent: "性感", render: "修身剪裁，腰线流畅", note: "谨慎" },
    { intent: "清纯", render: "素色穿搭" },
  ]);
});

test("toGlossaryText：字段顺序固定，parse ∘ to 往返稳定", () => {
  const entry = {
    banned_terms: ["精致"],
    rewrite_rules: [{ intent: "性感", render: "修身剪裁" }],
    appearance_terms: ["短发"],
    style_terms: ["厚涂"],
  };
  const a = toGlossaryText(entry);
  assert.ok(a.indexOf('"style_terms"') < a.indexOf('"appearance_terms"'));
  assert.ok(a.indexOf('"appearance_terms"') < a.indexOf('"rewrite_rules"'));
  assert.ok(a.indexOf('"rewrite_rules"') < a.indexOf('"banned_terms"'));
  assert.equal(a, toGlossaryText(parseGlossary(a)));
  assert.deepEqual(parseGlossary(a), parseGlossary(toGlossaryText(parseGlossary(a))));
});

test("countGlossary：术语条数为三个词表之和，不含改写规则", () => {
  const entry = {
    style_terms: ["厚涂", "赛璐璐"],
    appearance_terms: ["短发"],
    rewrite_rules: [{ intent: "性感", render: "修身剪裁" }],
    banned_terms: ["精致"],
  };
  assert.equal(countGlossary(entry), 4);
  assert.equal(countGlossary(parseGlossary("{}")), 0);
});

test("describeRewrite：生成「意图 → 渲染」预览，过长渲染截断", () => {
  assert.equal(describeRewrite({ intent: "性感", render: "修身剪裁，腰线流畅" }), "性感 → 修身剪裁，腰线流畅");
  assert.equal(describeRewrite({ intent: "性感", render: "很长很长很长很长很长很长很长很长" }, 5), "性感 → 很长很长很…");
});

test("isGlossaryTextValid：坏 JSON / 标量判无效，空文本按空词典通过", () => {
  assert.equal(isGlossaryTextValid(""), true);
  assert.equal(isGlossaryTextValid("{}"), true);
  assert.equal(isGlossaryTextValid("[]"), true);
  assert.equal(isGlossaryTextValid("{bad"), false);
  assert.equal(isGlossaryTextValid("123"), false);
  assert.equal(isGlossaryTextValid(null), true);
});
