import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const ts = require("typescript");
const load = (rel, deps = {}) => {
  const js = ts.transpileModule(read(rel), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const mod = { exports: {} };
  new Function("exports", "module", "require", js)(mod.exports, mod, (id) => deps[id] ?? require(id));
  return mod.exports;
};

const look = load("src/lib/look.ts");
const card = load("src/views/casting/characterCard.ts", { "../../lib/look": look });
const design = load("src/views/casting/characterDesign.ts", { "./characterCard": card, "../../lib/look": look });
const settings = load("src/views/casting/imageSettings.ts");
const promptDraft = load("src/views/casting/promptDraft.ts");

const CARD_TEXT = [
  "姓名：林渡",
  "性别：男",
  "年龄：二十七八岁",
  "定位：主角",
  "公开身份：巡夜司文书",
  "外貌：短寸黑发，深灰冲锋衣，黑工装裤，旧跑鞋，左眉旧疤，左手旧茧，腰间铜钥匙",
  "性格：外冷内热",
  "核心动机：查清界门真相",
  "身份锁：见左侧「生图提示词」（唯一来源，保存提示词即生效）",
].join("\n");

test("§3.74 模板：3 种 × 中英 6 套，生成分段提示词且首行为模板名", () => {
  assert.equal(design.CHARACTER_DESIGN_TEMPLATES.length, 6, "中英 × 3 种模板");
  for (const tpl of design.CHARACTER_DESIGN_TEMPLATES) {
    assert.ok(tpl.name.startsWith("短漫剧-角色设计-特写+三视图"), `${tpl.name} 命名符合板板口径`);
    const out = design.buildCharacterDesignPrompt({
      templateId: tpl.id,
      characterCard: CARD_TEXT,
      style: "写实厚涂",
      genre: "悬疑",
      world: "双界门",
      customReq: "左眉旧疤更明显",
    });
    assert.ok(out.startsWith(tpl.shortName), `${tpl.id} 首行必须是模板名`);
    assert.ok(design.hasRequiredSections(out, tpl.id), `${tpl.id} 段落齐全`);
    for (const sec of design.requiredSectionsOf(tpl.id)) assert.ok(out.includes(sec), `${tpl.id} 缺 ${sec}`);
    assert.ok(out.includes("写实厚涂") && out.includes("悬疑") && out.includes("双界门"), "项目画风/题材/世界观带入");
    assert.ok(out.includes("林渡") && out.includes("左眉旧疤更明显"), "角色信息与自定义要求带入");
    assert.ok(out.includes("一致性锁") || /consistency lock/i.test(out), "保留一致性锁句");
    assert.ok(!out.includes("写实厚涂，特写+三视图"), "按段落换行而非逗号乱串");
  }
  const bio = design.buildCharacterDesignPrompt({ templateId: "design_bio_zh", characterCard: CARD_TEXT });
  assert.ok(bio.includes("巡夜司文书") && bio.includes("查清界门真相"), "文字描述版含人物小传与气质");
  const plain = design.buildCharacterDesignPrompt({ templateId: "design_plain_zh", characterCard: CARD_TEXT });
  assert.ok(!plain.includes("【局部细节】") && !plain.includes("【文字描述】"), "基础版不含局部细节与文字描述");
});

test("§3.74 局部细节：按角色特征自动 4-6 格，一格一物写清材质纹理", () => {
  for (const lang of ["zh", "en"]) {
    const cells = design.detailCellsOf(CARD_TEXT, lang);
    assert.ok(cells.length >= 4 && cells.length <= 6, `${lang} 自动 4-6 格，实得 ${cells.length}`);
    assert.ok(cells.some((c) => c.key === "marks" || c.key === "hands" || c.key === "accessory"), "按角色特征优先挑有辨识度的项");
    for (const c of cells) {
      assert.ok(c.title && (c.line.includes("材质") || c.line.includes("texture")), "每格写清材质纹理");
    }
    assert.equal(new Set(cells.map((c) => c.key)).size, cells.length, "格与格不重复");
  }
  const detail = design.buildCharacterDesignPrompt({ templateId: "design_detail_zh", characterCard: CARD_TEXT });
  const section = detail.split("【局部细节】")[1].split("【画风】")[0];
  const lines = section.split("\n").map((x) => x.trim()).filter((x) => /^\d+\./.test(x));
  assert.ok(lines.length >= 4 && lines.length <= 6, `局部细节 ${lines.length} 格`);
  assert.ok(detail.includes("\n【面部特写】") && detail.includes(design.DESIGN_CONSISTENCY_LOCK), "分段提示词不逗号乱串且保留一致性锁");
});

test("§3.75 带入项只作参考输入：兜底与 LLM 输出均不得出现原文/上下文摘录", () => {
  const ctx = {
    templateId: "design_bio_zh",
    characterCard: CARD_TEXT,
    adoptedRef: "定妆正面参考图",
    shotRefs: "第 3 镜雨夜便利店侧身回望",
    include: { topic: true, outline: true, script: true, storyboard: true },
    topic: "界门异动",
    outline: "第一季追查线",
    script: "林渡在雨夜推开便利店玻璃门，与守门人低声交谈",
    storyboard: "分镜 3 特写",
    customReq: "左眉旧疤更明显",
  };
  const zh = design.buildCharacterDesignPrompt(ctx);
  assert.ok(design.hasRequiredSections(zh, ctx.templateId), "中文兜底分段齐全");
  for (const banned of ["【带入上下文】", "Context References", "定妆正面参考图", "第 3 镜雨夜便利店侧身回望", "界门异动", "第一季追查线", "推开便利店玻璃门", "分镜 3 特写"]) {
    assert.ok(!zh.includes(banned), `中文兜底不得出现带入项/原文：${banned}`);
  }
  assert.ok(zh.includes("左眉旧疤更明显"), "自定义要求仍生效");
  const en = design.buildCharacterDesignPrompt({ ...ctx, templateId: "design_bio_en" });
  assert.ok(design.hasRequiredSections(en, "design_bio_en"), "英文兜底分段齐全");
  for (const banned of ["【带入上下文】", "Context References", "定妆正面参考图", "第 3 镜雨夜便利店侧身回望", "界门异动", "第一季追查线", "推开便利店玻璃门", "分镜 3 特写"]) {
    assert.ok(!en.includes(banned), `英文兜底不得出现带入项/原文：${banned}`);
  }
  assert.ok(en.includes("左眉旧疤更明显"), "英文兜底自定义要求仍生效");
  // 带入项仍作为 LLM 生成输入，且系统/用户明确要求只参考不照抄
  const misc = read("src/views/casting/useCastingMiscActions.ts");
  for (const k of ["topic: ctx(\"topic\")", "outline: ctx(\"outline\")", "script: ctx(\"script\")", "storyboard: ctx(\"storyboard\")", "adopted_ref", "shot_refs"]) {
    assert.ok(misc.includes(k), `useCastingMiscActions 仍带入 ${k}`);
  }
  const llm = read("src-tauri/src/llm.rs");
  assert.ok(llm.includes("只参考、不照抄"), "LLM 场景明确只参考不照抄");
  assert.ok(llm.includes("绝不得把大纲/剧本原文或上下文摘录写进 prompt"), "LLM 场景禁写原文摘录");
  assert.equal(design.DEFAULT_NEGATIVE_PROMPT_EN, undefined, "无用英文负向常量已清理");
  assert.equal(design.assembleDesignOutPrompt, undefined, "仅测试引用的无用拼装函数已清理");
});

test("§3.74 图片生成设置：比例/质量/参考图 0-16/能力降级参数映射", () => {
  assert.equal(settings.MAX_REFERENCE_IMAGES, 16);
  assert.equal(settings.imageSizeOf("9:16", "1k"), "720x1280");
  assert.equal(settings.imageSizeOf("16:9", "2k"), "2560x1440");
  assert.equal(settings.imageSizeOf("1:1", "4k"), "3072x3072");
  assert.equal(settings.imageSizeOf("4:3", "1k"), "1152x864");
  assert.equal(settings.imageSizeOf("3:4", "2k"), "1728x2304");
  assert.equal(settings.imageSizeOf("21:9", "2k"), "2688x1152");
  assert.equal(settings.qualityParamOf("1k", true), "standard");
  assert.equal(settings.qualityParamOf("2k", true), "highres");
  assert.equal(settings.qualityParamOf("2k", false), "high");
  assert.equal(settings.refLimitOf(null), 16);
  assert.equal(settings.refLimitOf({ image_ref: "none" }), 0);
  assert.equal(settings.refLimitOf({ image_ref: "edits", image_ref_max: 3 }), 3);
  assert.equal(settings.refLimitOf({ image_ref: "edits", image_ref_max: 99 }), 16);
  assert.equal(settings.refLimitOf({ image_ref: "edits", image_ref_max: 0 }), 16, "<=0 视为未知能力，与后端口径一致");

  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  const saved = settings.defaultGenSettings();
  saved.ratio = "16:9";
  saved.quality = "2k";
  saved.negativePrompt = "多余手指，水印";
  saved.templateId = "design_bio_en";
  saved.refPaths = Array.from({ length: 20 }, (_, i) => `p${i}.png`);
  settings.writeGenSettings("c1", saved);
  const back = settings.readGenSettings("c1");
  assert.equal(back.ratio, "16:9");
  assert.equal(back.quality, "2k");
  assert.equal(back.negativePrompt, "多余手指，水印");
  assert.equal(back.templateId, "design_bio_en");
  assert.equal(back.refPaths.length, 16, "上限 16 张参考图");
  delete globalThis.localStorage;
});

test("§3.74 接入契约：模板生成、模型/多参考图/比例/质量/负向真实透传、右栏音色平铺", () => {
  const misc = read("src/views/casting/useCastingMiscActions.ts");
  for (const k of [
    "generateDesignPrompt", "api.generate(\"character_design\"", "template_name", "template_short_name",
    "character_card", "adopted_ref", "shot_refs", "custom_req", "detail_cells_hint", "topic: ctx(\"topic\")",
    "outline: ctx(\"outline\")", "script: ctx(\"script\")", "storyboard: ctx(\"storyboard\")",
    "buildCharacterDesignPrompt", "detailCellsOf", "saveVoice", "previewVoice",
  ]) assert.ok(misc.includes(k), `useCastingMiscActions 缺 ${k}`);

  const image = read("src/views/casting/useCastingImageActions.ts");
  assert.ok(image.includes("optsOf") && image.includes("imageSizeOf"), "出图参数来自图片生成设置");
  assert.ok(image.includes("api.assetSheetGenerate(\"character\", r.id, want, undefined, opts)"), "三视图透传 opts");
  assert.ok(image.includes("api.assetImageGenerate(\"character\", r.id, undefined, undefined, opts)"), "单图透传 opts");
  assert.ok(!image.includes("SIZE,"), "不再写死 1024x1536");

  const client = read("src/lib/api/clients/production.ts");
  for (const k of ["resolveForCurrent(\"image\", opts?.providerId)", "model_override: opts?.model ?? sel.model ?? null", "negative_prompt: opts?.negativePrompt ?? null", "quality: opts?.quality ?? null", "ratio: opts?.ratio ?? null", "ref_paths: opts?.refPaths ?? null"]) {
    assert.ok(client.includes(k), `production.ts 缺 ${k}`);
  }

  const drawer = read("src/views/casting/sections/CastDrawer.tsx");
  for (const k of ["<CastSheetCard", "<ImageSettingsCard", "<PromptCard", "<CharacterCardBox", "<VoiceCard", "lg:w-[56%]", "lg:w-[44%]"]) {
    assert.ok(drawer.includes(k), `CastDrawer 缺 ${k}`);
  }
  assert.ok(!drawer.includes("<details") && !drawer.includes("<summary"), "无折叠/下拉");
  const sheetCard = read("src/views/casting/sections/detail/CastSheetCard.tsx");
  assert.ok(sheetCard.includes("object-contain"), "大图 contain 完整展示");
  assert.ok(sheetCard.includes('"出三视图 / 生成角色图"') && sheetCard.includes("onClick={p.onGenCasting}"), "主操作按钮清晰可见且真接线");
  for (const k of ["追加参考图", "上传实拍图", "补视角", "onClick={p.onGenRef}", "onClick={p.onUploadStill}", "onClick={p.onOpenViews}"]) {
    assert.ok(sheetCard.includes(k), `图片区次级操作缺 ${k}`);
  }
  assert.ok(sheetCard.indexOf('"出三视图 / 生成角色图"') < sheetCard.indexOf("{main ? ("), "生图按钮位于图片区顶部一眼可见");
  const settingsCard = read("src/views/casting/sections/detail/ImageSettingsCard.tsx");
  for (const k of ["IMAGE_RATIOS", "IMAGE_QUALITIES", "MAX_REFERENCE_IMAGES", "refLimit", "资产库选", "本地上传", "图片服务 / 模型"]) {
    assert.ok(settingsCard.includes(k), `ImageSettingsCard 缺 ${k}`);
  }
  const promptCard = read("src/views/casting/sections/detail/PromptCard.tsx");
  for (const k of ["CHARACTER_DESIGN_TEMPLATES", "DESIGN_CONTEXT_OPTIONS", "自定义要求", "cast-negative-input", "onGenerateDesign", "onSave"]) {
    assert.ok(promptCard.includes(k), `PromptCard 缺 ${k}`);
  }
  assert.ok(read("src/lib/api/model/provider.ts").includes("| \"character_design\""), "LlmScene 注册 character_design");
});

test("§3.74 后端契约：character_design 场景 + 模型/多参考图/比例/质量/负向能力与降级", () => {
  const llm = read("src-tauri/src/llm.rs");
  for (const k of [
    "\"character_design\" => parts.push(", "out[\"character_design\"]", "\"character_design\" => 12000",
    "\"character_design\" => extract_json(text)", "character_card", "shot_refs", "custom_req", "detail_cells_hint",
  ]) assert.ok(llm.includes(k), `llm.rs 缺 ${k}`);

  const media = read("src-tauri/src/media.rs");
  for (const k of [
    "pub(crate) const MAX_IMAGE_REFS: usize = 16", "fn image_size_from_ratio", "fn quality_param_of",
    "fn segmented_sheet_prompt", "fn read_ref_cap", "fn write_ref_cap_max", "fn looks_like_optional_field_error",
    "fn looks_like_ref_count_error", "async fn generate_with_refs_opts", "async fn call_image_api_opts",
    "negative_prompt: Option<String>,", "quality: Option<String>,", "ratio: Option<String>,", "ref_paths: Option<Value>,",
    "ref_files.truncate(", "\"downgrade\": opts.take_notes()",
  ]) assert.ok(media.includes(k), `media.rs 缺 ${k}`);
  assert.ok(!media.includes("size.unwrap_or_else(|| \"1024x1536\".to_string())"), "不再写死 1024x1536");
  // 复核 A：降级重试必须 clone 独立请求体，不能 clone 上游错误响应 body
  const refGen = media.split("async fn call_image_generations_with_refs_opts(")[1].split("async fn ")[0];
  const apiCall = media.split("async fn call_image_api_opts(")[1].split("async fn ")[0];
  for (const [name, fn] of [["generations_with_refs", refGen], ["call_image_api", apiCall]]) {
    assert.ok(fn.includes("let mut req_body = json!("), `${name} 独立保存请求体`);
    assert.ok(fn.includes("let mut plain = req_body.clone();"), `${name} 降级 clone 请求体而非响应体`);
    assert.ok(!fn.includes("let mut plain = body.clone();"), `${name} 不得 clone 上游错误响应`);
  }
  // 复核 D：分段分支前置 canonical 锚点，image_ref_max<=0 不降级
  const segFn = media.split("pub(crate) fn segmented_sheet_prompt(")[1].split("\n}\n")[0];
  assert.ok(segFn.includes("if !anchor.is_empty() && !p.contains(anchor)"), "分段提示词前置锚点");
  const capFn = media.split("pub(crate) fn read_ref_cap(")[1].split("\n}\n")[0];
  assert.ok(capFn.includes("if n > 0 && (n as usize) < MAX_IMAGE_REFS"), "image_ref_max<=0 与前端统一按未知能力处理");
  // 复核 B：task.rs 重放沿用请求快照的 ref_paths
  const task = read("src-tauri/src/task.rs");
  assert.ok(task.includes('Some(Value::String(s)) => serde_json::from_str::<Value>(s).ok()') && task.includes('Some(v) => Some(v.clone())'), "replay_job 重放保留 JSON 数组参考图并兼容旧字符串快照");
  const sheetReq = media.split("let req = json!({")[1].split("});")[0];
  assert.ok(sheetReq.includes('"ref_paths": json!(ref_files)'), "asset_sheet_generate 每视角任务快照记录参考图");
});

test("§3.76 生成提示词 → 保存 → 重开读回：dirty 状态机与保存按钮可用", () => {
  const oldSaved = "特写+三视图\n【面部特写】旧设定\n【三视图】脚底对齐\n【画风】写实厚涂";
  let st = promptDraft.loadedPrompt(oldSaved);
  assert.equal(promptDraft.canSavePrompt(st), false, "刚打开、无改动时保存按钮禁用");

  const generated = "特写+三视图+局部细节\n【面部特写】新设定\n【三视图】脚底对齐\n【局部细节】1. 发饰：金属\n【画风】写实厚涂";
  st = promptDraft.generatePrompt(st, generated);
  assert.equal(promptDraft.promptDirtyOf(st), true, "生成结果置为未保存");
  assert.equal(promptDraft.canSavePrompt(st), true, "生成后保存按钮可用");
  assert.equal(promptDraft.canSavePrompt(st, true), false, "保存中禁用按钮");
  assert.equal(promptDraft.canSavePrompt(promptDraft.generatePrompt(st, "   ")), false, "空白提示词不可保存");

  st = promptDraft.savedPrompt(st, generated);
  assert.equal(promptDraft.canSavePrompt(st), false, "保存成功后恢复已保存态");
  const reopened = promptDraft.loadedPrompt(generated);
  assert.equal(reopened.anchor, generated, "重开读回同一份生成提示词");
  assert.equal(promptDraft.promptDirtyOf(reopened), false, "重开后无未保存改动");
  assert.equal(promptDraft.canSavePrompt(promptDraft.editPrompt(reopened, "手工修改")), true, "手工编辑同样可保存");

  // 真实接线：生成只写 draftAnchor、保存成功才写 savedAnchor、失败不清脏、切角色/关抽屉有拦截
  const state = read("src/views/casting/useCastingState.ts");
  for (const k of ["setDraftAnchor", "savedAnchor", "anchorDirty", "promptDirtyOf", "savedPrompt"]) {
    assert.ok(state.includes(k), `useCastingState 缺 ${k}`);
  }
  const misc = read("src/views/casting/useCastingMiscActions.ts");
  assert.ok(misc.includes("setDraftAnchor(used)") && misc.includes("setDraftAnchor(fallback)"), "LLM 与兜底结果均置脏");
  assert.ok(misc.includes("const openDrawer = async") && misc.includes("confirmAction"), "切换/关闭角色前拦截未保存提示");
  const sheet = read("src/views/casting/useCastingSheetActions.ts");
  assert.ok(sheet.includes("setDraftAnchor(value)") && sheet.indexOf("await persistSheet(current, value, views);") < sheet.indexOf("setAnchor(value);"), "保存成功才同步已落库基准");
  assert.ok(sheet.includes('await api.upsertTracked<Character>(`character:${r.id}:sheet_prompt`, "character", patch)'), "保存走 tracked 写库");
  assert.ok(sheet.includes("sheet_prompt: anchorText") && sheet.includes("appearance: anchorText") && sheet.includes("views_json: JSON.stringify(list)"), "保存同步 sheet_prompt/appearance/views_json");
  assert.ok(sheet.includes("保存失败：${errText(e)}"), "保存失败有明确中文提示");
  const card = read("src/views/casting/sections/detail/PromptCard.tsx");
  assert.ok(card.includes("savedText") && card.includes("canSavePrompt(draftState, busy)") && card.includes("待保存 · 点「保存提示词」生效"), "保存按钮按 dirty 置主按钮并高亮");
  const drawer = read("src/views/casting/sections/CastDrawer.tsx");
  assert.ok(drawer.includes("savedText={savedAnchor}") && drawer.includes('void openDrawer("", "")'), "抽屉传入已落库基准且关闭走拦截");
  const draft = read("src/views/casting/useCastingDraft.ts");
  assert.ok(draft.includes("anchorDirty") && draft.includes("confirmAction"), "Esc 关闭拦截未保存提示");
});
