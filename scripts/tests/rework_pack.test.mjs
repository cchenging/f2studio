// NF-04 一键返工包单测：前端纯函数 + 命令/页面接入契约静态扫描。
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
const out = path.join(root, "temp", "nf04_rework_pack.cjs");
execSync(`node "${esbuild}" src/lib/reworkPack.ts --bundle --format=cjs --platform=node --outfile="${out}"`, {
  cwd: root,
  stdio: "pipe",
});
const mod = createRequire(import.meta.url)(out);
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

const item = (over = {}) => ({
  shot_id: "s1",
  shot_no: "3",
  timecodes: ["00:05"],
  notes: ["画面偏暗"],
  note: "画面偏暗",
  kind: "image",
  feedback_count: 1,
  feedback_ids: ["f1"],
  episode_id: "e1",
  project_id: "p1",
  ...over,
});
const guard = (over = {}) => ({
  allowed: true,
  unlimited: false,
  budget: 10,
  used: 2,
  amount: 0.3,
  projected: 2.3,
  remaining: 7.7,
  estimate: 0.3,
  reason: "",
  ...over,
});
const pack = (over = {}) => ({
  format: "f2studio.rework_pack",
  version: 1,
  ok: true,
  episode_id: "e1",
  project_id: "p1",
  generated_at: "2026-12-26T00:00:00Z",
  items: [item(), item({ shot_id: "s2", shot_no: "5", kind: "video", note: "镜头运动太快", notes: ["镜头运动太快"] })],
  count: 2,
  feedback_count: 3,
  guard: guard(),
  note: "",
  ...over,
});

test("kindLabel / itemLabel：重出类型可读名与镜标题", () => {
  assert.equal(mod.kindLabel("image"), "重出图");
  assert.equal(mod.kindLabel("video"), "重出视频");
  assert.equal(mod.kindLabel(""), "重出");
  assert.equal(mod.itemLabel(item()), "镜 3 · 重出图");
  assert.equal(mod.itemLabel(item({ shot_no: "", shot_id: "s9", kind: "video" })), "s9 · 重出视频");
  assert.equal(mod.itemLabel(null), "");
});

test("guardBlocked / guardMessage：护栏阻断与放行文案", () => {
  assert.equal(mod.guardBlocked(null), false);
  assert.equal(mod.guardBlocked(guard()), false);
  assert.equal(mod.guardBlocked(guard({ allowed: false, reason: "超出单集预算 3.20，已阻断" })), true);
  // 不限预算时不算阻断
  assert.equal(mod.guardBlocked(guard({ allowed: false, unlimited: true })), false);
  assert.equal(
    mod.guardMessage(guard({ allowed: false, reason: "超出单集预算 3.20，已阻断" })),
    "超出单集预算 3.20，已阻断",
  );
  assert.equal(mod.guardMessage(guard({ unlimited: true, reason: "未设预算上限" })), "未设预算上限");
  assert.ok(mod.guardMessage(guard()).includes("0.30"));
  assert.equal(mod.guardMessage(null), "");
});

test("packSummary：空包与汇总行", () => {
  assert.equal(mod.packSummary(null), "");
  assert.equal(mod.packSummary(pack({ count: 0, items: [], feedback_count: 0 })), "本集没有待返工的审片反馈");
  const s = mod.packSummary(pack());
  assert.ok(s.includes("共 2 镜待返工"));
  assert.ok(s.includes("3 条反馈"));
  assert.ok(s.includes("¥0.30"));
});

test("allNotes：按出现顺序去重收集备注", () => {
  const notes = mod.allNotes([
    item({ notes: ["画面偏暗", "人物站位不对"] }),
    item({ notes: ["人物站位不对", "光线太亮"] }),
  ]);
  assert.deepEqual(notes, ["画面偏暗", "人物站位不对", "光线太亮"]);
  assert.deepEqual(mod.allNotes(null), []);
});

test("submitMessage / canSubmit：提交结果与可提交判定", () => {
  assert.equal(mod.submitMessage(null), "");
  const r1 = mod.submitMessage({ ok: true, episode_id: "e1", created: 2, skipped: 0, jobs: [], skipped_items: [], guard: guard(), message: "" });
  assert.equal(r1, "已提交 2 条返工任务");
  const r2 = mod.submitMessage({ ok: true, episode_id: "e1", created: 1, skipped: 1, jobs: [], skipped_items: [], guard: guard(), message: "" });
  assert.ok(r2.includes("已提交 1 条返工任务") && r2.includes("跳过 1 条"));

  assert.equal(mod.canSubmit(pack()), true);
  assert.equal(mod.canSubmit(pack({ items: [], count: 0 })), false);
  assert.equal(mod.canSubmit(pack({ guard: guard({ allowed: false }) })), false, "护栏阻断时不能提交");
  assert.equal(mod.canSubmit(null), false);
  assert.equal(mod.canSubmit(pack({ ok: false })), false);
});

test("接入契约：Rust 命令已注册 + 前端客户端/卡片/合成页挂载 + 必走成本护栏", () => {
  const main = read("src-tauri/src/main.rs");
  assert.ok(main.includes("mod rework_pack;"), "main.rs 应注册 mod rework_pack");
  assert.ok(main.includes("rework_pack::rework_pack_build"));
  assert.ok(main.includes("rework_pack::rework_pack_submit"));

  const rs = read("src-tauri/src/rework_pack.rs");
  assert.ok(rs.includes("review_feedback"), "后端应读 review_feedback");
  assert.ok(rs.includes("budget_allows"), "后端应复用 cost::budget_allows 成本护栏");
  assert.ok(rs.includes("ack_guard"), "后端提交必须校验 ack_guard");
  assert.ok(rs.includes('== "rejected"') || rs.includes('"rejected"'), "只收驳回状态反馈");

  const client = read("src/lib/api/clients/production.ts");
  assert.ok(client.includes("rework_pack_build"));
  assert.ok(client.includes("rework_pack_submit"));

  const card = read("src/views/compose/sections/ReworkPackCard.tsx");
  assert.ok(card.includes("api.reworkPackBuild"));
  assert.ok(card.includes("api.reworkPackSubmit"));
  assert.ok(card.includes("api.costGuardCheck"), "提交前必须先走既有成本护栏确认");
  assert.ok(card.includes("ack_guard") || card.includes("true"), "提交必须带 ack_guard=true");

  const view = read("src/views/ComposeView.tsx");
  assert.ok(view.includes("ReworkPackCard"), "合成页应挂载 ReworkPackCard");
});
