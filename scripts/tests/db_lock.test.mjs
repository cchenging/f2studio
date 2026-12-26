// G-07 并发写保护（后端）契约单测：锁、只读打开、命令拦截、启动期跳过写动作
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");

test("工程锁用 Windows LockFileEx 排他 + 立即失败，不阻塞第二个实例", () => {
  const src = read("src-tauri/src/db_lock.rs");
  assert.ok(src.includes("LockFileEx"), "应使用系统文件锁");
  assert.ok(src.includes("LOCKFILE_FAIL_IMMEDIATELY"), "抢锁必须立即失败，不能卡住启动");
  assert.ok(src.includes("LOCKFILE_EXCLUSIVE_LOCK"), "必须排他锁");
  assert.ok(src.includes("ERROR_LOCK_VIOLATION"), "应识别锁冲突错误码");
  assert.ok(src.includes("acquire("), "应提供统一抢锁入口");
  assert.ok(src.includes("owner_path_of"), "持锁者信息须放在未被锁定的独立文件，避免读取被排他锁拒绝");
});

test("只读实例以 SQLITE_OPEN_READ_ONLY 打开，且不执行任何迁移", () => {
  const src = read("src-tauri/src/db.rs");
  assert.ok(src.includes("pub fn open_readonly"), "应提供只读打开内核");
  assert.ok(src.includes("OpenFlags::SQLITE_OPEN_READ_ONLY"), "必须在 SQLite 层强制只读");
  assert.ok(src.includes("pub fn is_readonly"), "应提供连接只读判定");
});

test("main.rs 启动时先抢锁，只读实例跳过写恢复与后台巡检", () => {
  const src = read("src-tauri/src/main.rs");
  const idxAcquire = src.indexOf("db_lock::acquire");
  const idxOpenRO = src.indexOf("db::open_readonly");
  const idxManage = src.indexOf("app.manage(lock)");
  assert.ok(idxAcquire > 0 && idxOpenRO > idxAcquire && idxManage > idxOpenRO, "抢锁→只读开库→托管锁的顺序不能颠倒");
  assert.ok(src.includes("if !readonly"), "启动期写恢复与后台巡检必须受只读判定保护");
  assert.ok(src.includes("db::is_readonly(&conn)"), "退出 checkpoint 需跳过只读连接");
  assert.ok(src.includes("lock.info_json()"), "app_info 应回传只读状态与提示");
});

test("关键写命令在后端显式拦截只读实例", () => {
  const main = read("src-tauri/src/main.rs");
  assert.ok(main.includes("return Err(lock.hint());"), "db_upsert/db_delete 必须给出中文只读提示");
  const storage = read("src-tauri/src/storage.rs");
  assert.ok(storage.includes("if lock.is_readonly()"), "切换存储根目录必须受只读保护");
});
