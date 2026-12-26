// 费用折算与预算判定纯模块单测（B2-08）。
//
// 锁的是三条口径，任何一条被改坏都会在界面上变成「编数」：
// 1) 单价只从 price_in / price_out 读，缺失即未知；0 是已知免费，不等于未知；
// 2) 未知只计调用次数，金额 null，不参与累计、不参与预算阻断；
// 3) 视频 720p 及以上走高码率价，没配就回落 480p，不凭空造价。
// 禁止 npx（PowerShell 执行策略挡 .ps1 shim），统一用 node 直接跑 esbuild 的 JS 入口。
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
const outFile = path.join(outDir, "costPure_test.cjs");
execSync(
  `node node_modules/esbuild/bin/esbuild src/lib/crew/costPure.ts --bundle --format=cjs --platform=node --outfile="${outFile}"`,
  { cwd: root, stdio: "pipe" },
);
const require = createRequire(import.meta.url);
const P = require(outFile);

/** 造一条通道行：extra 用字符串，和库里存的 JSON 文本一致 */
const row = (price_in, price_out, extra = "") => ({ price_in, price_out, extra });

// —— 单价解析 ——

test("priceFromRow：null 是未知，0 是已知免费，两者不能混", () => {
  assert.deepEqual(P.priceFromRow(row(0.0, 0.067)), { input: 0, output: 0.067, out720p: null });
  assert.deepEqual(P.priceFromRow(row(null, null)), { input: null, output: null, out720p: null });
  assert.deepEqual(P.priceFromRow(row(0, 0)), { input: 0, output: 0, out720p: null });
  assert.equal(P.priceFromRow(row(null, null)).input === null, true);
});

test("priceFromRow：video 的 extra.price_out_720p 是高清档，坏 JSON 不崩", () => {
  assert.equal(P.priceFromRow(row(0.0, 0.22, '{"price_out_720p":0.48}')).out720p, 0.48);
  assert.equal(P.priceFromRow(row(0.0, 0.22, "not-json")).out720p, null);
  assert.equal(P.priceFromRow(row(0.0, 0.22, "")).out720p, null);
});

test("priceKnown：任一档有值就已知；全 null 才是未知", () => {
  assert.equal(P.priceKnown(P.priceFromRow(row(1.5, 6.0))), true);
  assert.equal(P.priceKnown(P.priceFromRow(row(0, 0))), true);
  assert.equal(P.priceKnown(P.priceFromRow(row(null, 0.067))), true);
  assert.equal(P.priceKnown(P.priceFromRow(row(null, null))), false);
});

test("unitLabel：四个计费单位对得上（张 / 秒 / 万字 / 百万 Tokens）", () => {
  assert.equal(P.unitLabel("image"), "张");
  assert.equal(P.unitLabel("video"), "秒");
  assert.equal(P.unitLabel("tts"), "万字");
  assert.equal(P.unitLabel("text"), "百万 Tokens");
  assert.equal(P.unitLabel("compose"), "");
});

// —— 折算 ——

test("unitPrice：image/tts 读 price_out；video 看分辨率档位", () => {
  const img = P.priceFromRow(row(0, 0.067));
  assert.equal(P.unitPrice("image", img), 0.067);
  const vid = P.priceFromRow(row(0, 0.22, '{"price_out_720p":0.48}'));
  assert.equal(P.unitPrice("video", vid, "480p"), 0.22);
  assert.equal(P.unitPrice("video", vid, "1280x720"), 0.48);
  assert.equal(P.unitPrice("video", vid, "1080p"), 0.48);
  // 没配 720p 档就回落 480p，不凭空造价
  const plain = P.priceFromRow(row(0, 0.22));
  assert.equal(P.unitPrice("video", plain, "1080p"), 0.22);
  assert.equal(P.unitPrice("image", P.priceFromRow(row(null, null))), null);
});

test("amountOf：图片按张、视频按秒、tts 按万字", () => {
  assert.equal(P.amountOf("image", P.priceFromRow(row(0, 0.067)), 3), 0.201);
  assert.equal(P.amountOf("video", P.priceFromRow(row(0, 0.22)), 10), 2.2);
  assert.equal(P.amountOf("video", P.priceFromRow(row(0, 0.22, '{"price_out_720p":0.48}')), 10, "720p"), 4.8);
  // 2.4 元/万字 × 5000 字 = 1.2 元
  assert.equal(P.amountOf("tts", P.priceFromRow(row(0, 2.4)), 5000), 1.2);
  // 免费通道是 0 元，不是未知
  assert.equal(P.amountOf("image", P.priceFromRow(row(0, 0)), 3), 0);
  // 数量为 0 时已知通道算 0，未知通道仍是 null
  assert.equal(P.amountOf("image", P.priceFromRow(row(0, 0.067)), 0), 0);
  assert.equal(P.amountOf("image", P.priceFromRow(row(null, null)), 3), null);
  assert.equal(P.amountOf("image", P.priceFromRow(row(null, null)), 0), null);
});

test("amountOfText：输入输出两段分开算（元/百万 Token）", () => {
  const t = P.priceFromRow(row(1.5, 6.0));
  // 1M 输入 = 1.5；200k 输出 = 1.2
  assert.equal(P.amountOfText(t, 1_000_000, 200_000), 2.7);
  // 只有输出
  assert.equal(P.amountOfText(t, 0, 1_000_000), 6);
  // 两档都空 → 未知
  assert.equal(P.amountOfText(P.priceFromRow(row(null, null)), 1_000_000, 1_000_000), null);
  // 输入价空、输出价在 → 输入段按 0 计，整体仍已知
  assert.equal(P.amountOfText(P.priceFromRow(row(null, 6.0)), 1_000_000, 1_000_000), 6);
});

test("round4：0.067 × 3 不冒浮点噪音", () => {
  assert.equal(P.round4(0.067 * 3), 0.201);
  assert.equal(P.round4(1 / 3), 0.3333);
});

// —— 文案 ——

test("quoteLabel：已知带「估算值」，未知说明只计调用次数", () => {
  assert.equal(P.quoteLabel(true, 0.201), "预计 ¥0.20（估算值）");
  assert.equal(P.quoteLabel(true, 0), "预计 ¥0.00（估算值）");
  assert.match(P.quoteLabel(false, null), /^花费未知/);
  assert.match(P.quoteLabel(false, null), /只计调用次数/);
  // known 但金额丢了（后端异常）也按未知处理，不显示 ¥NaN
  assert.match(P.quoteLabel(true, null), /^花费未知/);
});

// —— 调用次数 ——

test("callsOf：图片按张算次数，其余按一次作业算", () => {
  assert.equal(P.callsOf("image", 3), 3);
  assert.equal(P.callsOf("image", 0), 0);
  assert.equal(P.callsOf("video", 10), 1);
  assert.equal(P.callsOf("tts", 5000), 1);
  assert.equal(P.callsOf("text", 1_000_000), 1);
});

test("sumQuotes：未知一路则合计未知，但次数照算", () => {
  const known = P.normalizeQuote("image", { kind: "image", amount: 0.201, known: true, units: 3 });
  const unknown = P.normalizeQuote("video", { kind: "video", amount: null, known: false, units: 10 });
  const sum = P.sumQuotes([known, unknown]);
  assert.equal(sum.amount, null);
  assert.equal(sum.known, false);
  assert.equal(sum.calls, 4); // 3 张 + 1 次视频作业
  assert.equal(sum.unpriced, 1);

  const both = P.sumQuotes([known, P.normalizeQuote("image", { kind: "image", amount: 1, known: true, units: 1 })]);
  assert.equal(both.amount, 1.201);
  assert.equal(both.unpriced, 0);

  assert.deepEqual(P.sumQuotes([null, undefined]), { amount: 0, known: true, calls: 0, unpriced: 0 });
});

// —— 预算 ——

test("budgetAllows：0 / 负数表示不限；超一分钱也不放行", () => {
  assert.equal(P.budgetAllows(0, 100, 100), true);
  assert.equal(P.budgetAllows(-1, 100, 100), true);
  assert.equal(P.budgetAllows(10, 9, 1), true);
  assert.equal(P.budgetAllows(10, 9, 1.01), false);
  assert.equal(P.budgetAllows(10, 12, 0), false);
});

// —— 后端原文规整 ——

test("normalizeQuote：snake_case 原文能吃，缺字段按未知", () => {
  const q = P.normalizeQuote("image", {
    kind: "image",
    provider_id: "p1",
    provider_name: "Agnes AI",
    model: "agnes-image-2.5-flash",
    units: 3,
    unit_label: "张",
    unit_price: 0.067,
    amount: 0.201,
    known: true,
    basis: "0.067 元/张 × 3 张",
  });
  assert.equal(q.providerId, "p1");
  assert.equal(q.unitLabel, "张");
  assert.equal(q.amount, 0.201);
  assert.equal(q.label, "预计 ¥0.20（估算值）");

  // 后端只给了 known=false：不能因为缺 amount 就当成 0
  const unknown = P.normalizeQuote("image", { kind: "image", known: false, amount: null });
  assert.equal(unknown.amount, null);
  assert.equal(unknown.known, false);
  assert.match(unknown.label, /^花费未知/);
  assert.equal(unknown.unitLabel, "张"); // 缺 unit_label 时按类型补，不留空

  // 后端字段全缺：不猜价，直接未知
  const empty = P.normalizeQuote("video", null);
  assert.equal(empty.amount, null);
  assert.equal(empty.known, false);
});

test("normalizeSummary：老库缺列时按 0 / 不限处理，不写出 NaN", () => {
  const s = P.normalizeSummary({
    scope: "episode",
    id: "e1",
    calls: 3,
    completed: 2,
    failed: 1,
    unpriced_calls: 1,
    estimated_cost: 0.201,
    cost_label: "¥0.20",
    episode_budget: 5,
    budget_unlimited: false,
    budget_used: 0.201,
    budget_remaining: 4.799,
    over_budget: false,
  });
  assert.equal(s.scope, "episode");
  assert.equal(s.calls, 3);
  assert.equal(s.failed, 1);
  assert.equal(s.unpricedCalls, 1);
  assert.equal(s.estimatedCost, 0.201);
  assert.equal(s.budgetRemaining, 4.799);
  assert.equal(s.overBudget, false);

  const empty = P.normalizeSummary(null);
  assert.equal(empty.calls, 0);
  assert.equal(empty.estimatedCost, 0);
  assert.equal(empty.budgetUnlimited, true); // 0 元预算 = 不限
  assert.equal(empty.overBudget, false);
  assert.equal(empty.costLabel, "¥0.00");
  assert.match(empty.note, /估算值/);
});

test("normalizeBudget：0 表示不限，正数是上限", () => {
  const limited = P.normalizeBudget({ project_id: "p1", episode_budget: 20 });
  assert.equal(limited.episodeBudget, 20);
  assert.equal(limited.unlimited, false);
  assert.match(limited.label, /上限/);

  const free = P.normalizeBudget({ project_id: "p1", episode_budget: 0 });
  assert.equal(free.unlimited, true);
  assert.match(free.label, /不限/);

  const empty = P.normalizeBudget(null);
  assert.equal(empty.episodeBudget, 0);
  assert.equal(empty.unlimited, true);
});

test("normalizeGuard：后端没给 reason 时按预算规则自己拼，allowed 不瞎猜", () => {
  const blocked = P.normalizeGuard({ budget: 10, used: 9, amount: 2, unlimited: false, allowed: false });
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.projected, 11);
  assert.match(blocked.reason, /阻断/);

  const unlimited = P.normalizeGuard({ budget: 0, used: 100, amount: 999 });
  assert.equal(unlimited.allowed, true);
  assert.equal(unlimited.unlimited, true);
  assert.equal(unlimited.remaining, null);

  // 缺 allowed 时用 budgetAllows 兜底，和后端同一条规则
  const fallback = P.normalizeGuard({ budget: 10, used: 9, amount: 2 });
  assert.equal(fallback.allowed, false);
  assert.equal(P.normalizeGuard({ budget: 10, used: 1, amount: 2 }).allowed, true);
});

test("isHiRes：720p 及以上算高清，空分辨率走 480p", () => {
  assert.equal(P.isHiRes(""), false);
  assert.equal(P.isHiRes("480p"), false);
  assert.equal(P.isHiRes("720p"), true);
  assert.equal(P.isHiRes("1280x720"), true);
  assert.equal(P.isHiRes("1920x1080"), true);
});
