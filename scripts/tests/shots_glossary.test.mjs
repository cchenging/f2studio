// 拆镜提示词 × 项目词典：验证模型拆镜 / 本地规则拆镜两条路径都吃词典，
// 语义与后端 prompt_build.rs::apply_glossary 对齐（字面替换 + 禁用词清理）。
// 禁止 npx（PowerShell 执行策略挡 .ps1 shim），用 node 直接跑 esbuild 的 JS 入口。
// shots.ts 只 import type 了 api.ts（esbuild 会擦除类型导入），不会踩 api.ts 的 import.meta.glob。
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
const outFile = path.join(outDir, "shots_glossary_test.cjs");
execSync(`node node_modules/esbuild/bin/esbuild src/lib/shots.ts --bundle --format=cjs --platform=node --outfile="${outFile}"`, {
  cwd: root,
  stdio: "pipe",
});
const require = createRequire(import.meta.url);
const { llmShotsToRows, splitScriptToShots } = require(outFile);

const GLOSSARY = JSON.stringify({
  style_terms: ["厚涂"],
  appearance_terms: [],
  rewrite_rules: [
    { intent: "性感", render: "修身剪裁，腰线流畅" },
    { intent: "A+B", render: "光影交错" }, // intent 含正则元字符 +，必须按字面替换
  ],
  banned_terms: ["暴力", "血腥"],
});

const STYLE = "厚涂画风";

test("llmShotsToRows：prompt 被 rewrite_rules 替换", () => {
  const rows = llmShotsToRows(
    [{ description: "一个性感的女人站在街角", image_prompt: "" }],
    STYLE,
    GLOSSARY,
  );
  assert.equal(rows.length, 1);
  assert.ok(rows[0].prompt.includes("修身剪裁，腰线流畅"));
  assert.ok(!rows[0].prompt.includes("性感"));
});

test("llmShotsToRows：video_prompt 也被 rewrite_rules 替换", () => {
  const rows = llmShotsToRows(
    [{ description: "画面", video_prompt: "镜头推进，性感的背影" }],
    STYLE,
    GLOSSARY,
  );
  assert.equal(rows.length, 1);
  assert.ok(rows[0].video_prompt.includes("修身剪裁，腰线流畅"));
  assert.ok(!rows[0].video_prompt.includes("性感"));
});

test("llmShotsToRows：banned_terms 从 prompt / video_prompt 清除并清理多余逗号", () => {
  const rows = llmShotsToRows(
    [
      {
        description: "画面有暴力，血腥，还有黑暗",
        video_prompt: "暴力镜头，血腥画面",
      },
    ],
    STYLE,
    GLOSSARY,
  );
  assert.equal(rows.length, 1);
  assert.ok(!rows[0].prompt.includes("暴力"));
  assert.ok(!rows[0].prompt.includes("血腥"));
  assert.ok(!rows[0].prompt.includes("，，"), "折叠连续逗号，不留重复分隔符");
  assert.ok(rows[0].prompt.includes("还有黑暗"), "清理后其余正文完整保留");
  assert.ok(!rows[0].video_prompt.includes("暴力"));
  assert.ok(!rows[0].video_prompt.includes("血腥"));
});

test("llmShotsToRows：坏 JSON 原文保留，不抛错", () => {
  const drafts = [{ description: "一个性感的女人", video_prompt: "暴力镜头" }];
  const bad = llmShotsToRows(drafts, STYLE, "{ not json");
  const clean = llmShotsToRows(drafts, STYLE, "");
  assert.deepEqual(bad, clean);
  assert.ok(bad[0].prompt.includes("性感"));
  assert.ok(bad[0].video_prompt.includes("暴力"));
});

test("llmShotsToRows：intent 含正则元字符时按字面替换", () => {
  const rows = llmShotsToRows(
    [{ description: "A+B 的构图", image_prompt: "" }],
    STYLE,
    GLOSSARY,
  );
  assert.equal(rows.length, 1);
  assert.ok(rows[0].prompt.includes("光影交错"));
  assert.ok(!rows[0].prompt.includes("A+B"));
});

test("llmShotsToRows：空 glossary 不改变输出", () => {
  const drafts = [{ description: "一个性感的女人", video_prompt: "镜头缓慢推进" }];
  for (const raw of [undefined, null, "", "   ", "{}"]) {
    assert.deepEqual(llmShotsToRows(drafts, STYLE, raw), llmShotsToRows(drafts, STYLE));
  }
});

test("style 在前，词典作用在后：替换命中画风前缀与正文拼接后的整串", () => {
  // 画风前缀单独时不会被改写；拼接后词典对整串生效，说明作用在 withStyle 之后。
  const withStyleOnly = llmShotsToRows([{ description: "一个性感的女人" }], "清纯画风");
  assert.ok(withStyleOnly[0].prompt.includes("性感"), "无词典时性感保留");

  const withGlossary = llmShotsToRows([{ description: "一个性感的女人" }], "清纯画风", GLOSSARY);
  assert.ok(withGlossary[0].prompt.startsWith("清纯画风，"), "style 前缀在最前");
  assert.ok(withGlossary[0].prompt.includes("修身剪裁，腰线流畅"));
  assert.ok(!withGlossary[0].prompt.includes("性感"));
});

test("splitScriptToShots：本地规则兜底路径同样吃词典", () => {
  const script = "场景一\n一个性感的女人走进房间\n镜头里有暴力与血腥";
  const known = new Set();
  const without = splitScriptToShots(script, STYLE, known);
  const withG = splitScriptToShots(script, STYLE, known, GLOSSARY);
  assert.ok(without.length > 0);
  assert.deepEqual(without, splitScriptToShots(script, STYLE, known)); // 旧调用兼容
  const joined = withG.map((r) => r.prompt).join("\n");
  assert.ok(joined.includes("修身剪裁，腰线流畅"));
  assert.ok(!joined.includes("性感"));
  assert.ok(!joined.includes("暴力"));
  assert.ok(!joined.includes("血腥"));
});
