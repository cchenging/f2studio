// G-22 字幕逐句对轴单测：
// 1) 前端纯函数：时间格式、SRT/VTT 生成、本地校验、±0.1s 微调、状态文案；
// 2) 接入契约（静态扫描）：后端对轴命令/指纹/校验/VTT 烧录预览、db 列、main 注册，
//    前端 SubtitleAxisCard 逐句微调与即时预览、ComposeView 接入、runCompose 采用人工轴。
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
const out = path.join(root, "temp", "g22_subtitleAxis.cjs");
execSync(`node "${esbuild}" src/lib/subtitleAxis.ts --bundle --format=cjs --platform=node --outfile="${out}"`, {
  cwd: root,
  stdio: "pipe",
});
const sa = createRequire(import.meta.url)(out);
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

const cues = [
  { index: 1, shot_id: "s1", shot_no: 1, speaker: "林晴", text: "今晚的雨很大", start_sec: 0, end_sec: 1.2, source: "voice_timeline" },
  { index: 2, shot_id: "s1", shot_no: 1, speaker: "陈小满", text: "订单还在路上", start_sec: 1.2, end_sec: 2.8, source: "voice_timeline" },
  { index: 3, shot_id: "s2", shot_no: 2, speaker: "", text: "两人沉默", start_sec: 3, end_sec: 7, source: "auto" },
];

test("时间格式：SRT 逗号毫秒 / VTT 点号毫秒 / 两位小数与非法值回落", () => {
  assert.equal(sa.axisTime(1.234, ","), "00:00:01,234");
  assert.equal(sa.axisTime(1.234, "."), "00:00:01.234");
  assert.equal(sa.axisTime(3661.005, ","), "01:01:01,005");
  assert.equal(sa.axisTime(-2, ","), "00:00:00,000");
  assert.equal(sa.formatSec(1.236), "1.24");
  assert.equal(sa.formatSec(NaN), "0.00");
  assert.equal(sa.cueSourceLabel("voice_timeline"), "配音时间码");
  assert.equal(sa.cueSourceLabel("auto"), "按字数均分");
  assert.equal(sa.cueSourceLabel("manual"), "人工微调");
  assert.equal(sa.cueSourceLabel(null), "自动对轴");
});

test("SRT / VTT 生成：序号与起止对齐、箭头转义、VTT 头", () => {
  const srt = sa.cuesToSrt(cues);
  assert.ok(srt.includes("1\n00:00:00,000 --> 00:00:01,200\n今晚的雨很大\n"));
  assert.ok(srt.includes("2\n00:00:01,200 --> 00:00:02,800\n订单还在路上\n"));
  assert.ok(srt.includes("3\n00:00:03,000 --> 00:00:07,000\n两人沉默\n"));
  const vtt = sa.cuesToVtt(cues);
  assert.ok(vtt.startsWith("WEBVTT\n\n"));
  assert.ok(vtt.includes("00:00:03.000 --> 00:00:07.000"));
  const arrow = sa.cuesToSrt([{ ...cues[0], text: "甲：前句 --> 后句" }]);
  assert.ok(arrow.includes("甲：前句 —> 后句") && !arrow.includes("--> \n"));
});

test("本地校验：空轴 / 倒置 / 负数 / 重叠 / 越界均拦下，连续句通过", () => {
  assert.ok(sa.validateLocalCues([], 7)[0].includes("空的"));
  assert.ok(sa.validateLocalCues([{ ...cues[0], start_sec: -0.1 }], 7).join("").includes("早于成片开始"));
  assert.ok(sa.validateLocalCues([{ ...cues[0], start_sec: 2, end_sec: 1 }], 7).join("").includes("没有晚于起点"));
  assert.ok(sa.validateLocalCues([cues[0], { ...cues[1], start_sec: 1.0 }], 7).join("").includes("时间重叠"));
  assert.ok(sa.validateLocalCues([{ ...cues[0], end_sec: 9 }], 7).join("").includes("超出成片总时长"));
  assert.deepEqual(sa.validateLocalCues(cues, 7), []);
});

test("±0.1s 微调：只改目标句、标记人工、钳在 0~成片总长内", () => {
  const plus = sa.nudgeCue(cues, 2, "start_sec", 0.1, 7);
  assert.equal(plus[1].start_sec, 1.3);
  assert.equal(plus[1].source, "manual");
  assert.equal(plus[0].start_sec, 0);
  assert.equal(plus[2].end_sec, 7);
  const clamp = sa.nudgeCue(cues, 3, "end_sec", 0.5, 7);
  assert.equal(clamp[2].end_sec, 7);
  assert.equal(sa.nudgeCue(cues, 2, "start_sec", -99, 7)[1].start_sec, 0);
});

test("状态文案：来源 / 句数 / 总时长 / 过期提示", () => {
  assert.ok(sa.axisStateText(null).includes("正在读取"));
  const derived = sa.axisStateText({ source: "derived", cues, cue_count: 3, total_sec: 7, stale: false });
  assert.ok(derived.includes("复用 G-20 逐句时间码 2 句") && derived.includes("共 3 句 / 成片 7.00s"));
  const saved = sa.axisStateText({ source: "saved", cues, cue_count: 3, total_sec: 7, stale: true });
  assert.ok(saved.includes("已保存的人工对轴") && saved.includes("轴已过期"));
  const auto = sa.axisStateText({ source: "derived", cues: [cues[2]], cue_count: 1, total_sec: 7, stale: false });
  assert.ok(auto.includes("自动按字数均分"));
});

test("后端契约：subtitle_axis.rs / db.rs / main.rs", () => {
  const rs = read("src-tauri/src/subtitle_axis.rs");
  assert.ok(
    rs.split('#[tauri::command(rename_all = "snake_case")]').length - 1 >= 5,
    "字幕轴命令必须声明 snake_case，否则前端 episode_id 会被 Tauri 拒绝",
  );
  for (const k of [
    "pub fn subtitle_axis_cues", "pub fn subtitle_axis_save", "pub fn subtitle_axis_reset",
    "pub fn subtitle_axis_srt", "pub fn subtitle_axis_preview", "pub fn derive_cues",
    "fn voice_timeline", "pub fn validate_cues", "pub fn srt_text", "pub fn vtt_text",
    "pub fn current_hash", "episode.subtitle_axis_json", "PREVIEW_SECS", "WEBVTT",
    "fn saved_cues", "let stale =", "subtitles=filename=",
  ]) {
    assert.ok(rs.includes(k), `subtitle_axis.rs 缺少 ${k}`);
  }
  assert.ok(read("src-tauri/src/db.rs").includes("subtitle_axis_json"));
  const main = read("src-tauri/src/main.rs");
  assert.ok(main.includes("mod subtitle_axis;"));
  for (const cmd of ["subtitle_axis_cues", "subtitle_axis_save", "subtitle_axis_reset", "subtitle_axis_srt", "subtitle_axis_preview"]) {
    assert.ok(main.includes(`subtitle_axis::${cmd}`), `main.rs 未注册 ${cmd}`);
  }
});

test("前端接入契约：ComposeView 挂载 + runCompose 采用人工轴 + 逐句微调与即时预览", () => {
  const view = read("src/views/ComposeView.tsx");
  assert.ok(view.includes('import { SubtitleAxisCard } from "./compose/sections/SubtitleAxisCard"'));
  assert.ok(view.includes("<SubtitleAxisCard episodeId={episode.id} previewUrl={derived.previewUrl} />"));

  const actions = read("src/views/compose/useComposeActions.ts");
  assert.ok(actions.includes("api.subtitleAxisSrt(episode.id)"));
  assert.ok(actions.includes("if (axis.applied && String(axis.srt_text ?? \"\").trim())"));
  assert.ok(actions.includes("srtText = axis.srt_text;"));
  assert.ok(actions.includes("if (!applied) srtText = buildSrt(active);"));

  const card = read("src/views/compose/sections/SubtitleAxisCard.tsx");
  for (const k of [
    "data-subtitle-axis", "data-cue-edit-start", "data-cue-edit-end", "data-cue-nudge",
    "data-cue-jump", "data-subtitle-save", "data-subtitle-reset", "data-subtitle-preview",
    "data-subtitle-burn-preview", "data-subtitle-vtt", "data-subtitle-vtt-track",
    "cuesToVtt", "URL.createObjectURL", "api.subtitleAxisCues", "api.subtitleAxisSave",
    "api.subtitleAxisReset", "api.subtitleAxisPreview", "timeDrafts", "onBlur",
    "validateLocalCues", "nudgeCue",
  ]) {
    assert.ok(card.includes(k), `SubtitleAxisCard.tsx 缺少 ${k}`);
  }
  const client = read("src/lib/api/clients/render.ts");
  for (const k of ["subtitleAxisCues", "subtitleAxisSave", "subtitleAxisReset", "subtitleAxisSrt", "subtitleAxisPreview"]) {
    assert.ok(client.includes(k), `render.ts 缺少 ${k}`);
  }
});
