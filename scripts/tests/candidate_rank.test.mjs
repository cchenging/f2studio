// G-29 候选自动选优单测：前端纯函数 + UI/接口接入契约静态扫描。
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
const out = path.join(root, "temp", "g29_candidate_rank.cjs");
execSync(`node "${esbuild}" src/lib/candidateRank.ts --bundle --format=cjs --platform=node --outfile="${out}"`, {
  cwd: root,
  stdio: "pipe",
});
const mod = createRequire(import.meta.url)(out);
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

test("失败/草案/空路径不参与推荐", () => {
  const r = mod.rankCandidates([
    { id: "a", path: "", status: "completed" },
    { id: "b", path: "x.png", status: "failed" },
    { id: "c", path: "x.png", draft: "参考待绑定" },
    { id: "d", path: "x.png", status: "error" },
  ]);
  assert.equal(r.recommended_id, "");
  assert.ok(r.items.every((x) => !x.eligible && x.score === 0));
});

test("成功状态 + 清晰度 + 大小 + 9:16 尺寸决定推荐", () => {
  const r = mod.rankCandidates([
    { id: "small", path: "s.png", status: "completed", width: 320, height: 568, size_bytes: 2000 },
    { id: "square", path: "q.png", status: "completed", width: 1200, height: 1200, size_bytes: 860000 },
    { id: "good", path: "g.png", status: "completed", width: 1080, height: 1920, size_bytes: 860000 },
  ]);
  assert.equal(r.recommended_id, "good");
  const byId = Object.fromEntries(r.items.map((x) => [x.id, x]));
  assert.ok(byId.good.score > byId.square.score);
  assert.ok(byId.square.score > byId.small.score);
  assert.ok(r.items.filter((x) => x.recommended).length === 1);
});

test("重复候选扣分且不会被推荐", () => {
  const r = mod.rankCandidates([
    { id: "1", path: "same.png", status: "completed", width: 1080, height: 1920, size_bytes: 900000 },
    { id: "2", path: "same.png", status: "completed", width: 1080, height: 1920, size_bytes: 900000 },
  ]);
  assert.equal(r.items[1].duplicate, true);
  assert.notEqual(r.recommended_id, "2");
  assert.equal(r.recommended_id, "1");
});

test("FNV-1a 确定性稳定", () => {
  assert.equal(mod.fnv1a("abc"), mod.fnv1a("abc"));
  assert.notEqual(mod.fnv1a("abc"), mod.fnv1a("abd"));
  assert.match(mod.fnv1a("abc"), /^[0-9a-f]{16}$/);
});

test("UI 与命令接入：推荐标记 + 一键采纳 + 两个候选源", () => {
  const pc = read("src/views/casting/sections/PhotoCompare.tsx");
  assert.ok(pc.includes("推荐") && pc.includes("一键采纳推荐"));
  const drawer = read("src/views/casting/sections/CastDrawer.tsx");
  assert.ok(drawer.includes("onAdoptRecommended"));
  const modal = read("src/components/storyboard/AssetCandidatesModal.tsx");
  assert.ok(modal.includes("rankCandidates") && modal.includes("推荐"));
  const client = read("src/lib/api/clients/project.ts");
  assert.ok(client.includes("candidateRank") && client.includes("candidate_rank"));
  const backend = read("src-tauri/src/candidate_rank.rs");
  assert.ok(backend.includes("clarity_score") && backend.includes("fnv1a"));
});
