// G-14「不可用原因」统一单测：
// 1) 六词表每个词都有唯一的解释句与修复动作；解释句不复述状态词、不含历史黑话；
// 2) 解释面板数据模型唯一（词 / 解释 / 修复 / 条目 / 截断），任何入口拿到同一句话；
// 3) 单镜四类原因与体检清单同源（buildShotHealthItems 被 buildHealthItems 复用）；
// 4) 徽章、体检条、门禁、合成缺口的接入契约（静态扫描），以及前后端词表一致。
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
const esbuild = path.join(root, "node_modules", "esbuild", "bin", "esbuild");

function bundle(entry, name) {
  const out = path.join(outDir, name);
  execSync(`node "${esbuild}" ${entry} --bundle --format=cjs --platform=node --outfile="${out}"`, {
    cwd: root,
    stdio: "pipe",
  });
  return createRequire(import.meta.url)(out);
}

const tokens = bundle("src/lib/health/tokens.ts", "g14_tokens.cjs");
const report = bundle("src/lib/health/report.ts", "g14_report.cjs");
const reason = bundle("src/lib/health/reason.ts", "g14_reason.cjs");
const shotView = bundle("src/components/storyboard/shotView.ts", "g14_shotview.cjs");

const SIX = ["缺角色绑定", "缺参考图", "图为草案", "图已过期", "缺视频", "缺音色"];
const BANNED = ["草稿图", "草案静帧", "草案图", "缺定妆", "提示词过期", "缺配音", "参考待绑定"];

test("六词表：词形与顺序不变，每个词都有非空解释句与修复动作", () => {
  assert.deepEqual(tokens.HEALTH_WORD_LIST, SIX);
  for (const w of tokens.HEALTH_WORDS) {
    assert.ok(w.explain && w.explain.length >= 10, `${w.word} 缺解释句`);
    assert.ok(w.fix && w.fix.length > 0, `${w.word} 缺修复动作`);
    assert.ok(w.goto, `${w.word} 缺修复入口`);
  }
  assert.equal(tokens.healthWordExplain("no_video"), tokens.healthWord("no_video").explain);
  assert.equal(tokens.healthFixLabel("draft_image"), "去补参考");
  assert.equal(tokens.isHealthCode("no_voice"), true);
  assert.equal(tokens.isHealthCode("no_image"), false);
});

test("解释句口径：不复述状态词、不含禁用黑话、六句互不重复", () => {
  const seen = new Set();
  for (const w of tokens.HEALTH_WORDS) {
    assert.ok(!w.explain.includes(w.word), `${w.word} 的解释句不应复述状态词`);
    for (const bad of BANNED) assert.ok(!w.explain.includes(bad), `${w.word} 解释句出现禁用词「${bad}」`);
    assert.ok(!seen.has(w.explain), `${w.word} 的解释句与别的词重复`);
    seen.add(w.explain);
  }
});

test("解释面板模型：同一个词从任何入口拿到的词 / 解释 / 修复逐字一致", () => {
  const a = reason.buildReasonPanel({ code: "draft_image", items: [] });
  const b = reason.buildReasonPanel({ code: "draft_image", items: [{ code: "draft_image", object: "第03镜", detail: "x" }] });
  assert.equal(a.word, b.word);
  assert.equal(a.explain, b.explain);
  assert.equal(a.fix, b.fix);
  assert.equal(a.goto, b.goto);
  assert.equal(reason.reasonPanelTitle(a.word), "不可用原因 · 图为草案");
  assert.equal(a.total, 0);
  assert.equal(b.total, 1);
});

test("解释面板模型：只保留同词条目，最多 8 条，其余归并成 more", () => {
  const items = [
    ...Array.from({ length: 10 }, (_, i) => ({ code: "no_video", object: `第${String(i + 1).padStart(2, "0")}镜`, detail: "d" })),
    { code: "no_voice", object: "第09镜", detail: "别的词" },
  ];
  const p = reason.buildReasonPanel({ code: "no_video", items });
  assert.equal(p.total, 10);
  assert.equal(p.items.length, reason.REASON_PANEL_MAX_ITEMS);
  assert.equal(p.more, 2);
  assert.ok(p.items.every((it) => it.code === "no_video"));
});

test("pickReasonItems：按传入词序挑条目，不重排词表", () => {
  const items = report.buildHealthItems({
    shots: [
      { index_no: 1, image_path: "/i.png", image_draft: 1, dialogue: "词", audio_path: "" },
      { index_no: 2, image_path: "/i.png", dialogue: "词", audio_path: "" },
    ],
  });
  const picked = reason.pickReasonItems(items, ["no_voice", "draft_image"]);
  assert.deepEqual(picked.map((i) => i.code), ["no_voice", "no_voice", "draft_image"]);
});

test("单镜原因与体检清单同源：buildHealthItems 逐镜部分等于 buildShotHealthItems 的拼接与归并", () => {
  const shots = [
    { index_no: 1, image_path: "/i/1.png", image_draft: 1, dialogue: "你来啦", audio_path: "", video_path: "" },
    { index_no: 2, image_path: "/i/2.png", source_script_hash: "old", video_path: "/v/2.mp4" },
    { index_no: 3, image_path: "/i/3.png", source_script_hash: "new", video_path: "/v/3.mp4" },
  ];
  const perShot = shots.flatMap((s) => report.buildShotHealthItems(s, "new"));
  const all = report.buildHealthItems({ shots, scriptHash: "new" });
  // 逐镜判定与成因与 buildShotHealthItems 完全一致
  assert.deepEqual(perShot.map((i) => i.code), ["draft_image", "no_video", "no_voice", "stale_image"]);
  // 汇总清单仅按词表顺序稳定归并，不再另算一套
  const order = tokens.HEALTH_WORD_LIST;
  const sorted = [...perShot].sort(
    (a, b) => order.indexOf(report.groupHealth([a])[0].word) - order.indexOf(report.groupHealth([b])[0].word),
  );
  assert.deepEqual(all, sorted);
});

test("单镜原因细节：草案无图不报、无正文指纹不报过期、成因句取 SHOT_ITEM_DETAIL", () => {
  assert.deepEqual(report.buildShotHealthItems({ index_no: 7, image_path: "", image_draft: 1, video_path: "/v.mp4" }, "h"), []);
  assert.equal(
    report.buildShotHealthItems({ index_no: 1, image_path: "/i.png", source_script_hash: "old", video_path: "/v.mp4" }, "").length,
    0,
  );
  const item = report.buildShotHealthItems({ index_no: 5, dialogue: "喂", video_path: "/v.mp4" })[0];
  assert.equal(item.code, "no_voice");
  assert.equal(item.object, "第05镜");
  assert.equal(item.detail, report.SHOT_ITEM_DETAIL.no_voice);
});

test("镜头徽章：带状态码的徽章与词表/体检同源，缺图与合格不带码", () => {
  const ep = { script_hash: "new" };
  const draft = shotView.badgesOf(
    { image_path: "/i.png", video_path: "/v.mp4", image_draft: 1, description: "", dialogue: "", audio_path: "" },
    ep,
  );
  const d = draft.find((b) => b.kind === "draftImage");
  assert.equal(d.code, "draft_image");
  assert.equal(d.text, "图为草案");
  assert.equal(d.items[0].detail, report.SHOT_ITEM_DETAIL.draft_image);

  const stale = shotView.badgesOf(
    { image_path: "/i.png", video_path: "/v.mp4", source_script_hash: "old", description: "" },
    ep,
  );
  assert.equal(stale.find((b) => b.kind === "stalePrompt")?.code, "stale_image");
  assert.equal(stale.find((b) => b.kind === "stalePrompt")?.text, "图已过期");

  const noVid = shotView.badgesOf({ image_path: "/i.png", video_path: "", description: "" }, ep);
  const nv = noVid.find((b) => b.kind === "noVideo");
  assert.equal(nv.code, "no_video");
  assert.equal(nv.text, "缺视频");

  const empty = shotView.badgesOf({ image_path: "", video_path: "", description: "" }, ep);
  assert.equal(empty.find((b) => b.kind === "noImage")?.code, undefined);

  const ok = shotView.badgesOf({ image_path: "/i.png", video_path: "/v.mp4", description: "" }, ep);
  assert.equal(ok[0].kind, "ok");
  assert.equal(ok[0].code, undefined);
});

test("接入契约：唯一面板挂 App 根部，各界面状态词一律走 ReasonChip / openReason", () => {
  const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
  const app = read("src/App.tsx");
  assert.ok(app.includes("<ReasonLayer />"), "App 必须挂载唯一解释面板");
  const layer = read("src/components/health/ReasonLayer.tsx");
  assert.ok(layer.includes("buildReasonPanel") && layer.includes("onReason"), "面板内容必须来自统一模型");
  const chip = read("src/components/health/UnavailableReason.tsx");
  assert.ok(chip.includes("openReason({ code, items, fix })"), "chip 必须走统一派发");
  assert.ok(chip.includes("e.stopPropagation()"), "chip 点击不能穿透到外层卡片/行");

  for (const p of [
    "src/components/health/HealthCenter.tsx",
    "src/components/storyboard/ShotCard.tsx",
    "src/components/storyboard/ShotDrawer.tsx",
    "src/components/storyboard/ShotGrid.tsx",
    "src/components/storyboard/notices/GateBlocked.tsx",
    "src/views/compose/sections/ComposeShotsTable.tsx",
    "src/views/compose/sections/ComposeGapBanner.tsx",
    "src/views/compose/sections/ComposeStage.tsx",
  ]) {
    assert.ok(read(p).includes("ReasonChip"), `${p} 应使用统一 ReasonChip`);
  }
  // 过去分散的三处不再各拼一次状态解释
  assert.ok(!read("src/components/storyboard/notices/GateBlocked.tsx").includes("draftSentence()"), "GateBlocked 不再自拼草案解释句");
  assert.ok(read("src/lib/productionView.ts").includes('code: "no_ref"'), "合成缺口带词表状态码");
});

test("前后端词表一致：src-tauri/src/health.rs 的 6 个词与 tokens.ts 逐字相同且顺序一致", () => {
  const rust = fs.readFileSync(path.join(root, "src-tauri/src/health.rs"), "utf8");
  const words = [...rust.matchAll(/pub const WORD_[A-Z_]+: &str = "([^"]+)"\s*;/g)].map((m) => m[1]);
  // WORD_NO_REF 等 6 条（顺序与 WORDS 数组声明顺序可能不同，按 WORDS 数组取）
  const order = /pub const WORDS: \[&str; 6\] = \[([\s\S]*?)\];/.exec(rust)?.[1] ?? "";
  const names = [...order.matchAll(/WORD_[A-Z_]+/g)].map((m) => m[0]);
  const byName = new Map();
  for (const m of rust.matchAll(/pub const (WORD_[A-Z_]+): &str = "([^"]+)"\s*;/g)) byName.set(m[1], m[2]);
  assert.deepEqual(names.map((n) => byName.get(n)), SIX);
  assert.ok(words.length >= 6);
  assert.deepEqual(tokens.HEALTH_WORD_LIST, SIX);
});
