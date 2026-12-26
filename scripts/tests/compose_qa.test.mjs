// NF-14 成片质量自检报告单测：前端纯函数 + 命令/页面接入契约静态扫描。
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
const out = path.join(root, "temp", "nf14_compose_qa.cjs");
execSync(`node "${esbuild}" src/lib/composeQa.ts --bundle --format=cjs --platform=node --outfile="${out}"`, {
  cwd: root,
  stdio: "pipe",
});
const mod = createRequire(import.meta.url)(out);
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

const issue = (over = {}) => ({
  code: "black_frame",
  category: "black",
  label: "黑帧",
  start_sec: 2,
  end_sec: 3,
  detail: "2.0s ~ 3.0s 出现纯黑画面（持续 1.0s）",
  goto: "compose",
  shot_no: null,
  ...over,
});
const report = (over = {}) => ({
  ok: true,
  format: "f2studio.compose_qa",
  version: 1,
  episode_id: "e1",
  project_id: "p1",
  path: "/tmp/out.mp4",
  duration_sec: 12.5,
  expected_duration_sec: 12,
  duration_diff_sec: 0.5,
  duration_ok: true,
  black_min_sec: 0.4,
  silence_min_sec: 1.5,
  silence_noise_db: "-35dB",
  subtitle_tolerance_sec: 0.5,
  issues: [issue()],
  summary: { total: 1, duration: 0, black: 1, audio: 0, subtitle: 0 },
  ...over,
});

test("clockOf / issueSpan：时间码与时间段文案", () => {
  assert.equal(mod.clockOf(0), "0:00");
  assert.equal(mod.clockOf(65), "1:05");
  assert.equal(mod.clockOf(125), "2:05");
  assert.equal(mod.clockOf(undefined), "0:00");
  assert.equal(mod.clockOf(-3), "0:00");

  assert.equal(mod.issueSpan(issue()), "0:02 ~ 0:03（持续 1.0s）");
  assert.equal(mod.issueSpan(issue({ end_sec: null })), "0:02（2.0s）");
  assert.equal(mod.issueSpan(null), "");
});

test("categoryCounts / reportSummary：只列有问题的类，全清清零", () => {
  const cnt = mod.categoryCounts(
    report({ summary: { total: 5, duration: 1, black: 1, audio: 2, subtitle: 1 } }),
  );
  assert.deepEqual(
    cnt.map((c) => `${c.category}:${c.count}`),
    ["duration:1", "black:1", "audio:2", "subtitle:1"],
    "应按固定顺序且只给有问题的类",
  );
  assert.deepEqual(
    mod.categoryCounts(report({ summary: { total: 2, duration: 0, black: 0, audio: 2, subtitle: 0 } })).map(
      (c) => c.category,
    ),
    ["audio"],
  );
  assert.deepEqual(mod.categoryCounts(null), []);

  assert.equal(
    mod.reportSummary(report()),
    "共 1 项问题：黑帧 1",
  );
  assert.equal(
    mod.reportSummary(report({ summary: { total: 0, duration: 0, black: 0, audio: 0, subtitle: 0 }, issues: [] })),
    "时长 / 黑帧 / 静音段 / 字幕越界 4 项检查全部通过",
  );
  assert.equal(mod.reportSummary(null), "");
});

test("durationLine：一致 / 有偏差 / 读不出 / 无预期", () => {
  assert.equal(mod.durationLine(report()), "时长一致：实测 12.5s / 预期 12.0s");
  assert.equal(
    mod.durationLine(report({ duration_sec: 30, expected_duration_sec: 12, duration_diff_sec: 18, duration_ok: false })),
    "实测 30.0s / 预期 12.0s，差 18.0s",
  );
  assert.equal(
    mod.durationLine(report({ duration_sec: 0, expected_duration_sec: 12, duration_diff_sec: 12, duration_ok: false })),
    "成片时长读不出来（ffprobe 没返回时长）",
  );
  assert.equal(
    mod.durationLine(report({ duration_sec: 12, expected_duration_sec: 0, duration_diff_sec: 0, duration_ok: true })),
    "实测 12.0s（没有可对照的时间轴）",
  );
  assert.equal(mod.durationLine(null), "");
});

test("sortedIssues / allClean / issueJumpTarget", () => {
  const r = report({
    issues: [
      issue({ code: "silence", category: "audio", start_sec: 8 }),
      issue({ code: "black_frame", start_sec: 2 }),
      issue({ code: "sub_beyond", category: "subtitle", start_sec: 5 }),
    ],
  });
  assert.deepEqual(
    mod.sortedIssues(r).map((i) => i.code),
    ["black_frame", "sub_beyond", "silence"],
    "按时间升序",
  );
  assert.deepEqual(mod.sortedIssues(null), []);

  assert.equal(mod.allClean(report({ summary: { total: 0, duration: 0, black: 0, audio: 0, subtitle: 0 }, issues: [] })), true);
  assert.equal(mod.allClean(report()), false);
  assert.equal(mod.allClean(report({ ok: false })), false);
  assert.equal(mod.allClean(null), false);

  assert.deepEqual(mod.issueJumpTarget(issue({ start_sec: 7.5, goto: "compose" })), { goto: "compose", atSec: 7.5 });
  assert.deepEqual(mod.issueJumpTarget(issue({ goto: "" })), null);
  assert.deepEqual(mod.issueJumpTarget(null), null);
});

test("接入契约：Rust 命令已注册 + 复用 ffprobe/ffmpeg 与字幕对轴 + 前端卡片挂载", () => {
  const main = read("src-tauri/src/main.rs");
  assert.ok(main.includes("mod compose_qa;"), "main.rs 应注册 mod compose_qa");
  assert.ok(main.includes("compose_qa::compose_qa_report"));

  const rs = read("src-tauri/src/compose_qa.rs");
  assert.ok(rs.includes("ffprobe_bin"), "应复用 media::ffprobe_bin");
  assert.ok(rs.includes("ffmpeg_bin"), "应复用 media::ffmpeg_bin");
  assert.ok(rs.includes("blackdetect"), "应做黑帧检测");
  assert.ok(rs.includes("silencedetect"), "应做静音检测");
  assert.ok(rs.includes("subtitle_axis"), "应复用字幕对轴口径");
  assert.ok(rs.includes("f2studio.compose_qa"), "应带 format 标识");
  // 字幕越界口径与对轴同容差
  assert.ok(rs.includes("END_TOLERANCE") || rs.includes("0.5"), "字幕越界容差应与对轴同口径");

  const client = read("src/lib/api/clients/render.ts");
  assert.ok(client.includes("compose_qa_report"));

  const card = read("src/views/compose/sections/ComposeQaCard.tsx");
  assert.ok(card.includes("api.composeQaReport"));
  assert.ok(card.includes("seekAll"), "点击问题应跳到成片时间点");
  assert.ok(card.includes("f2-goto"), "问题应能跳到对应工作区");

  const view = read("src/views/ComposeView.tsx");
  assert.ok(view.includes("ComposeQaCard"), "合成页应挂载 ComposeQaCard");
  assert.ok(view.includes("videoPath"), "应把成片路径传给质检卡");
});
