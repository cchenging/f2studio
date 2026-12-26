// G-12 内容级检索单测：检索纯逻辑 + 镜头深链定位挂起机制 + 各入口接入契约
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

const contentFile = path.join(outDir, "contentSearch_test.cjs");
execSync(`node node_modules/esbuild/bin/esbuild src/lib/search/content.ts --format=cjs --platform=node --outfile="${contentFile}"`, {
  cwd: root,
  stdio: "pipe",
});
const focusFile = path.join(outDir, "focusShot_test.cjs");
execSync(`node node_modules/esbuild/bin/esbuild src/lib/focusShot.ts --format=cjs --platform=node --outfile="${focusFile}"`, {
  cwd: root,
  stdio: "pipe",
});
const require = createRequire(import.meta.url);
const cs = require(contentFile);
const focus = require(focusFile);

const index = {
  episodes: [
    { id: "e1", index_no: 1, title: "第一集" },
    { id: "e2", index_no: 2, title: "第二集" },
  ],
  shots: [
    { id: "s1", episode_id: "e1", index_no: 1, description: "雨夜，陈小满攥着信封站在门口", dialogue: "你骗了我三年", action: "推开门" },
    { id: "s2", episode_id: "e1", index_no: 2, description: "客厅对峙", dialogue: "陈小满：我没有", action: "" },
    { id: "s3", episode_id: "e1", index_no: 3, description: "顾南舟转身离开", dialogue: "", action: "握拳" },
    { id: "s4", episode_id: "e2", index_no: 1, description: "回忆中的教室", dialogue: "陈小满低头不语", action: "" },
    // 所属集不存在（脏数据）：不硬猜，不命中
    { id: "s9", episode_id: "e_missing", index_no: 1, description: "陈小满孤儿行", dialogue: "", action: "" },
  ],
  characters: [
    { id: "c1", name: "陈小满" },
    { id: "c2", name: "顾南舟" },
  ],
  locations: [{ id: "l1", name: "雨夜长巷" }],
  props: [{ id: "p1", name: "信封" }],
};

test("parseShotIndexQuery：纯数字 / 第N镜 / 镜N / #N 都识别，其余不误判", () => {
  assert.equal(cs.parseShotIndexQuery("3"), 3);
  assert.equal(cs.parseShotIndexQuery("第3镜"), 3);
  assert.equal(cs.parseShotIndexQuery("第 3 镜"), 3);
  assert.equal(cs.parseShotIndexQuery("镜3"), 3);
  assert.equal(cs.parseShotIndexQuery("#12"), 12);
  assert.equal(cs.parseShotIndexQuery("12号"), 12);
  assert.equal(cs.parseShotIndexQuery("0"), null);
  assert.equal(cs.parseShotIndexQuery("3-5"), null);
  assert.equal(cs.parseShotIndexQuery("abc"), null);
  assert.equal(cs.parseShotIndexQuery(""), null);
});

test("台词命中：片段带「」、位置说明到集/镜/字段、深链字段可直接跳转", () => {
  const hits = cs.searchContent(index, "你骗了我");
  assert.equal(hits.length, 1);
  const h = hits[0];
  assert.equal(h.kind, "shot");
  assert.equal(h.group, "shot");
  assert.equal(h.field, "dialogue");
  assert.match(h.label, /「.*你骗了我.*」/);
  assert.equal(h.hint, "第1集 · 第1镜 · 台词");
  assert.equal(h.episodeId, "e1");
  assert.equal(h.shotId, "s1");
  assert.equal(h.indexNo, 1);
});

test("描述 / 动作命中：字段标签正确，且台词得分高于描述与动作", () => {
  const desc = cs.searchContent(index, "信封");
  const shotHit = desc.find((h) => h.kind === "shot");
  assert.equal(shotHit.field, "description");
  assert.equal(shotHit.hint, "第1集 · 第1镜 · 画面");
  assert.match(shotHit.label, /信封/);

  const act = cs.searchContent(index, "推开门").find((h) => h.kind === "shot");
  assert.equal(act.field, "action");
  assert.equal(act.hint, "第1集 · 第1镜 · 动作");

  // 同一句词同时出现在台词与描述时取台词（60 > 45）
  const both = cs.searchContent(
    { ...index, shots: [{ id: "sx", episode_id: "e1", index_no: 1, description: "她喊出暗号", dialogue: "暗号：青鸟", action: "" }] },
    "暗号",
  );
  assert.equal(both[0].field, "dialogue");
});

test("镜号命中：纯数字按镜号精确命中并排最前，标签带第 N 镜与描述摘要", () => {
  const hits = cs.searchContent(index, "第3镜");
  assert.equal(hits.length, 1);
  const h = hits[0];
  assert.equal(h.field, "index");
  assert.equal(h.shotId, "s3");
  assert.equal(h.label, "第3镜 · 顾南舟转身离开");
  assert.equal(h.hint, "第1集 · 第3镜 · 镜号");
  assert.equal(h.score, 100);
  const same = cs.searchContent(index, "3").map((x) => x.shotId);
  assert.deepEqual(same, ["s3"]);
});

test("中文输入夹空白也能命中（忽略空白二次匹配），片段围绕命中位置", () => {
  const hits = cs.searchContent(index, "陈 小满");
  assert.ok(hits.some((h) => h.shotId === "s2" && h.field === "dialogue"), "带空格也应命中台词里的陈小满");
  const s2 = hits.find((h) => h.shotId === "s2");
  assert.match(s2.label, /陈小满：我没有/);
});

test("分组顺序：镜头内容 → 角色 → 场景与道具；组内按得分降序、集序与镜号稳定", () => {
  const hits = cs.searchContent(index, "陈小满");
  const kinds = hits.map((h) => h.kind);
  // 3 条镜头命中：s2(台词60) / s4(台词60，第 2 集) / s1(画面45)；随后是角色名精确命中
  assert.deepEqual(hits.filter((h) => h.kind === "shot").map((h) => h.shotId), ["s2", "s4", "s1"]);
  assert.deepEqual(kinds, ["shot", "shot", "shot", "character"]);
  const charHit = hits[3];
  assert.equal(charHit.field, "name");
  assert.equal(charHit.label, "陈小满");
  assert.equal(charHit.hint, "角色 · 项目资产");
  assert.equal(charHit.targetId, "c1");
  // 所属集缺失的镜头不硬猜
  assert.ok(!hits.some((h) => h.shotId === "s9"));
});

test("场景 / 道具归入「场景与道具」组，资产名精确命中排在同组前面", () => {
  const hits = cs.searchContent(index, "信封");
  const prop = hits.find((h) => h.kind === "prop");
  assert.ok(prop, "道具 信封 应命中");
  assert.equal(prop.group, "asset");
  assert.equal(prop.hint, "道具 · 项目资产");
  assert.equal(prop.targetId, "p1");
  assert.equal(prop.score, 90);
  assert.ok(hits.findIndex((h) => h.kind === "shot") < hits.findIndex((h) => h.kind === "prop"), "镜头组在资产组之前");

  const loc = cs.searchContent(index, "长巷")[0];
  assert.equal(loc.kind, "location");
  assert.equal(loc.group, "asset");
  assert.equal(loc.hint, "场景 · 项目资产");
});

test("perGroup 上限、空查询与无匹配", () => {
  const limited = cs.searchContent(index, "陈小满", 1);
  assert.deepEqual(limited.map((h) => h.kind), ["shot", "character"]);
  assert.equal(cs.searchContent(index, "").length, 0);
  assert.equal(cs.searchContent(index, "   ").length, 0);
  assert.equal(cs.searchContent(index, "完全不存在的词zzz").length, 0);
});

test("镜头深链定位：事件先到先挂起，按集过滤，30 秒过期，用完清除", () => {
  assert.deepEqual(focus.normalizeShotFocus({ index_no: 5 }), { indexNo: 5 });
  assert.deepEqual(focus.normalizeShotFocus({ shotId: "s1", episodeId: "e1", indexNo: 2 }), {
    episodeId: "e1",
    shotId: "s1",
    indexNo: 2,
  });
  assert.equal(focus.normalizeShotFocus({}), null);
  assert.equal(focus.normalizeShotFocus(null), null);

  focus.clearShotFocus();
  assert.equal(focus.pendingShotFocus("e1"), null);

  focus.rememberShotFocus({ episodeId: "e1", shotId: "s2", indexNo: 2 });
  assert.equal(focus.pendingShotFocus("e2"), null, "不是目标集时不给，避免切错集误跳");
  const got = focus.pendingShotFocus("e1");
  assert.equal(got.shotId, "s2");
  assert.equal(got.indexNo, 2);
  assert.equal(got.at, undefined, "内部时间戳不外泄");

  // 过期后不再返回，并顺手清掉
  assert.equal(focus.pendingShotFocus("e1", Date.now() + 31_000), null);
  assert.equal(focus.pendingShotFocus("e1"), null);

  focus.rememberShotFocus({ indexNo: 7 });
  assert.equal(focus.pendingShotFocus("any").indexNo, 7);
  focus.clearShotFocus();
  assert.equal(focus.pendingShotFocus("any"), null);
});

test("接入契约：命令面板扩展了内容检索、分组与深链；索引只读既有表，不新增后端命令", () => {
  const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
  const palette = read("src/components/CommandPalette.tsx");
  assert.ok(palette.includes("searchContent") && palette.includes("loadContentIndex"), "面板接入内容检索");
  assert.ok(palette.includes("focusShot("), "命中镜头走统一深链");
  assert.ok(palette.includes("搜索命令 / 角色 / 台词 / 镜号"), "占位文案说明可搜内容");
  assert.ok(palette.includes('shot: "镜头内容"') && palette.includes('character: "角色"') && palette.includes('asset: "场景与道具"'));
  assert.ok(palette.includes("contentCommands") && palette.includes("正在检索"), "内容命中与加载态接入");

  const loader = read("src/lib/search/loadContentIndex.ts");
  for (const t of ['"shot"', '"character"', '"location"', '"prop"']) assert.ok(loader.includes(t), `索引读取 ${t} 表`);

  const content = read("src/lib/search/content.ts");
  assert.ok(!content.includes("invoke(") && !content.includes("../api"), "检索纯逻辑不碰 IO");

  const sb = read("src/views/storyboard/useStoryboardData.ts");
  assert.ok(sb.includes("pendingShotFocus") && sb.includes("clearShotFocus"), "分镜页消费挂起的定位请求");
  assert.ok(sb.includes("shotId") && sb.includes("episode_id"), "优先按镜头 id 定位并限定当前集");

  const assets = read("src/views/assets/useAssetsActions.ts");
  assert.ok(assets.includes("focusShot({ episodeId: ep.id, indexNo })"), "资产页复用同一深链入口");
  assert.ok(!assets.includes('CustomEvent("f2-focus-shot"'), "不再自己拼事件 + 定时器");
});
