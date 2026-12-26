// G-27 真·全自动档最小版单测：oneTake 零确认串跑 + 事后待返工清单 + 后端/前端契约。
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
fs.mkdirSync(path.join(root, "temp"), { recursive: true });
const esbuildPath = path.join(root, "node_modules", "esbuild", "bin", "esbuild");
const stubPath = path.join(root, "temp", "g27_api_stub.cjs");
const out = path.join(root, "temp", "g27_oneTakeRun.cjs");

// 用 esbuild 插件把 ../../lib/api 或 ../api 替换成内存桩，测试不触发真实 invoke
const esbuild = createRequire(import.meta.url)(path.join(root, "node_modules", "esbuild"));
fs.writeFileSync(
  stubPath,
  "module.exports = { get api() { return globalThis.__g27_api; } };",
);
await esbuild.build({
  entryPoints: [path.join(root, "src/lib/oneTake/run.ts")],
  bundle: true,
  format: "cjs",
  platform: "node",
  outfile: out,
  plugins: [
    {
      name: "g27-api-stub",
      setup(build) {
        build.onResolve({ filter: /^\.\.\/api$/ }, () => ({ path: stubPath }));
      },
    },
  ],
});
const lib = createRequire(import.meta.url)(out);
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

let rows = [];
let shots = [];
const apiStub = {
  upsert: async (table, row) => rows.push({ table, ...row }),
  imageGenerate: async (id) => {
    if (id === "s2") throw new Error("出图通道超时");
    const s = shots.find((x) => x.id === id);
    if (s) s.image_path = `${id}.png`;
  },
  videoGenerate: async (id) => {
    if (id === "s1") throw new Error("视频通道 503");
    const s = shots.find((x) => x.id === id);
    if (s) s.video_path = `${id}.mp4`;
  },
};
globalThis.__g27_api = apiStub;

const baseCtx = () => ({
  episode: { id: "e1", project_id: "p1", index_no: 1, title: "第1集", script: "开场。人物进场。" },
  project: { id: "p1", title: "测试", style_prompt: "电影感" },
  characters: [{ id: "c1", name: "甲", appearance: "黑衣" }],
  shots,
});

const hooks = () => ({
  onStep: () => {},
  reload: async () => shots.map((s) => ({ ...s })),
});

test("dedupeRework 按镜头号+原因去重", () => {
  const items = [
    { shot_no: "S01", reason: "出图失败", advice: "重试" },
    { shot_no: "S01", reason: "出图失败", advice: "重试" },
    { shot_no: "S02", reason: "生视频失败", advice: "重生成" },
  ];
  assert.equal(lib.dedupeRework(items).length, 2);
});

test("零确认档：单步失败不打断，跑完产出集中待返工清单", async () => {
  rows = [];
  shots = [
    { id: "s1", episode_id: "e1", index_no: 1, description: "甲走进房间", character_ids: '["c1"]' },
    { id: "s2", episode_id: "e1", index_no: 2, description: "乙抬头", character_ids: "[]" },
    { id: "s3", episode_id: "e1", index_no: 3, description: "全景", character_ids: '["c1"]', image_path: "s3.png", video_path: "s3.mp4" },
  ];
  const collected = [];
  const r = await lib.runOneTake(baseCtx(), {
    ...hooks(),
    onRework: (x) => collected.push(x),
  });
  assert.equal(r.ok, true, "零确认档不应被单步失败中断");
  assert.equal(r.images, 1, "s1 出图成功、s2 出图失败");
  assert.equal(r.videos, 0, "s1 生视频失败");
  assert.ok(r.rework.length >= 2);
  assert.ok(r.rework.some((x) => x.shot_no === "S01" && x.reason === "生视频失败"));
  assert.ok(r.rework.some((x) => x.shot_no === "S02" && x.reason === "出图失败"));
  assert.deepEqual(collected, r.rework);
  assert.ok(r.text.includes("待返工"));
});

test("常规档仍保留单步失败即停与模型确认钩子", async () => {
  shots = [
    { id: "s1", episode_id: "e1", index_no: 1, description: "甲走进房间", character_ids: '["c1"]' },
    { id: "s2", episode_id: "e1", index_no: 2, description: "乙抬头", character_ids: "[]" },
  ];
  let asked = false;
  const r = await lib.runOneTake(baseCtx(), {
    ...hooks(),
    confirmCast: async () => { asked = true; return null; },
  });
  assert.equal(asked, true);
  assert.equal(r.ok, false, "常规档出图失败应立刻停");
  assert.equal(r.images, 1);
});

test("后端命令 + 前端开关 + 成本护栏接入齐全", () => {
  const main = read("src-tauri/src/main.rs");
  const rs = read("src-tauri/src/auto_take.rs");
  const ui = read("src/components/storyboard/OneTakeAction.tsx");
  const client = read("src/lib/api/clients/project.ts");
  assert.ok(main.includes("mod auto_take;"));
  assert.ok(main.includes("auto_take::auto_take_rework_report"));
  assert.ok(rs.includes("auto_take_rework_report"));
  assert.ok(ui.includes("我只要成片（零确认）"));
  assert.ok(ui.includes("costGuardCheck"));
  assert.ok(ui.includes("autoTakeReworkReport"));
  assert.ok(client.includes("auto_take_rework_report"));
  assert.ok(!ui.includes("window.confirm"));
});
