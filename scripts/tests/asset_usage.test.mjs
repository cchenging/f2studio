// NF-05 角色/道具已用未用标记单测：前端纯函数 + 命令/页面接入契约静态扫描。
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
const out = path.join(root, "temp", "nf05_asset_usage.cjs");
execSync(`node "${esbuild}" src/lib/assetUsage.ts --bundle --format=cjs --platform=node --outfile="${out}"`, {
  cwd: root,
  stdio: "pipe",
});
const mod = createRequire(import.meta.url)(out);
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

const item = (over = {}) => ({
  asset_id: "c1",
  name: "林渡",
  used: true,
  episodes: 2,
  shots: 3,
  shot_ids: ["s1", "s2", "s3"],
  episode_ids: ["e1", "e2"],
  ...over,
});

test("引用计数文案：已用显示「N 镜 · M 集」，未用显示「未用」", () => {
  assert.equal(mod.usageSummary(item()), "3 镜 · 2 集");
  assert.equal(mod.usageSummary(item({ used: false, shots: 0, episodes: 0 })), "未用");
  assert.equal(mod.usageSummary(item({ used: true, shots: 0 })), "未用");
});

test("分组计数按 used_count / unused_count 取，缺省时回退数组长度", () => {
  const g = {
    kind: "character",
    items: [item(), item({ asset_id: "c2", used: false, shots: 0, episodes: 0 })],
    used: [item()],
    unused: [item({ asset_id: "c2", used: false, shots: 0 })],
    total: 2,
    used_count: 1,
    unused_count: 1,
  };
  assert.deepEqual(mod.usageCounts(g), { used: 1, unused: 1, total: 2 });
  // 后端只给数组、没给计数字段时也要能算
  const bare = { kind: "prop", items: [], used: [item()], unused: [] };
  assert.deepEqual(mod.usageCounts(bare), { used: 1, unused: 0, total: 1 });
  assert.deepEqual(mod.usageCounts(null), { used: 0, unused: 0, total: 0 });
});

test("splitByUsage：已用按镜数降序，未用按名称升序", () => {
  const items = [
    item({ asset_id: "a", name: "乙", shots: 1, used: true }),
    item({ asset_id: "b", name: "甲", shots: 5, used: true }),
    item({ asset_id: "c", name: "未用B", shots: 0, used: false }),
    item({ asset_id: "d", name: "未用A", shots: 0, used: false }),
  ];
  const { used, unused } = mod.splitByUsage(items);
  assert.deepEqual(used.map((x) => x.asset_id), ["b", "a"]);
  assert.deepEqual(unused.map((x) => x.asset_id), ["d", "c"]);
});

test("总览摘要与未用合计", () => {
  const o = {
    ok: true,
    project_id: "p1",
    characters: { kind: "character", items: [], used: [item()], unusedCount: 1, used_count: 1, unused_count: 1, total: 2 },
    props: { kind: "prop", items: [], used: [], unused: [item()], used_count: 0, unused_count: 1, total: 1 },
  };
  assert.equal(mod.overviewSummary(o), "角色 1 已用 / 1 未用；道具 0 已用 / 1 未用");
  assert.equal(mod.unusedTotal(o), 2);
  assert.equal(mod.overviewSummary(null), "");
  assert.equal(mod.unusedTotal(null), 0);
});

test("Rust 命令与资产库页接入契约", () => {
  const backend = read("src-tauri/src/asset_usage.rs");
  assert.ok(backend.includes("asset_usage_list") && backend.includes("asset_usage_overview"));
  assert.ok(backend.includes("character_ids") && backend.includes("prop_ids"));
  assert.ok(backend.includes("usage_of") && backend.includes("split_usage") && backend.includes("usage_from_db"));
  const main = read("src-tauri/src/main.rs");
  assert.ok(main.includes("mod asset_usage;") && main.includes("asset_usage::asset_usage_overview"));
  const client = read("src/lib/api/clients/project.ts");
  assert.ok(client.includes("assetUsageList") && client.includes("asset_usage_list"));
  const card = read("src/views/assets/sections/AssetUsageCard.tsx");
  assert.ok(card.includes("引用台账") && card.includes("未被引用") && card.includes("assetUsageOverview"));
  const view = read("src/views/AssetsView.tsx");
  assert.ok(view.includes("AssetUsageCard"));
});
