/**
 * NF-12 新手三分钟样片单测：前端纯函数 + 种子数据/命令/入口接入契约静态扫描。
 * 跑法：node --test scripts/tests/starter_demo.test.mjs
 */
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
const out = path.join(root, "temp", "nf12_demo_starter.cjs");
execSync(`node "${esbuild}" src/lib/demoStarter.ts --bundle --format=cjs --platform=node --outfile="${out}"`, {
  cwd: root,
  stdio: "pipe",
});
const mod = createRequire(import.meta.url)(out);
const { DEMO_STEPS, seedSummary, demoInfoLine, nextStepWorkspace, seedToastText } = mod;
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

test("固定四步跟点：写剧本 → 定人物 → 拆镜头 → 出片", () => {
  assert.deepEqual(
    DEMO_STEPS.map((s) => s.label),
    ["写剧本", "定人物", "拆镜头", "出片"],
  );
  for (const s of DEMO_STEPS) {
    assert.ok(s.step && s.hint, "每一步都要有 key 与提示");
  }
  // 每一步都落到合法工作区
  for (const s of DEMO_STEPS) {
    assert.ok(["writing", "casting", "storyboard", "shoot", "compose"].includes(nextStepWorkspace(s.step)));
  }
  assert.equal(nextStepWorkspace("nope"), "writing", "未知步骤回落 writing");
  assert.equal(nextStepWorkspace(""), "writing");
});

test("seedSummary / demoInfoLine / seedToastText 文案", () => {
  const r = {
    ok: true,
    title: "三分钟样片：雨夜便利店",
    stats: { episodes: 1, shots: 3, characters: 2, locations: 1 },
    axis_saved: false,
  };
  assert.equal(seedSummary(r), "三分钟样片：雨夜便利店 · 1 集 3 镜 · 2 角色 · 1 场景");
  assert.equal(seedSummary(null), "");
  assert.ok(seedToastText(r).includes("1 集 3 镜"));
  assert.ok(!seedToastText(r).includes("字幕轴"));
  assert.ok(seedToastText({ ...r, axis_saved: true }).includes("字幕轴"));
  // 无 info 时的兜底说明（不返回空串）
  assert.ok(demoInfoLine(null).includes("1 集 3 镜"));
  assert.ok(demoInfoLine({ title: "样片", episodes: 1, shots: 3, characters: 2 }).includes("3 镜"));
});

test("后端种子数据是 1 集 3 镜，纯本地且不访问网络", () => {
  const rs = read("src-tauri/src/starter_demo.rs");
  assert.ok(rs.includes("f2studio.starter_demo"), "缺 FORMAT 口径");
  // 1 集 / 3 镜 / 2 角色 / 1 场景
  assert.ok(rs.includes("fn demo_shots"), "缺样例镜头构造");
  assert.equal((rs.match(/"index_no": \d/g) || []).length >= 3, true, "应内置 3 个镜头");
  // 不调外部模型 / 不访问网络 / 不新增依赖
  assert.ok(!rs.includes("reqwest"), "不应引入网络请求");
  assert.ok(!rs.includes("http://") && !rs.includes("https://"), "不应访问外网");
  assert.ok(rs.includes("unchecked_transaction"), "应事务化载入（避免半截项目）");
  // 不覆盖既有项目：标题重名加副本、id 每次新生成
  assert.ok(rs.includes("unique_title"), "应有重名避让");
  assert.ok(rs.includes("副本"), "重名应加「副本」后缀");
  assert.ok(rs.includes("gen_id"), "每次载入应生成全新 id");
  // 命令齐全
  for (const c of ["demo_project_seed", "demo_project_info"]) {
    assert.ok(rs.includes(`pub fn ${c}`), `Rust 缺命令 ${c}`);
  }
  const main = read("src-tauri/src/main.rs");
  assert.ok(main.includes("mod starter_demo;"), "main.rs 未注册模块");
  assert.ok(main.includes("starter_demo::demo_project_seed"), "main.rs 未注册 demo_project_seed");
  assert.ok(main.includes("starter_demo::demo_project_info"), "main.rs 未注册 demo_project_info");
});

test("前端客户端与首页入口接入契约齐全", () => {
  const client = read("src/lib/api/clients/demo.ts");
  assert.ok(client.includes("demo_project_seed") && client.includes("demo_project_info"), "客户端未接命令");
  const api = read("src/lib/api.ts");
  assert.ok(api.includes("demo"), "api.ts 未合并 demo 客户端");
  const card = read("src/views/home/DemoStarterCard.tsx");
  assert.ok(card.includes("demoProjectSeed"), "入口卡未调载入命令");
  assert.ok(card.includes("载入示例项目"), "缺「载入示例项目」入口");
  assert.ok(card.includes("reloadProjects") && card.includes("setProjectId"), "载入后应选中新项目");
  const view = read("src/views/ProjectsListView.tsx");
  assert.ok(view.includes("DemoStarterCard"), "项目页未挂样片入口（已从首页迁出）");
  const flow = read("src/components/FlowTabs.tsx");
  assert.ok(flow.includes("DEMO_STEPS"), "流程条未显示四步跟点");
  assert.ok(flow.includes("demoSeed"), "流程条缺 demoSeed 入参");
  const main = read("src/app/sections/WorkspaceMain.tsx");
  assert.ok(main.includes("onDemoSeeded"), "WorkspaceMain 未透传载入回调");
  const app = read("src/App.tsx");
  assert.ok(app.includes("demoSeed"), "App 未把 demoSeed 传给流程条");
});
