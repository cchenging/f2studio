// G-06 崩溃 / 重启后状态一致增量测试：启动恢复 + 事件桥清理接线
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");

test("setup 阶段从 crew_run 重建运行态，且中断中的 run 落终态", () => {
  const main = read("src-tauri/src/main.rs");
  assert.ok(main.includes("crew::recover_from_db("), "启动时必须重建内存 RunState");
  const crew = read("src-tauri/src/crew.rs");
  assert.ok(crew.includes('v.status == "running" || v.status == "paused"'));
  assert.ok(crew.includes('"应用重启：上次运行已中断'));
  assert.ok(crew.includes("run.queue.clear()"));
  assert.ok(crew.includes("run.awaiting_action = None"));
});

test("任务中断恢复保持原语义：running 任务标 action_required 可重试", () => {
  const task = read("src-tauri/src/task.rs");
  assert.ok(task.includes("pub fn recover_stale"));
  assert.ok(task.includes("应用退出时任务未完成，可重试"));
  assert.ok(read("src-tauri/src/main.rs").includes("task::recover_stale"));
});

test("crew_recover 命令已注册并在前端 API 暴露", () => {
  assert.ok(read("src-tauri/src/main.rs").includes("crew::crew_recover"));
  assert.ok(read("src/lib/api/clients/crew.ts").includes('"crew_recover"'));
});

test("detachJobEventBridge 在应用外壳退出时被调用", () => {
  const shell = read("src/app/useAppShell.ts");
  assert.ok(shell.includes("detachJobEventBridge"));
  assert.ok(shell.includes('"pagehide"'));
  // 不能只在 cleanup 里调，还要在 pagehide 里调（页面直接关闭时 React cleanup 不一定跑）
  assert.ok((shell.match(/detachJobEventBridge\(\)/g) ?? []).length >= 2);
});
