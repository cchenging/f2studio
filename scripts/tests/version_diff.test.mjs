/**
 * NF-11 版本对比视图 · 前端单测（纯函数 + 接入契约扫描）。
 * 跑法：node --test scripts/tests/version_diff.test.mjs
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
const out = path.join(root, "temp", "nf11_version_diff.cjs");
execSync(`node "${esbuild}" src/lib/versionDiff.ts --bundle --format=cjs --platform=node --outfile="${out}"`, {
  cwd: root,
  stdio: "pipe",
});
const mod = createRequire(import.meta.url)(out);
const {
  diffSummary,
  shotSummary,
  changedShotIndexes,
  countStatus,
  pairLabel,
  hasChanges,
  statusColor,
  SHOT_STATUS_LABEL,
} = mod;

const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

test("diffSummary 汇总 added/removed/changed，零改动显示无改动", () => {
  assert.equal(diffSummary({ added: 3, removed: 1, same: 10 }), "+3 · −1");
  assert.equal(diffSummary({ added: 0, removed: 2, same: 0 }), "−2");
  assert.equal(diffSummary({ added: 0, removed: 0, same: 5 }), "无改动");
  assert.equal(diffSummary(null), "无改动");
  assert.equal(diffSummary(undefined), "无改动");
});

test("shotSummary 输出镜头级新增/删除/改动/未变", () => {
  assert.equal(shotSummary({ added: 1, removed: 1, changed: 2, same: 5 }), "新增 1 · 删除 1 · 改动 2 · 未变 5");
  assert.equal(shotSummary({}), "（无镜头）");
});

test("changedShotIndexes 只取非 same 镜头的镜号，升序去重", () => {
  const shots = [
    { status: "same", a: { index: 1, text: "x" }, b: { index: 1, text: "x" } },
    { status: "changed", a: { index: 2, text: "a" }, b: { index: 2, text: "b" } },
    { status: "removed", a: { index: 3, text: "c" }, b: null },
    { status: "added", a: null, b: { index: 4, text: "d" } },
  ];
  assert.deepEqual(changedShotIndexes({ shots }), [2, 3, 4]);
  assert.deepEqual(changedShotIndexes({ shots: [] }), []);
  assert.deepEqual(changedShotIndexes(null), []);
});

test("countStatus 与 hasChanges 口径", () => {
  const shots = [
    { status: "same", a: { index: 1, text: "x" }, b: { index: 1, text: "x" } },
    { status: "added", a: null, b: { index: 2, text: "y" } },
    { status: "added", a: null, b: { index: 3, text: "z" } },
  ];
  assert.equal(countStatus("same", shots), 1);
  assert.equal(countStatus("added", shots), 2);
  assert.equal(hasChanges({ added: 2, removed: 0, same: 1 }), true);
  assert.equal(hasChanges({ added: 0, removed: 0, same: 1 }), false);
  assert.equal(hasChanges(null), false);
});

test("pairLabel 与状态文案：空值有兜底，状态标签完备", () => {
  assert.equal(pairLabel({ title: "v1" }, { title: "v2" }), "v1 → v2");
  assert.equal(pairLabel({ id: "a1" }, null), "a1 → 版本 B");
  assert.equal(pairLabel(null, null), "版本 A → 版本 B");
  for (const k of ["same", "changed", "removed", "added"]) {
    assert.ok(SHOT_STATUS_LABEL[k], `缺状态文案 ${k}`);
  }
  // 新增/删除用信号色，和别的状态区分得开
  assert.notEqual(statusColor("added"), statusColor("removed"));
  assert.equal(statusColor("added"), "var(--color-signal-ok)");
  assert.equal(statusColor("removed"), "var(--color-signal-err)");
});

test("后端命令与前端客户端接入契约齐全", () => {
  const rs = read("src-tauri/src/version_diff.rs");
  for (const c of ["version_diff_script", "version_diff_shots", "version_diff_candidates"]) {
    assert.ok(rs.includes(`pub fn ${c}`), `Rust 缺命令 ${c}`);
  }
  assert.ok(rs.includes("f2studio.version_diff"), "缺 FORMAT 口径");
  for (const fn of ["fn diff_lines", "fn diff_shots", "fn diff_versions", "fn diff_shots_versions"]) {
    assert.ok(rs.includes(fn), `Rust 缺核心函数 ${fn}`);
  }
  const client = read("src/lib/api/clients/script.ts");
  for (const k of ["versionDiffScript", "versionDiffShots", "versionDiffCandidates"]) {
    assert.ok(client.includes(k), `前端客户端缺 ${k}`);
  }
  for (const cmd of ["version_diff_script", "version_diff_shots", "version_diff_candidates"]) {
    assert.ok(client.includes(`"${cmd}"`), `客户端未接命令 ${cmd}`);
  }
  const main = read("src-tauri/src/main.rs");
  assert.ok(main.includes("mod version_diff;"), "main.rs 未注册模块");
  for (const cmd of ["version_diff::version_diff_script", "version_diff::version_diff_shots", "version_diff::version_diff_candidates"]) {
    assert.ok(main.includes(cmd), `main.rs 未注册命令 ${cmd}`);
  }
});

test("历史版本抽屉已接入版本对比入口，对比弹窗不写库", () => {
  const hist = read("src/views/writing/script/sections/ScriptHistoryModal.tsx");
  assert.ok(hist.includes("VersionDiffModal"), "抽屉未挂版本对比弹窗");
  assert.ok(hist.includes("版本对比"), "抽屉缺「版本对比」入口按钮");
  assert.ok(hist.includes("episodeId"), "抽屉缺 episodeId 透传");
  const sec = read("src/views/writing/sections/ScriptSection.tsx");
  assert.ok(sec.includes("episodeId="), "ScriptSection 未给抽屉传 episodeId");
  const modal = read("src/views/writing/script/sections/VersionDiffModal.tsx");
  assert.ok(modal.includes("versionDiffScript") && modal.includes("versionDiffShots"), "弹窗未接两个对比命令");
  // 只读比对：弹窗里不应该出现任何落库写入调用
  assert.ok(!modal.includes("scriptVersionSave") && !modal.includes("shotUpdate"), "对比弹窗不应写库");
});
