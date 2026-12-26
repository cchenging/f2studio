// 统一体检中心单测（B2-03 / D-04 / G-14）。
//
// 目标：五处口径（videoGate / HealthBar 四节点 / AssetsNotices / compose_skips_draft /
// assets::readiness）合并后，状态词只允许来自 lib/health/tokens.ts 的 6 个词，
// 且同一件事不再换词说（草稿图 / 草案 / 参考待绑定 一律归到「图为草案」）。
//
// 做法同 video_gate.test.mjs：esbuild 把 TS 打成 cjs 再 require（tokens 被 report 相对引用，故加 --bundle）。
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
const outFile = path.join(outDir, "health_report_test.cjs");
const esbuild = path.join(root, "node_modules", "esbuild", "bin", "esbuild");
execSync(
  `node "${esbuild}" src/lib/health/report.ts --bundle --format=cjs --platform=node --outfile="${outFile}"`,
  { cwd: root, stdio: "pipe" },
);
const require = createRequire(import.meta.url);
const {
  buildHealthItems,
  buildAssetHealthItems,
  groupHealth,
  healthSummaryText,
  healthItemText,
  healthCounts,
  refMissingChars,
} = require(outFile);
const tokensFile = path.join(outDir, "health_report_tokens.cjs");
execSync(
  `node "${esbuild}" src/lib/health/tokens.ts --bundle --format=cjs --platform=node --outfile="${tokensFile}"`,
  { cwd: root, stdio: "pipe" },
);
const tokens = require(tokensFile);

const WORDS = ["缺角色绑定", "缺参考图", "图为草案", "图已过期", "缺视频", "缺音色"];

test("词表只有 6 个词，顺序固定", () => {
  assert.deepEqual(
    tokens.HEALTH_WORDS.map((w) => w.word),
    WORDS,
  );
});

test("每个词都配一个修复动作，且不出现字段名/函数名外露", () => {
  for (const w of tokens.HEALTH_WORDS) {
    assert.ok(w.fix && w.fix.length > 0, `${w.word} 缺修复动作`);
    for (const bad of ["image_draft", "ref_empty", "draft=1", "stale", "casting_adopted", "readiness"]) {
      assert.ok(!w.fix.includes(bad), `${w.word} 的修复动作里外露了 ${bad}`);
      assert.ok(!w.word.includes(bad));
    }
  }
});

test("六类问题各自命中对应词，聚合顺序按词表", () => {
  const items = buildHealthItems({
    gate: {
      unbound_shots: [{}, {}],
      characters: [
        { name: "林小满", casting_adopted: false },
        { name: "老周", casting_adopted: true },
      ],
    },
    shots: [
      // 草案 + 缺视频 + 有台词没配音
      { index_no: 1, image_path: "/i/1.png", image_draft: 1, dialogue: "你来啦", audio_path: "" },
      // 正文改过（图过期）
      { index_no: 2, image_path: "/i/2.png", source_script_hash: "old", video_path: "/v/2.mp4" },
      // 齐全
      { index_no: 3, image_path: "/i/3.png", source_script_hash: "new", video_path: "/v/3.mp4" },
    ],
    scriptHash: "new",
  });
  assert.deepEqual(
    items.map((i) => i.code),
    ["unbound", "no_ref", "draft_image", "stale_image", "no_video", "no_voice"],
  );
  assert.equal(items[0].object, "2 个镜头");
  assert.equal(items[1].object, "林小满");
  assert.equal(healthSummaryText(items), "缺角色绑定 1 · 缺参考图 1 · 图为草案 1 · 图已过期 1 · 缺视频 1 · 缺音色 1");
});

test("只报真问题：齐全的镜不产出条目", () => {
  const items = buildHealthItems({
    gate: { characters: [{ name: "A", casting_adopted: true }], unbound_shots: [] },
    shots: [{ index_no: 1, image_path: "/i.png", video_path: "/v.mp4", dialogue: "", audio_path: "" }],
    scriptHash: "h",
  });
  assert.deepEqual(items, []);
});

test("没有正文指纹时不误报「图已过期」", () => {
  const items = buildHealthItems({
    shots: [{ index_no: 1, image_path: "/i.png", source_script_hash: "whatever", video_path: "/v.mp4" }],
    scriptHash: "",
  });
  assert.equal(items.filter((i) => i.code === "stale_image").length, 0);
});

test("草案但没图不报「图为草案」（没有图就谈不上草案图）", () => {
  const items = buildHealthItems({
    shots: [{ index_no: 7, image_path: "", image_draft: 1, video_path: "/v.mp4" }],
  });
  assert.equal(items.filter((i) => i.code === "draft_image").length, 0);
});

test("缺哪块数据就不产出哪块条目，不猜", () => {
  assert.deepEqual(buildHealthItems({}), []);
  assert.deepEqual(buildHealthItems({ gate: null, shots: null }), []);
});

test("镜头编号补齐两位，缺编号不崩", () => {
  const items = buildHealthItems({ shots: [{ image_path: "/i.png" }, { index_no: 12 }] });
  const objs = items.map((i) => i.object);
  assert.ok(objs.includes("未编号镜头"));
  assert.ok(objs.includes("第12镜"));
});

test("资产页只报「有没有采用图」，不凑第 7 个词", () => {
  const items = buildAssetHealthItems([
    { name: "城中村外卖巷", adopted_path: "/a/1.png" },
    { name: "医院走廊", adopted_path: "" },
    { name: "林小满", casting_adopted: true },
    { name: "老周", casting_adopted: false },
    { name: "  " },
  ]);
  assert.deepEqual(
    items.map((i) => i.object),
    ["医院走廊", "老周"],
  );
  assert.ok(items.every((i) => i.code === "no_ref"));
});

test("单条说法统一成「词：对象 · 成因」，成因里不重复状态词", () => {
  const items = buildHealthItems({ shots: [{ index_no: 3, video_path: "" }] });
  const text = healthItemText(items[0]);
  assert.equal(text, "缺视频：第03镜 · 这一镜还没有视频，合成时只能用静帧补时长");
  assert.equal(text.split("缺视频").length - 1, 1);
});

test("聚合数量口径与词表一致，可直接拼一句话", () => {
  const items = buildHealthItems({
    shots: [
      { index_no: 1, video_path: "" },
      { index_no: 2, video_path: "" },
    ],
  });
  assert.deepEqual(healthCounts(items), [{ word: "缺视频", count: 2 }]);
  assert.equal(groupHealth(items)[0].count, 2);
  assert.equal(refMissingChars({ characters: [{ casting_adopted: undefined }] }).length, 1);
});