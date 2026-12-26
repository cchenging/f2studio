// 危险确认「先勾选再确认」守卫单测（回收站永久删除等）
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
const outFile = path.join(outDir, "confirmGuard_test.cjs");
execSync(`node node_modules/esbuild/bin/esbuild src/lib/confirmGuard.ts --format=cjs --platform=node --outfile="${outFile}"`, {
  cwd: root,
  stdio: "pipe",
});
const require = createRequire(import.meta.url);
const { canConfirm, initialChecked, needsCheck } = require(outFile);

test("普通确认不要求勾选，主按钮始终可用", () => {
  assert.equal(needsCheck({}), false);
  assert.equal(needsCheck(undefined), false);
  assert.equal(canConfirm({}, false), true);
  assert.equal(canConfirm({ danger: true }, false), true);
});

test("requireCheck 为空白时不锁按钮，避免空文案把对话框卡死", () => {
  assert.equal(needsCheck({ requireCheck: "" }), false);
  assert.equal(needsCheck({ requireCheck: "   " }), false);
  assert.equal(canConfirm({ requireCheck: "  " }, false), true);
});

test("要求勾选时必须勾选后才可确认", () => {
  const opts = { requireCheck: "我已确认不可恢复" };
  assert.equal(needsCheck(opts), true);
  assert.equal(canConfirm(opts, false), false);
  assert.equal(canConfirm(opts, true), true);
});

test("每次弹窗初始勾选态必须为 false，不能继承上一次", () => {
  assert.equal(initialChecked(), false);
  assert.equal(canConfirm({ requireCheck: "确认" }, initialChecked()), false);
});

test("ProjectTrash 永久删除确实传入了勾选要求", () => {
  const src = fs.readFileSync(path.join(root, "src/views/home/ProjectTrash.tsx"), "utf8");
  assert.ok(src.includes("requireCheck:"), "永久删除必须带 requireCheck");
});
