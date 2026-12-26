// G-31 跨项目资产沉淀单测：前端纯函数 + 本地 JSON 命令接入契约静态扫描。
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
const out = path.join(root, "temp", "g31_cross_assets.cjs");
execSync(`node "${esbuild}" src/lib/crossAssets.ts --bundle --format=cjs --platform=node --outfile="${out}"`, {
  cwd: root,
  stdio: "pipe",
});
const mod = createRequire(import.meta.url)(out);
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

test("四类分类标签与计数", () => {
  assert.equal(mod.CROSS_ASSET_KINDS.length, 4);
  assert.equal(mod.kindLabel("palette_preset"), "配色预设");
  assert.equal(mod.kindLabel("unknown"), "unknown");
  const items = [
    { kind: "prompt_template" },
    { kind: "shot_pattern" },
    { kind: "shot_pattern" },
    { kind: "invalid" },
  ];
  const c = mod.assetCounts(items);
  assert.equal(c.prompt_template, 1);
  assert.equal(c.shot_pattern, 2);
  assert.equal(c.font_preset, 0);
  assert.ok(mod.crossAssetSummary(c).includes("共 3 项"));
});

test("按类型与关键字筛选（计数全量、命中子集）", () => {
  const items = [
    { name: "出图七段", body: "主体 / 光位", source_project: "F2Studio", tags: ["出图"], kind: "prompt_template" },
    { name: "赛博朋克", body: "{\"from\":\"#0b1026\"}", source_project: "F2Studio", tags: ["霓虹"], kind: "palette_preset" },
    { name: "深色工具", body: "#0e1114", source_project: "UniDownloader", tags: [], kind: "palette_preset" },
  ];
  assert.equal(mod.filterCrossAssets(items, "palette_preset", "unidownloader").length, 1);
  assert.equal(mod.filterCrossAssets(items, "all", "#0b1026").length, 1);
  assert.equal(mod.filterCrossAssets(items, "all", "").length, 3);
  assert.equal(mod.filterCrossAssets(items, "font_preset", "").length, 0);
});

test("表单校验：类型白名单、必填、长度截断、来源防穿越、标签去重", () => {
  assert.equal(mod.validateCrossAsset({ kind: "video", name: "x", body: "y" }).ok, false);
  assert.equal(mod.validateCrossAsset({ kind: "prompt_template", name: " ", body: "y" }).ok, false);
  const long = "字".repeat(mod.MAX_BODY_CHARS + 30);
  const r = mod.validateCrossAsset({
    id: "my-id",
    kind: "prompt_template",
    name: "  自定义模板  ",
    body: long,
    source_project: "../evil",
    source_file: "a/b.rs",
    tags: ["出图", "出图", "分镜"],
  });
  assert.equal(r.ok, true);
  assert.equal(r.item.name, "自定义模板");
  assert.equal(Array.from(r.item.body).length, mod.MAX_BODY_CHARS);
  assert.equal(r.item.source_project, "个人沉淀");
  assert.deepEqual(r.item.tags, ["出图", "分镜"]);
});

test("正文摘要压缩空白与截断", () => {
  assert.equal(mod.crossAssetExcerpt("  a\n\t  b  ", 60), "a b");
  assert.equal(mod.crossAssetExcerpt("abcdef", 3), "abc…");
});

test("Rust 命令与面板接入契约", () => {
  const backend = read("src-tauri/src/cross_assets.rs");
  assert.ok(backend.includes("cross_asset_list") && backend.includes("cross_asset_upsert") && backend.includes("cross_asset_delete"));
  assert.ok(backend.includes("cross_project_assets.json") && backend.includes("seed_manifest"));
  assert.ok(backend.includes("UniDownloader") && backend.includes("_refs/aid-studio-src"));
  const main = read("src-tauri/src/main.rs");
  assert.ok(main.includes("mod cross_assets;") && main.includes("cross_assets::cross_asset_upsert"));
  const client = read("src/lib/api/clients/project.ts");
  assert.ok(client.includes("crossAssetList") && client.includes("cross_asset_upsert"));
  const panel = read("src/views/settings/panels/CrossAssetPanel.tsx");
  assert.ok(panel.includes("跨项目资产沉淀") && panel.includes("CrossAssetCard"));
  const storage = read("src/views/settings/panels/StoragePanel.tsx");
  assert.ok(storage.includes("CrossAssetCard"));
});
