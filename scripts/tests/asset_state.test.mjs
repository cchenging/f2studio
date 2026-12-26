// 资产状态单测（spec 2026-12-21 §3.1/§4）：node --test scripts/tests/*.test.mjs
//
// 与 parse_plan.test.mjs 同一套做法：esbuild（node 直接调 JS 入口，不用 npx）把 src/lib/assetState.ts 转 cjs 再 require，
// 零新增依赖、不改生产代码。assetState 是纯函数，不需要 localStorage 之类的环境。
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
const outFile = path.join(outDir, "asset_state_test.cjs");
execSync(`node node_modules/esbuild/bin/esbuild src/lib/assetState.ts --format=cjs --platform=node --outfile="${outFile}"`, {
  cwd: root,
  stdio: "pipe",
});
const require = createRequire(import.meta.url);
const { assetState, isValidPrompt, needsAnchor, countNeedingAnchor, stateLabel, planGenerate, summarizeFillResult } = require(outFile);

test("三态判定：提示词齐 / 只有设定 / 全缺", () => {
  // 提示词有值 → anchor：不需要再补提示词，也能出图
  const anchor = assetState({ sheet_prompt: "暗红铁皮保温箱，掉漆，边角磕碰", appearance: "旧箱" });
  assert.deepEqual(anchor, { anchorReady: true, canGen: true, state: "anchor" });
  assert.equal(stateLabel(anchor.state), "提示词已填");

  // 提示词空但设定有值 → appearanceOnly：仍可出图（后端以设定兜底），但要先补提示词
  const onlyAppearance = assetState({ sheet_prompt: "  ", appearance: "旧铁皮保温箱" });
  assert.deepEqual(onlyAppearance, { anchorReady: false, canGen: true, state: "appearanceOnly" });
  assert.equal(stateLabel(onlyAppearance.state), "提示词缺 · 有设定");

  // 两者都空 → none：既不能出图也没有可补提示词的原料
  const none = assetState({ sheet_prompt: "", appearance: "" });
  assert.deepEqual(none, { anchorReady: false, canGen: false, state: "none" });
  assert.equal(stateLabel(none.state), "全缺");

  // 字段缺失/undefined 与空串等价，不许抛错
  assert.equal(assetState({}).state, "none");
});

test("needsAnchor：还有缺提示词就 true，全齐/空数组都 false", () => {
  const full = [{ sheet_prompt: "深灰立领外套，左肩磨白" }, { sheet_prompt: "深灰立领外套，左肩磨白", appearance: "设定" }];
  assert.equal(needsAnchor(full), false);

  const mixed = [{ sheet_prompt: "深灰立领外套，左肩磨白" }, { sheet_prompt: "", appearance: "设定" }];
  assert.equal(needsAnchor(mixed), true);
  assert.equal(countNeedingAnchor(mixed), 1);

  // 道具页实测形态：4 条提示词空、设定有值 → 自动分析必须可点
  const props = Array.from({ length: 4 }, () => ({ sheet_prompt: "", appearance: "旧铁皮箱" }));
  assert.equal(needsAnchor(props), true);
  assert.equal(countNeedingAnchor(props), 4);

  assert.equal(needsAnchor([]), false);
});

test("planGenerate：缺图且缺提示词 → 两段式；缺图但提示词齐 → 直接出图；无缺图 → 什么都不做", () => {
  const rows = [
    { id: "p1", sheet_prompt: "" }, // 缺提示词 + 缺图
    { id: "p2", sheet_prompt: "深灰立领外套，左肩磨白" }, // 有提示词 + 缺图
    { id: "p3", sheet_prompt: "深灰立领外套，左肩磨白" }, // 有提示词 + 已有图（不在 missing 里）
  ];

  const twoStage = planGenerate(rows, ["p1", "p2"]);
  assert.equal(twoStage.mode, "anchorThenGen");
  assert.deepEqual(twoStage.targets, ["p1", "p2"]);
  assert.deepEqual(twoStage.anchorTargets, ["p1"]);

  // 有缺图但提示词齐 → 直接出图，不再补提示词
  const direct = planGenerate(rows, ["p2"]);
  assert.equal(direct.mode, "direct");
  assert.deepEqual(direct.targets, ["p2"]);
  assert.deepEqual(direct.anchorTargets, []);

  // 无缺图 → none（按钮应禁用）
  const none = planGenerate(rows, []);
  assert.equal(none.mode, "none");
  assert.deepEqual(none.targets, []);

  // 传入不存在的 id 时忽略，不制造幽灵目标
  const ghost = planGenerate(rows, ["nope"]);
  assert.equal(ghost.mode, "none");
  assert.deepEqual(ghost.targets, []);
});

test("提示词有效性：纯符号 / 过短 / 单字符重复判无效，正常中文通过", () => {
  assert.equal(isValidPrompt("····················"), false, "纯符号必须判无效");
  assert.equal(isValidPrompt("短"), false, "过短必须判无效");
  assert.equal(isValidPrompt("      "), false, "空白必须判无效");
  assert.equal(isValidPrompt("aaaaaaaa"), false, "单字符重复必须判无效");
  assert.equal(isValidPrompt("深灰立领外套，左肩磨白，袖口卷起"), true);

  // 存量脏值兜底：脏提示词按「缺提示词」处理，按钮应走「先补提示词再出图」
  const dirty = assetState({ sheet_prompt: "····················", appearance: "" });
  assert.equal(dirty.anchorReady, false);
  assert.equal(dirty.canGen, false);
  assert.equal(dirty.state, "none");

  // 脏提示词 + 有设定 → 仍是 appearanceOnly（可出图，但要先补提示词）
  const dirtyWithDesc = assetState({ sheet_prompt: "····················", appearance: "旧铁皮箱" });
  assert.equal(dirtyWithDesc.anchorReady, false);
  assert.equal(dirtyWithDesc.canGen, true);
  assert.equal(dirtyWithDesc.state, "appearanceOnly");

  // 脏值不会被当成「提示词齐」→ planGenerate 必须走两段式
  const plan = planGenerate([{ id: "p1", sheet_prompt: "····················" }], ["p1"]);
  assert.equal(plan.mode, "anchorThenGen");
  assert.deepEqual(plan.anchorTargets, ["p1"]);
});

test("失败原因汇总：全成功 / 有失败 / 超过三条只取前三条", () => {
  assert.equal(summarizeFillResult({ ok: 4, fail: 0 }), "补了 4 条提示词");

  const one = summarizeFillResult({ ok: 1, fail: 1, reasons: ["铁皮箱：内容全是符号，判定为无效"] });
  assert.equal(one, "补提示词 1 条成功，1 条失败：铁皮箱：内容全是符号，判定为无效");

  const many = summarizeFillResult({
    ok: 0,
    fail: 4,
    reasons: ["A：模型返回空内容", "B：内容过短（3 字，至少 8 字）", "C：接口报错：502", "D：第四条原因"],
  });
  assert.ok(many.startsWith("补提示词 0 条成功，4 条失败："));
  assert.ok(many.includes("A：模型返回空内容") && many.includes("C：接口报错：502"));
  assert.ok(!many.includes("D：第四条原因"), "只取前三条原因");

  // 没有原因时也不能出现悬空的冒号
  assert.equal(summarizeFillResult({ ok: 0, fail: 2 }), "补提示词 0 条成功，2 条失败");
});
