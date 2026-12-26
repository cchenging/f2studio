// 角色表与剧本对齐单测：node --test scripts/tests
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
const outFile = path.join(outDir, "characterSync_test.cjs");
execSync(`node node_modules/esbuild/bin/esbuild src/lib/characterSync.ts --format=cjs --platform=node --outfile="${outFile}"`, {
  cwd: root,
  stdio: "pipe",
});
const require = createRequire(import.meta.url);
const { normalizeRole, planCharacterSync, summarizePlan } = require(outFile);

test("定位归一：常见写法都落到五个标准定位", () => {
  assert.equal(normalizeRole("主角"), "主角");
  assert.equal(normalizeRole("男主角"), "主角");
  assert.equal(normalizeRole("女主"), "女主");
  assert.equal(normalizeRole("女主角"), "女主");
  assert.equal(normalizeRole("反派"), "反派");
  assert.equal(normalizeRole("群演"), "群演");
  assert.equal(normalizeRole("男二"), "配角");
  assert.equal(normalizeRole(""), "配角", "空定位按配角处理，不留空");
});

test("两个主角：留第一个，其余降为配角，并记入冲突", () => {
  const plan = planCharacterSync(
    [
      { name: "周野", role: "主角" },
      { name: "林渡", role: "主角" },
    ],
    [],
  );
  assert.equal(plan.conflicts.length, 1);
  assert.equal(plan.conflicts[0].role, "主角");
  assert.deepEqual(plan.conflicts[0].names, ["周野", "林渡"]);
  assert.equal(plan.create.find((c) => c.name === "周野").role, "主角");
  assert.equal(plan.create.find((c) => c.name === "林渡").role, "配角", "第二个主角必须降级");
});

test("库里有、剧本没有 → 归档，不物理删", () => {
  const plan = planCharacterSync(
    [{ name: "周野", role: "主角" }],
    [
      { id: "c1", name: "周野", role: "主角" },
      { id: "demo1", name: "林渡", role: "主角" },
    ],
  );
  assert.deepEqual(plan.archive, [{ id: "demo1", name: "林渡" }]);
});

test("两边都有 → 只更新有变化的非空字段，不覆盖已有造型", () => {
  const plan = planCharacterSync(
    [{ name: "周野", role: "主角", gender: "male", identity: "外卖骑手", personality: "", goal: "" }],
    [{ id: "c1", name: "周野", role: "主角" }],
  );
  assert.equal(plan.update.length, 1);
  const patch = plan.update[0].patch;
  assert.equal(patch.gender, "male");
  assert.equal(patch.identity, "外卖骑手");
  assert.equal("personality" in patch, false, "空值不覆盖");
  assert.equal("role" in patch, false, "定位没变就不写");
});

test("已软删的角色不参与比对：不会因为旧数据再被归档一次", () => {
  const plan = planCharacterSync(
    [{ name: "周野", role: "主角" }],
    [
      { id: "c1", name: "周野", role: "主角" },
      { id: "dead", name: "苏晚", role: "女主", deleted_at: "2026-12-01T00:00:00.000" },
    ],
  );
  assert.equal(plan.archive.length, 0);
});

test("同名只算一次，避免模型重复输出导致重复建人", () => {
  const plan = planCharacterSync(
    [
      { name: "周野", role: "主角" },
      { name: "周野 ", role: "主角" },
    ],
    [],
  );
  assert.equal(plan.create.length, 1);
});

test("摘要文案覆盖四类变化", () => {
  const s = summarizePlan(
    planCharacterSync(
      [{ name: "周野", role: "主角" }, { name: "林渡", role: "主角" }],
      [{ id: "x", name: "苏晚" }],
    ),
  );
  assert.ok(s.includes("新增"));
  assert.ok(s.includes("归档"));
  assert.ok(s.includes("主角冲突"));
});
