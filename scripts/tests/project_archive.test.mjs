// NF-08 项目归档与解档单测：前端纯函数 + 命令/页面接入契约静态扫描。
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
const out = path.join(root, "temp", "nf08_project_archive.cjs");
execSync(`node "${esbuild}" src/lib/projectArchive.ts --bundle --format=cjs --platform=node --outfile="${out}"`, {
  cwd: root,
  stdio: "pipe",
});
const mod = createRequire(import.meta.url)(out);
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

const archiveRes = (over = {}) => ({
  ok: true,
  format: "f2studio.project_archive",
  version: 1,
  path: "F:/data/project.归档-20261226-214000.db",
  dir: "F:/data",
  bytes: 13000000,
  project_count: 3,
  source_db: "F:/data/project.db",
  source_kept: true,
  moved: false,
  message: "已归档",
  ...over,
});

const unarchiveRes = (over = {}) => ({
  ok: true,
  format: "f2studio.project_archive",
  version: 1,
  archive: "F:/data/project.归档-20261226-214000.db",
  dest_dir: "F:/restore/out",
  dest_db: "F:/restore/out/project.db",
  project_count: 3,
  archive_project_count: 3,
  archive_updated_at: "2026-12-26 21:40:00",
  assets_copied: 8,
  assets_skipped: 0,
  exports_copied: 2,
  exports_skipped: 0,
  overwritten: false,
  message: "已解档",
  ...over,
});

test("归档摘要：项目数 + 人读大小 + 校验一致；不暴露文件名", () => {
  const s = mod.archiveSummary(archiveRes());
  assert.ok(s.includes("3 个项目"));
  assert.ok(s.includes("12.4 MB"));
  assert.ok(s.includes("已校验项目数一致"));
  assert.equal(s.includes("归档-2026"), false, "摘要里不应出现文件名");
  assert.equal(mod.archiveSummary({ ok: false }), "归档失败");
  assert.equal(mod.archiveSummary(null), "");
});

test("fmtBytes 与后端同口径（B / KB / MB）", () => {
  assert.equal(mod.fmtBytes(0), "0 B");
  assert.equal(mod.fmtBytes(512), "512 B");
  assert.equal(mod.fmtBytes(1536), "1.5 KB");
  assert.equal(mod.fmtBytes(13000000), "12.4 MB");
});

test("解档摘要与覆盖判定：正常未覆盖，overwritten=true 才提示", () => {
  const s = mod.unarchiveSummary(unarchiveRes());
  assert.ok(s.includes("3 个项目"));
  assert.ok(s.includes("素材 8 个"));
  assert.ok(s.includes("成片 2 个"));
  assert.ok(s.includes("未覆盖既有工程"));
  assert.equal(mod.unarchiveOverwrote(unarchiveRes()), false);
  assert.equal(mod.unarchiveOverwrote(unarchiveRes({ overwritten: true })), true);
  assert.equal(mod.unarchiveSummary({ ok: false }), "解档失败");
});

test("归档保留源数据判定与格式标签", () => {
  assert.equal(mod.archiveKeptSource(archiveRes()), true);
  assert.equal(mod.archiveKeptSource(archiveRes({ source_kept: false })), false);
  assert.equal(mod.archiveKeptSource(archiveRes({ moved: true })), false);
  assert.equal(mod.archiveKeptSource(null), false);
  assert.equal(mod.archiveKindLabel(archiveRes()), "单文件归档（.db）");
});

test("Rust 命令与设置页接入契约", () => {
  const backend = read("src-tauri/src/project_archive.rs");
  assert.ok(backend.includes("project_archive") && backend.includes("project_unarchive"));
  assert.ok(backend.includes("archive_to_dir") && backend.includes("extract_to_dir"));
  assert.ok(backend.includes("VACUUM INTO") && backend.includes("拒绝覆盖"));
  assert.ok(backend.includes("source_kept") && backend.includes("overwritten"));
  const main = read("src-tauri/src/main.rs");
  assert.ok(main.includes("mod project_archive;") && main.includes("project_archive::project_unarchive"));
  const client = read("src/lib/api/clients/project.ts");
  assert.ok(client.includes("projectArchive") && client.includes("project_unarchive"));
  const card = read("src/views/settings/panels/ProjectArchiveCard.tsx");
  assert.ok(card.includes("一键归档为单文件") && card.includes("解档到指定位置"));
  assert.ok(card.includes("projectArchive") && card.includes("projectUnarchive"));
  const panel = read("src/views/settings/panels/StoragePanel.tsx");
  assert.ok(panel.includes("ProjectArchiveCard"));
});
