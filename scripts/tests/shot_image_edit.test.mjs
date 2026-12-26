// G-18 局部重绘 / 姿态锁单测：
// 1) 前端纯函数：指针归一（越界收进 0..1）、拖拽→选区（任意方向/太小拒绝）、提交闸门（局部重绘需选区+指令，姿态锁需参考图）；
// 2) 接入契约（静态扫描）：后端命令/任务重放/掩码请求/只追加候选不覆盖当前画面/降级仍回贴选区；
//    前端 API 客户端、重绘组件（框选/指令/姿态参考/采用）、预览面板与编辑弹窗透传刷新。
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
  const out = path.join(outDir, "g18_" + name);
  execSync(`node "${esbuild}" ${entry} --bundle --format=cjs --platform=node --outfile="${out}"`, {
    cwd: root,
    stdio: "pipe",
  });
  return createRequire(import.meta.url)(out);
}

const rt = bundle("src/lib/shotRetouch.ts", "retouch.cjs");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

test("指针坐标归一：落在画面内为比例，越界收进 0..1，退化框不给 NaN", () => {
  const box = { left: 100, top: 50, width: 200, height: 400 };
  assert.deepEqual(rt.normPoint(200, 250, box), { x: 0.5, y: 0.5 });
  assert.deepEqual(rt.normPoint(50, 10, box), { x: 0, y: 0 });
  assert.deepEqual(rt.normPoint(500, 900, box), { x: 1, y: 1 });
  const bad = rt.normPoint(200, 250, { left: 0, top: 0, width: 0, height: 0 });
  assert.deepEqual(bad, { x: 0, y: 0 });
});

test("拖拽→选区：任意方向都得到左上角+正宽高，且保留 4 位小数", () => {
  // 反向拖（右下 → 左上）
  const r = rt.rectFromDrag({ x: 0.6, y: 0.7 }, { x: 0.1, y: 0.2 });
  assert.equal(r.ok, true);
  assert.deepEqual(r.rect, { x: 0.1, y: 0.2, w: 0.5, h: 0.5 });
  // 越界起止点被收进画面内
  const edge = rt.rectFromDrag({ x: 0.9, y: 0.9 }, { x: 1.4, y: 1.5 });
  assert.equal(edge.ok, true);
  assert.ok(edge.rect.x + edge.rect.w <= 1 && edge.rect.y + edge.rect.h <= 1, JSON.stringify(edge.rect));
  assert.ok(edge.rect.w >= rt.MIN_EDIT_FRAC && edge.rect.h >= rt.MIN_EDIT_FRAC);
});

test("拖拽太扁/太小的选区被拒：给中文原因，不产出选区", () => {
  for (const [a, b] of [
    [{ x: 0.1, y: 0.1 }, { x: 0.11, y: 0.5 }], // 宽度不足 2%
    [{ x: 0.1, y: 0.1 }, { x: 0.5, y: 0.11 }], // 高度不足 2%
    [{ x: 0.3, y: 0.3 }, { x: 0.3, y: 0.3 }], // 原地点击
  ]) {
    const r = rt.rectFromDrag(a, b);
    assert.equal(r.ok, false);
    assert.equal(r.err, rt.MSG_TINY_RECT);
  }
});

test("提交闸门与后端同口径：局部重绘要选区+指令，姿态锁要参考图，非桌面拒绝", () => {
  const rect = { x: 0.1, y: 0.1, w: 0.3, h: 0.3 };
  assert.equal(rt.editGate("inpaint", null, "改外套", ""), rt.MSG_NO_RECT);
  assert.equal(rt.editGate("inpaint", rect, "   ", ""), rt.MSG_NO_INSTRUCTION);
  assert.equal(rt.editGate("inpaint", { x: 0, y: 0, w: 0.01, h: 0.5 }, "改外套", ""), rt.MSG_TINY_RECT);
  assert.equal(rt.editGate("inpaint", rect, "把外套换成黑色皮夹克", ""), "");
  // 姿态锁：指令可留空，但必须选参考图
  assert.equal(rt.editGate("pose", null, "", ""), rt.MSG_NO_POSE);
  assert.equal(rt.editGate("pose", null, "", "  "), rt.MSG_NO_POSE);
  assert.equal(rt.editGate("pose", null, "", "F:/p/assets/images/a.png"), "");
  assert.equal(rt.editGate("pose", null, "", "F:/p/assets/images/a.png", false), rt.MSG_NOT_DESKTOP);
  // 指令上限与后端一致（300 字）
  assert.equal(rt.MAX_EDIT_INSTRUCTION, 300);
  assert.ok(rt.rectLabel(rect).includes("宽 30.0%"));
});

test("后端契约：命令已注册、任务可重放、带 mask 调 edits、结果只追加候选不覆盖当前画面", () => {
  const media = read("src-tauri/src/media.rs");
  const task = read("src-tauri/src/task.rs");
  const main = read("src-tauri/src/main.rs");
  const imgedit = read("src-tauri/src/imgedit.rs");
  assert.ok(main.includes("media::shot_image_edit,"), "命令未注册到 invoke_handler");
  assert.ok(task.includes("\"image_edit\" =>"), "任务重放缺 image_edit 分支");
  assert.ok(task.includes("crate::media::shot_image_edit("), "任务重放未调回编辑命令");
  assert.ok(task.includes("局部重绘"), "任务类型中文标签缺失");
  assert.ok(media.includes("pub async fn shot_image_edit("), "缺 Tauri 命令 shot_image_edit");
  assert.ok(media.includes("pub async fn shot_image_edit_core("), "缺核心实现 shot_image_edit_core");
  assert.ok(media.includes("async fn call_image_edits_with_mask("), "缺带蒙版编辑请求");
  assert.ok(media.includes("\"mask\","), "编辑请求未带 mask 分片");
  assert.ok(media.includes("crate::imgedit::mask_png("), "未生成蒙版 PNG");
  assert.ok(media.includes("crate::imgedit::composite_region("), "结果未按选区回贴");
  assert.ok(media.includes("crate::imgedit::mask_fallback_allowed(&e)"), "蒙版被拒时未按特征错误决定降级");
  assert.ok(media.includes("crate::imgedit::resolve_pose_ref(root, pose_ref)"), "姿态参考图未做工程目录限制");
  assert.ok(media.includes("\"adopted\": 0"), "编辑结果不应直接采用");
  assert.ok(media.includes("\"adopted\": false"), "返回体应声明未覆盖当前画面");
  assert.ok(media.includes("crate::imgedit::MSG_NO_CHANNEL_REF"), "姿态锁缺参考图通道时应明确报错不降级");
  // imgedit 纯函数与中文口径
  for (const k of ["pub fn norm_mode", "pub fn image_size", "FULL_RECT", "MSG_NO_BASE_IMAGE", "\"pose_ref\" =>"]) {
    assert.ok(imgedit.includes(k), `imgedit.rs 缺 ${k}`);
  }
  // 姿态锁必须显式拒绝降级（不能悄悄按纯文生图当作锁了姿态）
  assert.ok(imgedit.includes("无法用参考图锁姿态"), "缺姿态锁不可用的中文原因");
  assert.ok(media.includes("format!(\"{}（{note}）\", crate::imgedit::MSG_NO_CHANNEL_REF)"), "姿态锁无参考图通道时未带原因报错");
});

test("前端契约：API 客户端、重绘组件（框选/指令/姿态参考/采用）与编辑弹窗刷新透传", () => {
  const client = read("src/lib/api/clients/production.ts");
  const model = read("src/lib/api/model/production.ts");
  const box = read("src/components/storyboard/shotEdit/sections/ShotRetouchBox.tsx");
  const pane = read("src/components/storyboard/shotEdit/sections/ShotPreviewPane.tsx");
  const modal = read("src/components/storyboard/ShotEditModal.tsx");
  const shell = read("src/views/storyboard/sections/shell/SbEditModals.tsx");
  assert.ok(client.includes("shotImageEdit:"), "缺 API 客户端 shotImageEdit");
  assert.ok(client.includes("\"shot_image_edit\""), "客户端未调用 shot_image_edit");
  assert.ok(client.includes("pose_ref: args.poseRef ?? null"), "姿态参考图参数命名不一致");
  assert.ok(model.includes("export interface ShotImageEditResult"), "缺返回类型");
  assert.ok(model.includes("export interface ShotEditRect"), "缺选区类型");
  for (const k of [
    "data-retouch-mode=\"inpaint\"",
    "data-retouch-mode=\"pose\"",
    "data-retouch-stage",
    "data-retouch-submit",
    "data-retouch-pose",
    "data-retouch-instruction",
    "data-retouch-result=",
    "采用为当前画面",
    "api.shotImageEdit(",
    "api.shotAssetAdopt(",
  ]) {
    assert.ok(box.includes(k), `重绘组件缺 ${k}`);
  }
  assert.ok(pane.includes("<ShotRetouchBox") && pane.includes("onDone={onReload}"), "预览面板未挂载重绘组件/刷新回调");
  assert.ok(modal.includes("onReload"), "编辑弹窗未透传 onReload");
  assert.ok(shell.includes("onReload={load}"), "分镜页未把 load 传给编辑弹窗");
  assert.ok(read("src/components/storyboard/taskMeta.ts").includes("image_edit:"), "任务面板缺局部重绘中文标签");
});

test("姿态参考选择器：三组固定组序（候选→定妆→外部）、空组保留、脏项剔除", () => {
  const groups = rt.groupPoseRefs([
    { path: "C:/p/assets/pose_refs/pose_ext.png", group: "external", kind: "external", label: "外部姿态图 · pose_ext.png" },
    { path: "C:/p/assets/images/base.png", group: "shot", kind: "current", label: "当前画面 · base.png", adopted: true },
    { path: "C:/p/assets/refs/lin_front.png", group: "sheet", kind: "sheet", label: "林晴 · 正面" },
    { path: "   ", group: "sheet", kind: "sheet", label: "空路径应剔除" },
    { path: "C:/x/unknown.png", group: "unknown", kind: "x", label: "未知分组应剔除" },
  ]);
  assert.deepEqual(groups.map((g) => g.key), ["shot", "sheet", "external"]);
  assert.deepEqual(groups.map((g) => g.label), ["本镜候选", "角色定妆图", "外部姿态图"]);
  assert.deepEqual(groups.map((g) => g.items.length), [1, 1, 1]);
  assert.equal(groups[0].items[0].kind, "current");
  assert.equal(groups[1].items[0].path, "C:/p/assets/refs/lin_front.png");
  // 全空也保留三组并带空态引导（外部组空态要引导「选取外部图片…」）
  const empty = rt.groupPoseRefs(null);
  assert.equal(empty.length, 3);
  assert.ok(empty.every((g) => g.items.length === 0 && g.empty.length > 0));
  assert.ok(empty[2].empty.includes("选取外部图片"));
});

test("姿态参考缩略图短标签：定妆保留「角色 · 视角」，候选标当前/已采用，外部去前缀与时间戳", () => {
  const tile = (it) => rt.poseRefTileLabel(it);
  assert.equal(tile({ path: "C://d//lin_front.png", group: "sheet", kind: "sheet", label: "林晴 · 正面" }), "林晴 · 正面");
  assert.equal(tile({ path: "C://d//lin_up.png", group: "sheet", kind: "sheet", label: "林晴 · 实拍图" }), "林晴 · 实拍图");
  assert.equal(tile({ path: "C://d//assets//images//g18_base.png", group: "shot", kind: "current", label: "当前画面 · g18_base.png", adopted: true }), "当前 · g18_base.png");
  assert.equal(tile({ path: "C://d//old.png", group: "shot", kind: "candidate", label: "候选 · old.png" }), "候选 · old.png");
  assert.equal(tile({ path: "C://d//old.png", group: "shot", kind: "candidate", label: "已采用 · old.png", adopted: true }), "已采用 · old.png");
  assert.equal(tile({ path: "C://d//assets//pose_refs//pose_我的姿态_20261226_015500.png", group: "external", kind: "external", label: "外部姿态图 · x" }), "我的姿态");
  assert.equal(tile({ path: "C://d//assets//pose_refs//pose_我的姿态_20261226_015500_2.png", group: "external", kind: "external", label: "" }), "我的姿态");
  assert.equal(tile({ path: "/x/pose_refs/pose_stance.jpg", group: "external", kind: "external", label: "" }), "stance");
});

test("默认分组：已选项所在组优先（含导入前的原项），否则第一个有图的组，兜底候选", () => {
  const items = [
    { path: "C:/p/assets/images/base.png", group: "shot", kind: "current", label: "当前画面 · base.png", adopted: true },
    { path: "C:/p/assets/refs/lin_front.png", group: "sheet", kind: "sheet", label: "林晴 · 正面" },
    { path: "C:/p/outside/upload.png", group: "sheet", kind: "sheet", label: "林晴 · 实拍图", needs_import: true },
    { path: "C:/p/assets/pose_refs/pose_a.png", group: "external", kind: "external", label: "外部姿态图 · pose_a.png" },
  ];
  const groups = rt.groupPoseRefs(items);
  assert.equal(rt.poseRefDefaultGroup(groups, "C:/p/assets/refs/lin_front.png"), "sheet");
  assert.equal(rt.poseRefDefaultGroup(groups, "C:/p/assets/pose_refs/pose_a.png"), "external");
  // 实拍定妆图导入后选中的是新路径，但按导入前的原项也能回到「定妆」组
  assert.equal(rt.poseRefDefaultGroup(groups, "C:/p/assets/pose_refs/pose_upload_20261226.png", "C:/p/outside/upload.png"), "sheet");
  // 未选：落到第一个有图的组；shot 组为空时落到后面有图的组
  assert.equal(rt.poseRefDefaultGroup(groups, ""), "shot");
  const noShot = rt.groupPoseRefs(items.filter((x) => x.group !== "shot"));
  assert.equal(rt.poseRefDefaultGroup(noShot, ""), "sheet");
  // 全空兜底候选
  assert.equal(rt.poseRefDefaultGroup(rt.groupPoseRefs([]), ""), "shot");
  assert.equal(rt.poseRefDefaultGroup(null, ""), "shot");
});

test("姿态参考选择器契约：后端命令注册与三组来源、外部图导入入工程素材、前端选择器与导入入口", () => {
  const media = read("src-tauri/src/media.rs");
  const imgedit = read("src-tauri/src/imgedit.rs");
  const main = read("src-tauri/src/main.rs");
  const client = read("src/lib/api/clients/production.ts");
  const model = read("src/lib/api/model/production.ts");
  const box = read("src/components/storyboard/shotEdit/sections/ShotRetouchBox.tsx");
  // 后端：两个命令已注册，核心可单测（不依赖 Tauri State）
  assert.ok(main.includes("media::shot_pose_refs,"), "shot_pose_refs 命令未注册");
  assert.ok(main.includes("media::pose_ref_import,"), "pose_ref_import 命令未注册");
  for (const k of [
    "pub fn shot_pose_refs(",
    "pub fn shot_pose_refs_core(",
    "pub fn pose_ref_import(",
    "pub fn import_pose_ref_from(",
    "\"group\": \"shot\"",
    "\"group\": \"sheet\"",
    "\"group\": \"external\"",
    "\"needs_import\": !usable",
    "\"in_shot\": in_shot",
    "crate::assets::photos(conn, \"character\", cid)",
    "crate::imgedit::pose_refs_dir(root)",
    "crate::imgedit::inside_assets(root, src)",
    "crate::imgedit::import_pose_ref_bytes(root, &name, &bytes)",
    "db::view_label(&vk)",
  ]) {
    assert.ok(media.includes(k), `media.rs 缺 ${k}`);
  }
  for (const k of [
    "pub const POSE_REF_DIR: &str = \"pose_refs\"",
    "pub fn pose_refs_dir(",
    "pub fn inside_assets(",
    "pub fn pose_image_ext(",
    "pub fn validate_pose_import(",
    "pub fn import_pose_ref_bytes(",
    "只支持 PNG / JPG / WebP",
    "姿态参考图太大了（超过 30MB）",
  ]) {
    assert.ok(imgedit.includes(k), `imgedit.rs 缺 ${k}`);
  }
  // 前端：API 客户端与类型
  assert.ok(client.includes("shotPoseRefs:") && client.includes("\"shot_pose_refs\""), "缺 shotPoseRefs 客户端");
  assert.ok(client.includes("poseRefImport:") && client.includes("\"pose_ref_import\""), "缺 poseRefImport 客户端");
  for (const k of ["ShotPoseRefItem", "ShotPoseRefsResult", "PoseRefImportResult", "ShotPoseRefGroup"]) {
    assert.ok(model.includes(k), `模型缺 ${k}`);
  }
  // 前端：选择器三组标签、缩略图、导入/清除/选中回显、外部选图
  for (const k of [
    "api.shotPoseRefs(",
    "api.poseRefImport(",
    "pickImageFile(",
    "groupPoseRefs(",
    "poseRefTileLabel(",
    "data-retouch-pose-group=",
    "data-retouch-pose-current=",
    "data-retouch-pose-label",
    "data-retouch-pose-clear",
    "data-retouch-pose-pick",
    "data-pose-ref-item=",
    "data-pose-ref-selected=",
    "data-pose-ref-needs-import=",
    "data-retouch-pose-grid=",
    "选取外部图片…",
  ]) {
    assert.ok(box.includes(k), `重绘组件缺 ${k}`);
  }
});
