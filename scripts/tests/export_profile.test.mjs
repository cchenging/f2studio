// 成片导出规格单测：node --test scripts/tests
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
const outFile = path.join(outDir, "exportProfile_test.cjs");
execSync(`node node_modules/esbuild/bin/esbuild src/lib/exportProfile.ts --format=cjs --platform=node --outfile="${outFile}"`, {
  cwd: root,
  stdio: "pipe",
});
const require = createRequire(import.meta.url);
const { DEFAULT_PROFILE, EXPORT_SPECS, isExportProfile, profileTag, specOf } = require(outFile);

test("默认档必须与升级前行为一致：1080x1920", () => {
  const s = specOf(DEFAULT_PROFILE);
  assert.equal(s.width, 1080);
  assert.equal(s.height, 1920);
  assert.equal(s.fps, 30);
});

test("720P 预览档必须是竖屏 720x1280", () => {
  const s = specOf("preview720");
  assert.equal(s.width, 720);
  assert.equal(s.height, 1280);
});

test("非法档位回落默认档，不抛错（脏参数不能把合成搞崩）", () => {
  assert.equal(specOf("4k").key, DEFAULT_PROFILE);
  assert.equal(specOf(undefined).key, DEFAULT_PROFILE);
  assert.equal(specOf("").key, DEFAULT_PROFILE);
});

test("档位判定只认白名单两项", () => {
  assert.equal(isExportProfile("preview720"), true);
  assert.equal(isExportProfile("final1080"), true);
  assert.equal(isExportProfile("720p"), false);
  assert.equal(isExportProfile(undefined), false);
});

test("文件名标记与档位对应", () => {
  assert.equal(profileTag("preview720"), "720p");
  assert.equal(profileTag("final1080"), "1080p");
  assert.equal(profileTag("bogus"), "1080p", "非法值按默认档标记");
});

test("规格表自身完整：两档、宽高比为竖屏 9:16", () => {
  assert.equal(EXPORT_SPECS.length, 2);
  for (const s of EXPORT_SPECS) {
    assert.ok(s.label && s.note, `${s.key} 必须有文案`);
    assert.equal(Math.abs(s.width / s.height - 9 / 16) < 0.01, true, `${s.key} 应为 9:16`);
  }
});
