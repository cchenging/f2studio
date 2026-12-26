// 统一就绪视图（productionView）单测：锁定「向导 / 成片缺项」共用口径。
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
const outFile = path.join(outDir, "productionView_test.cjs");
execSync(`node node_modules/esbuild/bin/esbuild src/lib/productionView.ts --bundle --format=cjs --platform=node --outfile="${outFile}"`, {
  cwd: root,
  stdio: "pipe",
});
const require = createRequire(import.meta.url);
const { idxList, deriveGaps, deriveTodos, deriveProductionView } = require(outFile);

/** 造一个镜头：dims 决定它处于哪一维缺项 */
function shot(index_no, dims) {
  return { index_no, dims: { content: "scripted", binding: "bound", casting: "cast_ready", image: "image_ok", adopt: "auto", audio: "n/a", video: "video_ok", ...dims } };
}

/** 造一份引擎 plan：默认 2 镜全就绪 */
function plan(overrides = {}) {
  const shots = overrides.shots ?? [shot(1, {}), shot(2, {})];
  return {
    ok: true,
    episode_id: "ep1",
    project_id: "p1",
    script_hash: "h",
    shots,
    stats: {
      total: shots.length,
      scripted: shots.length,
      bound: shots.length,
      cast_ready: shots.length,
      image_ok: shots.length,
      image_draft: 0,
      no_image: 0,
      audio_ok: 0,
      video_ok: shots.length,
      can_compose: shots.length,
      unbound: 0,
      ...(overrides.stats ?? {}),
    },
    steps: overrides.steps ?? [],
    blocked: overrides.blocked ?? false,
    can_compose: overrides.can_compose ?? true,
  };
}

function step(kind, count, items = [], extra = {}) {
  return { kind, label: kind, count, blocked: false, items, ...extra };
}

test("idxList：按镜号补零，超过上限加省略号", () => {
  assert.equal(idxList([shot(1, {}), shot(3, {}), shot(12, {})]), "01 03 12");
  const many = Array.from({ length: 10 }, (_, i) => shot(i + 1, {}));
  assert.equal(idxList(many, 3), "01 02 03 …");
});

test("deriveGaps：全就绪时不产生任何缺口", () => {
  assert.deepEqual(deriveGaps(plan(), true), []);
});

test("deriveGaps：缺正文 → script 缺口，跳剧本页", () => {
  const gaps = deriveGaps(plan(), false);
  assert.equal(gaps.length, 1);
  assert.equal(gaps[0].key, "script");
  assert.equal(gaps[0].goto, "script");
});

test("deriveGaps：定妆缺口以引擎 casting step 为准（不是 image_draft）", () => {
  const p = plan({ steps: [step("casting", 2, ["陈小满", "林越"])] });
  const gaps = deriveGaps(p, true);
  const casting = gaps.find((g) => g.key === "casting");
  assert.ok(casting, "应产生 casting 缺口");
  assert.equal(casting.label, "缺参考图 2 人");
  assert.equal(casting.goto, "casting");
  assert.match(casting.detail, /陈小满/);
});

test("deriveGaps：草案静帧单列为 draft 缺口（提示用，goto=casting）", () => {
  const p = plan({ shots: [shot(1, { image: "image_draft" }), shot(2, {})], stats: { image_draft: 1, image_ok: 1 } });
  const gaps = deriveGaps(p, true);
  assert.equal(gaps.find((g) => g.key === "draft")?.goto, "casting");
});

test("deriveGaps：no_image / no_audio / no_video 分别落到 shoot 页", () => {
  const p = plan({
    shots: [shot(1, { image: "no_image", video: "no_video", audio: "no_audio" }), shot(2, {})],
    stats: { no_image: 1, video_ok: 1, audio_ok: 0 },
  });
  const gaps = deriveGaps(p, true);
  assert.ok(gaps.some((g) => g.key === "frame" && g.goto === "shoot"));
  assert.ok(gaps.some((g) => g.key === "audio" && g.goto === "shoot"));
  assert.ok(gaps.some((g) => g.key === "video" && g.goto === "shoot"));
});

test("deriveTodos：原样投影引擎 steps，只补 goto 映射", () => {
  const steps = [
    step("rebind", 1, [1]),
    step("anchor", 2, ["A", "B"]),
    step("casting", 1, ["C"]),
    step("image", 3, [1, 2, 3]),
    step("audio", 1, [2], { blocked: true, reason: "先定妆" }),
    step("video", 0),
  ];
  const p = plan({ steps });
  const todos = deriveTodos(p);
  assert.equal(todos.length, steps.length);
  assert.deepEqual(todos.map((t) => t.goto), ["storyboard", "casting", "casting", "shoot", "shoot", "shoot"]);
  assert.equal(todos[4].blocked, true);
  assert.equal(todos[4].reason, "先定妆");
  assert.deepEqual(todos[1].items, ["A", "B"]);
});

test("deriveProductionView：canCompose / blocked / total 与引擎同源", () => {
  const p = plan({ can_compose: false, blocked: true, stats: { total: 5 } });
  const v = deriveProductionView(p, true);
  assert.equal(v.canCompose, false);
  assert.equal(v.blocked, true);
  assert.equal(v.total, 5);
  assert.deepEqual(v.todos, deriveTodos(p));
  assert.deepEqual(v.gaps, deriveGaps(p, true));
});

test("口径一致性：casting step 有缺而 image_draft=0 时，仍报告定妆缺口", () => {
  // 这是修复前的 bug：成片页过去只看 image_draft，会漏报「有角色没定妆」。
  const p = plan({ steps: [step("casting", 1, ["未定妆角色"])], stats: { image_draft: 0 } });
  const v = deriveProductionView(p, true);
  assert.ok(v.gaps.some((g) => g.key === "casting"));
  assert.equal(v.gaps.find((g) => g.key === "casting").label, "缺参考图 1 人");
});
