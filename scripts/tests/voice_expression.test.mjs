// G-20 配音表达力单测：
// 1) 前端纯函数：分轨快照解析、表达参数状态文案、时间码、逐句摘要、完成提示；
// 2) 接入契约（静态扫描）：后端 voiceexpr 能力探测/分轨解析/下发字段/拼接/回写/日志，
//    voice.rs 角色音色解析、db.rs 列迁移、main.rs 注册、task.rs 重放、前端客户端与展示组件。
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
const out = path.join(outDir, "g20_voiceExpression.cjs");
execSync(`node "${esbuild}" src/lib/voiceExpression.ts --bundle --format=cjs --platform=node --outfile="${out}"`, {
  cwd: root,
  stdio: "pipe",
});
const ve = createRequire(import.meta.url)(out);
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

const doc = {
  mixed: true,
  track_count: 2,
  mix_path: "F:/x/mix.mp3",
  tracks: [
    {
      index: 1,
      speaker: "林晴",
      text: "今晚的雨很大",
      path: "F:/x/t1.mp3",
      voice: "yixiaoling",
      emotion: "焦急",
      style: "强撑镇定",
      pitch: 1.5,
      rate: 1.2,
      start_sec: 0,
      end_sec: 1.2,
      duration_sec: 1.2,
      expression_sent: { emo: "焦急", pi: 1.5, tone: "强撑镇定" },
    },
    { index: 2, speaker: "陈小满", text: "订单还在路上", voice: "xiaoyu", start_sec: 1.2, end_sec: 2.5 },
  ],
  expression: {
    enabled: true,
    emotion_field: "emo",
    pitch_field: "pi",
    style_field: "tone",
    note: "通道支持情绪/语气参数",
    fields_sent: [{ emo: "焦急", pi: 1.5, tone: "强撑镇定" }, {}],
  },
  lip_sync: { available: false, note: "口型对齐（可选）：本次只给出逐句时间码", timeline: [] },
};

test("分轨快照解析：坏数据/旧行回落 null，好数据字段齐全", () => {
  assert.equal(ve.parseVoiceTracks(null), null);
  assert.equal(ve.parseVoiceTracks(""), null);
  assert.equal(ve.parseVoiceTracks("{bad json"), null);
  const d = ve.parseVoiceTracks(JSON.stringify(doc));
  assert.equal(d.mixed, true);
  assert.equal(d.track_count, 2);
  assert.equal(d.tracks.length, 2);
  assert.equal(d.mix_path, "F:/x/mix.mp3");
  assert.equal(d.expression.enabled, true);
  assert.equal(ve.parseVoiceTracks("{}").track_count, 0);
});

test("表达参数状态：支持时列已下发字段，不支持时明确写「仅记录、不下发」", () => {
  assert.equal(ve.expressionStatusText(doc.expression), "通道支持情绪/语气参数：已下发 emo / pi / tone");
  assert.equal(ve.expressionTone(doc.expression), "ok");
  const off = ve.expressionStatusText({ enabled: false });
  assert.ok(off.includes("仅记录、不下发") && off.includes("tts_expression"));
  assert.equal(ve.expressionTone({ enabled: false }), "warn");
  assert.equal(ve.expressionStatusText(null), "本次配音没有表达参数留痕");
  assert.ok(ve.expressionStatusText({ enabled: true, fields_sent: [] }).includes("未下发表达字段"));
});

test("时间码与逐句标题：起止两位小数，未标注角色归旁白", () => {
  assert.equal(ve.timecode(1.2), "1.20s");
  assert.equal(ve.timecode(null), "0.00s");
  assert.equal(ve.trackTitle(doc.tracks[0]), "林晴 · 0.00s–1.20s");
  assert.equal(ve.trackTitle({ speaker: "", start_sec: 0, end_sec: 2 }), "旁白 · 0.00s–2.00s");
});

test("逐句参数摘要：音色/情绪/语气/音高/语速有则展示，空值不虚构", () => {
  assert.equal(
    ve.trackVoiceText(doc.tracks[0]),
    "音色 yixiaoling · 情绪 焦急 · 语气 强撑镇定 · 音高 +1.50 · 语速 1.20x",
  );
  assert.equal(ve.trackVoiceText(doc.tracks[1]), "音色 xiaoyu");
  assert.equal(ve.trackVoiceText({}), "");
});

test("口型对齐与完成提示：可选能力如实说明，不假装已生成音素级参数", () => {
  assert.ok(ve.lipSyncText(doc).includes("口型对齐（可选）"));
  assert.equal(ve.lipSyncText(null), "");
  assert.equal(
    ve.voiceDoneText(doc),
    "（对白自动分 2 轨，已拼为单条配音） · 情绪/语气已下发",
  );
  assert.equal(
    ve.voiceDoneText({ ...doc, mixed: false, expression: { enabled: false } }),
    "（单段配音，未分轨） · 通道不支持表达参数，已明确提示",
  );
  assert.equal(ve.voiceDoneText(null), "");
});

test("后端契约：voiceexpr 能力探测/分轨解析/字段下发/时间码齐备", () => {
  const s = read("src-tauri/src/voiceexpr.rs");
  for (const k of [
    "MSG_EXPR_UNSUPPORTED",
    "仅记录、不下发",
    "pub fn expression_support",
    "pub fn expression_fields",
    "pub fn expression_note",
    "pub fn split_dialogue",
    "pub fn first_emotion",
    "pub fn timeline",
    "tts_expression",
    "tts_emotion_field",
    "tts_pitch_field",
    "tts_style_field",
    "旁白",
  ]) assert.ok(s.includes(k), `voiceexpr.rs 缺 ${k}`);
  assert.ok(read("src-tauri/src/main.rs").includes("mod voiceexpr;"));
});

test("后端契约：配音执行链、分轨拼接、回写与日志留痕", () => {
  const m = read("src-tauri/src/media.rs");
  for (const k of [
    "pub struct TtsOptions",
    "pub async fn tts_generate_core_ex",
    "fn tts_rate_filter",
    "fn concat_track_files",
    "fn tts_duration",
    "crate::voiceexpr::expression_support(&cfg.extra)",
    "crate::voice::resolve_for_character",
    "crate::voiceexpr::split_dialogue(&body_text)",
    "crate::voiceexpr::expression_fields(&support, &emotion, pitch, &style)",
    "crate::voiceexpr::timeline(&durations)",
    "\"audio_tracks\": tracks_doc.to_string()",
    "\"expression\": expr_json",
    "\"expression_note\": expr_note",
    "\"track_mixed\": do_split",
    "\"lip_sync\": lip_sync",
    "expr_json[\"fields_sent\"]",
    "\"available\": false",
    "配音表达力（镜头",
    "语音表达参数下发（通道",
    "emotion: Option<String>",
    "pitch: Option<f64>",
    "split_tracks: Option<bool>",
  ]) assert.ok(m.includes(k), `media.rs 缺 ${k}`);
  // 表达字段并入请求体：只有通道声明支持时才并
  assert.ok(m.includes("if let (Some(obj), Some(fields)) = (payload.as_object_mut(), expr.as_object())"));
  assert.ok(read("src-tauri/src/task.rs").includes('g("emotion")'));
});

test("后端契约：角色音色带出 pitch/emotion、按角色解析、shot 列迁移到 49 列", () => {
  const v = read("src-tauri/src/voice.rs");
  for (const k of ["pub pitch: Option<f64>", "pub emotion: Option<String>", "pub character_id: Option<String>", "pub fn resolve_for_character", "pub fn expression_support_for", "\"expression\": expr.json()", "TtsOptions"]) {
    assert.ok(v.includes(k), `voice.rs 缺 ${k}`);
  }
  const d = read("src-tauri/src/db.rs");
  assert.ok(d.includes("const SHOT_COLUMNS: [&str; 49]"));
  assert.ok(d.includes('"audio_tracks",'));
  assert.ok(d.includes("audio_tracks TEXT"));
});

test("前端契约：API 客户端、类型、分轨展示与音色卡音高输入", () => {
  const c = read("src/lib/api/clients/render.ts");
  for (const k of ["emotion: opts?.emotion", "pitch: opts?.pitch", "split_tracks: opts?.splitTracks"]) assert.ok(c.includes(k));
  assert.ok(read("src/lib/api/model/base.ts").includes("audio_tracks?: string | null"));
  assert.ok(read("src/lib/api/model/llm.ts").includes("track_mixed?: boolean"));
  const row = read("src/components/storyboard/shotControls/sections/VoiceRow.tsx");
  for (const k of ["data-voice-track-panel", "data-voice-track", "data-voice-expression", "data-voice-track-audio", "data-voice-lip", "parseVoiceTracks", "trackTitle"]) assert.ok(row.includes(k));
  assert.ok(read("src/views/casting/sections/VoiceCard.tsx").includes("data-voice-pitch"), "§3.74 角色页音色卡恢复");
  assert.ok(read("src/views/casting/useCastingMiscActions.ts").includes("pitch: Number(voicePitch) || 0"));
  assert.ok(read("src/views/casting/sections/CastDrawer.tsx").includes("<VoiceCard"), "音色卡平铺在角色抽屉右栏");
  assert.ok(read("src/views/storyboard/useStoryboardActions.ts").includes("voiceDoneText"));
});
