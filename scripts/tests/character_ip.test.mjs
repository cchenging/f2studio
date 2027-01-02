// G-17 角色一致性到 IP 级单测：
// 1) 结构化造型 6 项必填（性别/年龄段/发型发色/上装/下装/鞋）与缺口/完整度；
// 2) 锚点固定顺序、性别渲染、同份 look 逐字一致（跨 3 集一致率 100%）；
// 3) 缺项即阻断（lookGate 给出中文阻断语），旧数据 appearance 兜底不丢；
// 4) 接入契约（静态扫描）：前端闸门接线、后端唯一锚点来源、三视图服装完整锁、模型 look 校验与落库。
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
const esbuild = path.join(root, "node_modules", "esbuild", "bin", "esbuild");

function bundle(entry, name) {
  const out = path.join(outDir, "g17_" + name);
  execSync(`node "${esbuild}" ${entry} --bundle --format=cjs --platform=node --outfile="${out}"`, {
    cwd: root,
    stdio: "pipe",
  });
  return createRequire(import.meta.url)(out);
}

const lookLib = bundle("src/lib/look.ts", "look.cjs");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

const fullLook = () => ({
  gender: "male",
  age: "二十七八岁",
  body: "偏瘦、肩窄",
  face: "窄长脸、左眉尾旧疤",
  hair: "短寸黑发",
  top: "洗白的深灰冲锋衣",
  bottom: "黑色工装裤，膝部补丁",
  shoes: "旧跑鞋，鞋头开裂",
  extras: "右手工兵铲",
});

test("6 项必填口径：性别/年龄段/发型发色/上装/下装/鞋，缺任一即阻断", () => {
  assert.deepEqual(lookLib.LOOK_REQUIRED, ["gender", "age", "hair", "top", "bottom", "shoes"]);
  assert.equal(lookLib.LOOK_REQUIRED_TOTAL, 6);
  const empty = lookLib.EMPTY_LOOK;
  assert.deepEqual(lookLib.lookGaps(empty), ["性别", "年龄段", "发型发色", "上装", "下装", "鞋"]);
  assert.equal(lookLib.lookFilled(empty), 0);

  const partial = { ...fullLook(), bottom: "", shoes: "" };
  assert.deepEqual(lookLib.lookGaps(partial), ["下装", "鞋"]);
  assert.equal(lookLib.lookFilled(partial), 4);
  const gate = lookLib.lookGate(partial);
  assert.equal(gate.ok, false);
  assert.ok(gate.message.includes("造型不完整"));
  assert.ok(gate.message.includes("下装、鞋"));
  assert.ok(gate.message.includes("6 项必填"));

  const ok = lookLib.lookGate(fullLook());
  assert.equal(ok.ok, true);
  assert.equal(ok.message, "");
  assert.deepEqual(ok.gaps, []);
});

test("性别归一与渲染：male/female/other 与 男/女/其他；未指定不算已填", () => {
  assert.equal(lookLib.normalizeGender("男"), "male");
  assert.equal(lookLib.normalizeGender("女性"), "female");
  assert.equal(lookLib.normalizeGender("other"), "other");
  assert.equal(lookLib.normalizeGender("unspecified"), "");
  assert.equal(lookLib.normalizeGender(""), "");
  assert.equal(lookLib.genderWord("male"), "男性");
  assert.equal(lookLib.genderWord("female"), "女性");
  assert.equal(lookLib.genderWord("other"), "其他");
  // 只选性别不选其他 → 仍缺 5 项
  const onlyGender = { ...lookLib.EMPTY_LOOK, gender: "female" };
  assert.deepEqual(lookLib.lookGaps(onlyGender), ["年龄段", "发型发色", "上装", "下装", "鞋"]);
  assert.equal(lookLib.lookFilled(onlyGender), 1);
});

test("锚点按固定顺序拼装：性别→年龄段→体型→脸型→发型→上装→下装→鞋→配饰", () => {
  const anchor = lookLib.lookToAnchor(fullLook());
  assert.equal(
    anchor,
    "男性，二十七八岁，偏瘦、肩窄，窄长脸、左眉尾旧疤，短寸黑发，洗白的深灰冲锋衣，黑色工装裤，膝部补丁，旧跑鞋，鞋头开裂，右手工兵铲",
  );
  assert.ok(!anchor.includes("male"), "锚点里不能出现性别编码");
  // 必填六项的原文都必须出现在锚点里（anchor 写全）
  for (const k of ["age", "hair", "top", "bottom", "shoes"]) {
    assert.ok(anchor.includes(fullLook()[k]), `锚点缺少 ${k}`);
  }
  assert.ok(anchor.includes("男性"));
});

test("同一角色跨 3 集造型段落逐字一致率 100%", () => {
  const look = fullLook();
  const saved = lookLib.stringifyLook(look);
  // 库里只有一行角色（look_json + sheet_prompt）；3 集镜头各自读同一行
  const characterRow = {
    id: "c_lin",
    name: "林渡",
    gender: "male",
    look_json: saved,
    sheet_prompt: lookLib.lookToAnchor(look),
    appearance: lookLib.lookToAnchor(look),
  };
  const paragraphs = ["ep1", "ep2", "ep3"].map((ep) => {
    const row = { ...characterRow, episode: ep };
    const l = lookLib.lookFromCharacter(row);
    assert.deepEqual(lookLib.lookGaps(l), []);
    return lookLib.lookToAnchor(l);
  });
  assert.equal(paragraphs[0], paragraphs[1]);
  assert.equal(paragraphs[1], paragraphs[2]);
  assert.equal(paragraphs[0], characterRow.sheet_prompt);
  // 逐字一致率 100%
  const same = paragraphs.filter((p) => p === characterRow.sheet_prompt).length;
  assert.equal(same / paragraphs.length, 1);
  // 与重新解析 look_json 后再拼的结果仍一致（落库/读库不变形）
  assert.equal(lookLib.lookToAnchor(lookLib.parseLook(saved)), characterRow.sheet_prompt);
});

test("旧数据兼容：look_json 为空时用 appearance 兜底，但 6 项必填全缺、闸门拦截", () => {
  const legacy = { id: "c_old", appearance: "黑发，灰外套", gender: "male", look_json: "" };
  const look = lookLib.lookFromCharacter(legacy);
  assert.equal(look.gender, "male", "性别从 character.gender 兜底");
  assert.equal(look.extras, "黑发，灰外套", "旧 appearance 不丢，带进 extras");
  assert.deepEqual(lookLib.lookGaps(look), ["年龄段", "发型发色", "上装", "下装", "鞋"]);
  assert.equal(lookLib.lookGate(look).ok, false);
  // 脏 JSON 不抛错
  assert.deepEqual(lookLib.parseLook("{not json").gender, "");
});

test("模型回传 look 归一与序列化：缺项可检出、往返不丢字段", () => {
  const fromModel = lookLib.normalizeLookObject({
    gender: "女",
    age: "三十出头",
    body: "高瘦",
    face: "鹅蛋脸",
    hair: "齐肩卷发",
    top: "藏青针织衫",
    bottom: "灰色长裤",
    shoes: "黑布鞋",
    extras: "",
  });
  assert.equal(fromModel.gender, "female");
  assert.deepEqual(lookLib.lookGaps(fromModel), []);
  const parsed = lookLib.parseLook(lookLib.stringifyLook(fromModel));
  assert.deepEqual(parsed, fromModel);
  // 模型漏项（没写鞋） → 缺鞋
  const missing = lookLib.normalizeLookObject({
    gender: "male",
    age: "二十岁",
    hair: "板寸",
    top: "夹克",
    bottom: "牛仔裤",
  });
  assert.deepEqual(lookLib.lookGaps(missing), ["鞋"]);
  assert.equal(lookLib.lookGate(missing).ok, false);
});

test("接入契约：前端缺项阻断 + 模型 look 落库 + 后端唯一锚点/服装完整锁", () => {
  // 前端：造型缺失草稿只写 look_json，完整才写 sheet_prompt；出图/出定妆/补提示词都有闸门
  const sheet = read("src/views/casting/useCastingSheetActions.ts");
  assert.ok(sheet.includes("lookGate(lookFromCharacter(current))"), "手动保存锚点需闸门");
  assert.ok(sheet.includes("lookGate(lookFromCharacter(r))"), "单视角出图需闸门");
  assert.ok(sheet.includes("normalizeLookObject(sheet?.look)"), "模型回传 look 需校验");
  assert.ok(sheet.includes("look_json: stringifyLook(look)"), "模型 look 需落库");
  assert.ok(sheet.includes("look_json: stringifyLook(next)"), "LookCard 保存需写 look_json");

  const image = read("src/views/casting/useCastingImageActions.ts");
  assert.ok(image.includes("造型不完整，已阻断出图"), "批量定妆缺项阻断提示");
  assert.ok(image.includes("lookGate(lookFromCharacter(r))"), "单角色定妆/参考图闸门");

  const panel = read("src/views/storyboard/castPanelActions.ts");
  assert.ok(panel.includes("lookGate(lookFromCharacter(ch))"), "选角面板出图/保存锚点闸门");
  assert.ok(panel.includes("look_json: stringifyLook(look)"), "选角面板还原 look_json");

  const drawer = read("src/views/casting/sections/CastDrawer.tsx");
  assert.ok(drawer.includes("lookBlock={lookBlock}"), "抽屉把阻断语传给定妆与提示词卡");
  assert.ok(read("src/views/casting/sections/LookCard.tsx").includes("必填 {filled}/{LOOK_REQUIRED_TOTAL}"));
  assert.ok(read("src/views/casting/sections/CastCard.tsx").includes("造型资料 {lookN}/{LOOK_REQUIRED_TOTAL}"));

  // 后端：look 口径与唯一锚点来源
  const lookRs = read("src-tauri/src/look.rs");
  for (const k of ["gender", "age", "hair", "top", "bottom", "shoes"]) {
    assert.ok(lookRs.includes(`"${k}"`), `look.rs 缺必填键 ${k}`);
  }
  assert.ok(lookRs.includes("pub fn canonical_anchor"));
  assert.ok(read("src-tauri/src/media.rs").includes("crate::look::canonical_anchor(&ch)"), "镜头出图走唯一锚点");
  assert.ok(read("src-tauri/src/prompt_build.rs").includes("crate::look::canonical_anchor(c)"), "分镜组装走唯一锚点");
  assert.ok(read("src-tauri/src/media.rs").includes("crate::look::gate_message(&gaps)"), "后端出图缺项阻断");
  assert.ok(read("src-tauri/src/media.rs").includes("SHEET_OUTFIT_LOCK"), "三视图服装完整锁");
  assert.ok(read("src-tauri/src/media.rs").includes("服装完整不裁切、不缺件、不换装"));
  assert.ok(read("src-tauri/src/media.rs").includes("segmented_sheet_prompt(&style, &anchor, &prompt, &key)"), "分段角色设计提示词按段落换行组装");
  assert.ok(read("src-tauri/src/media.rs").includes("fn sheet_view_prompt("), "普通单句提示词仍走既有拼法");
  assert.ok(read("src-tauri/src/llm.rs").includes("crate::look::gaps(&look)"), "模型 look 6 项校验");
  assert.ok(read("src-tauri/src/llm.rs").includes("\"look\": look_json"), "模型 look 回传前端");
  assert.ok(read("src-tauri/src/contract.rs").includes("\"look\""), "契约声明 look 字段");
});
