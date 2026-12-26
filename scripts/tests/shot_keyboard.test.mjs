// G-13 镜头键盘流单测：键位解析 / 输入框避让 / 切镜顺序 / 草案切换 / 候选过滤 + 接入契约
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

const kbFile = path.join(outDir, "shotKeyboard_test.cjs");
execSync(
  `node node_modules/esbuild/bin/esbuild src/lib/shotKeyboard.ts --format=cjs --platform=node --outfile="${kbFile}"`,
  { cwd: root, stdio: "pipe" },
);
const require = createRequire(import.meta.url);
const kb = require(kbFile);

const key = (k, extra = {}) => ({ key: k, ...extra });

test("resolveShotShortcut：J/K 切镜、Space 预览、D 草案、? 帮助、1–4 采用候选", () => {
  assert.deepEqual(kb.resolveShotShortcut(key("j")), { type: "next" });
  assert.deepEqual(kb.resolveShotShortcut(key("J")), { type: "next" });
  assert.deepEqual(kb.resolveShotShortcut(key("k")), { type: "prev" });
  assert.deepEqual(kb.resolveShotShortcut(key("K")), { type: "prev" });
  assert.deepEqual(kb.resolveShotShortcut(key(" ")), { type: "preview" });
  assert.deepEqual(kb.resolveShotShortcut(key("Spacebar")), { type: "preview" });
  assert.deepEqual(kb.resolveShotShortcut(key("d")), { type: "draft" });
  assert.deepEqual(kb.resolveShotShortcut(key("D")), { type: "draft" });
  assert.deepEqual(kb.resolveShotShortcut(key("?")), { type: "help" });
  assert.deepEqual(kb.resolveShotShortcut(key("/", { shiftKey: true })), { type: "help" });
  for (const n of [1, 2, 3, 4]) {
    assert.deepEqual(kb.resolveShotShortcut(key(String(n))), { type: "adopt", index: n });
  }
  // 不归镜头快捷键管的键一律放行
  for (const k of ["5", "0", "q", "Enter", "Escape", "ArrowDown", "/"]) {
    assert.equal(kb.resolveShotShortcut(key(k)), null, `${k} 不应触发`);
  }
  assert.equal(kb.resolveShotShortcut(key("/")), null, "不带 shift 的 / 不触发帮助");
});

test("避让：修饰键 / 输入法组合 / 浮层打开 / 输入目标一律不触发", () => {
  const base = key("j");
  assert.equal(kb.resolveShotShortcut({ ...base, ctrlKey: true }), null);
  assert.equal(kb.resolveShotShortcut({ ...base, metaKey: true }), null);
  assert.equal(kb.resolveShotShortcut({ ...base, altKey: true }), null);
  assert.equal(kb.resolveShotShortcut({ ...base, isComposing: true }), null);
  assert.equal(kb.resolveShotShortcut(base, { overlayOpen: true }), null);
  assert.equal(kb.resolveShotShortcut({ ...key("?"), target: { tagName: "INPUT" } }), null);
  assert.equal(kb.resolveShotShortcut({ ...key(" "), target: { tagName: "TEXTAREA" } }), null);
  assert.equal(kb.resolveShotShortcut({ ...key("d"), target: { tagName: "SELECT" } }), null);
  assert.equal(kb.resolveShotShortcut({ ...key("1"), target: { tagName: "DIV", isContentEditable: true } }), null);
  // 普通容器 / 没有 target 仍触发
  assert.deepEqual(kb.resolveShotShortcut({ ...base, target: { tagName: "DIV" } }), { type: "next" });
  assert.deepEqual(kb.resolveShotShortcut(base), { type: "next" });
});

test("连按策略：只有 J/K 允许按住连发，D / 1–4 / Space / ? 的 repeat 忽略", () => {
  assert.deepEqual(kb.resolveShotShortcut(key("j", { repeat: true })), { type: "next" });
  assert.deepEqual(kb.resolveShotShortcut(key("k", { repeat: true })), { type: "prev" });
  for (const k of ["d", "1", "2", " ", "?"]) {
    assert.equal(kb.resolveShotShortcut(key(k, { repeat: true })), null, `${JSON.stringify(k)} 连发应忽略`);
  }
});

test("isTypingTarget：输入型元素与可编辑区域识别，非输入元素放行", () => {
  assert.equal(kb.isTypingTarget(null), false);
  assert.equal(kb.isTypingTarget(undefined), false);
  assert.equal(kb.isTypingTarget("input"), false);
  assert.equal(kb.isTypingTarget({ tagName: "DIV" }), false);
  assert.equal(kb.isTypingTarget({ tagName: "input" }), true);
  assert.equal(kb.isTypingTarget({ tagName: "TEXTAREA" }), true);
  assert.equal(kb.isTypingTarget({ tagName: "select" }), true);
  assert.equal(kb.isTypingTarget({ tagName: "SPAN", isContentEditable: true }), true);
  assert.equal(
    kb.isTypingTarget({ tagName: "SPAN", isContentEditable: false, closest: (sel) => (sel.includes("contenteditable") ? {} : null) }),
    true,
    "contenteditable 内部子元素也要拦截",
  );
  assert.equal(
    kb.isTypingTarget({
      tagName: "SPAN",
      closest: () => {
        throw new Error("bad selector");
      },
    }),
    false,
    "closest 抛错不应连带异常",
  );
});

test("anyOverlayOpen：识别 Modal/Lightbox 标记与 aria-modal 对话框", () => {
  assert.equal(kb.anyOverlayOpen(null), false);
  assert.equal(kb.anyOverlayOpen({ querySelector: () => null }), false);
  assert.equal(kb.anyOverlayOpen({ querySelector: () => ({}) }), true);
  const seen = [];
  kb.anyOverlayOpen({ querySelector: (s) => (seen.push(s), null) });
  assert.ok(seen[0].includes('[data-f2-overlay="1"]') && seen[0].includes('[role="dialog"][aria-modal="true"]'));
  assert.equal(
    kb.anyOverlayOpen({
      querySelector: () => {
        throw new Error("boom");
      },
    }),
    false,
  );
});

test("nextShotId：顺序移动、无选中时从头/尾起、到边界停住、空列表返回空串", () => {
  const shots = [{ id: "s1" }, { id: "s2" }, { id: "s3" }];
  assert.equal(kb.nextShotId(shots, "s1", 1), "s2");
  assert.equal(kb.nextShotId(shots, "s2", 1), "s3");
  assert.equal(kb.nextShotId(shots, "s3", 1), "s3", "到最后一镜停住不绕回");
  assert.equal(kb.nextShotId(shots, "s3", -1), "s2");
  assert.equal(kb.nextShotId(shots, "s1", -1), "s1", "到第一镜停住不绕回");
  assert.equal(kb.nextShotId(shots, "", 1), "s1", "没选中时向下从第一镜起");
  assert.equal(kb.nextShotId(shots, "", -1), "s3", "没选中时向上从最后一镜起");
  assert.equal(kb.nextShotId(shots, "gone", 1), "s1", "选中项被删后回落第一镜");
  assert.equal(kb.nextShotId([], "s1", 1), "");
});

test("toggleDraft：有画面才可标；0/空 → 1，1 → 0；无画面拒绝", () => {
  assert.deepEqual(kb.toggleDraft({ image_path: "a.png", image_draft: 0 }), { ok: true, next: 1 });
  assert.deepEqual(kb.toggleDraft({ image_path: "a.png", image_draft: null }), { ok: true, next: 1 });
  assert.deepEqual(kb.toggleDraft({ image_path: "a.png", image_draft: 1 }), { ok: true, next: 0 });
  assert.deepEqual(kb.toggleDraft({ image_path: "", image_draft: 0 }), { ok: false, reason: "no_image" });
  assert.deepEqual(kb.toggleDraft({ image_path: "   " }), { ok: false, reason: "no_image" });
  assert.deepEqual(kb.toggleDraft({}), { ok: false, reason: "no_image" });
});

test("imageCandidates：只取未删除的 image 候选，保持后端顺序（最新在前）", () => {
  const rows = [
    { id: "c1", kind: "image", created_at: "2026-12-25T10:00:00" },
    { id: "c2", kind: "video", created_at: "2026-12-25T09:00:00" },
    { id: "c3", kind: "audio", created_at: "2026-12-25T08:00:00" },
    { id: "c4", kind: "", created_at: "2026-12-25T07:00:00" },
    { id: "c5", kind: "image", deleted_at: "2026-12-25T06:00:00" },
    { id: "c6", kind: "IMAGE" },
    { id: "c7", kind: null },
  ];
  assert.deepEqual(kb.imageCandidates(rows).map((r) => r.id), ["c1", "c4", "c6", "c7"]);
  assert.equal(rows.length, 7, "不修改入参");
});

test("帮助表：与键位一一对应，含全局键与避让说明", () => {
  const shotKeys = kb.SHOT_SHORTCUT_ROWS.map((r) => r.keys);
  assert.deepEqual(shotKeys, ["J", "K", "1 – 4", "Space", "D", "?"]);
  assert.ok(kb.SHOT_SHORTCUT_ROWS.every((r) => r.label && r.hint));
  const globalKeys = kb.GLOBAL_SHORTCUT_ROWS.map((r) => r.keys);
  assert.ok(globalKeys.some((k) => k.includes("K")) && globalKeys.includes("Esc"));
});

test("接入契约：分镜页挂载键盘 hook、帮助弹窗、工具栏入口与输入框避让", () => {
  const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
  const hook = read("src/views/storyboard/useShotKeyboard.ts");
  for (const t of [
    "resolveShotShortcut",
    "hasOverlayOpen",
    "anyOverlayOpen",
    "nextShotId",
    "toggleDraft",
    "imageCandidates",
    "api.shotAssetsList",
    "api.shotAssetAdopt",
    "image_draft: t.next",
    "setVideoOpen",
    "setZoom",
    "setHelpOpen",
    "scrollIntoView",
  ]) {
    assert.ok(hook.includes(t), `useShotKeyboard 应包含 ${t}`);
  }
  assert.ok(hook.includes("window.addEventListener(\"keydown\", onKey)"), "挂 window keydown");

  const page = read("src/views/storyboard/useStoryboardPage.ts");
  assert.ok(page.includes("useShotKeyboard({"), "分镜页装配键盘 hook");
  assert.ok(page.includes("setHelpOpen: s.setHelpOpen"));

  const state = read("src/views/storyboard/useStoryboardState.ts");
  assert.ok(state.includes("helpOpen") && state.includes("setHelpOpen"), "帮助弹窗开关进状态层");

  const modal = read("src/components/storyboard/ShotShortcutsModal.tsx");
  assert.ok(modal.includes("SHOT_SHORTCUT_ROWS") && modal.includes("GLOBAL_SHORTCUT_ROWS"), "帮助弹窗复用键位表");
  assert.ok(modal.includes("输入框"), "帮助里写明输入框避让");

  const editModals = read("src/views/storyboard/sections/shell/SbEditModals.tsx");
  assert.ok(editModals.includes("ShotShortcutsModal") && editModals.includes("helpOpen"), "分镜页渲染帮助弹窗");

  const toolbar = read("src/components/storyboard/SbToolbar.tsx");
  assert.ok(toolbar.includes("onOpenShortcuts") && toolbar.includes("快捷键 ?"), "工具栏有快捷键入口");
  const top = read("src/views/storyboard/sections/shell/SbTopArea.tsx");
  assert.ok(top.includes("onOpenShortcuts={() => setHelpOpen(true)}"), "工具栏按钮打开帮助");

  const card = read("src/components/storyboard/ShotCard.tsx");
  assert.ok(!card.includes("id={`shot-${"), "ShotCard 不再重复挂 shot-id（外层容器已有）");
  const list = read("src/components/storyboard/ShotListArea.tsx");
  assert.ok(list.includes("id={`shot-${s.id}`}"), "列表容器保留 shot-id 作为切镜滚动锚点");

  const kbSrc = read("src/lib/shotKeyboard.ts");
  for (const tag of ['"INPUT"', '"TEXTAREA"', '"SELECT"', "isContentEditable"]) {
    assert.ok(kbSrc.includes(tag), `输入目标避让覆盖 ${tag}`);
  }
  assert.ok(!kbSrc.includes("invoke(") && !kbSrc.includes("../api"), "键位解析纯逻辑不碰 IO");
});
