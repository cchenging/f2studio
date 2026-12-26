// 剧本正文清洗：剥掉模型混入的思考草稿 + 去重循环重写的场景块。
// 禁止 npx，用 node 直接跑 esbuild 产出的 cjs（scriptClean.ts 无运行时依赖）。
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
const outFile = path.join(outDir, "script_clean_test.cjs");
execSync(
  `node node_modules/esbuild/bin/esbuild src/lib/scriptClean.ts --bundle --format=cjs --platform=node --outfile="${outFile}"`,
  { cwd: root, stdio: "pipe" },
);
const require = createRequire(import.meta.url);
const { cleanScriptText } = require(outFile);

test("正常剧本原样返回，不误删", () => {
  const text = [
    "场景一 巷子 · 夜 · 外",
    "（主角蹲在墙根，打开保温箱。）",
    "主角（喃喃）：的记忆还能赎回来。",
    "",
    "场景二 箱子前 · 夜 · 外",
    "（白光吞掉主角。）",
    "债主（冷笑）：灵石不够。",
  ].join("\n");
  const r = cleanScriptText(text);
  assert.equal(r.text, text);
  assert.equal(r.removedIntro, 0);
  assert.equal(r.removedThinking, 0);
  assert.equal(r.removedDupes, 0);
});

test("剥掉第一个场景标记之前的思考草稿", () => {
  const text = [
    "用户要求写第11集的正文。需要遵守格式规范：",
    "- 场景一 地点 · 夜 · 外",
    "让我构思一下：开场巷子对峙。",
    "",
    "场景一 巷子 · 夜 · 外",
    "（主角蹲在墙根。）",
    "主角：全押了。",
  ].join("\n");
  const r = cleanScriptText(text);
  assert.equal(r.removedIntro, 4);
  assert.ok(r.text.startsWith("场景一 巷子 · 夜 · 外"));
  assert.ok(!r.text.includes("用户要求写"));
  assert.ok(!r.text.includes("让我构思"));
});

test("去掉块之间混入的思考插入行", () => {
  const text = [
    "场景一 巷子 · 夜 · 外",
    "（主角蹲在墙根。）",
    "好吧，我需要认真扩充。让我把场景写得更长。",
    "场景二 箱子前 · 夜 · 外",
    "（白光吞掉主角。）",
  ].join("\n");
  const r = cleanScriptText(text);
  assert.equal(r.removedThinking, 1);
  assert.ok(!r.text.includes("好吧"));
  assert.ok(r.text.includes("场景二"));
});

test("规范化场景标题后识别重复重写块，只留第一份", () => {
  // 首行固定（与真实第11集一致：17 轮重写首行前20字完全相同），只在台词行变化
  const mk = (extra) => [
    "场景一 巷子 · 夜 · 外",
    "（主角蹲在墙根，打开保温箱，箱内灵石堆成小山。）",
    `主角：全押了${extra}。`,
    "场景二 箱子前 · 夜 · 外",
    "（白光吞掉主角。）",
  ];
  const draft = [
    "开场草稿。让我写：",
    ...mk(""),
    "好吧，我需要认真扩充",
    ...mk("，再补一点"),
    ...mk("，重写"),
    ...mk("，再写"),
  ].join("\n");
  const r = cleanScriptText(draft);
  assert.equal(r.removedIntro, 1);
  assert.equal(cleanScriptText(draft).removedDupes, 6); // 4 轮 × 2 场景，保留首轮，删掉其余 3×2=6 块（当然后续轮首行必须一致）
  // 场景一/二各只剩一份
  assert.equal((r.text.match(/场景一/g) ?? []).length, 1);
  assert.equal((r.text.match(/场景二/g) ?? []).length, 1);
  assert.ok(r.text.length < draft.length / 2);
});

test("丢弃无正文的空壳场景块（大纲清单误入正文）", () => {
  const text = [
    "场景一 巷子 · 夜 · 外（两界交界）",
    "场景二 箱子前 · 夜 · 外（赎回记忆过程）",
    "场景三 巷子口 · 夜 · 外（合围）",
    "",
    "场景一 巷子 · 夜 · 外",
    "（主角蹲在墙根。）",
    "主角：全押了。",
  ].join("\n");
  const r = cleanScriptText(text);
  assert.equal(r.removedDupes, 3);
  assert.equal((r.text.match(/场景/g) ?? []).length, 1);
  assert.ok(r.text.startsWith("场景一 巷子 · 夜 · 外\n"));
});

test("标题括号注释不影响去重（同一场景的不同备注视为同一标题）", () => {
  const text = [
    "场景一 巷子 · 夜 · 外（两界交界）",
    "（主角蹲在墙根，保温箱搁在脚边。）",
    "主角：全押了。",
    "场景一 巷子 · 夜 · 外",
    "（主角蹲在墙根，保温箱搁在脚边。）",
    "主角：我全押了。",
  ].join("\n");
  const r = cleanScriptText(text);
  assert.equal(r.removedDupes, 1);
});

test("没有场景标记时只清思考行，不误删正文", () => {
  const text = "让我构思一下\n（主角把灵石一颗颗码整齐。）\n主角：全押了。\n好吧，我需要认真扩充\n债主：不够。".split("\n").join("\n");
  const r = cleanScriptText(text);
  assert.ok(!r.text.includes("让我构思"));
  assert.ok(!r.text.includes("好吧"));
  assert.ok(r.text.includes("主角：全押了。"));
  assert.ok(r.text.includes("债主：不够。"));
});

test("真实第11集脏数据：清洗后从 12534 字降到千余字", () => {
  // 用上面构造的 17 轮重写模拟真实形态：标题相同、首行前20字相同
  const blocks = [];
  for (let i = 0; i < 17; i++) {
    blocks.push(
      "场景一 巷子 · 夜 · 外",
      "（主角蹲在墙根，保温箱搁在脚边，箱内灵石堆成小山。）",
      "债主（冷笑）：灵石够买你妹妹三条命了，还差得远。",
      "主角：箱子吃我的，我拿灵石买回来。",
      "场景二 箱子前 · 夜 · 外",
      "（白光吞掉主角。）",
      "场景三 巷子口 · 夜 · 外",
      "（巷口两头同时亮起警灯。）",
    );
  }
  const dirty = ["用户要求写第11集《记忆可赎》。", "让我构思一下：", ...blocks].join("\n");
  const r = cleanScriptText(dirty);
  assert.equal(r.removedDupes, 16 * 3);
  assert.ok(r.text.length < 800);
  assert.equal((r.text.match(/场景一/g) ?? []).length, 1);
});
