// G-15 环境体检单测：
// 1) 四项事实 → 唯一中文结论与修复动作（ffmpeg 失败 / ffprobe 告警 / 磁盘阈值 / 数据库完整性）；
// 2) 阈值边界、占用（待确认）不误判损坏、浏览器预览 unsupported 不伪造结论；
// 3) 口径锁：同一事实结果稳定、每项异常有唯一结论与修复动作、无历史黑话；
// 4) 接入契约（静态扫描）：Rust 命令已注册且只读检查、前端启动自动体检 + 顶部提醒 + 设置卡 + mock 占位。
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
const esbuild = path.join(root, "node_modules", "esbuild", "bin", "esbuild");

function bundle(entry, name) {
  const out = path.join(outDir, "g15_" + name);
  execSync(`node "${esbuild}" ${entry} --bundle --format=cjs --platform=node --outfile="${out}"`, {
    cwd: root,
    stdio: "pipe",
  });
  return createRequire(import.meta.url)(out);
}

const env = bundle("src/lib/envcheck.ts", "envcheck.cjs");
const GB = 1024 * 1024 * 1024;

const okFacts = () => ({
  ffmpeg: { ok: true, version: "ffmpeg version 7.1-full_build-www.gyan.dev Copyright (c) 2000-2024", path: "ffmpeg", error: "" },
  ffprobe: { ok: true, version: "ffprobe version 7.1-full_build-www.gyan.dev Copyright (c) 2000-2024", path: "ffprobe", error: "" },
  disk: { ok: true, drive: "F:", free_bytes: 80 * GB, total_bytes: 500 * GB, error: "" },
  db: { ok: true, bytes: 943718, integrity: "ok", error: "", busy: false },
});

test("全部正常：四项固定顺序、无修复动作、摘要为「4 项全部正常」", () => {
  const r = env.buildEnvReport(okFacts());
  assert.deepEqual(r.items.map((i) => i.key), ["ffmpeg", "ffprobe", "disk", "db"]);
  assert.ok(r.items.every((i) => i.level === "ok" && i.fix === ""));
  assert.equal(r.level, "ok");
  assert.equal(r.ok, true);
  assert.equal(r.needsFix, 0);
  assert.equal(r.unknown, 0);
  assert.equal(r.short, "4 项全部正常");
  assert.equal(r.summary, "环境体检：4 项全部正常");
  assert.equal(env.firstEnvProblem(r), null);
  // 版本行截到版本号，不把版权尾巴带进界面
  assert.equal(r.items[0].detail, "ffmpeg version 7.1-full_build-www.gyan.dev");
  assert.equal(r.items[1].detail, "ffprobe version 7.1-full_build-www.gyan.dev");
  // 磁盘细节只写盘符与容量
  assert.ok(r.items[2].detail.includes("F: 盘可用 80.0 GB / 共 500.0 GB"), r.items[2].detail);
  assert.ok(r.items[3].detail.includes("完整性检查通过"), r.items[3].detail);
});

test("ffmpeg 不可用：判失败，给出唯一结论与修复动作", () => {
  const f = okFacts();
  f.ffmpeg = { ok: false, version: "", path: "ffmpeg", error: "无法启动：program not found" };
  const r = env.buildEnvReport(f);
  const it = r.items[0];
  assert.equal(it.level, "fail");
  assert.equal(it.verdict, "无法合成成片");
  assert.ok(it.detail.includes("program not found"), it.detail);
  assert.equal(it.fix, env.ENV_FIX.ffmpeg);
  assert.equal(r.level, "fail");
  assert.equal(r.ok, false);
  assert.equal(r.needsFix, 1);
  assert.equal(r.summary, "环境体检：1 项需处理 · 3 项通过");
  assert.equal(env.firstEnvProblem(r).key, "ffmpeg");
});

test("ffprobe 不可用：只告警不阻断合成，修复动作指向同目录补齐", () => {
  const f = okFacts();
  f.ffprobe = { ok: false, version: "", path: "ffprobe", error: "无法启动：not found" };
  const r = env.buildEnvReport(f);
  const it = r.items[1];
  assert.equal(it.level, "warn");
  assert.equal(it.verdict, "音频真实时长可能读不到");
  assert.ok(it.detail.includes("合成仍可进行"), it.detail);
  assert.equal(it.fix, env.ENV_FIX.ffprobe);
  assert.equal(r.level, "warn");
  assert.equal(r.ok, false);
  assert.equal(r.needsFix, 1);
});

test("磁盘阈值：<512MB 失败、[512MB,2GB) 告警、>=2GB 正常（边界含在内）", () => {
  const withFree = (free) => env.buildEnvReport({ ...okFacts(), disk: { ok: true, drive: "F:", free_bytes: free, total_bytes: 500 * GB, error: "" } }).items[2];
  const fail = withFree(env.DISK_FAIL_BYTES - 1);
  assert.equal(fail.level, "fail");
  assert.ok(fail.verdict.includes("磁盘空间不足"), fail.verdict);
  assert.equal(fail.fix, env.ENV_FIX.disk);
  const justOk = withFree(env.DISK_FAIL_BYTES);
  assert.equal(justOk.level, "warn");
  assert.ok(justOk.verdict.includes("偏紧"), justOk.verdict);
  assert.equal(justOk.fix, env.ENV_FIX.disk);
  const warn = withFree(env.DISK_WARN_BYTES - 1);
  assert.equal(warn.level, "warn");
  const ok = withFree(env.DISK_WARN_BYTES);
  assert.equal(ok.level, "ok");
  assert.equal(ok.fix, "");
  assert.ok(ok.detail.includes("F: 盘可用 2.0 GB / 共 500.0 GB"), ok.detail);
  // 三个阈值结论互相不同（不会同一句话说两种状态）
  assert.equal(new Set([fail.verdict, justOk.verdict, ok.verdict]).size, 3);
});

test("磁盘读取失败：标待确认，不误报空间不足、不给误导性修复动作", () => {
  const r = env.buildEnvReport({ ...okFacts(), disk: { ok: false, drive: "", free_bytes: 0, total_bytes: 0, error: "拒绝访问" } });
  const it = r.items[2];
  assert.equal(it.level, "unknown");
  assert.equal(it.verdict, "未能读取磁盘剩余空间");
  assert.ok(it.detail.includes("拒绝访问"), it.detail);
  assert.equal(it.fix, "");
  assert.equal(r.level, "unknown");
  assert.equal(r.unknown, 1);
  assert.equal(r.ok, false);
  assert.equal(r.summary, "环境体检：1 项待确认 · 3 项通过");
});

test("数据库完整性失败：判失败并保留 integrity_check 返回的损坏描述", () => {
  const f = okFacts();
  f.db = { ok: false, bytes: 2048, integrity: "*** in database main ***\nPage 2: btreeInitPage() returns error code 11", error: "", busy: false };
  const r = env.buildEnvReport(f);
  const it = r.items[3];
  assert.equal(it.level, "fail");
  assert.equal(it.verdict, "工程数据库校验未通过");
  assert.ok(it.detail.includes("btreeInitPage"), it.detail);
  assert.equal(it.fix, env.ENV_FIX.db);
  assert.equal(r.level, "fail");
  assert.equal(env.firstEnvProblem(r).key, "db");
});

test("数据库被占用：标待确认（可重试），不判成损坏", () => {
  const f = okFacts();
  f.db = { ok: false, bytes: 2048, integrity: "", error: "数据库正被其他连接占用，未能完成完整性检查", busy: true };
  const r = env.buildEnvReport(f);
  const it = r.items[3];
  assert.equal(it.level, "unknown");
  assert.equal(it.verdict, "数据库正被占用，暂未完成校验");
  assert.equal(it.fix, env.ENV_FIX.dbBusy);
  assert.ok(!it.verdict.includes("损坏"));
  assert.equal(r.level, "unknown");
  assert.equal(r.needsFix, 0);
  assert.equal(r.unknown, 1);
  assert.equal(r.ok, false);
});

test("浏览器预览（unsupported/空入参）：不产出四项结论、不报警", () => {
  for (const f of [null, undefined, { unsupported: true }]) {
    const r = env.buildEnvReport(f);
    assert.deepEqual(r.items, []);
    assert.equal(r.ok, true);
    assert.equal(r.level, "ok");
    assert.equal(r.summary, "浏览器预览模式不做环境体检");
  }
});

test("口径锁：所有异常项的结论与修复动作唯一、非空、不含历史黑话；结果可复现", () => {
  const BANNED = ["草稿图", "草案静帧", "草案图", "缺定妆", "提示词过期", "缺配音", "参考待绑定"];
  const factsList = [
    { ...okFacts(), ffmpeg: { ok: false, error: "x" } },
    { ...okFacts(), ffprobe: { ok: false, error: "x" } },
    { ...okFacts(), disk: { ok: true, drive: "F:", free_bytes: 100, total_bytes: 100 * GB, error: "" } },
    { ...okFacts(), disk: { ok: false, error: "x" } },
    { ...okFacts(), db: { ok: false, integrity: "corrupt", error: "", busy: false } },
    { ...okFacts(), db: { ok: false, error: "busy", busy: true } },
  ];
  const verdictByKey = new Map();
  for (const f of factsList) {
    const a = env.buildEnvReport(f);
    const b = env.buildEnvReport(f);
    assert.deepEqual(a, b, "同一份事实两次生成的结果必须一致");
    for (const it of a.items) {
      const text = `${it.verdict}${it.detail}${it.fix}`;
      for (const bad of BANNED) assert.ok(!text.includes(bad), `出现历史黑话「${bad}」：${text}`);
      if (it.level === "ok") {
        assert.equal(it.fix, "", `${it.key} 正常时不应给修复动作`);
      } else if (it.level === "fail" || it.level === "warn") {
        assert.ok(it.fix.length > 0, `${it.key}/${it.level} 缺修复动作`);
      }
      assert.ok(it.verdict.length >= 4, `${it.key} 结论过短`);
      const prev = verdictByKey.get(it.key) ?? new Set();
      prev.add(`${it.level}:${it.verdict}`);
      verdictByKey.set(it.key, prev);
    }
  }
  // 同一 key 同一 level 不应出现两套说法
  for (const [key, set] of verdictByKey) {
    const byLevel = new Map();
    for (const s of set) {
      const [lv, verdict] = s.split(":");
      if (byLevel.has(lv)) assert.equal(byLevel.get(lv), verdict, `${key}/${lv} 有多套结论`);
      byLevel.set(lv, verdict);
    }
  }
  // 级别词互不相同
  assert.deepEqual(
    ["ok", "warn", "fail", "unknown"].map((l) => env.envLevelWord(l)),
    ["正常", "告警", "失败", "待确认"],
  );
  // 格式化与版本截断
  assert.equal(env.fmtEnvBytes(512), "512 B");
  assert.equal(env.fmtEnvBytes(1024 * 1024 * 1.5), "1.5 MB");
  assert.equal(env.fmtEnvBytes(3 * GB), "3.0 GB");
  assert.equal(env.shortToolVersion("ffmpeg version 7.1 build Copyright"), "ffmpeg version 7.1");
  assert.equal(env.shortToolVersion(""), "");
});

test("接入契约：Rust 只读体检已注册、启动自动检查、顶部提醒与设置卡接线、mock 占位", () => {
  const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
  const rs = read("src-tauri/src/envcheck.rs");
  const main = read("src-tauri/src/main.rs");
  const media = read("src-tauri/src/media.rs");
  const base = read("src/lib/api/clients/base.ts");
  const shell = read("src/app/useAppShell.ts");
  const app = read("src/App.tsx");
  const about = read("src/views/settings/panels/AboutPanel.tsx");
  const inv = read("src/lib/mock/invoke.ts");
  const mockEnv = read("src/lib/mock/invokeHandlers/env.ts");

  assert.ok(rs.includes("PRAGMA integrity_check"), "后端必须用 PRAGMA integrity_check 校验数据库");
  assert.ok(rs.includes("SQLITE_OPEN_READ_ONLY"), "完整性检查必须只读打开，不改动数据库");
  assert.ok(rs.includes("GetDiskFreeSpaceExW"), "磁盘剩余空间要读真实卷容量");
  assert.ok(rs.includes("DatabaseBusy") && rs.includes("DatabaseLocked"), "数据库被占用应单独归类，不误判损坏");
  assert.ok(main.includes("mod envcheck;") && main.includes("envcheck::env_check"), "env_check 命令必须注册");
  assert.ok(media.includes("pub(crate) fn ffprobe_bin()"), "envcheck 复用现有 ffprobe 解析");
  assert.ok(base.includes('invoke<EnvCheckFacts>("env_check")'), "前端 API 客户端缺少 env_check");
  assert.ok(shell.includes("runEnvCheck()"), "启动时没有触发环境体检");
  assert.ok(app.includes("<EnvCheckBanner"), "顶部环境提醒没有挂载");
  assert.ok(about.includes("<EnvCheckCard"), "设置 → 关于未挂载环境体检卡");
  assert.ok(inv.includes("hitEnv<T>(cmd)") && mockEnv.includes('cmd !== "env_check"'), "mock 未接入 env_check");
  assert.ok(mockEnv.includes("unsupported: true"), "浏览器预览不得伪造体检结论");
});
