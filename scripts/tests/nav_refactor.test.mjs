// 2026-12-29 导航重构单测（静态 + 纯函数口径）：
// 1) 侧栏「项目」独立菜单 + 首页瘦身（项目墙/回收站/样片卡迁到 ProjectsListView）
// 2) 项目工作区全铺开：全局侧栏隐藏、左上角「首页 + 项目名」、右上角常驻 ⚙ 设置 + ⋯ 菜单
// 3) 防丢项目：inProject 记录 + f2-goto 带 projectId 回到同一项目同一步骤
// 4) ISS-004 智能落脚与注释对齐（先判镜头，再判正文）
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");

test("侧栏：全局区在「首页」后加「项目」菜单", () => {
  const sb = read("src/components/Sidebar.tsx");
  assert.ok(sb.includes('key: "projects-list"'), "Sidebar 缺 projects-list 菜单");
  const iHome = sb.indexOf('key: "projects"');
  const iList = sb.indexOf('key: "projects-list"');
  const iArt = sb.indexOf('key: "art"');
  assert.ok(iHome >= 0 && iList > iHome && iArt > iList, "项目菜单应排在首页之后、资产库之前");
  assert.ok(sb.includes("label: \"项目\""), "项目菜单 label 应为「项目」");
});

test("项目页：ProjectShelf + 回收站 + 样片卡 + 0 项目空态", () => {
  const pv = read("src/views/ProjectsListView.tsx");
  assert.ok(pv.includes("ProjectShelf"), "项目页应含项目墙");
  assert.ok(pv.includes("ProjectTrash"), "项目页应含回收站弹窗");
  assert.ok(pv.includes("DemoStarterCard"), "项目页应含样片卡");
  assert.ok(pv.includes("回收站"), "项目页应有回收站入口");
  assert.ok(pv.includes("去首页"), "空态引导应指向首页新建项目");
  assert.ok(pv.includes("还没有项目"), "项目页应有 0 项目空态文案（ISS-005）");
});

test("首页瘦身：去掉项目墙/回收站/样片卡，保留 Composer/模板/案例", () => {
  const home = read("src/views/ProjectsView.tsx");
  const homeCode = home.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\{\/\*[\s\S]*?\*\/\}/g, "");
  assert.ok(!homeCode.includes("ProjectShelf"), "首页不应再挂项目墙");
  assert.ok(!homeCode.includes("ProjectTrash"), "首页不应再挂回收站");
  assert.ok(!homeCode.includes("DemoStarterCard"), "首页不应再挂样片卡");
  assert.ok(home.includes("ComposerPanel"), "首页应保留一句话建项目");
  assert.ok(home.includes("TemplateStrip"), "首页应保留模板条");
  assert.ok(home.includes("HomeRail"), "首页应保留热门案例");
});

test("进项目不隐藏菜单：全局侧栏常驻 + 无左上角项目条 + 右上角 设置/⋯", () => {
  const app = read("src/App.tsx");
  assert.ok(!app.includes("{!inProjectWs ?"), "项目工作区不应再隐藏 Sidebar（2026-12-30 用户拍板：进入不隐藏菜单）");
  assert.ok(app.includes("<Sidebar"), "全局侧栏应常驻");
  assert.ok(!app.includes("data-f2-project-bar"), "左上角「首页 + 项目名」条应已去掉（2026-12-30 用户拍板 B）");
  assert.ok(app.includes("openSettingsOverlay"), "缺 ⚙ 设置入口");
  assert.ok(app.includes("<ProjectMenu"), "缺 ⋯ 菜单");
  assert.ok(app.includes("settingsOverlayOpen ? <SettingsView"), "⚙ 设置应以全屏浮层复用 PG-10 设置页");
  assert.ok(!app.includes("SettingsDrawer"), "应已撤掉右侧抽屉");
  assert.ok(!fs.existsSync(path.join(root, "src/components/SettingsDrawer.tsx")), "SettingsDrawer.tsx 应已删除");
  const shell = read("src/app/useAppShell.ts");
  assert.ok(shell.includes("openSettingsOverlay") && shell.includes("inProject.remember"), "打开设置前应记下项目+步骤");
  assert.ok(shell.includes("closeSettingsOverlay") && shell.includes("inProject.enter"), "关闭设置后应恢复项目+步骤");
});

test("防丢项目：inProject 记录 + f2-goto 带 projectId + 回到同一项目同一步骤", () => {
  const store = read("src/store.tsx");
  assert.ok(store.includes("inProject"), "store 应有 inProject 上下文");
  assert.ok(store.includes("remember:"), "inProject 应有 remember");
  assert.ok(store.includes("back:"), "inProject 应有 back");
  assert.ok(store.includes("projectId: sess.pid"), "back 应派发带 projectId 的 f2-goto");
  const shell = read("src/app/useAppShell.ts");
  assert.ok(shell.includes("PROJECT_WORKSPACES"), "应有项目工作区列表");
  assert.ok(shell.includes("openProjectMenu"), "应有 ⋯ 菜单处理");
  assert.ok(shell.includes("settingsOverlayOpen"), "应有设置浮层状态");
  const menu = read("src/components/ProjectMenu.tsx");
  assert.ok(menu.includes('"jobs"') && menu.includes('"skills"') && menu.includes('"switch"'), "⋯ 菜单应含任务/技能包/切换项目");
  assert.ok(menu.includes("切换项目"), "⋯ 菜单应有切换项目");
});

test("ISS-004：智能落脚先判镜头再判正文（与注释对齐）", () => {
  const ps = read("src/views/home/ProjectShelf.tsx");
  assert.ok(ps.includes("shotCountOf"), "应读镜头数判「有镜头」");
  assert.ok(ps.includes('return { ws: "storyboard", focus: "storyboard" }'), "有镜头应落分镜制作");
  assert.ok(ps.includes('return { ws: "writing", focus: "script" }'), "有正文无镜头应落剧本创作");
  assert.ok(!ps.includes('String(e.script ?? "").trim())) return "storyboard"'), "不应再有 script→storyboard 旧规则");
});
