// NF-02 镜头一致性看板单测：前端纯函数 + 命令/面板接入契约静态扫描。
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
const out = path.join(root, "temp", "nf02_consistency_board.cjs");
execSync(`node "${esbuild}" src/lib/consistencyBoard.ts --bundle --format=cjs --platform=node --outfile="${out}"`, {
  cwd: root,
  stdio: "pipe",
});
const mod = createRequire(import.meta.url)(out);
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

const row = (over = {}) => ({
  shot_id: "s1",
  index_no: 1,
  duration_sec: 5,
  image_path: "C:/a.jpg",
  draft: false,
  state: "ok",
  differences: [],
  can_compose: true,
  ...over,
});

test("看板三态计数（一致 / 需复核 / 提示）", () => {
  const rows = [
    row({ shot_id: "s1", state: "ok" }),
    row({ shot_id: "s2", state: "drift" }),
    row({ shot_id: "s3", state: "info" }),
  ];
  assert.deepEqual(mod.boardCounts(rows), { total: 3, drift: 1, ok: 1, info: 1 });
  assert.equal(mod.boardSummary({ rows }), "共 3 镜 · 1 镜需复核 · 1 镜一致");
});

test("差异标签去重并 drift 优先", () => {
  const r = row({
    state: "drift",
    differences: [
      { code: "anchor_not_verbatim", label: "锚点未原样出现", severity: "info", evidence: "x", shot_id: "s1", index_no: 1 },
      { code: "no_image", label: "缺出图", severity: "drift", evidence: "y", shot_id: "s1", index_no: 1 },
    ],
  });
  const tags = mod.differenceTags(r);
  assert.equal(tags[0], "缺出图");
  assert.equal(tags[1], "锚点未原样出现");
  assert.equal(mod.isHighlighted(r), true);
  assert.equal(mod.isHighlighted(row({ state: "ok" })), false);
});

test("未知差异码回退后端 label，一键重出只看 shot_id", () => {
  const r = row({
    state: "drift",
    differences: [{ code: "custom_code", label: "自定义差异", severity: "drift", evidence: "z", shot_id: "s1", index_no: 1 }],
  });
  assert.deepEqual(mod.differenceTags(r), ["自定义差异"]);
  assert.equal(mod.canRegenerate(row({ shot_id: "s9" })), true);
  assert.equal(mod.canRegenerate(row({ shot_id: "" })), false);
});

test("sortDifferences 把 drift 排在 info 前", () => {
  const items = [
    { code: "a", label: "A", severity: "info", evidence: "", shot_id: "s", index_no: 1 },
    { code: "b", label: "B", severity: "drift", evidence: "", shot_id: "s", index_no: 1 },
  ];
  const s = mod.sortDifferences(items);
  assert.equal(s[0].code, "b");
  assert.equal(s[1].code, "a");
});

test("Rust 命令与合成页接入契约", () => {
  const backend = read("src-tauri/src/consistency_board.rs");
  assert.ok(backend.includes("consistency_board") && backend.includes("consistency_board_characters"));
  assert.ok(backend.includes("detect_drift") && backend.includes("build_board"));
  assert.ok(backend.includes("base_adopted_path") && backend.includes("ensure_thumb"));
  assert.ok(backend.includes("anchor_rewritten") && backend.includes("image_draft") && backend.includes("no_image"));
  const main = read("src-tauri/src/main.rs");
  assert.ok(main.includes("mod consistency_board;") && main.includes("consistency_board::consistency_board"));
  const client = read("src/lib/api/clients/production.ts");
  assert.ok(client.includes("consistencyBoard") && client.includes("consistency_board_characters"));
  const card = read("src/views/compose/sections/ConsistencyBoardCard.tsx");
  assert.ok(card.includes("镜头一致性看板") && card.includes("重出此镜") && card.includes("imageGenerate"));
  const view = read("src/views/ComposeView.tsx");
  assert.ok(view.includes("ConsistencyBoardCard"));
});
