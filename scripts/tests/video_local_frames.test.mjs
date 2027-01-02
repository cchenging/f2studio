// G-19 视频参考本地素材单测：
// 1) 前端纯函数：首/尾帧标题与来源、驱动提示、时长自适应文案、送达方式文案、选择器分组；
// 2) 接入契约（静态扫描）：后端 adapt_duration / resolve_video_frames / 本地帧回环代理 / 首尾帧内联与代理两条送达路径 /
//    时长裁剪 / 命令注册 / 列迁移；前端 API 客户端、首尾帧行组件与选择器。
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
const out = path.join(outDir, "g19_videoFrames.cjs");
execSync(`node "${esbuild}" src/lib/videoFrames.ts --bundle --format=cjs --platform=node --outfile="${out}"`, {
  cwd: root,
  stdio: "pipe",
});
const vf = createRequire(import.meta.url)(out);
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

test("首/尾帧瓦片文案：来源、未设、名称", () => {
  assert.equal(vf.frameTileTitle("first", { path: "a.png", label: "本镜当前画面", source: "shot", name: "a.png" }), "首帧 · 本镜当前画面");
  assert.equal(vf.frameTileTitle("last", { path: "b.png", label: "下一镜（第2镜）画面", source: "next_shot", name: "b.png" }), "尾帧 · 下一镜画面");
  assert.equal(
    vf.frameTileTitle("first", { path: "c.png", label: "本地指定首帧", source: "explicit", name: "c.png" }),
    "首帧 · 本地指定",
  );
  assert.equal(vf.frameTileTitle("last", null), "尾帧 · 未设");
  assert.equal(vf.frameSourceLabel(null), "未设");
  assert.equal(vf.frameSourceLabel({ path: "x", label: "x", source: "unknown", name: "x" }), "x");
});

test("驱动提示：只有首尾帧驱动才送尾帧；缺尾帧必须明说只送首帧", () => {
  const base = { drive: "first_last", first: { path: "a", label: "a", source: "shot", name: "a" }, notes: [] };
  assert.ok(vf.framePlanHint({ ...base, last: { path: "b", label: "b", source: "next_shot", name: "b" } }).includes("首帧 → 尾帧"));
  assert.ok(vf.framePlanHint({ ...base, last: null }).includes("缺少尾帧") && vf.framePlanHint({ ...base, last: null }).includes("只送首帧"));
  assert.ok(vf.framePlanHint({ ...base, drive: "first_frame", last: { path: "b", label: "b", source: "next_shot", name: "b" } }).includes("只送首帧"));
  assert.equal(vf.framePlanHint(null), "");
});

test("计划摘要：lastEnabled 只在首尾帧驱动为真，备注原样保留", () => {
  const s = vf.framePlanSummary({
    drive: "first_last",
    first: { path: "a.png", label: "本镜当前画面", source: "shot", name: "a.png" },
    last: null,
    notes: ["首尾帧过渡缺少尾帧：下一镜还没有可用画面，本次只送首帧"],
  });
  assert.equal(s.first, "本镜当前画面 · a.png");
  assert.equal(s.last, "未设");
  assert.equal(s.lastEnabled, true);
  assert.equal(s.notes.length, 1);
  const none = vf.framePlanSummary(null);
  assert.deepEqual(none, { first: "未设", last: "未设", lastEnabled: false, notes: [] });
});

test("时长自适应文案：裁剪 / 短于镜头 / 原样提交", () => {
  assert.equal(
    vf.durationPlanText({ desired_sec: 3, request_sec: 5, trim_to: 3, shortfall_sec: 0, adapted: true, note: "" }),
    "按通道提交 5s，出片后自动裁到 3s（镜头 3s）",
  );
  assert.equal(
    vf.durationPlanText({ desired_sec: 16.35, request_sec: 15, trim_to: null, shortfall_sec: 1.35, adapted: true, note: "" }),
    "按通道上限提交 15s，成片会比镜头（16.35s）短 1.35s",
  );
  assert.equal(
    vf.durationPlanText({ desired_sec: 8, request_sec: 8, trim_to: null, shortfall_sec: 0, adapted: false, note: "" }),
    "按镜头时长提交 8s",
  );
  assert.equal(vf.durationPlanText(null), "");
});

test("送达方式文案：内联 Base64 / 本地代理 / 忽略 都有明确说法", () => {
  assert.equal(vf.frameModeText("inline_base64"), "本地图内联 Base64");
  assert.equal(vf.frameModeText("local_proxy"), "本地代理");
  assert.equal(vf.frameModeText("local_proxy_public"), "本地代理（对外地址）");
  assert.ok(vf.frameModeText("ignored").includes("不支持"));
  assert.equal(vf.frameModeText(""), "");
});

test("选择器分组：保持后端顺序，未知组不丢", () => {
  const opts = [
    { path: "1", label: "本镜", kind: "shot", group: "本镜与下一镜", name: "1" },
    { path: "2", label: "下一镜", kind: "next", group: "本镜与下一镜", name: "2" },
    { path: "3", label: "候选", kind: "candidate", group: "本镜候选图", name: "3" },
    { path: "4", label: "本地", kind: "local", group: "已导入的本地帧", name: "4" },
  ];
  const g = vf.groupFrameOptions(opts);
  assert.deepEqual(g.map((x) => x.group), ["本镜与下一镜", "本镜候选图", "已导入的本地帧"]);
  assert.equal(g[0].items.length, 2);
  assert.deepEqual(vf.groupFrameOptions([]), []);
});

test("后端契约：时长自适应 + 首尾帧取材 + 回环代理 + 两条送达路径 + 裁剪落盘", () => {
  const vframe = read("src-tauri/src/videoframe.rs");
  for (const k of [
    "pub fn norm_drive",
    "pub fn resolve_video_frames",
    "pub fn collect_frame_options",
    "pub fn duration_policy",
    "pub fn adapt_duration",
    "pub fn validate_frame_import",
    "pub fn import_frame_bytes",
    "pub async fn ensure_bridge_started",
    "pub fn frame_public_base",
    "pub async fn frame_url_for",
    "fn serve_frame_conn",
    "\"first_last\"",
    "\"next_shot\"",
    "\"explicit\"",
    "trim_to",
    "shortfall_sec",
    "低于通道下限",
    "超出通道上限",
    "frame_public_base",
  ]) {
    assert.ok(vframe.includes(k), `videoframe.rs 缺 ${k}`);
  }
  const media = read("src-tauri/src/media.rs");
  for (const k of [
    "\"type\": kind, \"url\": b64",
    "image_file_to_base64",
    "crate::videoframe::frame_url_for",
    "frame_mode = \"inline_base64\"",
    "let mut proxy_mode: &'static str = \"local_proxy\"",
    "frame_mode = proxy_mode;",
    "frame_mode = \"ignored\"",
    "crate::videoframe::adapt_duration",
    "fn trim_video_to",
    "\"duration_trimmed_sec\"",
    "shot_video_frame_options",
    "shot_video_frame_import",
    "import_frame_from",
    "\"frames\": frames",
    "\"duration\": dur.json()",
    "\"duration_sec\": dur.desired_sec",
  ]) {
    assert.ok(media.includes(k), `media.rs 缺 ${k}`);
  }
  const main = read("src-tauri/src/main.rs");
  for (const k of ["mod videoframe;", "media::shot_video_frame_options", "media::shot_video_frame_import", "media::shot_video_refs"]) {
    assert.ok(main.includes(k), `main.rs 缺 ${k}`);
  }
  const db = read("src-tauri/src/db.rs");
  // 2026-12-28：shot 表已加过列（48 → 49），契约只锁「列清单常量存在」，不再锁死数量
  for (const k of ["video_first_frame", "video_last_frame", "audio_tracks", "const SHOT_COLUMNS: [&str;"]) {
    assert.ok(db.includes(k), `db.rs 缺 ${k}`);
  }
  // 原样保留：时长策略沿用既有区间，不偷偷放宽
  assert.ok(vframe.includes("min: 0.9") && vframe.includes("min: 5.0") && vframe.includes("max: 15.0"));
});

test("前端契约：客户端/类型/首尾帧行与选择器接入", () => {
  const client = read("src/lib/api/clients/production.ts");
  assert.ok(client.includes("shotVideoFrameOptions:") && client.includes("\"shot_video_frame_options\""), "缺 shotVideoFrameOptions");
  assert.ok(client.includes("shotVideoFrameImport:") && client.includes("\"shot_video_frame_import\""), "缺 shotVideoFrameImport");
  const model = read("src/lib/api/model/production.ts");
  for (const k of ["VideoFramePick", "VideoFramePlan", "VideoFrameOption", "ShotVideoFrameOptionsResult", "VideoFrameImportResult", "VideoDurationPlan", "ShotVideoRefsResult"]) {
    assert.ok(model.includes(k), `模型缺 ${k}`);
  }
  const base = read("src/lib/api/model/base.ts");
  assert.ok(base.includes("video_first_frame") && base.includes("video_last_frame"), "Shot 类型缺首/尾帧字段");
  // 2026-12-28 口径（用户拍板）：生视频默认按资产参考，不送帧；首/尾帧只是连戏手段，
  // 挪进「高级分镜信息」（ShotControls）。2027-01-01 B6：参考视频驱动与跟随强度 UI 已移除，旧字段兼容保留。
  assert.ok(!fs.existsSync(path.join(root, "src/components/storyboard/shotControls/sections/RefVideoRow.tsx")), "参考视频驱动行应删除");
  const controls = read("src/components/storyboard/ShotControls.tsx");
  assert.ok(!controls.includes("RefVideoRow") && !controls.includes("onPickReference"), "ShotControls 不应再挂参考视频驱动行");
  assert.ok(
    controls.includes("VideoFramesRow") && controls.includes("连戏帧来自上一镜成片"),
    "ShotControls 未接入连戏首/尾帧行（2026-12-28 平铺重排：连戏帧区块必须平铺且注明帧来自上一镜成片）",
  );
  const shotView = read("src/components/storyboard/shotView.ts");
  assert.ok(!shotView.includes("driveOf") && !shotView.includes("DRIVE_LABEL"), "shotView 的参考视频驱动推导应删除");
  const frameLabels = read("src/lib/videoFrames.ts");
  assert.ok(frameLabels.includes('ref_video: "按资产参考"'), "旧 ref_video 值兼容标签应归到按资产参考且不暴露参考视频驱动");
  // 2026-12-28 用户拍板：总览职责归「故事板网格」视图，工具栏不得再加重复的「镜头总览」弹窗
  const toolbar = read("src/components/storyboard/SbToolbar.tsx");
  assert.ok(!toolbar.includes("镜头总览") && !toolbar.includes("onOverview"), "工具栏不得再加「镜头总览」（与故事板网格重复）");
  const ui = read("src/components/storyboard/shotControls/sections/VideoFramesRow.tsx");
  for (const k of [
    "shotVideoRefs(",
    "shotVideoFrameOptions(",
    "shotVideoFrameImport(",
    "pickImageFile(",
    "data-video-frame=",
    "data-video-frame-path=",
    "data-video-frame-source=",
    "data-video-frame-pick=",
    "data-video-frame-clear=",
    "data-video-frame-last-off",
    "data-video-frame-picker",
    "data-video-frame-option",
    "data-video-frame-import",
    "从电脑选图…",
    "首尾帧",
  ]) {
    assert.ok(ui.includes(k), `VideoFramesRow 缺 ${k}`);
  }
});
