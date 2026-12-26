// NF-07 分镜模板库单测：前端纯函数 + 命令/页面接入契约静态扫描。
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
const out = path.join(root, "temp", "nf07_shot_templates.cjs");
execSync(`node "${esbuild}" src/lib/shotTemplates.ts --bundle --format=cjs --platform=node --outfile="${out}"`, {
  cwd: root,
  stdio: "pipe",
});
const mod = createRequire(import.meta.url)(out);
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

const tpl = (over = {}) => ({
  id: "hook3",
  name: "3 秒钩子型",
  tagline: "开头 3 秒就要抓人",
  beat: "hook",
  default_shots: 6,
  beats: ["钩子", "定场", "推进", "反转", "悬念收尾"],
  notes: "前 2 镜各 3 秒",
  ...over,
});

const skeleton = (over = {}) => ({
  episode_id: "e1",
  index_no: 7,
  shot_size: "大特写",
  camera: "急推",
  duration_sec: 3,
  emotion: "紧张",
  action: "开场 1 秒内抛出一个反常画面",
  beat: "钩子",
  ...over,
});

test("sortTemplates 按默认镜数升序 + id 稳定", () => {
  const a = tpl({ id: "suspense", default_shots: 8 });
  const b = tpl({ id: "hook3", default_shots: 6 });
  const c = tpl({ id: "flat", default_shots: 6 });
  const sorted = mod.sortTemplates([a, b, c]);
  assert.deepEqual(
    sorted.map((t) => t.id),
    ["flat", "hook3", "suspense"],
  );
  assert.deepEqual(mod.sortTemplates(null), []);
});

test("templateSummary 文案", () => {
  assert.equal(mod.templateSummary(tpl()), "6 镜 · 钩子 / 定场 / 推进 / 反转 / 悬念收尾");
  assert.equal(mod.templateSummary(tpl({ beats: [] })), "6 镜");
  assert.equal(mod.templateSummary(null), "");
});

test("validateCount 校验镜数", () => {
  assert.equal(mod.validateCount(0), "");
  assert.equal(mod.validateCount(6), "");
  assert.equal(mod.validateCount(40), "");
  assert.equal(mod.validateCount(41), "单次套用最多 40 个骨架镜头");
  assert.equal(mod.validateCount(-1), "镜数不能为负数");
  assert.equal(mod.validateCount(3.5), "镜数必须是整数");
});

test("applyMessage 回执文案（不覆盖既有镜头）", () => {
  assert.equal(mod.applyMessage(null), "");
  assert.equal(mod.applyMessage({ ok: false, created: 0, start_index: 0, existing_kept: 0 }), "套用失败");
  assert.equal(
    mod.applyMessage({ ok: true, created: 6, start_index: 3, existing_kept: 2 }),
    "已追加第 3~8 镜（6 个骨架镜头，既有 2 镜未改）",
  );
  assert.equal(mod.applyMessage({ ok: true, created: 0, start_index: 0, existing_kept: 4 }), "没有生成任何骨架镜头");
});

test("skeletonLine 与 newIndexRange", () => {
  assert.equal(mod.skeletonLine(skeleton()), "第 7 镜 · 大特写 · 急推 · 3 秒 · 紧张");
  assert.deepEqual(mod.newIndexRange({ ok: true, created: 6, start_index: 3 }), { from: 3, to: 8 });
  assert.equal(mod.newIndexRange({ ok: true, created: 0, start_index: 3 }), null);
  assert.equal(mod.newIndexRange(null), null);
});

test("接入契约：Rust 命令已注册 + 前端客户端/卡片/分镜页挂载就位", () => {
  const main = read("src-tauri/src/main.rs");
  assert.ok(main.includes("mod shot_template;"), "main.rs 应注册 mod shot_template");
  assert.ok(main.includes("shot_template::shot_template_list"));
  assert.ok(main.includes("shot_template::shot_template_apply"));

  const client = read("src/lib/api/clients/production.ts");
  assert.ok(client.includes("shot_template_list"));
  assert.ok(client.includes("shot_template_apply"));

  const card = read("src/views/storyboard/sections/ShotTemplateCard.tsx");
  assert.ok(card.includes("api.shotTemplateList"));
  assert.ok(card.includes("api.shotTemplateApply"));
  assert.ok(card.includes("套用模板生成骨架"));

  const shell = read("src/views/storyboard/sections/StoryboardShell.tsx");
  assert.ok(shell.includes("ShotTemplateCard"), "分镜页应挂载 ShotTemplateCard");
  assert.ok(shell.includes("onApplied={props.load}"), "套用后应刷新镜头列表");
});
