// 浏览器预览（mock）费用命令单测（B2-08）。
//
// mock 是开发时唯一能看见费用的地方，口径必须与 Rust 一致：
// 没刊例就「未知」且只计次，0 元照实 0 元，预算超限要能真的拦住。
import { test } from "node:test";
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const outDir = path.join(root, "temp");
fs.mkdirSync(outDir, { recursive: true });
const outFile = path.join(outDir, "costMock_test.cjs");
execSync(
  `node node_modules/esbuild/bin/esbuild src/lib/mock/invokeHandlers/cost.ts --bundle --format=cjs --platform=node --outfile="${outFile}"`,
  { cwd: root, stdio: "pipe" },
);

// mock 库落在 localStorage：node 里補一个内存版，接口对齐浏览器
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: () => null,
  get length() {
    return store.size;
  },
};
const require = createRequire(import.meta.url);
const { hitCost } = require(outFile);
const KEY = "f2studio.mockdb.v1";

/** 铺一份 mock 库：通道 + 项目 + 本集 + 三条历史作业 */
function seed(db = {}) {
  store.set(
    KEY,
    JSON.stringify({
      provider_config: [
        { id: "p_img", name: "Agnes AI", kind: "image", model: "agnes-image-2.5-flash", priority: 1, enabled: 1, price_in: 0, price_out: 0.067, extra: "" },
        { id: "p_img_null", name: "电信 Xing-Image2.0", kind: "image", model: "Xing-Image2.0-Subject", priority: 2, enabled: 1, price_in: null, price_out: null, extra: "" },
        { id: "p_vid", name: "电信 Xing-Video", kind: "video", model: "Xing-Video2.1", priority: 1, enabled: 1, price_in: 0, price_out: 0.22, extra: '{"price_out_720p":0.48}' },
        { id: "p_tts", name: "电信 实时语音合成", kind: "tts", model: "yixiaoling", priority: 1, enabled: 1, price_in: 0, price_out: 2.4, extra: "" },
        { id: "p_txt", name: "电信 Xing4.1-Preview", kind: "text", model: "Xing4.1-Preview", priority: 1, enabled: 1, price_in: 1.5, price_out: 6.0, extra: "" },
      ],
      project: [{ id: "p1", name: "测试项目", episode_budget: 5 }],
      episode: [{ id: "e1", project_id: "p1", index_no: 1 }],
      job: [
        { id: "j1", kind: "image", status: "completed", cost: 0.201, episode_id: "e1", project_id: "p1" },
        { id: "j2", kind: "image", status: "completed", cost: 0, episode_id: "e1", project_id: "p1" },
        { id: "j3", kind: "image", status: "failed", cost: 0, episode_id: "e1", project_id: "p1" },
      ],
      ...db,
    }),
  );
}

const raw = () => JSON.parse(store.get(KEY));
const call = (cmd, args) => hitCost(cmd, args ?? {});

test("cost_quote：按优先级挑通道，0.067 元/张 × 3 张 = 0.201", async () => {
  seed();
  const q = await call("cost_quote", { kind: "image", units: 3 });
  assert.equal(q.provider_id, "p_img");
  assert.equal(q.unit_label, "张");
  assert.equal(q.unit_price, 0.067);
  assert.equal(q.amount, 0.201);
  assert.equal(q.known, true);
  assert.match(q.label, /^预计 ¥0\.20（估算值）/);
});

test("cost_quote：指定通道时读它自己的价；无刊例通道返回未知且不计金额", async () => {
  seed();
  const q = await call("cost_quote", { kind: "image", provider_id: "p_img_null", units: 3 });
  assert.equal(q.known, false);
  assert.equal(q.amount, null);
  assert.equal(q.unit_price, null);
  assert.match(q.label, /^花费未知/);
});

test("cost_quote：视频 720p 走高清价，480p 走基准价", async () => {
  seed();
  const sd = await call("cost_quote", { kind: "video", units: 10, resolution: "480p" });
  assert.equal(sd.amount, 2.2);
  const hd = await call("cost_quote", { kind: "video", units: 10, resolution: "1280x720" });
  assert.equal(hd.amount, 4.8);
});

test("cost_quote：tts 按万字、text 按输入输出两段", async () => {
  seed();
  const tts = await call("cost_quote", { kind: "tts", units: 5000 });
  assert.equal(tts.amount, 1.2);
  const txt = await call("cost_quote", { kind: "text", units: 200000, input_tokens: 1000000 });
  assert.equal(txt.amount, 2.7);
});

test("cost_quote：本地合成这类动作不计费，返回 0 而不是未知", async () => {
  seed();
  const q = await call("cost_quote", { kind: "compose" });
  assert.equal(q.known, true);
  assert.equal(q.amount, 0);
  assert.match(q.label, /不产生通道调用费用/);
});

test("cost_quote：一条通道都没有时说清「还没有可用通道」", async () => {
  seed({ provider_config: [] });
  const q = await call("cost_quote", { kind: "image", units: 1 });
  assert.equal(q.known, false);
  assert.equal(q.amount, null);
  assert.match(q.label, /还没有可用通道/);
});

test("cost_episode_summary：调用次数 / 失败次数 / 估算费用 / 预算都算对", async () => {
  seed();
  const s = await call("cost_episode_summary", { episode_id: "e1" });
  assert.equal(s.scope, "episode");
  assert.equal(s.calls, 3);
  assert.equal(s.completed, 2);
  assert.equal(s.failed, 1);
  assert.equal(s.unpriced_calls, 1);
  assert.equal(s.estimated_cost, 0.201);
  assert.equal(s.episode_budget, 5);
  assert.equal(s.budget_unlimited, false);
  assert.equal(s.budget_remaining, 4.799);
  assert.equal(s.over_budget, false);
  assert.equal(s.cost_label, "¥0.20");
  assert.match(s.note, /估算值/);
});

test("cost_project_summary：按项目聚合；项目不存在要报错而不是返回 0 元", async () => {
  seed();
  const s = await call("cost_project_summary", { project_id: "p1" });
  assert.equal(s.scope, "project");
  assert.equal(s.calls, 3);
  assert.equal(s.estimated_cost, 0.201);
  await assert.rejects(() => call("cost_project_summary", { project_id: "p404" }), /项目不存在/);
});

test("cost_budget_set / get：存得住，负数拒绝", async () => {
  seed();
  const set = await call("cost_budget_set", { project_id: "p1", episode_budget: 12.5 });
  assert.equal(set.episode_budget, 12.5);
  assert.equal(set.unlimited, false);
  assert.equal(raw().project[0].episode_budget, 12.5);

  const got = await call("cost_budget_get", { project_id: "p1" });
  assert.equal(got.episode_budget, 12.5);

  await assert.rejects(() => call("cost_budget_set", { project_id: "p1", episode_budget: -1 }), /不小于 0/);
  await assert.rejects(() => call("cost_budget_set", { project_id: "p1", episode_budget: Number.NaN }), /不小于 0/);

  const cleared = await call("cost_budget_set", { project_id: "p1", episode_budget: 0 });
  assert.equal(cleared.unlimited, true);
  assert.match(cleared.label, /不限/);
});

test("cost_guard_check：超上限拦住，未超放行，0 元预算等于不限", async () => {
  seed();
  const blocked = await call("cost_guard_check", { project_id: "p1", episode_id: "e1", amount: 5 });
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.projected, 5.201);
  assert.match(blocked.reason, /阻断/);

  const ok = await call("cost_guard_check", { project_id: "p1", episode_id: "e1", amount: 1 });
  assert.equal(ok.allowed, true);
  assert.equal(ok.remaining, 4.799);

  seed({ project: [{ id: "p1", episode_budget: 0 }] });
  const unlimited = await call("cost_guard_check", { project_id: "p1", amount: 9999 });
  assert.equal(unlimited.allowed, true);
  assert.equal(unlimited.unlimited, true);
  assert.equal(unlimited.remaining, null);

  await assert.rejects(() => call("cost_guard_check", { project_id: "p1", amount: -1 }), /不小于 0/);
});

test("cost_price_baseline_apply：预览模式不假装落价成功", async () => {
  seed();
  const r = await call("cost_price_baseline_apply");
  assert.equal(r.ok, false);
  assert.equal(r.changed, 0);
  assert.match(r.note, /预览模式不落库/);
});

test("未知命令交给下一个 handler（返回 null，不抛错）", () => {
  seed();
  assert.equal(hitCost("providers_list", {}), null);
});
