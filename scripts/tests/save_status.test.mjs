// G-07 字段级保存状态单测：真实执行 saveStatus / readonly 逻辑 + 接入点契约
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

const statusFile = path.join(outDir, "saveStatus_test.cjs");
execSync(
  `node node_modules/esbuild/bin/esbuild src/lib/saveStatus.ts --bundle --format=cjs --platform=node --external:react --outfile="${statusFile}"`,
  { cwd: root, stdio: "pipe" },
);
const roFile = path.join(outDir, "readonly_test.cjs");
execSync(
  `node node_modules/esbuild/bin/esbuild src/lib/readonly.ts --format=cjs --platform=node --outfile="${roFile}"`,
  { cwd: root, stdio: "pipe" },
);
const require = createRequire(import.meta.url);
const ss = require(statusFile);
const ro = require(roFile);

test("字段级保存状态：saving → saved，时间戳与订阅通知正确", () => {
  let notified = 0;
  const unsub = ss.subscribeSaveStatus(() => {
    notified += 1;
  });
  const key = `episode:save_ok:${Date.now()}`;
  ss.markSaving(key);
  assert.equal(ss.getSaveStatus(key).phase, "saving");
  ss.markSaved(key, 1700000000000);
  assert.equal(ss.getSaveStatus(key).phase, "saved");
  assert.equal(ss.getSaveStatus(key).at, 1700000000000);
  assert.ok(notified >= 2, "状态变化必须通知订阅方");
  unsub();
});

test("保存失败保留原因，且不同字段互不串扰", () => {
  const k1 = `field:err:${Date.now()}`;
  const k2 = `field:ok:${Date.now()}`;
  ss.markError(k1, "数据库只读");
  ss.markSaved(k2, 1700000000001);
  assert.equal(ss.getSaveStatus(k1).phase, "error");
  assert.equal(ss.getSaveStatus(k1).error, "数据库只读");
  assert.equal(ss.getSaveStatus(k2).phase, "saved");
  assert.equal(ss.getSaveStatus(null), undefined);
  assert.equal(ss.getSaveStatus(""), undefined);
});

test("只读模式开关与 assertWritable 拦截", () => {
  assert.equal(ro.setReadOnlyMode(false), false);
  assert.doesNotThrow(() => ro.assertWritable());
  assert.equal(ro.setReadOnlyMode(true, "另一窗口占用 project.db"), true);
  assert.throws(() => ro.assertWritable(), /另一窗口占用/);
  assert.equal(ro.readOnlyHint(), "另一窗口占用 project.db");
  assert.equal(ro.setReadOnlyMode(false), false);
  assert.equal(ro.isReadOnlyMode(), false);
  assert.match(ro.readOnlyHint(), /只读模式/);
});

test("写库统一入口接入了只读拦截与字段级状态", () => {
  const base = fs.readFileSync(path.join(root, "src/lib/api/clients/base.ts"), "utf8");
  assert.ok(base.includes("upsertTracked"), "应提供带状态跟踪的写库入口");
  assert.ok(base.includes("markSaving(key)") && base.includes("markSaved(key)") && base.includes("markError(key"), "三态齐全");
  assert.ok(base.includes("assertWritable()"), "写库必须前置只读检查");
});

test("保存状态位已接入主要编辑区", () => {
  const files = [
    "src/views/writing/script/useScriptGenerate.ts",
    "src/components/setting/useSettingPanel.ts",
    "src/views/casting/useCastingMiscActions.ts",
    "src/views/casting/useCastingSheetActions.ts",
    "src/views/storyboard/shotPromptEdit.ts",
  ];
  for (const f of files) {
    const src = fs.readFileSync(path.join(root, f), "utf8");
    assert.ok(src.includes("upsertTracked"), `${f} 应使用字段级跟踪写库`);
  }
  const ui = [
    "src/views/writing/script/sections/editor/ScriptToolbar.tsx",
    "src/components/setting/SettingToolbar.tsx",
    "src/components/setting/SettingPresets.tsx",
    "src/views/casting/sections/detail/BioCard.tsx",
    "src/views/casting/sections/detail/PromptCard.tsx",
    "src/components/storyboard/ShotEditModal.tsx",
  ];
  for (const f of ui) {
    const src = fs.readFileSync(path.join(root, f), "utf8");
    assert.ok(src.includes("SaveBadge"), `${f} 应展示字段级保存状态位`);
  }
  const banner = fs.readFileSync(path.join(root, "src/App.tsx"), "utf8");
  assert.ok(banner.includes("ReadOnlyBanner"), "只读实例需常驻横幅提示");
});
