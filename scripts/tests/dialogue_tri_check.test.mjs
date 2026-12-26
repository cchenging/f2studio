// NF-06 台词-字幕-配音三方对齐表单测：前端纯函数 + 命令/页面接入契约静态扫描。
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
const out = path.join(root, "temp", "nf06_dialogue_tri_check.cjs");
execSync(`node "${esbuild}" src/lib/dialogueTriCheck.ts --bundle --format=cjs --platform=node --outfile="${out}"`, {
  cwd: root,
  stdio: "pipe",
});
const mod = createRequire(import.meta.url)(out);
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

const diff = (code) => ({ code, label: mod.diffLabel(code) });
const row = (over = {}) => ({
  shot_id: "s1",
  line_no: 1,
  dialogue: "今晚的雨很大",
  subtitle: "今晚的雨很大",
  voice: "今晚的雨很大",
  mismatch: false,
  diffs: [],
  label: "",
  ...over,
});

test("diffLabel 与后端 DIFF_LABEL 同口径", () => {
  assert.equal(mod.diffLabel("dialogue_stale"), "台词改了，字幕 / 配音没跟上");
  assert.equal(mod.diffLabel("subtitle_stale"), "字幕改了，台词 / 配音没跟上");
  assert.equal(mod.diffLabel("voice_stale"), "配音改了，台词 / 字幕没跟上");
  assert.equal(mod.diffLabel("missing_subtitle"), "台词有，字幕还没出");
  assert.equal(mod.diffLabel("missing_voice"), "台词有，配音还没录");
  assert.equal(mod.diffLabel("未知码"), "未知码");
});

test("rowLabel：一致行不标红，不一致行列差异", () => {
  assert.equal(mod.rowLabel(row()), "三列一致");
  assert.equal(mod.rowLabel(row({ mismatch: true, diffs: [diff("voice_stale")] })), "⚠ 配音改了，台词 / 字幕没跟上");
  const two = mod.rowLabel(
    row({ mismatch: true, diffs: [diff("missing_subtitle"), diff("missing_voice")] }),
  );
  assert.ok(two.startsWith("⚠ "));
  assert.ok(two.includes("台词有，字幕还没出") && two.includes("台词有，配音还没录"));
  assert.equal(mod.rowLabel(null), "");
});

test("isColumnDirty 标记差异来源列", () => {
  const r = row({ mismatch: true, diffs: [diff("dialogue_stale")] });
  assert.equal(mod.isColumnDirty(r, "dialogue"), true);
  assert.equal(mod.isColumnDirty(r, "subtitle"), false);
  assert.equal(mod.isColumnDirty(r, "voice"), false);
  const r2 = row({ mismatch: true, diffs: [diff("missing_subtitle")] });
  assert.equal(mod.isColumnDirty(r2, "subtitle"), true);
  assert.equal(mod.isColumnDirty(r2, "dialogue"), false);
  const r3 = row({ mismatch: true, diffs: [diff("voice_stale")] });
  assert.equal(mod.isColumnDirty(r3, "voice"), true);
  // 一致行任何列都不标红
  assert.equal(mod.isColumnDirty(row(), "dialogue"), false);
});

test("cellText 缺失占位", () => {
  assert.equal(mod.cellText("", "dialogue"), "（无台词）");
  assert.equal(mod.cellText("  ", "subtitle"), "（无字幕）");
  assert.equal(mod.cellText(null, "voice"), "（无配音）");
  assert.equal(mod.cellText("有内容", "voice"), "有内容");
});

test("summaryLine / summaryCounts / mismatchRows", () => {
  assert.equal(mod.summaryLine(null), "");
  assert.equal(
    mod.summaryLine({ total: 0, synced: 0, mismatch: 0, by_code: [] }),
    "本集还没有台词/字幕/配音可比对",
  );
  assert.equal(
    mod.summaryLine({ total: 12, synced: 9, mismatch: 3, by_code: [] }),
    "共 12 句 · 一致 9 · 待同步 3",
  );
  const counts = mod.summaryCounts({
    total: 3,
    synced: 1,
    mismatch: 2,
    by_code: [
      { code: "dialogue_stale", label: "台词改了，字幕 / 配音没跟上", count: 1 },
      { code: "missing_voice", label: "台词有，配音还没录", count: 2 },
      { code: "missing_subtitle", label: "", count: 0 },
    ],
  });
  assert.deepEqual(counts, ["台词改了，字幕 / 配音没跟上 · 1", "台词有，配音还没录 · 2"]);
  assert.deepEqual(mod.mismatchRows([row(), row({ mismatch: true, diffs: [diff("voice_stale")] })]).length, 1);
  assert.deepEqual(mod.mismatchRows(null), []);
});

test("接入契约：Rust 命令已注册 + 前端客户端/卡片/合成页挂载就位", () => {
  const main = read("src-tauri/src/main.rs");
  assert.ok(main.includes("mod dialogue_tri_check;"), "main.rs 应注册 mod dialogue_tri_check");
  assert.ok(main.includes("dialogue_tri_check::dialogue_tri_check"));

  const client = read("src/lib/api/clients/production.ts");
  assert.ok(client.includes("dialogue_tri_check"));

  const card = read("src/views/compose/sections/DialogueTriCheckCard.tsx");
  assert.ok(card.includes("api.dialogueTriCheck"));
  assert.ok(card.includes("台词"));
  assert.ok(card.includes("字幕"));
  assert.ok(card.includes("配音"));

  const view = read("src/views/ComposeView.tsx");
  assert.ok(view.includes("DialogueTriCheckCard"), "合成页应挂载 DialogueTriCheckCard");
});
