// parsePlan 容错层单测：node --test scripts/tests
// 说明：项目没有前端测试框架，这里用 node 内置 test runner，
// 先把 src/lib/plan.ts 用 esbuild 转成 cjs 再 require，零新增依赖。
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
const outFile = path.join(outDir, "plan_test.cjs");
execSync(`node node_modules/esbuild/bin/esbuild src/lib/plan.ts --format=cjs --platform=node --outfile="${outFile}"`, {
  cwd: root,
  stdio: "pipe",
});
const require = createRequire(import.meta.url);
const { parsePlanDetailed, validatePlanRows } = require(outFile);

test("半角竖线：标准格式全部识别", () => {
  const text = [
    "第1集|保温箱渡劫|主角被误认邪修|山门崩塌露出界门",
    "第2集|误认邪修|执法者追上门|保温箱里掉出灵果",
  ].join("\n");
  const r = parsePlanDetailed(text);
  assert.equal(r.rows.length, 2);
  assert.equal(r.usedFormat, "pipe");
  assert.deepEqual(r.rows.map((x) => x.index), [1, 2]);
  assert.equal(r.rows[0].title, "保温箱渡劫");
  assert.equal(r.rows[1].hook, "保温箱里掉出灵果");
});

test("全角竖线：中文输入法竖线同样识别", () => {
  const text = "第1集｜保温箱渡劫｜主角被误认邪修｜山门崩塌露出界门";
  const r = parsePlanDetailed(text);
  assert.equal(r.rows.length, 1);
  assert.equal(r.usedFormat, "fullwidth_pipe");
  assert.equal(r.rows[0].title, "保温箱渡劫");
  assert.equal(r.rows[0].plot, "主角被误认邪修");
});

test("markdown 表格：含表头与分隔行，首列带竖线也要认出来", () => {
  const text = [
    "| 集数 | 标题 | 剧情 | 钩子 |",
    "| --- | --- | --- | --- |",
    "| 第1集 | 保温箱渡劫 | 主角被误认邪修 | 山门崩塌露出界门 |",
    "| 第2集 | 误认邪修 | 执法者追上门 | 保温箱里掉出灵果 |",
  ].join("\n");
  const r = parsePlanDetailed(text);
  assert.equal(r.rows.length, 2);
  assert.equal(r.usedFormat, "markdown_table");
  assert.equal(r.rows[0].index, 1);
  assert.equal(r.rows[0].title, "保温箱渡劫");
  const reasons = r.skipped.map((s) => s.reason);
  assert.ok(reasons.includes("表头"));
  assert.ok(reasons.includes("分隔行"));
});

test("冒号式：破折号三段与「标题：剧情」两段都要能吃", () => {
  const text = [
    "第1集：保温箱渡劫——主角被误认邪修——山门崩塌露出界门",
    "第2集 误认邪修：执法者追上门，保温箱里掉出灵果",
  ].join("\n");
  const r = parsePlanDetailed(text);
  assert.equal(r.rows.length, 2);
  assert.equal(r.usedFormat, "colon");
  assert.equal(r.rows[0].title, "保温箱渡劫");
  assert.equal(r.rows[0].plot, "主角被误认邪修");
  assert.equal(r.rows[0].hook, "山门崩塌露出界门");
  assert.equal(r.rows[1].title, "误认邪修");
  assert.equal(r.rows[1].plot, "执法者追上门，保温箱里掉出灵果");
});

test("混合格式：竖线与冒号混排时标记为 mixed", () => {
  const text = [
    "第1集|保温箱渡劫|主角被误认邪修|山门崩塌露出界门",
    "第2集：误认邪修：执法者追上门",
  ].join("\n");
  const r = parsePlanDetailed(text);
  assert.equal(r.rows.length, 2);
  assert.equal(r.usedFormat, "mixed");
  assert.deepEqual(r.rows.map((x) => x.index), [1, 2]);
});

test("完全无法解析：不返回静默空，要带原始行数与跳过原因", () => {
  const text = ["这是模型的一段说明文字。", "它没有给出任何分集。", "谢谢。"].join("\n");
  const r = parsePlanDetailed(text);
  assert.equal(r.rows.length, 0);
  assert.equal(r.usedFormat, "none");
  assert.equal(r.rawLineCount, 3);
  assert.equal(r.skipped.length, 3);
  assert.ok(r.skipped.every((s) => s.reason.length > 0));
});

test("建集校验：重复集号、重复标题、占位标题都要报出来", () => {
  const rows = [
    { index: 1, title: "保温箱渡劫", plot: "", hook: "", raw: "" },
    { index: 1, title: "误认邪修", plot: "", hook: "", raw: "" },
    { index: 2, title: "误认邪修", plot: "", hook: "", raw: "" },
    { index: 3, title: "标题≤10字", plot: "", hook: "", raw: "" },
    { index: 4, title: "第4集", plot: "", hook: "", raw: "" },
  ];
  const issues = validatePlanRows(rows, [{ index_no: 9, title: "界门开启" }]);
  const kinds = issues.map((i) => i.kind);
  assert.ok(kinds.includes("dup_index"), "应报重复集号");
  assert.ok(kinds.includes("dup_title"), "应报重复标题");
  assert.equal(kinds.filter((k) => k === "placeholder").length, 2, "占位标题应报 2 条");
});

test("建集校验：与已有集同号属更新，不算冲突", () => {
  const rows = [{ index: 1, title: "保温箱渡劫", plot: "", hook: "", raw: "" }];
  const issues = validatePlanRows(rows, [{ index_no: 1, title: "老标题" }]);
  assert.equal(issues.length, 0);
});