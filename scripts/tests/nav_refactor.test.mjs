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
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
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

test("首页瘦身：去掉项目墙/回收站/样片卡/演示模板条，保留 Composer/案例", () => {
  const home = read("src/views/ProjectsView.tsx");
  const homeCode = home.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\{\/\*[\s\S]*?\*\/\}/g, "");
  assert.ok(!homeCode.includes("ProjectShelf"), "首页不应再挂项目墙");
  assert.ok(!homeCode.includes("ProjectTrash"), "首页不应再挂回收站");
  assert.ok(!homeCode.includes("DemoStarterCard"), "首页不应再挂样片卡");
  assert.ok(home.includes("ComposerPanel"), "首页应保留一句话建项目");
  assert.ok(!homeCode.includes("TemplateStrip"), "首页演示模板条已删");
  assert.ok(home.includes("HomeRail"), "首页应保留热门案例");
  const sidebar = read("src/components/Sidebar.tsx");
  assert.ok(!sidebar.includes("MOCK_BALANCE") && !sidebar.includes("MOCK_USER"), "侧栏底部账号/漫点死入口已删");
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
  assert.ok(!menu.includes('"jobs"') && !menu.includes('"skills"'), "⋯ 菜单不应重复侧栏的任务/技能包入口");
  assert.ok(menu.includes('"switch"') && menu.includes("切换项目"), "⋯ 菜单应只留切换项目");
  assert.ok(read("src/components/Sidebar.tsx").includes('key: "jobs"') && read("src/components/Sidebar.tsx").includes('key: "skills"'), "侧栏任务/技能包入口必须仍在");
});

test("ISS-004：智能落脚先判镜头再判正文（与注释对齐）", () => {
  const ps = read("src/views/home/ProjectShelf.tsx");
  assert.ok(ps.includes("shotCountOf"), "应读镜头数判「有镜头」");
  assert.ok(ps.includes('return { ws: "storyboard", focus: "storyboard" }'), "有镜头应落分镜制作");
  assert.ok(ps.includes('return { ws: "writing", focus: "script" }'), "有正文无镜头应落剧本创作");
  assert.ok(!ps.includes('String(e.script ?? "").trim())) return "storyboard"'), "不应再有 script→storyboard 旧规则");
});

test("流程精简：演示 mock / 空壳入口清理，旧 multi_asset 规范到 asset_ref", () => {
  const shows = read("src/views/home/mockHomeData/shows.ts");
  assert.ok(!shows.includes("POINT_TASKS") && !shows.includes("WEEKLY_CHALLENGE") && !shows.includes("CREATORS"), "点任务/周挑战/创作者榜死常量应删除");
  assert.ok(!fs.existsSync(path.join(root, "src/views/home/mockHomeData/templates.ts")), "演示模板与余额常量文件应删除");
  assert.ok(!fs.existsSync(path.join(root, "src/views/home/composer/sections/ComposerIdeaCard.tsx")), "灵感卡应删除");
  assert.ok(!fs.existsSync(path.join(root, "src/views/home/composer/sections/ComposerPickModal.tsx")), "点菜器应删除");
  const adv = read("src/views/home/composer/sections/ComposerAdvModal.tsx");
  assert.ok(!adv.includes("ASPECTS") && !adv.includes("画幅"), "高级选项画幅空壳应删除");
  assert.ok(adv.includes("项目名称"), "高级选项保留真实落库的项目名称");
  const derived = read("src/views/casting/useCastingDerived.ts");
  assert.ok(!derived.includes('key: "video"') && !derived.includes("参考视频"), "角色与场景参考视频空壳 tab 应删除");
  const shotView = read("src/components/storyboard/shotView.ts");
  assert.ok(!shotView.includes('multi_asset: "多元素参考"') && !shotView.includes("DRIVE_LABEL"), "多资产图/参考视频驱动选项应从 UI 移除");
  assert.ok(read("src/lib/videoFrames.ts").includes('multi_asset: "按资产参考"'), "旧值应规范到按资产参考口径");
  const toolbar = read("src/views/shoot/sections/ShootToolbar.tsx");
  assert.ok(!toolbar.includes("genAllImages") && !toolbar.includes("onGotoImage"), "拍摄页批量出图跳转空壳应删除");
  const shootBatch = read("src/views/shoot/batchActions.ts");
  const shootActions = read("src/views/shoot/useShootActions.ts");
  assert.ok(!shootBatch.includes("genAllImages") && !shootActions.includes("genAllImages"), "拍摄页 genAllImages 死接线应删除");
  assert.ok(shootBatch.includes("genAllVoices") && shootBatch.includes("genAllVideos"), "拍摄页批量配音/生视频应保留");
  assert.ok(read("src/views/storyboard/useStoryboardActions.ts").includes("async function genAllImages"), "分镜页批量出图主入口应保留");
  // D 组兼容项必须仍在
  assert.ok(fs.existsSync(path.join(root, "src/lib/crew/skillPrefs.ts")), "D1 skillPrefs 必须保留");
  assert.ok(read("src/lib/entryConverge.ts").includes("gotoImageMain"), "D9 gotoImageMain 必须保留");
});

test("B 组四项拍板：红果热榜/参考视频驱动/设置岗位技能残留/灵感模板空壳", () => {
  // B10 红果热榜：专属抓取与解析全部移除，保留本地热门案例兜底
  assert.ok(!fs.existsSync(path.join(root, "src/views/home/liveHome.ts")), "红果热榜抓取解析文件应删除");
  const rail = read("src/views/home/HomeRail.tsx");
  assert.ok(!rail.includes("fetchHotBoard") && !rail.includes("hongguo") && !rail.includes("RefreshCw"), "首页不应再挂红果热榜请求与刷新");
  assert.ok(rail.includes("HOT_SHOWS") && rail.includes("coverFor"), "保留本地热门案例与真实封面兜底");
  assert.ok(!read("src/lib/api/clients/base.ts").includes("httpGetHtml"), "红果热榜专用 HTML 抓取客户端应删除");
  assert.ok(read("src/views/home/mockHome.ts").includes("COVER_POOL") && read("src/views/home/mockHomeData/ideas.ts").includes("GENRES"), "保留 COVER_POOL/GENRES");
  // B6 参考视频驱动与跟随强度：UI 不再暴露，旧字段兼容保留
  assert.ok(!fs.existsSync(path.join(root, "src/components/storyboard/shotControls/sections/RefVideoRow.tsx")), "参考视频驱动行应删除");
  assert.ok(!read("src/components/storyboard/ShotControls.tsx").includes("onPickReference"), "ShotControls 不应再接参考视频选择");
  assert.ok(read("src/lib/api/model/base.ts").includes("reference_video") && read("src/lib/api/model/base.ts").includes("video_drive"), "底层旧字段保留兼容");
  assert.ok(!read("src/views/casting/useCastingDerived.ts").includes('key: "video"'), "选角参考视频 tab 保持移除");
  // 设置页岗位技能残留：设置内无技能入口，但 skillPrefs 与 skill_off 链路保留
  const prefs = read("src/lib/settings/prefs.ts");
  assert.ok(!prefs.includes('group: "skills"') && !prefs.includes('key: "f2studio.crew.skills"'), "设置偏好台账不应再有岗位技能分组与重置入口");
  assert.ok(!read("src/views/settings/panels/AboutPanel.tsx").includes('"skills"'), "关于面板不应再有恢复技能分配按钮");
  assert.ok(!read("src/views/settings/SettingsShell.tsx").includes('key: "crew"'), "设置分组不应有 crew tab");
  assert.ok(fs.existsSync(path.join(root, "src/lib/crew/skillPrefs.ts")), "skillPrefs.ts 必须保留");
  assert.ok(read("src/lib/api/core.ts").includes("disabledStages"), "生成请求 skill_off 链路必须保留");
  // 灵感/模板空壳：真实功能保留，演示空壳与陈旧文案清除
  assert.ok(!read("src/views/home/composer/useComposerActions.ts").includes("抽灵感"), "抽灵感陈旧注释应清理");
  assert.ok(!read("src/views/ProjectsListView.tsx").includes("模板 / 热门案例"), "项目页模板陈旧注释应清理");
  assert.ok(fs.existsSync(path.join(root, "src/views/home/DemoStarterCard.tsx")), "真实可用的示例项目入口应保留");
});

test("项目流程整改二批：失效引导/梗概撞车/提示堆叠/菜单重复/画面风格重复", () => {
  // 1) BGM 空态引导改为真实合成页入口
  const bgm = read("src/views/assets/sections/AssetsBgmGrid.tsx");
  assert.ok(!bgm.includes("去合成页的「配乐」区") && !bgm.includes("去配乐地址"), "失效的配乐区引导应删除");
  assert.ok(bgm.includes("背景音乐") && bgm.includes("去合成页"), "应指向合成页真实「背景音乐」入口");
  // 2) 一句话梗概 vs 故事梗概不撞车
  assert.ok(read("src/views/writing/prep/sections/PrepSettingBar.tsx").includes("一句话点子"), "补充字段应改名避免与故事梗概撞车");
  assert.ok(read("src/views/writing/prep/sections/PrepStoryCard.tsx").includes("故事梗概"), "故事梗概标题保留");
  // 3) 视频比例控件按老板拍板恢复并真实生效（见下一条测试）
  const basic = read("src/views/writing/prep/sections/PrepBasicInfo.tsx");
  assert.ok(basic.includes("选择视频比例") && basic.includes("ASPECT_RATIOS"), "视频比例控件应恢复");
  // 4) StoryboardNotices 合并为可折叠摘要
  const notices = read("src/components/storyboard/StoryboardNotices.tsx");
  assert.ok(notices.includes("<details") && notices.includes("分镜提示"), "多类提示应合并为可折叠摘要");
  assert.ok(notices.includes("imgErr") && notices.includes('imgErr=""'), "关键错误单独常显且折叠区不重复");
  // 5) ⋯ 菜单只留切换项目（侧栏保留任务/技能包）
  const menu = read("src/components/ProjectMenu.tsx").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.ok(!menu.includes("技能包") && !menu.includes('"jobs"'), "⋯ 菜单不再重复侧栏入口");
  assert.equal((menu.match(/role="menuitem"/g) || []).length, 1, "⋯ 菜单只保留一个入口");
  assert.ok(menu.includes("切换项目"), "切换项目保留");
  // 6) WritingView 定稿提示与 ScriptHeader 不重复
  assert.ok(!read("src/views/WritingView.tsx").includes("castingHint"), "WritingView 不再重复下一步按钮提示条");
  assert.ok(!read("src/views/writing/script/useScriptGenerate.ts").includes("onLockChange"), "onLockChange 死链已清理");
  // 7) 世界观弹窗画面风格与项目设定风格库去重，SaveBadge 保持
  const presets = read("src/components/setting/SettingPresets.tsx").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.ok(!presets.includes("画面风格") && presets.includes("SaveBadge") && presets.includes("世界观模板"), "画面风格去重且保留 SaveBadge");
  assert.ok(!read("src/components/setting/presets.ts").includes("STYLE_PRESETS"), "重复的 STYLE_PRESETS 常量应删除");
  assert.ok(fs.existsSync(path.join(root, "src/views/writing/prep/sections/PrepStyleLibrary.tsx")), "项目设定页风格库保留");
});

test("视频比例真实生效：UI→config_json→shot_ratio→payload.ratio，建集双入口互指", () => {
  const basic = read("src/views/writing/prep/sections/PrepBasicInfo.tsx");
  assert.ok(basic.includes("ASPECT_RATIOS") && basic.includes("ratioBox"), "复用现有比例选项与示意图");
  assert.ok(basic.includes("onSaveCfg({ aspect_ratio: r.value })"), "点击比例写入 ProjectConfig.aspect_ratio");
  assert.ok(basic.includes("cfg.aspect_ratio ?? \"9:16\""), "默认 9:16 兜底");
  const prepActions = read("src/views/writing/prep/usePrepActions.ts");
  assert.ok(prepActions.includes("saveProject({ config_json: JSON.stringify(next) })"), "配置整包持久化到 project.config_json");
  assert.ok(read("src/lib/writing/shared/types.ts").includes("aspect_ratio"), "ProjectConfig 保留 aspect_ratio 字段");

  const vf = read("src-tauri/src/videoframe.rs");
  assert.ok(vf.includes("pub const DEFAULT_ASPECT_RATIO: &str = \"9:16\""), "后端默认 9:16");
  assert.ok(vf.includes("pub fn sanitize_ratio") && vf.includes("pub fn project_ratio_of") && vf.includes("pub fn shot_ratio"), "后端有白名单与 shot→episode→project 取比例链路");
  assert.ok(vf.includes("cfg.get(\"aspect_ratio\")") && vf.includes("config_json"), "从 project.config_json 读 aspect_ratio");

  const media = read("src-tauri/src/media.rs");
  assert.ok(!media.includes('"ratio": "9:16"'), "不再写死 9:16 请求体");
  assert.ok(media.includes("build_video_payload(") && media.includes("VideoChannel::TeleaiRef") && media.includes("VideoChannel::Teleai") && media.includes("VideoChannel::Generic"), "三条视频通道共用请求体构造");
  assert.ok(media.includes("crate::videoframe::project_ratio_of(&proj)"), "请求比例取自项目配置");
  assert.ok(media.includes("\"ratio\": ratio,"), "params_snapshot 与结果同步真实比例");
  assert.ok(media.includes("\"ratio\": crate::videoframe::shot_ratio"), "shot_video_refs 同步真实比例");
  assert.ok(read("src/lib/api/model/production.ts").includes("ratio?: string"), "前端 ShotVideoRefsResult 接收 ratio");

  // 建集双入口互指（真实文件：PrepPlanCard + ScriptHeader / EpisodeManageModal）
  const plan = read("src/views/writing/prep/sections/PrepPlanCard.tsx");
  assert.ok(plan.includes("整季批量建集在这里；单集增删、切换去「剧本 → 分集管理」"), "分集规划指向剧本页分集管理");
  const epMgr = read("src/views/writing/sections/EpisodeManageModal.tsx");
  assert.ok(epMgr.includes("需要按规划批量建集：去「项目设定 → 分集规划」"), "分集管理弹窗指向项目设定分集规划");
  const scriptHeader = read("src/views/writing/script/sections/ScriptHeader.tsx");
  assert.ok(scriptHeader.includes("需要按规划批量建集：去「项目设定 → 分集规划」"), "剧本页顶部选择器 tooltip 指向项目设定分集规划");
});

test("角色与场景页整改：去卡片浮现按钮、点卡选中、右侧详情精简且保留真接入操作", () => {
  const card = read("src/views/casting/sections/CastCard.tsx");
  assert.ok(!card.includes(">详情<") && !card.includes(">三视图<"), "卡片浮现的详情/三视图重复按钮应删除");
  assert.ok(card.includes('onClick={open}') && card.includes('ring-2 ring-ember-400/80'), "点卡片直接选中并显示右侧详情");
  assert.ok(read("src/views/casting/sections/CastWall.tsx").includes("selected={String(r.id) === openId}"), "卡墙/列表同步选中态");
  // 场景/道具卡片无同款「详情/三视图」overlay 按钮
  for (const f of ["src/views/assets/sections/AssetCard.tsx", "src/views/assets/sections/AssetsCharacterGrid.tsx"]) {
    const t = read(f);
    assert.ok(!t.includes(">详情<") && !t.includes(">三视图<"), `${f} 无同款冗余 overlay`);
  }

  assert.equal(fs.existsSync(path.join(root, "src/views/casting/sections/ImpactCard.tsx")), false, "§3.73 已整块删除 ImpactCard");

  const drawer = read("src/views/casting/sections/CastDrawer.tsx");
  assert.ok(!drawer.includes("CoverCard"), "重复封面概览卡应删，状态合并到抽屉头部");
  assert.ok(drawer.includes("已采用参考图") && drawer.includes("<LookCard look={look} />"), "头部保留真实字段与完整度状态");
  const look = read("src/views/casting/sections/LookCard.tsx");
  assert.ok(!look.includes("缺下装或鞋时下半身只能靠模型自由发挥") && !look.includes("锚点会原样进入每一集"), "造型长解释句应删");
});

test("角色抽屉 §3.72：候选图仍全删、9 行角色卡恢复、向左加宽左右分栏、图片 contain 完整展示", () => {
  const castFiles = [
    "src/views/casting/sections/CastDrawer.tsx",
    "src/views/casting/sections/CastDetailCards.tsx",
    "src/views/casting/sections/detail/CastSheetCard.tsx",
    "src/views/casting/sections/detail/PromptCard.tsx",
    "src/views/casting/sections/detail/BioCard.tsx",
    "src/views/casting/characterCard.ts",
    "src/views/casting/useCastingState.ts",
    "src/views/casting/useCastingDerived.ts",
    "src/views/casting/useCastingDraft.ts",
    "src/views/casting/useCastingImageActions.ts",
    "src/views/casting/useCastingMiscActions.ts",
    "src/views/CastingView.tsx",
  ];
  for (const f of castFiles) {
    const t = read(f);
    for (const gone of ["候选", "candidate", "rankCandidates", "PhotoCompare", "fromShotPhotos", "photoGroups", "fallbackRefs", "selPhoto", "removePhoto", "showFromShot"]) {
      assert.ok(!t.includes(gone), `${f} 不应残留 ${gone}`);
    }
  }
  assert.equal(fs.existsSync(path.join(root, "src/views/casting/sections/PhotoCompare.tsx")), false, "PhotoCompare 文件已删");

  // 9 行角色信息卡：纯函数 round-trip + 唯一锚点不重复
  const ts = require("typescript");
  const load = (rel, deps = {}) => {
    const js = ts.transpileModule(read(rel), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    }).outputText;
    const mod = { exports: {} };
    new Function("exports", "module", "require", js)(mod.exports, mod, (id) => deps[id] ?? require(id));
    return mod.exports;
  };
  const card = load("src/views/casting/characterCard.ts", { "../../lib/look": load("src/lib/look.ts") });
  const row = {
    id: "c1",
    name: "林渡",
    gender: "male",
    role: "主角",
    identity: "巡夜司文书",
    appearance: "黑发短寸，深灰冲锋衣",
    personality: "外冷内热",
    goal: "查清界门真相",
    sheet_prompt: "男性，二十七八岁，短寸黑发，深灰冲锋衣，黑工装裤，旧跑鞋",
    look_json: JSON.stringify({ gender: "male", age: "二十七八岁", hair: "短寸黑发", top: "深灰冲锋衣", bottom: "黑工装裤", shoes: "旧跑鞋", extras: "左眉旧疤" }),
  };
  const text = card.serializeCharacterCard(row);
  assert.equal(text.split("\n").length, 9, "固定 9 行");
  assert.ok(text.includes("姓名：林渡") && text.includes("性别：男") && text.includes("身份锁："), "全角冒号 + 9 字段齐全");
  assert.ok(!text.includes(row.sheet_prompt), "身份锁不复制 sheet_prompt 全文，避免与提示词区两份相同内容");
  const parsed = card.parseCharacterCard(text);
  assert.equal(parsed.姓名, "林渡");
  assert.equal(parsed.核心动机, "查清界门真相");
  assert.equal(card.serializeCharacterCard({ ...row, ...card.cardToCharacterPatch(text, row) }), text, "保存后重开读回同一份文本");
  const patch = card.cardToCharacterPatch(text.replace("外貌：黑发短寸，深灰冲锋衣", "外貌：银发，白色风衣"), row);
  assert.equal(patch.appearance, "银发，白色风衣");
  assert.equal(patch.sheet_prompt, undefined, "角色卡保存不覆盖 sheet_prompt 唯一锚点");
  assert.equal(JSON.parse(patch.look_json).bottom, "黑工装裤", "既有 look 六项必填不丢");

  const bioBox = read("src/views/casting/sections/detail/BioCard.tsx");
  assert.ok(bioBox.includes("Textarea") && bioBox.includes("SaveBadge") && bioBox.includes("cast-character-card") && bioBox.includes("CHARACTER_CARD_FIELDS"), "9 行角色信息文本框 + 保存状态位");
  const misc = read("src/views/casting/useCastingMiscActions.ts");
  assert.ok(misc.includes("saveCharacterCard") && misc.includes("cardToCharacterPatch") && misc.includes("upsertTracked"), "角色卡保存走既有 tracked 持久化链路");

  const sheetCard = read("src/views/casting/sections/detail/CastSheetCard.tsx");
  assert.ok(sheetCard.includes("object-contain") && !sheetCard.includes("object-cover"), "大图按比例完整展示，不裁切不 cover 截头");
  assert.ok(sheetCard.includes("onZoom") && sheetCard.includes("onGenCasting") && sheetCard.includes("onGenRef") && sheetCard.includes("onUploadStill") && sheetCard.includes("onOpenViews") && sheetCard.includes("onAdopt"), "放大/出三视图/追加/上传/补视角/设为参考全部保留");

  const promptCard = read("src/views/casting/sections/detail/PromptCard.tsx");
  assert.ok(promptCard.includes("cast-anchor-input") && promptCard.includes("Textarea") && promptCard.includes("SaveBadge"), "生图提示词文本框 + 保存状态位");
  assert.ok(promptCard.includes("onSave") && promptCard.includes("onGenerateDesign"), "保存提示词与生成提示词均真接入");

  const sheetActions = read("src/views/casting/useCastingSheetActions.ts");
  assert.ok(sheetActions.includes("sheet_prompt: anchorText") && sheetActions.includes("appearance: anchorText"), "保存同步写 sheet_prompt/appearance");
  assert.ok(sheetActions.includes("upsertTracked"), "提示词保存走字段级跟踪写库");
  assert.ok(sheetActions.includes("lookGate(lookFromCharacter(current))"), "手动保存锚点仍遵守造型闸门");

  const drawer = read("src/views/casting/sections/CastDrawer.tsx");
  assert.ok(drawer.includes("w-[min(1080px,94vw)]"), "抽屉向左加宽，右缘固定");
  assert.ok(drawer.includes("lg:flex-row") && drawer.includes("lg:w-[56%]") && drawer.includes("lg:w-[44%]"), "内部左右分栏，窄屏自动折行");
  const leftAt = drawer.lastIndexOf("左栏 56%");
  const rightAt = drawer.lastIndexOf("右栏 44%");
  assert.ok(leftAt > 0 && rightAt > leftAt, "左栏图片+生图设置+提示词，右栏角色信息+音色");
  assert.ok(
    drawer.indexOf("<CastSheetCard") < drawer.indexOf("<ImageSettingsCard")
    && drawer.indexOf("<ImageSettingsCard") < drawer.indexOf("<PromptCard")
    && drawer.indexOf("<PromptCard") < rightAt,
    "左栏先完整图、图片生成设置、角色设计提示词",
  );
  assert.ok(drawer.indexOf("<CharacterCardBox") > rightAt && drawer.indexOf("<VoiceCard") > rightAt, "右栏 9 行角色信息卡 + 音色卡");
  assert.ok(drawer.includes("lookBlock={lookBlock}"), "头部阻断语保留");
  assert.ok(drawer.includes("删除角色") && drawer.lastIndexOf("删除角色") > rightAt, "删除角色平铺在右栏");
});

test("角色抽屉 §3.73：删更多操作折叠区及跨集下发/音色/影响面，全平铺无 details", () => {
  const castFiles = [
    "src/views/casting/sections/CastDrawer.tsx",
    "src/views/casting/sections/CastCard.tsx",
    "src/views/casting/sections/CastWall.tsx",
    "src/views/casting/sections/CastModals.tsx",
    "src/views/casting/sections/CastDetailCards.tsx",
    "src/views/casting/sections/detail/CastSheetCard.tsx",
    "src/views/casting/sections/detail/PromptCard.tsx",
    "src/views/casting/sections/detail/BioCard.tsx",
    "src/views/casting/useCastingState.ts",
    "src/views/casting/useCastingDerived.ts",
    "src/views/casting/useCastingDraft.ts",
    "src/views/casting/useCastingImageActions.ts",
    "src/views/casting/useCastingMiscActions.ts",
    "src/views/casting/useCastingSheetActions.ts",
    "src/views/CastingView.tsx",
  ];
  for (const f of castFiles) {
    const t = read(f);
    for (const gone of [
      "<details", "更多操作", "ImpactCard", "ApplyAllCard",
      "regenImpact", "castingImpact", "characterApply",
      "impact", "regenBusy", "regenProg", "loadImpact", "候选", "candidate", "PhotoCompare",
    ]) {
      assert.ok(!t.includes(gone), `${f} 不应残留 ${gone}`);
    }
  }
  for (const f of [
    "src/views/casting/sections/ImpactCard.tsx",
    "src/views/casting/sections/ApplyAllCard.tsx",
    "src/views/casting/sections/PhotoCompare.tsx",
  ]) {
    assert.equal(fs.existsSync(path.join(root, f)), false, `${f} 文件已删`);
  }
  const drawer = read("src/views/casting/sections/CastDrawer.tsx");
  assert.ok(drawer.includes("w-[min(1080px,94vw)]") && drawer.includes("lg:flex-row"), "向左加宽与左右分栏保持");
  assert.ok(drawer.includes("<CastSheetCard") && drawer.includes("<PromptCard") && drawer.includes("<CharacterCardBox"), "左图+提示词、右角色信息主区保持");
  assert.ok(drawer.includes("删除角色") && !drawer.includes("details") && !drawer.includes("summary"), "删除角色平铺按钮，无下拉");
});
