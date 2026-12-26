/**
 * G-26 审片清单外发单测：前端纯函数 + 接入契约静态扫描（不调外部模型、不新增依赖）。
 * 跑法：node --test scripts/tests/review_sheet.test.mjs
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
const out = path.join(root, "temp", "review_sheet.cjs");
execSync(`node "${esbuild}" src/lib/reviewSheet.ts --bundle --format=cjs --platform=node --outfile="${out}"`, {
  cwd: root,
  stdio: "pipe",
});
const mod = createRequire(import.meta.url)(out);
const { formatTimecode, timecodeRange, sheetSummary, exportFileName, sheetMarkdown } = mod;
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

test("时间码：分秒与超一小时", () => {
  assert.equal(formatTimecode(0), "00:00");
  assert.equal(formatTimecode(65), "01:05");
  assert.equal(formatTimecode(3725), "01:02:05");
  assert.equal(formatTimecode(-1), "00:00");
  assert.equal(formatTimecode(NaN), "00:00");
});

test("时间码区间：起-止", () => {
  assert.equal(timecodeRange(3, 7), "00:03-00:07");
  assert.equal(timecodeRange(0, 3), "00:00-00:03");
});

test("清单摘要：N 镜 · 总时长", () => {
  assert.equal(sheetSummary({ count: 3, total_sec: 65 }), "3 镜 · 总时长 01:05");
  assert.equal(sheetSummary(null), "");
});

test("导出文件名：兼容 Windows 反斜杠与 POSIX 斜杠", () => {
  assert.equal(exportFileName("F:\\MarvisAI\\F2Studio\\exports\\a.md"), "a.md");
  assert.equal(exportFileName("/tmp/exports/a.html"), "a.html");
  assert.equal(exportFileName(""), "");
});

test("纯函数 Markdown：每镜一行，反馈列留空", () => {
  const md = sheetMarkdown("测试剧", "开场（第1集）", [
    { shot_no: 1, timecode: "00:00-00:03", summary: "主角推门", dialogue: "我回来了", start_sec: 0, end_sec: 3, duration_sec: 3, index: 1, shot_id: "s1", feedback: "" },
    { shot_no: 2, timecode: "00:03-00:07", summary: "主角落座", dialogue: "", start_sec: 3, end_sec: 7, duration_sec: 4, index: 2, shot_id: "s2", feedback: "" },
  ]);
  assert.ok(md.includes("# 审片清单 · 测试剧 · 开场（第1集）"));
  assert.ok(md.includes("| 1 | `00:00-00:03` | 主角推门 | 我回来了 |  |"));
  assert.ok(md.includes("| 2 | `00:03-00:07` | 主角落座 | — |  |"));
});

test("接入契约：Rust 命令注册 + 前端客户端 + 合成页挂载就位", () => {
  const main = read("src-tauri/src/main.rs");
  assert.ok(main.includes("mod review_sheet;"), "main.rs 应注册 mod review_sheet");
  assert.ok(main.includes("review_sheet::review_sheet_build"), "应注册 review_sheet_build 命令");
  assert.ok(main.includes("review_sheet::review_sheet_export"), "应注册 review_sheet_export 命令");

  const client = read("src/lib/api/clients/production.ts");
  assert.ok(client.includes("review_sheet_build"), "客户端应有 review_sheet_build");
  assert.ok(client.includes("review_sheet_export"), "客户端应有 review_sheet_export");

  const card = read("src/views/compose/sections/ReviewSheetCard.tsx");
  assert.ok(card.includes("api.reviewSheetBuild"));
  assert.ok(card.includes("api.reviewSheetExport"));
  assert.ok(card.includes("导出 Markdown") && card.includes("导出 HTML"), "应提供 md / html 两种导出");

  const view = read("src/views/ComposeView.tsx");
  assert.ok(view.includes("ReviewSheetCard"), "合成页应挂载 ReviewSheetCard");
  assert.ok(view.includes("<ReviewSheetCard episodeId={episode.id} />"), "应传入当前剧集");

  // 纯只读：不改既有出图 / 合成链路
  const rs = read("src-tauri/src/review_sheet.rs");
  assert.ok(rs.includes("derive_cues"), "时间码应复用 subtitle_axis::derive_cues 口径");
  assert.ok(!rs.includes("compose_render"), "不应改既有合成命令");
  assert.ok(!rs.includes("image_generate"), "不应改既有出图命令");
});
