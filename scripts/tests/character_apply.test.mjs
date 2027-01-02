// G-08 跨集批量下发契约单测：后端命令注册、前端接线、二次确认与台账撤销
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");

test("后端注册了预览 / 下发 / 撤销三个命令，且写命令受只读锁保护", () => {
  const main = read("src-tauri/src/main.rs");
  assert.ok(main.includes("mod character_apply;"));
  assert.ok(main.includes("character_apply::character_apply_preview"));
  assert.ok(main.includes("character_apply::character_apply_all"));
  assert.ok(main.includes("character_apply::character_apply_undo"));

  const src = read("src-tauri/src/character_apply.rs");
  assert.ok(src.includes("crate::assets::character_ids"), "按镜头 character_ids 判定受影响镜头");
  assert.ok(src.includes("is_readonly()"), "下发与撤销必须拦截只读实例");
  assert.ok(src.includes("wc::record("), "下发必须落 working_changes 台账");
  assert.ok(src.includes("character_apply_all"), "台账 change_type 需可识别");
});

test("影响面统计排除软删镜头与别的工程", () => {
  const src = read("src-tauri/src/character_apply.rs");
  assert.ok(src.includes("ep_ids.contains(&ep)"), "镜头必须归属当前工程的集");
  assert.ok(src.includes("deleted_at"), "软删镜头不计入影响面");
  assert.ok(src.includes("shots") && src.includes("episodes"), "返回集数与镜数");
});

test("前端 API 客户端与 mock 已接线", () => {
  const client = read("src/lib/api/clients/character.ts");
  assert.ok(client.includes("character_apply_preview"));
  assert.ok(client.includes("character_apply_all"));
  assert.ok(client.includes("character_apply_undo"));
  const api = read("src/lib/api.ts");
  assert.ok(api.includes("./api/clients/character"));
  assert.ok(api.includes("...character"));
  const mock = read("src/lib/mock/invokeHandlers/characterApply.ts");
  assert.ok(mock.includes("character_apply_preview") && mock.includes("character_apply_undo"));
  const inv = read("src/lib/mock/invoke.ts");
  assert.ok(inv.includes("hitCharacterApply"));
});

test("§3.73 角色页已移除跨集下发 UI，后端与客户端契约保留不改", () => {
  assert.equal(fs.existsSync(path.join(root, "src/views/casting/sections/ApplyAllCard.tsx")), false, "角色页 ApplyAllCard 已删");
  const drawer = read("src/views/casting/sections/CastDrawer.tsx");
  assert.ok(!drawer.includes("ApplyAllCard") && !drawer.includes("characterApply"), "抽屉不再挂载跨集下发");
  assert.ok(drawer.includes("<CharacterCardBox") && drawer.includes("<PromptCard"), "角色信息与提示词主区保持");
});
