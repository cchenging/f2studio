// NF-01 单集开工单单测：前端纯函数 + 命令/面板接入契约静态扫描。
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
const out = path.join(root, "temp", "nf01_work_order.cjs");
execSync(`node "${esbuild}" src/lib/workOrder.ts --bundle --format=cjs --platform=node --outfile="${out}"`, {
  cwd: root,
  stdio: "pipe",
});
const mod = createRequire(import.meta.url)(out);
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

test("步骤三态计数（必经/可跳过/受阻）", () => {
  const steps = [
    { kind: "rebind", status: "required" },
    { kind: "image", status: "required" },
    { kind: "audio", status: "skippable" },
    { kind: "compose", status: "blocked" },
  ];
  assert.deepEqual(mod.workOrderCounts(steps), { required: 2, skippable: 1, blocked: 1 });
});

test("时长与调用拆分文案", () => {
  assert.equal(mod.formatDuration(45), "45 秒");
  assert.equal(mod.formatDuration(125), "2 分 5 秒");
  assert.equal(mod.formatDuration(120), "2 分钟");
  assert.equal(
    mod.callsSummary({ image: { calls: 3 }, tts: { calls: 0 }, video: { calls: 2 }, text: { calls: 0 } }),
    "出图 3 / 生视频 2",
  );
  assert.equal(mod.callsSummary({ image: { calls: 0 } }), "无需调用");
});

test("步骤分组与预计/实际对比", () => {
  const steps = [
    { kind: "rebind", label: "补齐镜头角色关联", count: 1, status: "required" },
    { kind: "image", label: "按镜出图", count: 3, status: "required" },
    { kind: "audio", label: "按镜配音", count: 0, status: "skippable" },
    { kind: "compose", label: "本集合成", count: 1, status: "blocked" },
  ];
  const g = mod.stepGroups(steps);
  assert.equal(g.required.length, 2);
  assert.equal(g.skippable.length, 1);
  assert.equal(g.blocked.length, 1);

  const est = { calls_total: 8, est_sec: 95, cost_label: "¥1.20" };
  const act = { calls: 9, completed: 8, failed: 1, estimated_cost: 1.5, finished: true };
  const rows = mod.compareRows(est, act);
  assert.equal(rows[0].expected, "8 次");
  assert.equal(rows[0].actual, "9 次");
  assert.equal(rows[1].actual, "¥1.50");
  assert.equal(rows[2].actual, "已完成");
  assert.equal(rows[3].actual, "1 次");
});

test("空开工单判定（无步骤且无需调用）", () => {
  assert.equal(mod.isEmptyOrder({ steps: [], estimated: { calls_total: 0 } }), true);
  assert.equal(mod.isEmptyOrder({ steps: [{ kind: "image" }], estimated: { calls_total: 0 } }), false);
});

test("Rust 命令与合成页接入契约", () => {
  const backend = read("src-tauri/src/work_order.rs");
  assert.ok(backend.includes("work_order_generate") && backend.includes("work_order_backfill") && backend.includes("work_order_record"));
  assert.ok(backend.includes("production_plan") && backend.includes("episode_summary_value"));
  const main = read("src-tauri/src/main.rs");
  assert.ok(main.includes("mod work_order;") && main.includes("work_order::work_order_backfill"));
  const client = read("src/lib/api/clients/cost.ts");
  assert.ok(client.includes("workOrderGenerate") && client.includes("work_order_generate"));
  const card = read("src/views/compose/sections/WorkOrderCard.tsx");
  assert.ok(card.includes("单集开工单") && card.includes("跑完回填实际值"));
  const view = read("src/views/ComposeView.tsx");
  assert.ok(view.includes("WorkOrderCard"));
});
