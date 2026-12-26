// 批量生视频门槛单测：videoPending 的计数口径必须与提交口径一致。
//
// 背景（2026-12-23 WIP）：视频参考来自资产筹备（角色/场景/道具），本镜静帧不参与，
// 因此「可批量生视频的镜」= 还没有视频的镜，与本镜是否已有 image_path 无关。
// 旧口径 `!!image_path && !video_path` 会让没出静帧的镜永远进不了批量队列。
//
// 与 parse_plan.test.mjs 同一套做法：esbuild 把 TS 转 cjs 再 require。
// 直接调 node_modules/esbuild，避免部分环境禁用 npx 导致的 EPERM。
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
const outFile = path.join(outDir, "video_gate_test.cjs");
const esbuild = path.join(root, "node_modules", "esbuild", "bin", "esbuild");
execSync(`node "${esbuild}" src/lib/videoGate.ts --format=cjs --platform=node --outfile="${outFile}"`, {
  cwd: root,
  stdio: "pipe",
});
const require = createRequire(import.meta.url);
const { videoPendingShots, videoPendingCount } = require(outFile);

test("没有视频就计入：不需要先有静帧", () => {
  const shots = [
    { id: "a", index_no: 1, image_path: "", video_path: "" },
    { id: "b", index_no: 2, image_path: "/img/b.png", video_path: "" },
    { id: "c", index_no: 3, image_path: "/img/c.png", video_path: "/vid/c.mp4" },
  ];
  assert.deepEqual(
    videoPendingShots(shots).map((s) => s.id),
    ["a", "b"],
  );
  assert.equal(videoPendingCount(shots), 2);
});

test("有视频的镜排除，video_path 为空白字符串也算没有", () => {
  const shots = [
    { id: "a", video_path: "   " },
    { id: "b", video_path: null },
    { id: "c", video_path: "/vid/c.mp4" },
  ];
  assert.equal(videoPendingCount(shots), 2);
});

test("全都有视频时为 0（按钮据此置灰）", () => {
  assert.equal(videoPendingCount([{ video_path: "/v/1.mp4" }, { video_path: "/v/2.mp4" }]), 0);
  assert.equal(videoPendingCount([]), 0);
});
