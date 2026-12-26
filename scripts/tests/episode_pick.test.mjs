// 剧集选择决策单测：node --test scripts/tests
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
const outFile = path.join(outDir, "episodePick_test.cjs");
execSync(`node node_modules/esbuild/bin/esbuild src/lib/episodePick.ts --format=cjs --platform=node --outfile="${outFile}"`, {
  cwd: root,
  stdio: "pipe",
});
const require = createRequire(import.meta.url);
const { pickEpisodeId } = require(outFile);

test("记忆值仍然有效：必须原样返回（历史 bug 就是这里提前 return 导致 state 为空）", () => {
  const r = pickEpisodeId("ep2", ["ep1", "ep2", "ep3"]);
  assert.equal(r.id, "ep2", "命中记忆时必须返回该 id，调用方才有东西可写回 state");
  assert.equal(r.rememberedValid, true);
  assert.equal(r.lost, false);
});

test("记忆值已失效：回落第一个有效集，并标记 lost 供提示", () => {
  const r = pickEpisodeId("ep_deleted", ["ep1", "ep2"]);
  assert.equal(r.id, "ep1");
  assert.equal(r.rememberedValid, false);
  assert.equal(r.lost, true);
});

test("没有记忆：直接选第一个", () => {
  const r = pickEpisodeId("", ["ep1", "ep2"]);
  assert.equal(r.id, "ep1");
  assert.equal(r.lost, false);
});

test("一集都没有：返回空串，不抛错", () => {
  const r = pickEpisodeId("ep1", []);
  assert.equal(r.id, "");
  assert.equal(r.rememberedValid, false);
});

test("命中与未命中都会给出确定值（不存在 undefined）", () => {
  for (const remembered of ["", "ep1", "gone"]) {
    for (const ids of [[], ["ep1"], ["ep1", "ep2"]]) {
      const r = pickEpisodeId(remembered, ids);
      assert.equal(typeof r.id, "string", `remembered=${remembered} ids=${ids}`);
      if (ids.length > 0) assert.ok(r.id.length > 0, "有集时不能给空串");
    }
  }
});