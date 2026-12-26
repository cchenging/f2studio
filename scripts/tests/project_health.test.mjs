// NF-03 项目健康分单测：前端纯函数 + 命令/页面接入契约静态扫描。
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
const out = path.join(root, "temp", "nf03_project_health.cjs");
execSync(`node "${esbuild}" src/lib/projectHealth.ts --bundle --format=cjs --platform=node --outfile="${out}"`, {
  cwd: root,
  stdio: "pipe",
});
const mod = createRequire(import.meta.url)(out);
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

const step = (over = {}) => ({
  key: "storyboard",
  label: "分镜 · 绑定与提示词",
  weight: 25,
  ratio: 0.5,
  earned: 12.5,
  lost: 12.5,
  ...over,
});
const reason = (over = {}) => ({
  code: "step_writing",
  step: "writing",
  detail: "2 镜的剧本文本不齐",
  deduct: 7.5,
  goto: "storyboard",
  shot_no: null,
  ...over,
});
const health = (over = {}) => ({
  ok: true,
  format: "f2studio.project_health",
  version: 1,
  project_id: "p1",
  episode_id: "e1",
  project_title: "测试项目",
  score: 78.5,
  band: "良好",
  steps: [step()],
  reasons: [reason()],
  shots: { total: 4 },
  gate: {},
  stale_keys: [],
  ...over,
});

test("五步权重表合计 100 且与后端常量同表", () => {
  assert.equal(mod.HEALTH_STEP_WEIGHTS.length, 5);
  const sum = mod.HEALTH_STEP_WEIGHTS.reduce((a, s) => a + s.weight, 0);
  assert.equal(sum, 100, "五步权重合计必须是 100");
  const rs = read("src-tauri/src/project_health.rs");
  for (const s of mod.HEALTH_STEP_WEIGHTS) {
    assert.ok(rs.includes(`"${s.key}"`), `后端 STEP_WEIGHTS 应含 ${s.key}`);
    assert.ok(rs.includes(String(s.weight)), `后端 STEP_WEIGHTS 应含权重 ${s.weight}`);
  }
});

test("bandOf / bandTone / scoreLine 与后端分段同口径", () => {
  assert.equal(mod.bandOf(100), "优秀");
  assert.equal(mod.bandOf(90), "优秀");
  assert.equal(mod.bandOf(89.9), "良好");
  assert.equal(mod.bandOf(75), "良好");
  assert.equal(mod.bandOf(74.9), "待改进");
  assert.equal(mod.bandOf(49.9), "有阻塞");
  assert.equal(mod.bandOf(undefined), "有阻塞");
  assert.equal(mod.bandOf("abc"), "有阻塞");

  assert.ok(mod.bandTone(95).includes("signal-ok"));
  assert.ok(mod.bandTone(80).includes("signal-warn"));
  assert.ok(mod.bandTone(10).includes("signal-err"));

  assert.equal(mod.scoreLine(health()), "78.5 分 · 良好");
  assert.equal(mod.scoreLine(null), "");
});

test("isValidScore 只认 0-100 的有效数字", () => {
  assert.equal(mod.isValidScore(0), true);
  assert.equal(mod.isValidScore(100), true);
  assert.equal(mod.isValidScore(78.5), true);
  assert.equal(mod.isValidScore(-1), false);
  assert.equal(mod.isValidScore(101), false);
  assert.equal(mod.isValidScore(NaN), false);
  assert.equal(mod.isValidScore("80"), false);
  assert.equal(mod.isValidScore(undefined), false);
});

test("sortedReasons：按扣分降序并过滤 0 扣分项", () => {
  const h = health({
    reasons: [
      reason({ code: "a", deduct: 2 }),
      reason({ code: "b", deduct: 9.5 }),
      reason({ code: "c", deduct: 0 }),
      reason({ code: "d", deduct: 5 }),
    ],
  });
  const sorted = mod.sortedReasons(h);
  assert.deepEqual(sorted.map((r) => r.code), ["b", "d", "a"]);
  assert.deepEqual(mod.sortedReasons(null), []);
  assert.deepEqual(mod.sortedReasons(health({ reasons: undefined })), []);
});

test("reasonText / stepLine / stepSummary / jumpableCount", () => {
  assert.equal(mod.reasonText(reason({ deduct: 7.5 })), "2 镜的剧本文本不齐（-7.5 分）");
  assert.equal(mod.reasonText(reason({ deduct: 0 })).includes("分）"), false);
  assert.equal(mod.reasonText(null), "");

  assert.equal(mod.stepLine(step()), "分镜 · 绑定与提示词 · 12.5 / 25.0");
  assert.equal(mod.stepLine(null), "");

  assert.equal(
    mod.stepSummary(health({ steps: [step(), step({ key: "writing", ratio: 1, earned: 15 })] })),
    "2 步 · 1 步未满",
  );
  assert.equal(
    mod.stepSummary(health({ steps: [step({ ratio: 1 }), step({ key: "writing", ratio: 1 })] })),
    "2 步全部达成",
  );
  assert.equal(mod.stepSummary(health({ steps: [] })), "");

  assert.equal(mod.allStepsFull(health({ steps: [step({ ratio: 1 })] })), true);
  assert.equal(mod.allStepsFull(health({ steps: [] })), false);
  assert.equal(mod.allStepsFull(null), false);

  // 只有带 goto 的原因可跳
  assert.equal(
    mod.jumpableCount(health({ reasons: [reason({ goto: "casting" }), reason({ code: "x", goto: "" })] })),
    1,
  );
  assert.equal(mod.jumpableCount(null), 0);
});

test("接入契约：Rust 命令已注册 + 前端客户端/卡片/合成页挂载 + 复用现有口径", () => {
  const main = read("src-tauri/src/main.rs");
  assert.ok(main.includes("mod project_health;"), "main.rs 应注册 mod project_health");
  assert.ok(main.includes("project_health::project_health_score"));

  const rs = read("src-tauri/src/project_health.rs");
  assert.ok(rs.includes("production_plan"), "应复用本集生产计划口径");
  assert.ok(rs.includes("episode_readiness"), "应复用角色门禁口径");
  assert.ok(rs.includes("staleness_report"), "应复用脏节点报告口径");
  assert.ok(rs.includes("health"), "应使用 health 词表（不另造黑话）");
  assert.ok(rs.includes("f2studio.project_health"), "应带 format 标识");

  const client = read("src/lib/api/clients/production.ts");
  assert.ok(client.includes("project_health_score"));

  const card = read("src/views/compose/sections/ProjectHealthCard.tsx");
  assert.ok(card.includes("api.projectHealthScore"));
  assert.ok(card.includes("f2-goto"), "点击失分原因应能跳到失分处");
  assert.ok(card.includes("sortedReasons"));

  const view = read("src/views/ComposeView.tsx");
  assert.ok(view.includes("ProjectHealthCard"), "合成页应挂载 ProjectHealthCard");
});
