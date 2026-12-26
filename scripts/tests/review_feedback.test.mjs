// G-25 协作最小版单测：前端审片反馈纯函数 + 后端命令/工程包契约静态扫描。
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
const out = path.join(root, "temp", "g25_reviewFeedback.cjs");
execSync(`node "${esbuild}" src/lib/reviewFeedback.ts --bundle --format=cjs --platform=node --outfile="${out}"`, {
  cwd: root,
  stdio: "pipe",
});
const rf = createRequire(import.meta.url)(out);
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

test("时间码按镜头累计秒数生成", () => {
  assert.equal(rf.formatTimecode(0), "00:00");
  assert.equal(rf.formatTimecode(65.9), "01:05");
  assert.equal(rf.formatTimecode(3661), "01:01:01");
  assert.equal(rf.formatTimecode(-1), "00:00");
  const tc = rf.timecodeOfShots([
    { id: "s2", index_no: 2, duration_sec: 7.5 },
    { id: "s1", index_no: 1, duration_sec: 5 },
  ]);
  assert.equal(tc.s1, "00:00");
  assert.equal(tc.s2, "00:05");
});

test("可分享文本往返：镜头号/时间码/状态/备注含竖线", () => {
  const items = [
    { shot_no: "S01", timecode: "00:00", status: "accepted", note: "节奏不错" },
    { shot_no: "S02", timecode: "00:05", status: "rejected", note: "重做 | 偏暗" },
  ];
  const txt = rf.renderShareText(items, "测试剧");
  assert.ok(txt.includes("F2Studio 审片反馈清单"));
  assert.ok(txt.includes("项目：测试剧"));
  const parsed = rf.parseShareText(txt);
  assert.equal(parsed.length, 2);
  assert.deepEqual(parsed[1], items[1]);
});

test("状态归一化与统计", () => {
  assert.equal(rf.normalizeStatus(" ACCEPTED "), "accepted");
  assert.equal(rf.normalizeStatus("未知"), "pending");
  const t = rf.tallyStatuses([
    { shot_no: "S01", timecode: "00:00", status: "pending", note: "" },
    { shot_no: "S02", timecode: "00:05", status: "done", note: "" },
    { shot_no: "S03", timecode: "00:10", status: "bogus", note: "" },
  ]);
  assert.deepEqual(t, { pending: 2, accepted: 0, rejected: 0, done: 1 });
});

test("后端导出/回填命令已注册且工程包自动带走反馈表", () => {
  const main = read("src-tauri/src/main.rs");
  const rs = read("src-tauri/src/review_feedback.rs");
  const db = read("src-tauri/src/db.rs");
  assert.ok(main.includes("mod review_feedback;"));
  assert.ok(main.includes("review_feedback::review_feedback_export"));
  assert.ok(main.includes("review_feedback::review_feedback_import"));
  assert.ok(rs.includes('"format": FORMAT') && rs.includes("f2studio-review-feedback"));
  assert.ok(rs.includes("review-feedback-"));
  assert.ok(rs.includes("MAX_BYTES"));
  assert.ok(db.includes('name: "review_feedback"'), "反馈表须在 TABLES 白名单中，才能随工程包导入");
  assert.ok(db.includes("CREATE TABLE IF NOT EXISTS review_feedback"));
  const client = read("src/lib/api/clients/project.ts");
  assert.ok(client.includes("review_feedback_export") && client.includes("review_feedback_import"));
  const ui = read("src/views/settings/panels/StoragePanel.tsx");
  assert.ok(ui.includes("导出审片反馈") && ui.includes("回填审片反馈"));
});
