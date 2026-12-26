// NF-09 出图生视频参数配方单测：前端纯函数 + 命令/页面接入契约静态扫描。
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
const out = path.join(root, "temp", "nf09_shot_recipe.cjs");
execSync(`node "${esbuild}" src/lib/shotRecipe.ts --bundle --format=cjs --platform=node --outfile="${out}"`, {
  cwd: root,
  stdio: "pipe",
});
const mod = createRequire(import.meta.url)(out);
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

const recipe = (over = {}) => ({
  key: "k1",
  kind: "image",
  provider_id: "prov-a",
  model: "m-1",
  size: "1024x1024",
  duration_sec: 0,
  prompt: "a hero 主角 standing in the rain",
  source_job_id: "j1",
  source_shot_id: "s1",
  completed_at: "2026-12-26T10:00:05",
  saved_at: "2026-12-26T22:00:00",
  ...over,
});

test("recipeKindLabel / recipeParamsLine", () => {
  assert.equal(mod.recipeKindLabel("image"), "出图配方");
  assert.equal(mod.recipeKindLabel("video"), "生视频配方");
  assert.equal(mod.recipeParamsLine(recipe()), "通道 prov-a · 模型 m-1 · 1024x1024");
  assert.equal(
    mod.recipeParamsLine(recipe({ kind: "video", size: "", duration_sec: 6 })),
    "通道 prov-a · 模型 m-1 · 6 秒",
  );
  // 无通道时写「自动」
  assert.equal(mod.recipeParamsLine(recipe({ provider_id: "" })), "通道 （自动） · 模型 m-1 · 1024x1024");
});

test("recipePromptPreview / recipeSummary", () => {
  assert.equal(mod.recipePromptPreview(recipe({ prompt: "x".repeat(100) }), 20), "xxxxxxxxxxxxxxxxxxxx…");
  assert.equal(mod.recipePromptPreview(recipe({ prompt: "   " })), "（无提示词）");
  assert.equal(mod.recipeSummary(0, ""), "暂无配方");
  assert.equal(mod.recipeSummary(3, "2026-12-26T22:00:00"), "3 条配方 · 最近更新 2026-12-26T22:00:00");
});

test("captureMessage / applyMessage 回执文案", () => {
  assert.equal(mod.captureMessage({ ok: true, scanned: 0, total: 0 }), "没有可抽取的成功任务");
  assert.equal(
    mod.captureMessage({ ok: true, scanned: 2, total: 5 }),
    "已从 2 条成功任务抽取配方（清单共 5 条）",
  );
  assert.equal(mod.captureMessage({ ok: true, scanned: 0, total: 0, message: "当前没有成功的出图/生视频任务可抽取配方" }), "当前没有成功的出图/生视频任务可抽取配方");
  assert.equal(
    mod.applyMessage({ ok: true, kind: "image", provider_id: "prov-a", size: "1024x1024", duration_sec: 0 }),
    "已套用出图配方：prov-a · 1024x1024",
  );
  assert.equal(
    mod.applyMessage({ ok: true, kind: "video", provider_id: "prov-a", size: "", duration_sec: 6 }),
    "已套用生视频配方：prov-a · 6 秒",
  );
  assert.equal(mod.applyMessage(null), "");
});

test("canApplyRecipe 只对有效配方放行", () => {
  assert.equal(mod.canApplyRecipe(recipe()), true);
  assert.equal(mod.canApplyRecipe(recipe({ prompt: "" })), true, "有参数无提示词也能套用参数");
  assert.equal(mod.canApplyRecipe(recipe({ prompt: "", provider_id: "", size: "", duration_sec: 0 })), false);
  assert.equal(mod.canApplyRecipe(null), false);
});

test("containsSecretShape 能识别残留明文密钥形态（正常应为 false）", () => {
  assert.equal(mod.containsSecretShape("a hero 主角 standing in the rain"), false);
  assert.equal(mod.containsSecretShape("api_key=sk-live-1234567890abcdef"), true);
  assert.equal(mod.containsSecretShape("Bearer tok-abcdef1234567890"), true);
});

test("接入契约：Rust 命令已注册 + 前端客户端/卡片/分镜页挂载就位", () => {
  const main = read("src-tauri/src/main.rs");
  assert.ok(main.includes("mod shot_recipe;"), "main.rs 应注册 mod shot_recipe");
  assert.ok(main.includes("shot_recipe::shot_recipe_capture"));
  assert.ok(main.includes("shot_recipe::shot_recipe_save"));
  assert.ok(main.includes("shot_recipe::shot_recipe_list"));
  assert.ok(main.includes("shot_recipe::shot_recipe_apply"));
  assert.ok(main.includes("shot_recipe::shot_recipe_delete"));

  const client = read("src/lib/api/clients/production.ts");
  assert.ok(client.includes("shot_recipe_capture"));
  assert.ok(client.includes("shot_recipe_save"));
  assert.ok(client.includes("shot_recipe_list"));
  assert.ok(client.includes("shot_recipe_apply"));
  assert.ok(client.includes("shot_recipe_delete"));

  const card = read("src/views/storyboard/sections/ShotRecipeCard.tsx");
  assert.ok(card.includes("api.shotRecipeCapture"));
  assert.ok(card.includes("api.shotRecipeApply"));
  // PRD 7.5 入口收敛：一键套用不再直调图像/视频命令，改走 gotoWorkspace 跳主入口
  assert.ok(card.includes("gotoWorkspace"), "一键套用应走 gotoWorkspace 跳转主入口");
  assert.ok(!card.includes("api.imageGenerate("), "配方卡不应再直调 image_generate");
  assert.ok(!card.includes("api.videoGenerate("), "配方卡不应再直调 video_generate");

  const shell = read("src/views/storyboard/sections/StoryboardShell.tsx");
  assert.ok(shell.includes("ShotRecipeCard"), "分镜页应挂载 ShotRecipeCard");
  assert.ok(shell.includes("selectedShotId={String(props.selId ?? \"\")}"), "应把当前选中镜传给配方卡");
});
