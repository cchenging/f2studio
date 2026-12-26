// 拆镜重建保留策略单测：node --test scripts/tests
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
const outFile = path.join(outDir, "shotRebuild_test.cjs");
execSync(`node node_modules/esbuild/bin/esbuild src/lib/shotRebuild.ts --format=cjs --platform=node --outfile="${outFile}"`, {
  cwd: root,
  stdio: "pipe",
});
const require = createRequire(import.meta.url);
const { planShotRebuild, countShotsWithAssets, diffShotRebuild } = require(outFile);

const oldShots = [
  { id: "s1", index_no: 1, image_path: "/img/1.jpg", duration_sec: 3.1 },
  { id: "s2", index_no: 2, video_path: "/vid/2.mp4", audio_path: "/aud/2.mp3", audio_duration: 2.5, duration_sec: 2.8 },
  { id: "s3", index_no: 3 },
  { id: "s5", index_no: 5, image_path: "/img/5.jpg" },
];
const next = [
  { index_no: 1, description: "a", dialogue: "", shot_size: "中景", camera: "固定", duration_sec: 4, prompt: "p1", video_prompt: "" },
  { index_no: 2, description: "b", dialogue: "x：y", shot_size: "近景", camera: "推", duration_sec: 5, prompt: "p2", video_prompt: "" },
  { index_no: 3, description: "c", dialogue: "", shot_size: "全景", camera: "固定", duration_sec: 4, prompt: "p3", video_prompt: "" },
  { index_no: 4, description: "d", dialogue: "", shot_size: "中景", camera: "固定", duration_sec: 4, prompt: "p4", video_prompt: "" },
];

test("默认保留：按集号把产物迁到新镜头，旧镜头全部软删", () => {
  const plan = planShotRebuild("ep1", oldShots, next, "hash123", false, "2026-12-07T00:00:00Z");
  assert.equal(plan.softDeleteCount, 4, "4 个旧镜头都要软删");
  assert.equal(plan.softDelete.length, 4);
  assert.ok(plan.softDelete.every((d) => d.deleted_at.length > 0));
  assert.equal(plan.inserts.length, 4);
  assert.equal(plan.withAssets, 3, "有产物的旧镜头是 3 个");

  const byIdx = new Map(plan.inserts.map((r) => [r.index_no, r]));
  assert.equal(byIdx.get(1).image_path, "/img/1.jpg", "第1镜的图应保留");
  assert.equal(byIdx.get(2).video_path, "/vid/2.mp4", "第2镜的视频应保留");
  assert.equal(byIdx.get(2).audio_path, "/aud/2.mp3", "第2镜的配音应保留");
  assert.equal(byIdx.get(2).audio_duration, 2.5);
  assert.equal(byIdx.get(4).image_path, undefined, "第4镜没有旧镜头，不应凭空带产物");
  assert.equal(byIdx.get(1).source_script_hash, "hash123", "每行都要写正文指纹");
});

test("无法对齐的旧产物进未挂载列表，且不被删除", () => {
  const plan = planShotRebuild("ep1", oldShots, next, "h", false, "now");
  // 第5镜在新规划里不存在 → 它的图应进 unmounted
  assert.equal(plan.unmounted.length, 1);
  assert.equal(plan.unmounted[0].index_no, 5);
  assert.equal(plan.unmounted[0].path, "/img/5.jpg");
  // 保留下来的产物仍然迁到了对应镜头
  assert.ok(plan.kept.some((k) => k.path === "/img/1.jpg"));
});

test("全部丢弃：产物不迁移、未挂载为空，但旧镜头仍软删", () => {
  const plan = planShotRebuild("ep1", oldShots, next, "h", true, "now");
  assert.equal(plan.softDeleteCount, 4, "丢弃产物不等于物理删行，旧行仍软删");
  assert.equal(plan.kept.length, 0);
  assert.equal(plan.unmounted.length, 0);
  assert.ok(plan.inserts.every((r) => !r.image_path && !r.video_path && !r.audio_path));
});

test("countShotsWithAssets：只数真的有产物的镜头", () => {
  assert.equal(countShotsWithAssets(oldShots), 3);
  assert.equal(countShotsWithAssets([{ id: "x", index_no: 1 }, { id: "y", index_no: 2, audio_path: "" }]), 0);
});

/* D2 回归：重建必须把「这张图是不是草案」和「来自哪个任务」一起搬走，
   否则草案图会被当成正式图，compose_skips_draft 判不出来直接混进成片。 */
test("D2 修复：草案图与来源任务随产物一起迁移", () => {
  const oldDraft = [
    { id: "d1", index_no: 1, image_path: "/img/draft1.jpg", image_draft: 1, adopted_from_task_id: "task_9", status: "imaged" },
    { id: "d2", index_no: 2, image_path: "/img/final2.jpg", image_draft: 0, status: "imaged" },
    { id: "d3", index_no: 3, status: "draft" },
  ];
  const nx = [
    { index_no: 1, description: "a", dialogue: "", shot_size: "中景", camera: "固定", duration_sec: 4, prompt: "p1", video_prompt: "" },
    { index_no: 2, description: "b", dialogue: "", shot_size: "中景", camera: "固定", duration_sec: 4, prompt: "p2", video_prompt: "" },
    { index_no: 3, description: "c", dialogue: "", shot_size: "中景", camera: "固定", duration_sec: 4, prompt: "p3", video_prompt: "" },
  ];
  const plan = planShotRebuild("ep1", oldDraft, nx, "h", false, "now");
  const byIdx = new Map(plan.inserts.map((r) => [r.index_no, r]));

  assert.equal(byIdx.get(1).image_draft, 1, "草案标记必须跟着搬，否则草案图变正式");
  assert.equal(byIdx.get(1).adopted_from_task_id, "task_9", "来源任务要保留，便于溯源");
  assert.equal(byIdx.get(1).status, "imaged", "有图的镜头 status 不能被打回 draft");
  assert.equal(byIdx.get(2).image_draft, 0, "正式图仍是正式图");
  assert.equal(byIdx.get(3).status, "draft", "没图的镜头才是 draft");
  assert.equal(byIdx.get(3).image_path, undefined);
});

/* D3 回归：prompt_auto=0 表示这段提示词被人工改过，重建不得用模型输出覆盖；
   两段提示词各自独立，出图被保护不影响生视频换成新拆镜结果。 */
test("D3 修复：手改提示词不被重建覆盖，另一段照常更新", () => {
  const oldManual = [
    { id: "m1", index_no: 1, prompt: "人工改过的出图提示词", prompt_auto: 0, video_prompt: "旧的视频提示词", video_prompt_auto: 1, prompt_meta: '{"target":"image"}' },
    { id: "m2", index_no: 2, prompt: "自动出图提示词", prompt_auto: 1, video_prompt: "人工改过的视频提示词", video_prompt_auto: 0 },
    // 历史脏数据：标了手改但原文是空串 —— 不能因此把提示词写成空
    { id: "m3", index_no: 3, prompt: "   ", prompt_auto: 0 },
  ];
  const nx = [
    { index_no: 1, description: "a", dialogue: "", shot_size: "中景", camera: "固定", duration_sec: 4, prompt: "模型新出的图提示词", video_prompt: "模型新出的视频提示词" },
    { index_no: 2, description: "b", dialogue: "", shot_size: "中景", camera: "固定", duration_sec: 4, prompt: "模型新出的图提示词", video_prompt: "模型新出的视频提示词" },
    { index_no: 3, description: "c", dialogue: "", shot_size: "中景", camera: "固定", duration_sec: 4, prompt: "模型新出的图提示词", video_prompt: "" },
  ];
  const plan = planShotRebuild("ep1", oldManual, nx, "h", false, "now");
  const byIdx = new Map(plan.inserts.map((r) => [r.index_no, r]));

  assert.equal(byIdx.get(1).prompt, "人工改过的出图提示词", "手改的出图提示词不能被覆盖");
  assert.equal(byIdx.get(1).prompt_auto, 0, "保护后来源标记必须保持 0，否则下一轮又被覆盖");
  assert.equal(byIdx.get(1).video_prompt, "模型新出的视频提示词", "没手改的那段要换成新结果");
  assert.equal(byIdx.get(1).video_prompt_auto, 1);
  assert.equal(byIdx.get(1).prompt_meta, '{"target":"image"}', "提示词还是旧的，快照要一起保留");

  assert.equal(byIdx.get(2).prompt, "模型新出的图提示词");
  assert.equal(byIdx.get(2).video_prompt, "人工改过的视频提示词", "手改的生视频提示词不能被覆盖");
  assert.equal(byIdx.get(2).video_prompt_auto, 0);
  assert.equal(byIdx.get(2).prompt_meta, undefined, "提示词换了新的，旧快照要清掉");

  assert.equal(byIdx.get(3).prompt, "模型新出的图提示词", "手改但原文为空时按未手改处理，不能写空");

  // 丢弃产物重拆（discard=true）时不做提示词保护：用户显式要求全新一版
  const discardPlan = planShotRebuild("ep1", oldManual, nx, "h", true, "now");
  const dIdx = new Map(discardPlan.inserts.map((r) => [r.index_no, r]));
  assert.equal(dIdx.get(1).prompt, "模型新出的图提示词");
  assert.equal(dIdx.get(1).prompt_auto, 1);
});

/* 新字段贯通：重建写入行必须带上 6 个结构化字段与来源标记 */
test("P7-1：重建写入行带齐结构化字段", () => {
  const nx = [{
    index_no: 1, description: "a", dialogue: "", shot_size: "近景", camera: "推",
    camera_position: "过肩", action: "林渡抓起保温箱起身", emotion: "焦躁 → 咬牙",
    lighting: "侧逆光，暖黄顶灯", scene_note: "桌角堆着三个空餐盒",
    cast_state: '[{"id":"ch_1","state":"雨衣淋湿"}]', duration_sec: 4,
    prompt: "p", video_prompt: "v", prompt_auto: 1, video_prompt_auto: 1,
  }];
  const plan = planShotRebuild("ep1", [], nx, "h", false, "now");
  const r = plan.inserts[0];
  assert.equal(r.camera_position, "过肩");
  assert.equal(r.action, "林渡抓起保温箱起身");
  assert.equal(r.emotion, "焦躁 → 咬牙");
  assert.equal(r.lighting, "侧逆光，暖黄顶灯");
  assert.equal(r.scene_note, "桌角堆着三个空餐盒");
  assert.equal(r.cast_state, '[{"id":"ch_1","state":"雨衣淋湿"}]');
  assert.equal(r.prompt_auto, 1);
  assert.equal(r.video_prompt_auto, 1);
});

/* ------------------------------------------------ T0-3 差异清单（dry-run） */

test("T0-3：dry-run 不写库，逐镜算出新增/删除/变更", () => {
  const old = [
    { id: "s1", index_no: 1, description: "旧画面", dialogue: "", shot_size: "中景", prompt: "p1", video_prompt: "v1", duration_sec: 4, image_path: "/i/1.jpg" },
    { id: "s2", index_no: 2, description: "不变", dialogue: "", shot_size: "近景", prompt: "p2", video_prompt: "v2", duration_sec: 4 },
    { id: "s3", index_no: 3, description: "将删", dialogue: "", shot_size: "全景" },
  ];
  const nx = [
    { index_no: 1, description: "新画面", dialogue: "", shot_size: "中景", prompt: "p1new", video_prompt: "v1", duration_sec: 4 },
    { index_no: 2, description: "不变", dialogue: "", shot_size: "近景", prompt: "p2", video_prompt: "v2", duration_sec: 4 },
    { index_no: 4, description: "新增镜", dialogue: "", shot_size: "中景", prompt: "p4", video_prompt: "", duration_sec: 4 },
  ];
  const d = diffShotRebuild(old, nx, false);
  assert.deepEqual(d.added, [4]);
  assert.deepEqual(d.removed, [3]);
  assert.equal(d.changed.length, 1, "只有第1镜有字段变更");
  assert.equal(d.changed[0].index_no, 1);
  assert.equal(d.changed[0].hasAssets, true, "第1镜有产物，差异里要标记风险");
  const fields = d.changed[0].changes.map((c) => c.field);
  assert.ok(fields.includes("description"), "画面变更要列出来");
  assert.ok(fields.includes("prompt"), "提示词变更要列出来");
  assert.ok(!fields.includes("video_prompt"), "视频提示词没变就不报");
  assert.equal(d.total, 3, "1新增 + 1删除 + 1变更 = 3 条");
  assert.equal(d.identical, false);

  // 产物迁移预览与真正写入一致
  assert.ok(d.keptAssets.some((a) => a.path === "/i/1.jpg"), "有产物迁移提示");
  const plan = planShotRebuild("ep", old, nx, "h", false, "now");
  assert.deepEqual(d.keptAssets, plan.kept);
  assert.deepEqual(d.unmountedAssets, plan.unmounted);
});

test("T0-3：旧镜与新方案逐字段一致时 identical=true、total=0", () => {
  const old = [
    { id: "s1", index_no: 1, description: "一样", dialogue: "对白", duration_sec: 3, shot_size: "近景", prompt: "p", video_prompt: "v" },
  ];
  const nx = [
    { index_no: 1, description: "一样", dialogue: "对白", duration_sec: 3, shot_size: "近景", prompt: "p", video_prompt: "v" },
  ];
  const d = diffShotRebuild(old, nx, false);
  assert.equal(d.identical, true);
  assert.equal(d.total, 0);
  assert.equal(d.changed.length, 0);
});

test("T0-3：手改提示词不会被误报为变更（受保护）", () => {
  const old = [
    { id: "s1", index_no: 1, description: "x", prompt: "人工提示词", prompt_auto: 0, video_prompt: "人工视频", video_prompt_auto: 0 },
  ];
  const nx = [
    { index_no: 1, description: "x", prompt: "模型新提示词", video_prompt: "模型新视频", duration_sec: 3 },
  ];
  const d = diffShotRebuild(old, nx, false);
  const p = d.changed[0]?.changes.find((c) => c.field === "prompt");
  const v = d.changed[0]?.changes.find((c) => c.field === "video_prompt");
  assert.equal(p, undefined, "手改的出图提示词不会被覆盖，不该报差异");
  assert.equal(v, undefined, "手改的视频提示词不会被覆盖，不该报差异");

  // discard=true 时手改保护取消，应如实报差异
  const d2 = diffShotRebuild(old, nx, true);
  assert.ok(d2.changed[0].changes.some((c) => c.field === "prompt"), "丢弃重建时提示词会变，必须报");
});
