// G-11 进度与 ETA 单测：纯估算逻辑 + 一键成片 tracker + 各入口接入契约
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

const etaFile = path.join(outDir, "eta_test.cjs");
execSync(
  `node node_modules/esbuild/bin/esbuild src/lib/eta.ts --format=cjs --platform=node --outfile="${etaFile}"`,
  { cwd: root, stdio: "pipe" },
);
const progFile = path.join(outDir, "oneTakeProgress_test.cjs");
execSync(
  `node node_modules/esbuild/bin/esbuild src/lib/oneTake/progress.ts --bundle --format=cjs --platform=node --outfile="${progFile}"`,
  { cwd: root, stdio: "pipe" },
);
const require = createRequire(import.meta.url);
const eta = require(etaFile);
const prog = require(progFile);

test("fmtDur：秒/分/时三档", () => {
  assert.equal(eta.fmtDur(38), "38s");
  assert.equal(eta.fmtDur(64), "1m04s");
  assert.equal(eta.fmtDur(120), "2m");
  assert.equal(eta.fmtDur(3900), "1h05m");
});

test("estimatePct：按历史均值折算、执行中封顶 95、无历史返回 null", () => {
  assert.equal(eta.estimatePct(30, 60), 50);
  assert.equal(eta.estimatePct(999, 60), 95, "执行中不允许到 100%");
  assert.equal(eta.estimatePct(1, 60), 2);
  assert.equal(eta.estimatePct(0, 60), 0);
  assert.equal(eta.estimatePct(10, null), null);
  assert.equal(eta.estimatePct(10, 0), null);
  assert.equal(eta.estimatePct(10, NaN), null);
});

test("etaSec / etaText：均值减已用，超出给 over 不给负数", () => {
  assert.deepEqual(eta.etaSec(20, 60), { sec: 40, over: false });
  assert.deepEqual(eta.etaSec(60, 60), { sec: null, over: true });
  assert.deepEqual(eta.etaSec(90, 60), { sec: null, over: true });
  assert.deepEqual(eta.etaSec(10, null), { sec: null, over: false });
  assert.equal(eta.etaText({ sec: 40, over: false, pct: 33 }), "约 40s");
  assert.equal(eta.etaText({ sec: null, over: true, pct: 95 }), "已超同类均值");
  assert.equal(eta.etaText({ sec: null, over: false, pct: null }), "—");
  assert.equal(eta.etaSuffix({ sec: 26, over: false, pct: 60 }), " · 还需 26s");
  assert.equal(eta.etaSuffix({ sec: null, over: true, pct: 95 }), " · 已超均值");
  assert.equal(eta.etaSuffix({ sec: null, over: false, pct: null }), "");
});

test("etaOfJob：running 按已用时估算、queued 给同类均值、completed 不给数字", () => {
  const now = Date.parse("2026-12-25T12:00:00.000Z");
  const started = "2026-12-25T11:59:30.000Z"; // 已用 30s
  const avg = { image: 60, video: 120 };
  const running = eta.etaOfJob({ status: "running", kind: "image", started_at: started }, avg, now);
  assert.equal(running.pct, 50);
  assert.equal(running.sec, 30);
  assert.equal(running.over, false);

  const over = eta.etaOfJob({ status: "running", kind: "image", started_at: "2026-12-25T11:58:00.000Z" }, avg, now);
  assert.equal(over.over, true);
  assert.equal(over.sec, null);
  assert.equal(over.pct, 95);

  const queued = eta.etaOfJob({ status: "queued", kind: "video" }, avg, now);
  assert.equal(queued.sec, 120);
  assert.equal(queued.pct, 0);

  const done = eta.etaOfJob({ status: "completed", kind: "video" }, avg, now);
  assert.deepEqual(done, { sec: null, over: false, pct: null });

  const unknown = eta.etaOfJob({ status: "running", kind: "image", started_at: started }, {}, now);
  assert.equal(unknown.pct, null);
  assert.equal(unknown.sec, null);
});

test("UNIT_WEIGHT：按真实样本标定的秒/单位，出图 31.7s、视频 60.1s", () => {
  assert.equal(prog.UNIT_WEIGHT.image, 31.7);
  assert.equal(prog.UNIT_WEIGHT.video, 60.1);
  // 视频/出图 ≈ 1.90（实测均值 60.11 / 31.68），不是早期拍脑袋的 10:3
  assert.ok(Math.abs(prog.UNIT_WEIGHT.video / prog.UNIT_WEIGHT.image - 60.11 / 31.68) < 0.01);
  assert.equal(prog.UNIT_WEIGHT.split, prog.UNIT_WEIGHT.rebind, "拆镜写库与回填写库都是单次镜头 upsert");
  assert.ok(prog.UNIT_WEIGHT.split > 0 && prog.UNIT_WEIGHT.split < 0.05, "真实 IPC 写库实测毫秒级");
  assert.ok(prog.UNIT_WEIGHT.cast > 0, "模型判定保留估算权重");
  const src = fs.readFileSync(path.join(root, "src/lib/oneTake/progress.ts"), "utf8");
  assert.ok(src.includes("313") && src.includes("60.11"), "注释里记录样本量与实测均值，便于复核");
});

test("OneTakeTracker：按标定权重折算百分比与剩余时间，执行中封顶 99", () => {
  const t0 = 1_000_000;
  const W = prog.UNIT_WEIGHT;
  const tr = new prog.OneTakeTracker(
    { split: 0, rebind: 2, cast: true, images: 2, videos: 1 },
    t0,
  );
  const totalW = 2 * W.rebind + W.cast + 2 * W.image + W.video;
  const p0 = tr.snapshot(t0);
  assert.equal(p0.totalSteps, 6);
  assert.equal(p0.doneSteps, 0);
  assert.equal(p0.percent, 0);
  // 开跑前就能按标定权重给总剩余时间（秒 → 毫秒）
  assert.equal(p0.etaMs, Math.round(totalW * 1000));

  tr.done("rebind", 2);
  const pRebind = tr.snapshot(t0 + 15_000);
  assert.equal(pRebind.doneSteps, 2);
  // 回填写库只占毫秒级权重：耗时 15s 也不该把它当大进度，剩余时间不随等待膨胀
  assert.equal(pRebind.etaMs, Math.round((totalW - 2 * W.rebind) * 1000));

  tr.done("cast");
  const pAfterCast = tr.snapshot(t0 + 18_000);
  assert.equal(pAfterCast.etaMs, Math.round((2 * W.image + W.video) * 1000));

  tr.done("image");
  const pOneImage = tr.snapshot(t0 + 50_000);
  assert.equal(pOneImage.doneSteps, 4);
  assert.equal(pOneImage.percent, Math.round(((W.cast + 2 * W.rebind + W.image) / totalW) * 100));
  assert.equal(pOneImage.etaMs, Math.round((W.image + W.video) * 1000));

  // 刻意不完成最后一个单位：百分比必须封顶 99
  tr.done("image");
  const pAlmost = tr.snapshot(t0 + 90_000);
  assert.equal(pAlmost.percent, Math.round(((W.cast + 2 * W.rebind + 2 * W.image) / totalW) * 100));
  assert.equal(pAlmost.etaMs, Math.round(W.video * 1000));

  tr.done("video");
  const pDone = tr.snapshot(t0 + 100_000);
  assert.equal(pDone.percent, 100);
  assert.equal(pDone.etaMs, 0);
  assert.equal(pDone.doneSteps, 6);

  // 权重接近完成但仍有剩余时，四舍五入到 100 也必须压回 99
  const cap = new prog.OneTakeTracker({ images: 200 }, t0);
  cap.done("image", 199);
  assert.equal(cap.snapshot(t0 + 1_000).percent, 99);
});

test("OneTakeTracker：阶段目标校正只调总量；无预案时总量从 0 逐步建立", () => {
  const t0 = 5_000_000;
  const W = prog.UNIT_WEIGHT;
  const tr = new prog.OneTakeTracker({ images: 4 }, t0);
  assert.equal(tr.snapshot(t0).totalSteps, 4);
  assert.equal(tr.snapshot(t0).etaMs, Math.round(4 * W.image * 1000));
  tr.plan("image", 2);
  assert.equal(tr.snapshot(t0).totalSteps, 2, "实际目标少于预案时总量下调");
  assert.equal(tr.snapshot(t0).etaMs, Math.round(2 * W.image * 1000));

  const bare = new prog.OneTakeTracker(undefined, t0);
  assert.equal(bare.snapshot(t0).percent, null, "没有总量时不显示百分比");
  assert.equal(bare.snapshot(t0).etaMs, null);
  bare.plan("image", 2);
  bare.done("image");
  const p = bare.snapshot(t0 + 5_000);
  assert.equal(p.totalSteps, 2);
  assert.equal(p.percent, 50);
  assert.equal(p.etaMs, Math.round(W.image * 1000));
});

test("progressLine：拼出已完成步数 / 百分比 / 预计还需", () => {
  const t0 = 9_000_000;
  const tr = new prog.OneTakeTracker({ rebind: 1, images: 1 }, t0);
  tr.done("rebind");
  const p = tr.snapshot(t0 + 10_000);
  const line = prog.progressLine(p);
  assert.match(line, /已完成 1\/2 步/);
  assert.match(line, /0%/);
  assert.match(line, /预计还需 32s/);
  const empty = new prog.OneTakeTracker(undefined, t0).snapshot(t0);
  assert.equal(prog.progressLine(empty), "");

  // 失败/停止后：保留已完成步数与百分比，改用「已中止」，不再挂着「预计还需」
  const halted = prog.progressLine({ ...p, halted: true });
  assert.match(halted, /已完成 1\/2 步/);
  assert.match(halted, /0%/);
  assert.match(halted, /已中止/);
  assert.ok(!halted.includes("预计还需"), "中止后不得再显示预计还需");
  const action = fs.readFileSync(path.join(root, "src/components/storyboard/OneTakeAction.tsx"), "utf8");
  assert.ok(action.includes("halted: true"), "一键成片失败/停止后把进度标为已中止");
});

test("接入契约：任务台账 / 消息中心 / 细条 / 一键成片都用了统一估算口径", () => {
  const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
  const derived = read("src/views/jobs/useJobsDerived.ts");
  assert.ok(derived.includes("etaOfJob") && derived.includes("etaText"), "任务台账 ETA/进度走 eta.ts");
  assert.ok(derived.includes("metrics.kindAvg"), "按同类任务历史均值估算");

  const table = read("src/views/jobs/sections/table/JobsTableBody.tsx");
  assert.ok(table.includes("约 ${prog}%"), "执行中百分比必须带「约」字");
  assert.ok(read("src/components/RunBar.tsx").includes("etaSuffix"), "运行细条显示预计还需");
  assert.ok(read("src/components/taskPill/sections/FeedRow.tsx").includes("etaSuffix"), "消息中心行显示预计还需");

  const oneTake = read("src/components/storyboard/OneTakeAction.tsx");
  assert.ok(oneTake.includes("onProgress") && oneTake.includes("progressLine"), "一键成片渲染结构化进度");
  assert.ok(oneTake.includes("hint:"), "确认卡预案数量作为初始总步数");
  const run = read("src/lib/oneTake/run.ts");
  assert.ok(run.includes("new OneTakeTracker") && run.includes("tracker.plan(") && run.includes("tracker.done("));
});
