// G-30 观众视角预演单测：前端纯函数 + UI/接口接入契约静态扫描。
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
const out = path.join(root, "temp", "g30_audience_preview.cjs");
execSync(`node "${esbuild}" src/lib/audiencePreview.ts --bundle --format=cjs --platform=node --outfile="${out}"`, {
  cwd: root,
  stdio: "pipe",
});
const mod = createRequire(import.meta.url)(out);
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

test("钩子强度：四类信号命中与平淡开场建议", () => {
  const strong = mod.hookEval("为什么凌晨三点，他竟然还活着？只剩最后 10 秒，真相没人知道。");
  assert.ok(strong.hits.question.length > 0);
  assert.ok(strong.hits.conflict.length > 0);
  assert.ok(strong.hits.number.length > 0);
  assert.ok(strong.hits.suspense.length > 0);
  assert.ok(strong.score >= 80);
  const flat = mod.hookEval("小明早上起床，吃了早餐，去上学。");
  assert.ok(flat.score < 50);
  assert.ok(flat.advice.length >= 3);
});

test("前 3 秒信息量：字数与切镜密度", () => {
  const v = mod.openingEval(["门突然被撞开", "他手里的箱子裂开，露出一份秘密文件"]);
  assert.equal(v.cuts, 2);
  assert.ok(v.chars > 10);
  assert.ok(v.score >= 85);
  const empty = mod.openingEval([]);
  assert.ok(empty.advice.some((s) => s.includes("只有一个镜头")));
});

test("节奏：时长方差与超长镜标记", () => {
  const steady = mod.paceEval([4, 4.5, 4]);
  const uneven = mod.paceEval([1.5, 11, 2]);
  assert.equal(uneven.overlong_shots.length, 1);
  assert.equal(uneven.overlong_shots[0].shot_no, "S02");
  assert.ok(steady.score > uneven.score);
});

test("结尾引导：悬念高于平收", () => {
  const good = mod.endingEval("他推开门，发现座位上坐着另一个自己。这到底是怎么回事？下集揭晓。");
  const flat = mod.endingEval("他推开门，然后剧终。");
  assert.ok(good.score > flat.score);
});

test("整篇确定性 + 最多三条中文建议", () => {
  const s = "为什么他会在凌晨三点回来？门被撞开，只剩 10 秒。\n他掏出秘密文件，真相没人知道。\n镜头切到空房间。\n究竟是谁关掉了灯？下集待续。";
  const a = mod.evaluateAudiencePreview(s, [2, 4, 9]);
  const b = mod.evaluateAudiencePreview(s, [2, 4, 9]);
  assert.deepEqual(a, b);
  assert.ok(a.suggestions.length > 0 && a.suggestions.length <= 3);
  assert.equal(a.pace.overlong_shots.length, 1);
  assert.ok(a.total >= 0 && a.total <= 100);
});

test("UI 与命令接入契约", () => {
  const card = read("src/views/writing/script/sections/AudiencePreviewCard.tsx");
  assert.ok(card.includes("观众视角预演") && card.includes("三条改写建议"));
  const sec = read("src/views/writing/sections/ScriptSection.tsx");
  assert.ok(sec.includes("AudiencePreviewCard"));
  const client = read("src/lib/api/clients/script.ts");
  assert.ok(client.includes("audiencePreview") && client.includes("audience_preview"));
  const backend = read("src-tauri/src/audience_preview.rs");
  assert.ok(backend.includes("hook_eval") && backend.includes("pace_eval"));
});
