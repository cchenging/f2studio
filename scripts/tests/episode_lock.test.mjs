// 剧本定稿锁 / 造型定锚输入拼装 单测：node --test scripts/tests
// 注意：本仓库禁止 npx（PowerShell 执行策略挡 .ps1 shim），统一用 node 直接跑 esbuild 的 JS 入口。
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
const outFile = path.join(outDir, "episodeLock_test.cjs");
// --bundle：本模块真引了 ./hash 的值（contentHash），不打包的话 cjs 产物里的相对 require 会找不到文件。
execSync(`node node_modules/esbuild/bin/esbuild src/lib/episodeLock.ts --bundle --format=cjs --platform=node --outfile="${outFile}"`, {
  cwd: root,
  stdio: "pipe",
});
const require = createRequire(import.meta.url);
const {
  LOCKED_STATUS,
  SCRIPTED_STATUS,
  LOCKED_SKIP_DETAIL,
  isLocked,
  canLock,
  freezeScriptHash,
  lockPatch,
  unlockPatch,
  lockedEpisodes,
  buildCostumeCharacters,
  joinLockedScripts,
  lockedSkipDetail,
} = require(outFile);

/** 造一集：只带本模块关心的字段 */
function ep(index, script, status = "scripted", extra = {}) {
  return { id: `ep${index}`, index_no: index, title: `第${index}集`, script, status, ...extra };
}

test("isLocked：只有 status=locked 算定稿，scripted / outlined / 空状态都不算", () => {
  assert.equal(isLocked(ep(1, "正文", LOCKED_STATUS)), true);
  assert.equal(isLocked(ep(1, "正文", "  locked  ")), true, "前后空白要容忍");
  assert.equal(isLocked(ep(1, "正文", SCRIPTED_STATUS)), false);
  assert.equal(isLocked(ep(1, "正文", "outlined")), false);
  assert.equal(isLocked(ep(1, "正文", undefined)), false);
  assert.equal(isLocked(null), false);
  assert.equal(isLocked(undefined), false);
});

test("canLock：正文去空白后为空则不可定稿（只有换行/空格也不算）", () => {
  assert.equal(canLock(ep(1, "正文正文")), true);
  assert.equal(canLock(ep(1, "  \r\n\t  ")), false, "纯空白不可定稿");
  assert.equal(canLock(ep(1, "")), false);
  assert.equal(canLock(ep(1, undefined)), false);
  assert.equal(canLock(null), false);
});

test("freezeScriptHash：同一文本稳定、CRLF/LF 归一后同值、改一个字就变", () => {
  const a = freezeScriptHash("第一场：雨夜。\n他推门进来。");
  const b = freezeScriptHash("第一场：雨夜。\r\n他推门进来。");
  const c = freezeScriptHash("第一场：雨夜。\n他推门进来！");
  assert.equal(a, b, "换行差异不能造成假过期（与 hash.ts 口径一致）");
  assert.equal(a.length, 16, "16 位 hex，和 contentHash 同长度");
  assert.notEqual(a, c, "改一个字必须变");
  assert.equal(a, freezeScriptHash("第一场：雨夜。\n他推门进来。"), "同一文本必须稳定");
});

test("lockPatch：写 status=locked 并把 script_hash 冻结成当前正文指纹", () => {
  const e = ep(3, "第三集正文");
  const p = lockPatch(e);
  assert.equal(p.status, LOCKED_STATUS);
  assert.equal(p.script_hash, freezeScriptHash("第三集正文"));
  assert.equal(Object.keys(p).length, 2, "只动 status 与 script_hash，不夹带别的字段");
});

test("unlockPatch：回到 scripted 且不删 script_hash（patch 里不得出现该键）", () => {
  const e = ep(3, "第三集正文", LOCKED_STATUS, { script_hash: freezeScriptHash("第三集正文") });
  const p = unlockPatch(e);
  assert.equal(p.status, SCRIPTED_STATUS);
  assert.equal("script_hash" in p, false, "解锁保留冻结过的那版指纹，patch 不能把它抹掉");
  const merged = { ...e, ...p };
  assert.equal(merged.script_hash, freezeScriptHash("第三集正文"), "合并后 hash 仍在");
  assert.equal(isLocked(merged), false);
});

test("lockedEpisodes：只挑已定稿且有正文的集，并按集号升序", () => {
  const eps = [ep(3, "三", LOCKED_STATUS), ep(1, "一", LOCKED_STATUS), ep(2, "二", "scripted"), ep(4, "   ", LOCKED_STATUS)];
  const got = lockedEpisodes(eps);
  assert.deepEqual(
    got.map((e) => e.index_no),
    [1, 3],
    "空正文的 locked 集与未定稿集都要排除，顺序必须按集号",
  );
});

test("joinLockedScripts：按集号拼接、分隔符固定为 --- 第N集 ---，传参乱序也要稳", () => {
  const eps = [ep(2, "第二集正文内容", LOCKED_STATUS), ep(1, "第一集正文内容", LOCKED_STATUS), ep(3, "第三集未定稿", "scripted")];
  const text = joinLockedScripts(eps);
  assert.equal(
    text,
    "--- 第1集 ---\n\n第一集正文内容\n\n--- 第2集 ---\n\n第二集正文内容",
    "顺序按集号，未定稿集不出现，分隔符逐字一致",
  );
  assert.equal(text.includes("第三集"), false, "未定稿集绝对不能进提示词");
  assert.equal(joinLockedScripts([ep(1, "独集", LOCKED_STATUS)]), "--- 第1集 ---\n\n独集", "单集不产生多余分隔符");
  assert.equal(joinLockedScripts([]), "", "没有已定稿集时给空串");
  assert.equal(joinLockedScripts([ep(1, "  前后空白  ", LOCKED_STATUS)]), "--- 第1集 ---\n\n前后空白", "正文两端空白要 trim");
});

test("buildCostumeCharacters：每行姓名｜角色｜身份｜性格｜目标，空字段不堆叠分隔符", () => {
  const chars = [
    { name: "林昭", role: "主角", identity: "落魄律师", personality: "隐忍", goal: "翻案" },
    { name: "周姨", role: "配角", identity: "房东", personality: "", goal: "" },
    { name: "", role: "路人", identity: "", personality: "", goal: "" },
    { name: "阿岚" },
  ];
  const text = buildCostumeCharacters(chars);
  const lines = text.split("\n");
  assert.equal(lines[0], "林昭｜主角｜落魄律师｜隐忍｜翻案");
  assert.equal(lines[1], "周姨｜配角｜房东", "空字段直接省略，不留多余的分隔符");
  assert.equal(lines[2], "阿岚", "只有名字也保留一行（造型定锚至少要认出这个人）");
  assert.equal(text.includes("｜｜"), false, "不能出现连续分隔符");
  assert.equal(lines.length, 3, "没名字的角色跳过（下游按 name 回写，无名字无法匹配）");
});

test("lockedSkipDetail：跳过说明含契约文案「已定稿，跳过」并带集号", () => {
  assert.equal(LOCKED_SKIP_DETAIL, "已定稿，跳过");
  const d = lockedSkipDetail(ep(7, "正文", LOCKED_STATUS));
  assert.ok(d.startsWith(LOCKED_SKIP_DETAIL), `文案必须以契约句式开头，实际：${d}`);
  assert.ok(d.includes("第7集"), "要带集号，用户才知道是哪一集被跳过");
  assert.ok(d.includes("解锁"), "要告诉用户怎么办");
});
