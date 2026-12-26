// 连戏审查步骤单测：锁定 review 在流水线中的位置（出图前、分镜后），
// 以及全季剧本/分镜输入拼装（分隔符、集号、镜号、提示词字段）。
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
const outFile = path.join(outDir, "reviewStep_test.cjs");
// pipeline.ts 会经 api.ts 间接用到 Vite 专有的 import.meta.glob（浏览器模式读技能包 md），
// 在纯 Node 里没有该 API；用 esbuild --define 换成一个返回空对象的 stub，纯逻辑测试用不到技能包原文。
execSync(`node node_modules/esbuild/bin/esbuild src/lib/pipeline.ts --bundle --format=cjs --platform=node --define:import.meta.glob=__globStub --banner:js="var __globStub = () => ({});" --outfile="${outFile}"`, {
  cwd: root,
  stdio: "pipe",
});
const require = createRequire(import.meta.url);
const { PIPELINE_STEPS, buildReviewInputs } = require(outFile);

test("review 步骤位于 shots 与 images 之间，且 scope 为 project", () => {
  const keys = PIPELINE_STEPS.map((s) => s.key);
  const reviewIdx = keys.indexOf("review");
  const shotsIdx = keys.indexOf("shots");
  const imagesIdx = keys.indexOf("images");
  assert.ok(reviewIdx >= 0, "PIPELINE_STEPS 必须包含 review");
  assert.ok(shotsIdx >= 0 && imagesIdx >= 0, "shots / images 必须存在");
  assert.ok(shotsIdx < reviewIdx, `review 必须在 shots 之后（shots=${shotsIdx}, review=${reviewIdx}）`);
  assert.ok(reviewIdx < imagesIdx, `review 必须在 images 之前（review=${reviewIdx}, images=${imagesIdx}）`);
  const reviewStep = PIPELINE_STEPS[reviewIdx];
  assert.equal(reviewStep.scope, "project", "review 必须是项目级步骤");
  assert.equal(reviewStep.label, "连戏审查");
});

test("buildReviewInputs 按集号排序并用 --- 第N集 --- 拼接多集剧本", () => {
  const eps = [
    { id: "e2", index_no: 2, title: "第二集", script: "第二集正文" },
    { id: "e1", index_no: 1, title: "第一集", script: "第一集正文" },
  ];
  const { scripts } = buildReviewInputs(eps, []);
  assert.equal(scripts, "--- 第1集 ---\n\n第一集正文\n\n--- 第2集 ---\n\n第二集正文");
  assert.ok(scripts.includes("--- 第1集 ---"));
  assert.ok(scripts.includes("--- 第2集 ---"));
});

test("buildReviewInputs 把分镜序列化为 JSON：含集号/镜号/场景与提示词字段，并按集号→镜号排序", () => {
  const eps = [
    { id: "e1", index_no: 1, title: "第一集", script: "正文一" },
    { id: "e2", index_no: 2, title: "第二集", script: "正文二" },
  ];
  // 故意乱序传入：第 2 集镜 2 → 第 1 集镜 2 → 第 1 集镜 1
  const shots = [
    { episode_id: "e2", index_no: 2, scene: "天台", description: "第二集第二镜", dialogue: "甲：走", prompt: "出图A" },
    { episode_id: "e1", index_no: 2, scene: "巷口", description: "第一集第二镜", prompt: "出图B" },
    { episode_id: "e1", index_no: 1, scene: "便利店", description: "第一集第一镜", dialogue: "乙：来", prompt: "出图C" },
  ];
  const { shots_json } = buildReviewInputs(eps, shots);
  const rows = JSON.parse(shots_json);
  assert.equal(rows.length, 3);
  assert.deepEqual(
    rows.map((r) => [r.episode_index, r.index_no]),
    [[1, 1], [1, 2], [2, 2]],
  );
  assert.equal(rows[0].scene, "便利店");
  assert.equal(rows[0].description, "第一集第一镜");
  assert.equal(rows[0].dialogue, "乙：来");
  assert.equal(rows[0].image_prompt, "出图C");
  assert.ok(rows.every((r) => "video_prompt" in r), "每镜必须带 video_prompt 字段供后端逐镜核对");
});

test("buildReviewInputs 过滤软删镜头，空正文集不进入 scripts", () => {
  const eps = [
    { id: "e1", index_no: 1, title: "第一集", script: "有正文" },
    { id: "e2", index_no: 2, title: "第二集", script: "" },
  ];
  const shots = [
    { episode_id: "e1", index_no: 1, scene: "室内" },
    { episode_id: "e1", index_no: 2, deleted_at: "2026-01-01", scene: "已删" },
  ];
  const { scripts, shots_json } = buildReviewInputs(eps, shots);
  assert.ok(!scripts.includes("第2集"), "空正文集不应出现在脚本拼接里");
  assert.equal(JSON.parse(shots_json).length, 1, "软删镜头必须被过滤");
});
