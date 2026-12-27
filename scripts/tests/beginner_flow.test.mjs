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
const out = path.join(root, "temp", "beginner_flow.cjs");
execSync(`node "${esbuild}" src/lib/flow/tabStates.ts --bundle --format=cjs --platform=node --outfile="${out}"`, {
  cwd: root,
  stdio: "pipe",
});
const { flowTabStates } = createRequire(import.meta.url)(out);
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

const facts = (patch = {}) => ({
  hasEpisode: true,
  hasScript: true,
  shotTotal: 20,
  castReady: 20,
  unboundShots: 0,
  assetsTotal: 5,
  assetsReady: 5,
  imageOk: 20,
  videoOk: 20,
  audioOk: 20,
  canCompose: 20,
  hasCompose: false,
  staleKeys: [],
  ...patch,
});

test("角色与场景的完成只看资产自身，不被镜头绑定卡住", () => {
  const s = flowTabStates(facts({ castReady: 0, unboundShots: 6, imageOk: 20, videoOk: 0, audioOk: 0 }));
  assert.equal(s.assets, "done", "角色/场景资产全部就绪即打勾，哪怕还有镜头没绑角色");
  assert.equal(s.storyboard, "doing", "成片素材未齐，分镜制作仍进行中");
});

test("身份未就绪时：角色与场景不完成，下游分镜制作也不能打勾", () => {
  const s = flowTabStates(
    facts({ castReady: 0, unboundShots: 6, assetsReady: 2, assetsTotal: 5, imageOk: 20, videoOk: 0, audioOk: 0 }),
  );
  assert.equal(s.assets, "doing");
  assert.equal(s.storyboard, "doing");
  assert.notEqual(s.final, "done");
});

test("下游分镜全齐但角色场景未齐：分镜制作不能打勾（上游没做完）", () => {
  const s = flowTabStates(facts({ assetsReady: 2, assetsTotal: 5, imageOk: 20, videoOk: 20, audioOk: 20 }));
  assert.equal(s.assets, "doing");
  assert.equal(s.storyboard, "doing");
});

test("五步全部真实完成后才显示已完成；成片素材改过则回到进行中", () => {
  const done = flowTabStates(facts({ hasCompose: true }));
  assert.deepEqual(done, { config: "done", script: "done", assets: "done", storyboard: "done", final: "done" });
  const stale = flowTabStates(facts({ hasCompose: true, staleKeys: ["compose"] }));
  assert.equal(stale.final, "doing");
});

test("新人版面契约：主任务先出现，专业检查折叠，设定矛盾有明确说明", () => {
  const compose = read("src/views/compose/sections/ComposeSidePanel.tsx");
  assert.ok(compose.indexOf("开始生成") < compose.indexOf("高级设置（"), "合成主按钮必须先于高级设置");
  assert.ok(compose.includes("不需要先调参数"));

  const view = read("src/views/ComposeView.tsx");
  assert.ok(view.includes("逐镜修改（可选）"));
  assert.ok(view.includes("检查与数据（可选）"));
  assert.ok(view.includes("点击上方缩略图会自动打开并定位到对应镜头"));

  const plan = read("src/views/writing/prep/sections/PrepPlanCard.tsx");
  assert.ok(plan.includes("当前没有待写入的新规划，已建好的"));
  assert.ok(plan.includes("重新生成规划只会改下方草稿"));

  const basic = read("src/views/writing/prep/sections/PrepBasicInfo.tsx");
  assert.ok(basic.includes("高级设置：模型策略与创作模式"));

  const banner = read("src/components/FlowBanner.tsx");
  assert.ok(banner.includes("focus?: FlowTabKey"));
  assert.ok(banner.includes("targetLabelOf") && banner.includes('return "出图与配音"'));

  const rail = read("src/components/EpisodeRail.tsx");
  assert.ok(!rail.includes('label: "待确认"') && rail.includes("正文已写") && rail.includes("已定稿"));
});

test("字幕轴与时间轴命令统一声明 snake_case 参数协议", () => {
  const subtitle = read("src-tauri/src/subtitle_axis.rs");
  const timeline = read("src-tauri/src/timeline.rs");
  const marker = '#[tauri::command(rename_all = "snake_case")]';
  assert.ok(subtitle.split(marker).length - 1 >= 5, "字幕轴 5 个命令都要声明 snake_case");
  assert.ok(timeline.split(marker).length - 1 >= 3, "时间轴 3 个命令都要声明 snake_case");
});
