// G-24 项目数据洞察单测：前端纯函数 + 后端/前端接入契约静态扫描。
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
const out = path.join(root, "temp", "g24_insight.cjs");
execSync(`node "${esbuild}" src/lib/insight.ts --bundle --format=cjs --platform=node --outfile="${out}"`, {
  cwd: root,
  stdio: "pipe",
});
const ins = createRequire(import.meta.url)(out);
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

test("归一化后端洞察：缺列/零分母不产生 NaN", () => {
  const v = ins.normalizeInsight({
    episode_id: "e1", calls: 4, completed: 3, failed: 1, fail_rate_pct: 25,
    elapsed_sec: 12.5, timed_jobs: 2, estimated_cost: 1.25, cost_label: "¥1.25",
    shot_count: 2, planned_duration_sec: 7, reused_shots: 1, shared_assets: 1, reuse_rate_pct: 50,
  });
  assert.equal(v.fail_rate_pct, 25);
  assert.equal(v.reuse_rate_pct, 50);
  assert.equal(v.estimate, true);
  assert.equal(ins.normalizeInsight(null), null);
  const empty = ins.normalizeInsight({});
  assert.equal(empty.fail_rate_pct, 0);
  assert.equal(empty.cost_label, "¥0.00");
});

test("耗时格式化与纯文本条形（无图表库）", () => {
  assert.equal(ins.formatDuration(0), "0s");
  assert.equal(ins.formatDuration(65.4), "1m5s");
  assert.equal(ins.barOf(50, 10), "█████░░░░░");
  assert.equal(ins.barOf(0, 4), "░░░░");
  assert.equal(ins.barOf(200, 4), "████");
});

test("洞察行覆盖四项指标并标注估算", () => {
  const v = ins.normalizeInsight({
    calls: 4, completed: 3, failed: 1, fail_rate_pct: 25,
    elapsed_sec: 12, timed_jobs: 2, estimated_cost: 2, cost_label: "¥2.00",
    shot_count: 4, planned_duration_sec: 14, reused_shots: 2, shared_assets: 1, reuse_rate_pct: 50,
  });
  const rows = ins.insightRows(v);
  assert.equal(rows.length, 5);
  assert.equal(rows[0].label, "调用次数");
  assert.ok(rows[0].value.includes("4 次"));
  assert.ok(rows.some((r) => r.label === "失败率" && r.bar));
  assert.ok(rows.some((r) => r.label === "累计耗时" && r.value.includes("12s")));
  assert.ok(rows.some((r) => r.label === "素材复用率" && r.value.includes("50.00%")));
  assert.ok(rows.some((r) => r.value.includes("估算值")));
  assert.deepEqual(ins.insightRows(null), []);
});

test("独立比率算法与 0 分母", () => {
  assert.deepEqual(ins.computeRates(4, 1, 2, 4), { fail_rate_pct: 25, reuse_rate_pct: 50 });
  assert.deepEqual(ins.computeRates(0, 0, 0, 0), { fail_rate_pct: 0, reuse_rate_pct: 0 });
});

test("接入契约：Rust 命令 + API 客户端 + 合成页挂载一致", () => {
  const main = read("src-tauri/src/main.rs");
  const client = read("src/lib/api/clients/cost.ts");
  const ui = read("src/views/compose/sections/EpisodeInsightCard.tsx");
  const compose = read("src/views/ComposeView.tsx");
  assert.ok(main.includes("mod insight;"));
  assert.ok(main.includes("insight::insight_episode"));
  assert.ok(client.includes('"insight_episode"'));
  assert.ok(ui.includes("api.insightEpisode("));
  assert.ok(compose.includes("<EpisodeInsightCard"));
});

test("G-24 口径与依赖约束：复用 cost.rs + job/shot，不引图表库", () => {
  const rs = read("src-tauri/src/insight.rs");
  assert.ok(rs.includes("cost::episode_summary_value"));
  assert.ok(rs.includes('db::list(conn, "job"'));
  assert.ok(rs.includes('db::list(conn, "shot"'));
  assert.ok(rs.includes('"estimate": true'));
  const pkg = JSON.parse(read("package.json"));
  const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
  assert.ok(!deps.some((d) => /chart|echarts|d3|recharts/.test(d)), "不得引入图表库");
});
