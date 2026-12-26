// NF-10 失败样本保留单测：前端纯函数 + 命令/页面接入契约静态扫描。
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
const out = path.join(root, "temp", "nf10_failed_sample.cjs");
execSync(`node "${esbuild}" src/lib/failedSample.ts --bundle --format=cjs --platform=node --outfile="${out}"`, {
  cwd: root,
  stdio: "pipe",
});
const mod = createRequire(import.meta.url)(out);
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

const sample = (over = {}) => ({
  job_id: "job-1",
  kind: "image",
  status: "failed",
  prompt: "a hero 主角 standing in the rain",
  error_code: "E_PROVIDER",
  error_message: "401 Unauthorized",
  error_detail: "{\"code\":401}",
  request_json: "{\"shot_id\":\"s1\",\"size\":\"1024x1024\"}",
  raw_body_path: "/tmp/raw.txt",
  started_at: "2026-12-26T10:00:00",
  finished_at: "2026-12-26T10:00:05",
  attempt: 2,
  ...over,
});

test("kindLabel / statusLabel 可读名", () => {
  assert.equal(mod.kindLabel("image"), "出图");
  assert.equal(mod.kindLabel("image_edit"), "局部改图");
  assert.equal(mod.kindLabel("unknown_kind"), "unknown_kind");
  assert.equal(mod.kindLabel(""), "任务");
  assert.equal(mod.statusLabel("failed"), "失败");
  assert.equal(mod.statusLabel("action_required"), "需人工处理");
  assert.equal(mod.statusLabel("cancelled"), "已取消");
});

test("sampleSummary 空/非空", () => {
  assert.equal(mod.sampleSummary(0, ""), "暂无归档样本");
  assert.equal(mod.sampleSummary(3, "2026-12-26T22:00:00"), "3 条样本 · 最近更新 2026-12-26T22:00:00");
  assert.equal(mod.sampleSummary(2, ""), "2 条样本");
});

test("archiveMessage 回执文案", () => {
  assert.equal(mod.archiveMessage(null), "");
  assert.equal(mod.archiveMessage({ ok: false, archived: 0, total: 0 }), "归档失败");
  assert.equal(mod.archiveMessage({ ok: true, archived: 0, total: 0, message: "当前没有失败任务可归档" }), "当前没有失败任务可归档");
  assert.equal(mod.archiveMessage({ ok: true, archived: 3, total: 5 }), "已归档 3 条失败样本（清单共 5 条）");
});

test("canRetrySample 只对失败态且有请求快照的样本放行", () => {
  assert.equal(mod.canRetrySample(sample()), true);
  assert.equal(mod.canRetrySample(sample({ status: "action_required" })), true);
  assert.equal(mod.canRetrySample(sample({ status: "cancelled" })), true);
  assert.equal(mod.canRetrySample(sample({ status: "done" })), false);
  assert.equal(mod.canRetrySample(sample({ job_id: "" })), false);
  assert.equal(mod.canRetrySample(sample({ request_json: "" })), false);
  assert.equal(mod.canRetrySample(sample({ request_json: "{}" })), false);
  assert.equal(mod.canRetrySample(sample({ request_json: "null" })), false);
  assert.equal(mod.canRetrySample(null), false);
});

test("sampleHeadline / promptPreview / sampleError", () => {
  assert.equal(mod.sampleHeadline(sample()), "出图 · 失败 · 第 2 次 · 2026-12-26 10:00:05");
  assert.equal(mod.promptPreview(sample({ prompt: "x".repeat(200) }), 20), "xxxxxxxxxxxxxxxxxxxx…");
  assert.equal(mod.promptPreview(sample({ prompt: "   " })), "（无提示词）");
  assert.equal(mod.sampleError(sample()), "E_PROVIDER：401 Unauthorized");
  assert.equal(mod.sampleError(sample({ error_message: "" })), "E_PROVIDER");
  assert.equal(mod.sampleError(sample({ error_code: "", error_message: "" })), "（无错误信息）");
});

test("containsSecretShape 能识别残留明文密钥形态（正常应为 false）", () => {
  assert.equal(mod.containsSecretShape("{\"shot_id\":\"s1\"}"), false);
  assert.equal(mod.containsSecretShape("Authorization: Bearer ***"), false);
  assert.equal(mod.containsSecretShape("api_key=sk-live-1234567890abcdef"), true);
  assert.equal(mod.containsSecretShape("Bearer tok-abcdef1234567890"), true);
});

test("接入契约：Rust 命令已注册 + 前端客户端/卡片/页面挂载就位", () => {
  const main = read("src-tauri/src/main.rs");
  assert.ok(main.includes("mod failed_sample;"), "main.rs 应注册 mod failed_sample");
  assert.ok(main.includes("failed_sample::failed_sample_archive"));
  assert.ok(main.includes("failed_sample::failed_sample_list"));
  assert.ok(main.includes("failed_sample::failed_sample_delete"));

  const client = read("src/lib/api/clients/project.ts");
  assert.ok(client.includes("failed_sample_archive"));
  assert.ok(client.includes("failed_sample_list"));
  assert.ok(client.includes("failed_sample_delete"));

  const card = read("src/views/settings/panels/FailedSampleCard.tsx");
  assert.ok(card.includes("api.taskRetry("), "一键重试应复用已有 task_retry");
  assert.ok(card.includes("api.failedSampleArchive"));
  assert.ok(card.includes("api.failedSampleList"));
  assert.ok(card.includes("api.failedSampleDelete"));

  const panel = read("src/views/settings/panels/StoragePanel.tsx");
  assert.ok(panel.includes("FailedSampleCard"), "StoragePanel 应挂载 FailedSampleCard");
});
