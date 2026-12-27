// G-21 时间轴编辑单测：前端纯函数 + 后端/前端接入契约静态扫描。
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
const out = path.join(root, "temp", "g21_timelineEdit.cjs");
execSync(`node "${esbuild}" src/lib/timelineEdit.ts --bundle --format=cjs --platform=node --outfile="${out}"`, {
  cwd: root,
  stdio: "pipe",
});
const te = createRequire(import.meta.url)(out);
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8").replace(/\r\n/g, "\n");

test("拖拽重排：moveShot / shiftShot 不改变集合，越界与同位原样返回", () => {
  const ids = ["s1", "s2", "s3", "s4"];
  assert.deepEqual(te.moveShot(ids, 0, 2), ["s2", "s3", "s1", "s4"]);
  assert.deepEqual(te.moveShot(ids, 3, 1), ["s1", "s4", "s2", "s3"]);
  assert.deepEqual(te.shiftShot(ids, 1, -1), ["s2", "s1", "s3", "s4"]);
  assert.deepEqual(te.moveShot(ids, 1, 1), ids);
  assert.deepEqual(te.moveShot(ids, -1, 2), ids);
  assert.deepEqual(te.moveShot(ids, 0, 99), ids);
  assert.deepEqual(ids, ["s1", "s2", "s3", "s4"]);
});

test("单镜时长收敛：0.5~30s、两位小数、非法回落", () => {
  assert.equal(te.sanitizeDuration("0"), 0.5);
  assert.equal(te.sanitizeDuration("99"), 30);
  assert.equal(te.sanitizeDuration("3.456"), 3.46);
  assert.equal(te.sanitizeDuration(""), 3);
  assert.equal(te.sanitizeDuration("abc", 5), 5);
});

test("文案：配音生效时长说明与总时长摘要", () => {
  assert.ok(te.durationNote(true, 3, 4.15).includes("4.15s") && te.durationNote(true, 3, 4.15).includes("配音"));
  assert.ok(te.durationNote(false, 2.5).includes("2.50s"));
  const s = te.timelineSummary(["s1", "s2"], { s1: 3, s2: 8 });
  assert.ok(s.includes("2 镜") && s.includes("11.00s"));
});

test("后端契约：timeline.rs / media.rs 复用 / main.rs 注册", () => {
  const rs = read("src-tauri/src/timeline.rs");
  assert.ok(
    rs.split('#[tauri::command(rename_all = "snake_case")]').length - 1 >= 3,
    "时间轴命令必须声明 snake_case，否则前端 episode_id / shot_id 会被 Tauri 拒绝",
  );
  for (const k of [
    "pub fn timeline_reorder", "pub fn timeline_set_duration", "pub async fn timeline_rerender_shot",
    "pub fn validate_order", "pub fn clamp_duration", "MIN_DUR", "MAX_DUR",
    "compose_render_core", "only_shot_id: Some", "crate::task::begin",
  ]) {
    assert.ok(rs.includes(k), `timeline.rs 缺少 ${k}`);
  }
  const media = read("src-tauri/src/media.rs");
  assert.ok(media.includes("pub only_shot_id: Option<String>"));
  assert.ok(media.includes("if let Some(sid) = p.only_shot_id.as_deref()"));
  assert.ok(media.includes("if p.only_shot_id.is_some() {\n        Value::Null"));
  const main = read("src-tauri/src/main.rs");
  assert.ok(main.includes("mod timeline;"));
  for (const cmd of ["timeline_reorder", "timeline_set_duration", "timeline_rerender_shot"]) {
    assert.ok(main.includes(`timeline::${cmd}`), `main.rs 未注册 ${cmd}`);
  }
});

test("前端契约：ComposeView 挂载 + API + 拖拽/时长/局部重渲 UI", () => {
  const view = read("src/views/ComposeView.tsx");
  assert.ok(view.includes('import { TimelineEditCard } from "./compose/sections/TimelineEditCard"'));
  assert.ok(view.includes("<TimelineEditCard episodeId={episode.id} shots={state.shots} onChanged={() => void load()} />"));
  const client = read("src/lib/api/clients/render.ts");
  for (const k of ["timelineReorder", "timelineSetDuration", "timelineRerenderShot"]) {
    assert.ok(client.includes(k), `render.ts 缺少 ${k}`);
  }
  const card = read("src/views/compose/sections/TimelineEditCard.tsx");
  for (const k of [
    "data-timeline-edit", "data-timeline-row", "data-timeline-order", "data-tl-shift",
    "data-tl-duration", "data-tl-rerender", "draggable", "onDragStart", "onDragOver",
    "onDrop", "api.timelineReorder", "api.timelineSetDuration", "api.timelineRerenderShot",
    "assetUrl(rerenderPath)",
  ]) {
    assert.ok(card.includes(k), `TimelineEditCard.tsx 缺少 ${k}`);
  }
});
