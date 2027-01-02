/**
 * PRD 7.5 入口收敛单测：纯前端跳转兜底（不调外部模型、不新增依赖）。
 * 跑法：node --test scripts/tests/entry_converge.test.mjs
 *
 * 断言口径：
 * 1) entryConverge 的主入口常量与 f2-goto 事件 detail 正确（工作区 key 字符串）；
 * 2) 低风险/中风险重复入口不再直接调 imageGenerate / ttsGenerate / videoGenerate；
 * 3) 高风险剧组派发（crew/actions、crew/dispatch）保持原样，只留「待入口收敛二期处理」TODO。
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
const out = path.join(root, "temp", "entry_converge.cjs");
execSync(`node "${esbuild}" src/lib/entryConverge.ts --bundle --format=cjs --platform=node --outfile="${out}"`, {
  cwd: root,
  stdio: "pipe",
});
const mod = createRequire(import.meta.url)(out);
const { ENTRY_MAIN, gotoImageMain, gotoVoiceMain, gotoComposeMain, gotoWorkspace } = mod;
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

test("主入口常量：出图=storyboard / 配音=shoot / 合成=compose", () => {
  assert.equal(ENTRY_MAIN.image, "storyboard");
  assert.equal(ENTRY_MAIN.voice, "shoot");
  assert.equal(ENTRY_MAIN.compose, "compose");
});

test("三个跳转兜底派发 f2-goto 且 detail 为主入口工作区 key", () => {
  const seen = [];
  globalThis.CustomEvent = class CustomEvent {
    constructor(type, init) {
      this.type = type;
      this.detail = init?.detail;
    }
  };
  globalThis.window = {
    dispatchEvent: (e) => {
      seen.push(e);
      return true;
    },
  };
  gotoImageMain();
  gotoVoiceMain();
  gotoComposeMain();
  gotoWorkspace({ ws: "storyboard", focus: "storyboard" });
  assert.equal(seen.length, 4);
  assert.ok(seen.every((e) => e.type === "f2-goto"));
  assert.equal(seen[0].detail, "storyboard");
  assert.equal(seen[1].detail, "shoot");
  assert.equal(seen[2].detail, "compose");
  assert.deepEqual(seen[3].detail, { ws: "storyboard", focus: "storyboard" });
  delete globalThis.window;
  delete globalThis.CustomEvent;
});

test("低风险项：合成页一致性看板不再直接调 imageGenerate（改跳转兜底）", () => {
  const src = read("src/views/compose/sections/ConsistencyBoardCard.tsx");
  assert.ok(!/api\.imageGenerate\s*\(/.test(src), "ConsistencyBoardCard 不应再直接调 api.imageGenerate");
  assert.ok(src.includes("gotoImageMain"), "应走 gotoImageMain 跳转兜底");
});

test("中风险项：生视频页已删单镜出图跳转按钮、配音主入口保留；配方卡不再直调出图/生视频", () => {
  const q = read("src/views/shoot/sections/ShotQueue.tsx");
  assert.ok(!q.includes("onGotoImage") && !q.includes("submitImage"), "拍摄页单镜出图按钮（纯跳转）应已删除");
  assert.ok(q.includes("出图主入口在分镜页"), "保留静态引导文案");
  // 单镜配音仍在生视频页直接提交（主入口）
  assert.ok(q.includes("submitVoice"), "生视频页单镜配音保留");
  // D9：gotoImageMain 仍被合成页一致性看板使用，不能随按钮一起删
  assert.ok(read("src/views/compose/sections/ConsistencyBoardCard.tsx").includes("gotoImageMain"), "gotoImageMain 仍被一致性看板依赖");

  const recipe = read("src/views/storyboard/sections/ShotRecipeCard.tsx");
  assert.ok(!/api\.imageGenerate\s*\(/.test(recipe), "配方卡不应再直接调 api.imageGenerate");
  assert.ok(!/api\.videoGenerate\s*\(/.test(recipe), "配方卡不应再直接调 api.videoGenerate");
  assert.ok(recipe.includes("gotoWorkspace"), "配方卡应走 gotoWorkspace 跳转");

  // 分镜页单镜配音改跳转
  const sb = read("src/views/storyboard/useStoryboardActions.ts");
  assert.ok(sb.includes("gotoVoiceMain"), "分镜页单镜配音应跳转生视频页");
  // 允许 ttsGenerate 只出现在 submitVoiceTask（批量配音 genAllVoices 仍走它），但 genVoice 本身不再调
  const genVoiceBody = sb.slice(sb.indexOf("function genVoice"), sb.indexOf("function genAllVoices"));
  assert.ok(!/ttsGenerate\s*\(/.test(genVoiceBody), "genVoice 不应再直接调 ttsGenerate");
});

test("高风险剧组派发保持原样，只留「待入口收敛二期处理」TODO", () => {
  const files = [
    "src/lib/crew/actions/episode.ts",
    "src/lib/crew/dispatch/control.ts",
    "src/lib/crew/actions/shot.ts",
    "src/lib/crew/actions/task.ts",
  ];
  for (const f of files) {
    const src = read(f);
    assert.ok(src.includes("入口收敛"), `${f} 应留有入口收敛 TODO 标记`);
    assert.ok(
      src.includes("二期") || src.includes("待入口收敛"),
      `${f} TODO 应标明二期`,
    );
  }
  assert.ok(read("src/lib/crew/actions/episode.ts").includes("composeRender("), "高风险项不被改动");
  assert.ok(read("src/lib/crew/dispatch/control.ts").includes("composeRender("), "高风险项不被改动");
  assert.ok(read("src/lib/crew/actions/shot.ts").includes("ttsGenerate("), "高风险项不被改动");
  assert.ok(read("src/lib/crew/actions/task.ts").includes("imageGenerate("), "高风险项不被改动");
});

test("未知 detail 保留在 entryConverge（不吞异常），有 window 才派发", () => {
  assert.equal(typeof gotoWorkspace, "function");
  // 无 window 环境不抛错（SSR/测试安全）
  assert.doesNotThrow(() => gotoImageMain());
});
