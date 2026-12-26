// G-28 自然语言单镜返工最小版单测：前端校验 + 后端命令与提示词链路契约。
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
fs.mkdirSync(path.join(root, "temp"), { recursive: true });
const esbuild = createRequire(import.meta.url)(path.join(root, "node_modules", "esbuild"));
const stub = path.join(root, "temp", "g28_api_stub.cjs");
const out = path.join(root, "temp", "g28_shotRework.cjs");
fs.writeFileSync(stub, "module.exports = { api: {}, toast: () => {} };");
// 只把纯函数 checkReworkInstruction 单独编译，避免打包整棵前端依赖树
await esbuild.build({
  entryPoints: [path.join(root, "src/lib/shotRework.ts")],
  bundle: true,
  format: "cjs",
  platform: "node",
  outfile: out,
  plugins: [
    {
      name: "g28-stub",
      setup(build) {
        build.onResolve({ filter: /^\.\/api$|^\.\.\/components\/ui$/ }, () => ({ path: stub }));
      },
    },
  ],
});
const sr = createRequire(import.meta.url)(out);
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

test("checkReworkInstruction 拦截空指令与超长指令", () => {
  assert.ok(sr.checkReworkInstruction("").includes("先写一句"));
  assert.ok(sr.checkReworkInstruction("   ").includes("先写一句"));
  assert.ok(sr.checkReworkInstruction("黄".repeat(201)).includes("200 字"));
  assert.equal(sr.checkReworkInstruction(" 把这镜改成黄昏 "), "");
});

test("后端命令只重建目标镜提示词并复用 prompt_build + 单镜出图", () => {
  const main = read("src-tauri/src/main.rs");
  const rs = read("src-tauri/src/shot_rework.rs");
  const lib = read("src/lib/shotRework.ts");
  const client = read("src/lib/api/clients/project.ts");
  const ui = read("src/components/storyboard/shotEdit/sections/PromptSection.tsx");
  assert.ok(main.includes("mod shot_rework;"));
  assert.ok(main.includes("shot_rework::shot_rework_prompt"));
  assert.ok(rs.includes('prompt_build::build_shot(conn, sid, "image", "write"'));
  assert.ok(rs.includes("MAX_INSTRUCTION"));
  assert.ok(rs.includes("黄昏"));
  assert.ok(client.includes("shot_rework_prompt"));
  assert.ok(lib.includes("imageGenerate(sid, undefined, undefined, undefined, true)"));
  assert.ok(ui.includes("一句话改这一镜"));
  assert.ok(!lib.includes("batch"));
});
