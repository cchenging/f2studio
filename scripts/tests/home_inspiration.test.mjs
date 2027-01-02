// 首页灵感真接入单测（不触发真实模型调用）：
// 1) 前端只有一个灵感按钮，真实走 api.generate("inspiration")，拒绝浏览器 mock 文案
// 2) 角度轮换与模型原文清洗纯函数可执行验证
// 3) 后端 llm.rs 走现有文本选路与纯文本场景契约
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import { createRequire } from "node:module";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const require = createRequire(import.meta.url);
const ts = require("typescript");

function loadTsModule(rel) {
  const src = read(rel);
  const js = ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const mod = { exports: {} };
  new Function("exports", "module", js)(mod.exports, mod);
  return mod.exports;
}

test("首页灵感按钮：唯一入口、真模型调用、失败不清空、loading 防重", () => {
  const controls = read("src/views/home/composer/sections/ComposerControls.tsx");
  assert.ok(controls.includes("onInspire") && controls.includes("inspiring"), "控制行缺灵感动作与 loading 态");
  assert.ok(controls.includes('draft.trim() ? "换一个" : "灵感"'), "应有「灵感 / 换一个」动态文案");
  assert.ok(controls.includes("inspiring ? \"生成中\""), "生成中应显示 loading 文案");
  assert.ok(controls.includes("disabled={inspiring || busy}"), "生成中/建项目中应禁用防重复点击");
  assert.equal((controls.match(/onInspire/g) || []).length >= 3, true, "灵感按钮应接入 onInspire");
  assert.ok(!controls.includes("Wand2") && !controls.includes("ComposerIdeaCard"), "不得恢复旧 mock 灵感卡/空壳");

  const actions = read("src/views/home/composer/useComposerActions.ts");
  assert.ok(actions.includes('api.generate("inspiration"'), "灵感必须走现有文本生成链路");
  assert.ok(actions.includes("inspiringRef.current") && actions.includes("if (inspiringRef.current) return"), "缺同步防重入");
  assert.ok(actions.includes("browser-preview") && actions.includes("model === \"mock\""), "必须拒绝浏览器 mock 文案");
  assert.ok(actions.includes("setDraft(text)"), "成功后应直接替换输入框");
  const inspireBody = actions.slice(actions.indexOf("async function inspire()"), actions.indexOf("/** 建项目"));
  assert.ok(!inspireBody.includes("createProject") && !inspireBody.includes("submit"), "灵感动作不得自动建项目");
  assert.ok(actions.includes("未找到可用的文本模型"), "无可用文本模型应给中文设置提示");

  const state = read("src/views/home/composer/useComposerState.ts");
  assert.ok(state.includes("inspiringRef = useRef(false)") && state.includes("setInspiring"), "缺灵感 loading 状态");
  assert.ok(read("src/views/home/ComposerPanel.tsx").includes("onInspire={() => void actions.inspire()}"), "ComposerPanel 未接线");
  assert.ok(read("src/lib/api/model/provider.ts").includes('| "inspiration"'), "LlmScene 缺 inspiration");
});

test("灵感纯函数：角度轮换 6 种、原文清洗去围栏/引导语/限长", () => {
  const { INSPIRATION_ANGLES, inspirationAngle, cleanInspiration } = loadTsModule("src/views/home/composer/inspiration.ts");
  assert.equal(INSPIRATION_ANGLES.length, 6);
  assert.equal(inspirationAngle(0), INSPIRATION_ANGLES[0]);
  assert.equal(inspirationAngle(6), INSPIRATION_ANGLES[0], "角度应循环轮换");
  assert.notEqual(inspirationAngle(0), inspirationAngle(1), "连续点击应换角度");
  assert.equal(
    cleanInspiration("```text\n以下是：雨夜便利店，收银员竟能听见亡者留言。\n```"),
    "雨夜便利店，收银员竟能听见亡者留言。",
  );
  assert.equal(cleanInspiration("项目灵感：一个关于消失的电梯的故事").startsWith("一个关于"), true);
  assert.ok(cleanInspiration("字".repeat(1000)).length <= 600, "应限长适配输入框");
});

test("后端灵感场景：复用现有 llm_generate 文本选路，纯文本契约", () => {
  const llm = read("src-tauri/src/llm.rs");
  assert.ok(llm.includes('"inspiration" => 1500'), "缺灵感输出预算");
  assert.ok(llm.includes('"inspiration" => parts.push('), "缺灵感 system 约束");
  assert.ok(llm.includes('"inspiration" => {'), "缺灵感 user 提示词");
  assert.ok(llm.includes("seed") && llm.includes("angle"), "user 提示词应带种子与切入角度");
  assert.ok(llm.includes("fn inspiration_scene_is_plain_text_and_uses_seed_and_angle"), "缺 Rust 场景单测");
  const contract = read("src-tauri/src/contract.rs");
  assert.ok(!contract.includes('"inspiration"'), "灵感是纯文本场景，不应进 JSON 契约");
  assert.ok(read("src-tauri/src/main.rs").includes("llm::llm_generate"), "复用已注册命令，无需新增命令");
});
