// G-10 自动重试与退避增量测试：接线 + 口径校验
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");

test("后台巡检在 setup 启动，且只针对瞬时错误自动重排", () => {
  const main = read("src-tauri/src/main.rs");
  assert.ok(main.includes("task::spawn_retry_sweeper("));
  assert.ok(main.includes("task::task_retry_due"));
  const task = read("src-tauri/src/task.rs");
  assert.ok(task.includes('matches!(code, "network" | "timeout" | "rate_limited" | "upstream_5xx")'));
  assert.ok(task.includes("pub const MAX_AUTO_ATTEMPTS: i64 = 3"));
  assert.ok(task.includes('"next_retry_at": if decision.auto'));
  assert.ok(task.includes("pub fn claim_due_retry"), "自动重试必须有原子占坑，防止重复扣费");
});

test("自动重放与手动重试共用同一条 request_json 重放路径", () => {
  const task = read("src-tauri/src/task.rs");
  assert.ok(task.includes("async fn replay_job("));
  assert.equal((task.match(/replay_job\(/g) ?? []).length >= 3, true);
});

test("前端 API 与任务详情展示下次自动重试时间", () => {
  assert.ok(read("src/lib/api/clients/crew.ts").includes('"task_retry_due"'));
  assert.ok(read("src/views/jobs/shared/types.ts").includes("next_retry_at?: string | null"));
  const detail = read("src/views/jobs/sections/table/JobRowDetail.tsx");
  assert.ok(detail.includes("自动重试："));
  assert.ok(detail.includes("row.next_retry_at"));
});
