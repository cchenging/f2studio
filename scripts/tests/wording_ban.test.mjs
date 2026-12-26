// 文案禁用词扫描（B2-03 / D-04 / G-14 的回归锁）。
//
// 规矩：用户可见文案里的素材状态只能取 lib/health/tokens.ts 的 6 个词；
// Rust 侧 src-tauri/src/health.rs 的 BANNED 7 词是同一份黑名单。
// 本测试直接扫源码，防止有人在新加的界面里又把「缺定妆 / 提示词过期 / 缺配音」写回来 ——
// 这类回退在运行时看不出来，只能靠静态扫描拦住。
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const srcDir = path.join(root, "src");

const BANNED = ["草稿图", "草案静帧", "草案图", "缺定妆", "提示词过期", "缺配音", "参考待绑定"];

// 注释行不扫：词表文件与各处说明要引用黑名单本身。
const isComment = (s) => {
  const t = s.trim();
  return t.startsWith("//") || t.startsWith("*") || t.startsWith("/*");
};

// draft_reason 是库里的字段值（数据枚举，不是界面文案），且当前只存不渲染；
// 真要显示时必须经 tokens 映射，映射点由 health_report.test.mjs 覆盖。
const isInternalEnum = (s) => s.includes("draft_reason");

function walk(dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    const st = fs.statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(p);
  }
  return out;
}

test("src 里没有用户可见的禁用词残留", () => {
  const hits = [];
  for (const file of walk(srcDir)) {
    const rel = path.relative(srcDir, file);
    const lines = fs.readFileSync(file, "utf8").split("\n");
    lines.forEach((line, i) => {
      if (isComment(line) || isInternalEnum(line)) return;
      for (const bad of BANNED) {
        if (line.includes(bad)) hits.push(`${rel}:${i + 1} 出现「${bad}」 → ${line.trim().slice(0, 100)}`);
      }
    });
  }
  assert.deepEqual(hits, [], `禁用词残留 ${hits.length} 处：\n${hits.join("\n")}`);
});

test("草案口径的下一步与动作词表一致（改动作表必须同步改文案）", () => {
  const actions = fs.readFileSync(path.join(srcDir, "lib", "actions.ts"), "utf8");
  const tokens = fs.readFileSync(path.join(srcDir, "lib", "health", "tokens.ts"), "utf8");
  const regen = /genImage:\s*\{[\s\S]*?regen:\s*"([^"]+)"/.exec(actions)?.[1];
  const tail = /DRAFT_FIX_TAIL\s*=\s*"([^"]+)"/.exec(tokens)?.[1];
  assert.ok(regen, "没有从 actions.ts 取到 genImage.regen");
  assert.ok(tail, "没有从 tokens.ts 取到 DRAFT_FIX_TAIL");
  assert.ok(tail.includes(regen), `DRAFT_FIX_TAIL 应含动作词「${regen}」，实际是「${tail}」`);
});

test("草案口径的解释句不含状态词黑话", () => {
  const tokens = fs.readFileSync(path.join(srcDir, "lib", "health", "tokens.ts"), "utf8");
  const notice = /DRAFT_NOTICE\s*=\s*"([^"]+)"/.exec(tokens)?.[1];
  assert.ok(notice, "没有从 tokens.ts 取到 DRAFT_NOTICE");
  for (const bad of BANNED) assert.ok(!notice.includes(bad), `DRAFT_NOTICE 里出现了「${bad}」`);
  assert.ok(notice.includes("图为草案"), "DRAFT_NOTICE 必须用词表里的「图为草案」");
});
