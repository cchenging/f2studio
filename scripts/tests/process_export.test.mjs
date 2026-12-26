// G-05 过程产物导出增量测试：命令注册 + mock 计数口径 + 前端接线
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
const outFile = path.join(outDir, "processExport_test.cjs");
execSync(
  `node node_modules/esbuild/bin/esbuild src/lib/mock/invokeHandlers/exportdoc.ts --bundle --format=cjs --platform=node --outfile="${outFile}"`,
  { cwd: root, stdio: "pipe" },
);

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: () => null,
  get length() {
    return store.size;
  },
};
const require = createRequire(import.meta.url);
const { hitExportDoc } = require(outFile);
const KEY = "f2studio.mockdb.v1";
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");

test("Rust 注册 export_process_docs 且三类产物都落 exports/", () => {
  const main = read("src-tauri/src/main.rs");
  assert.ok(main.includes("exportdoc::export_process_docs"));
  const src = read("src-tauri/src/exportdoc.rs");
  assert.ok(src.includes('storage::current_root().join("exports")'));
  assert.ok(src.includes('"md"') && src.includes('"csv"'), "剧本 md + 分镜/资产 csv");
  assert.ok(src.includes('"\\u{FEFF}{body}"'), "CSV 带 BOM");
});

test("前端 API 与审片页交付文档卡已接线", () => {
  assert.ok(read("src/lib/api/clients/render.ts").includes('"export_process_docs"'));
  const side = read("src/views/compose/sections/ComposeSidePanel.tsx");
  assert.ok(side.includes("<ProcessExportCard />"));
  const card = read("src/views/compose/sections/ProcessExportCard.tsx");
  assert.ok(card.includes("api.exportProcessDocs"));
  assert.ok(read("src/lib/mock/invoke.ts").includes("hitExportDoc"));
});

test("mock 未命中命令返回 null，不吞掉其它 handler", async () => {
  assert.equal(hitExportDoc("db_list"), null);
});

test("mock 导出统计：按项目与剧集过滤，软删不计", async () => {
  store.set(
    KEY,
    JSON.stringify({
      project: [{ id: "p1", title: "测试" }],
      episode: [
        { id: "e1", project_id: "p1" },
        { id: "e2", project_id: "p1" },
        { id: "e3", project_id: "p1", deleted_at: "2026-01-01" },
      ],
      shot: [
        { id: "s1", episode_id: "e1" },
        { id: "s2", episode_id: "e2" },
        { id: "s3", episode_id: "e1", deleted_at: "2026-01-01" },
      ],
      character: [{ id: "c1", project_id: "p1" }],
      location: [{ id: "l1", project_id: "p1" }],
      prop: [{ id: "pr1", project_id: "p1" }, { id: "pr2", project_id: "p1", deleted_at: "2026-01-01" }],
    }),
  );
  const all = await hitExportDoc("export_process_docs", { project_id: "p1" });
  assert.equal(all.episodes, 2);
  assert.equal(all.shots, 2);
  assert.equal(all.assets_count, 3);
  const one = await hitExportDoc("export_process_docs", { project_id: "p1", episode_id: "e1" });
  assert.equal(one.episodes, 1);
  assert.equal(one.shots, 1);
});
