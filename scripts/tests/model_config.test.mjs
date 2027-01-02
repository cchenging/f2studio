// 2026-12-29 模型配置页改造单测（最小单功能口径，纯静态 + 纯函数，不触发任何真实请求）
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import { createRequire } from "node:module";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const strip = (s) => s.replace(/\{\/\*[\s\S]*?\*\/\}/g, "").replace(/\/\*[\s\S]*?\*\//g, "");

test("命名与结构：设置页「模型通道」全部改名「模型配置」，网络代理移入底部折叠", () => {
  const shell = read("src/views/settings/SettingsShell.tsx");
  const panel = read("src/views/settings/panels/ModelPanel.tsx");
  assert.ok(shell.includes('label: "模型配置"'), "SettingsShell 分组应改名模型配置");
  assert.ok(!shell.includes("模型通道"), "SettingsShell 不应残留模型通道");
  assert.ok(panel.includes("data-f2-advanced-settings"), "高级设置折叠应存在");
  assert.ok(panel.includes("智能直连：先直连，失败自动转代理"), "智能直连开关应存在");
  assert.ok(panel.includes("已学习的域名路线"), "域名路线状态应存在");
  assert.ok(!strip(panel).includes("网络代理"), "主界面不应再放顶部网络代理整块");
  const app = read("src/App.tsx");
  assert.ok(!app.includes("SettingsDrawer"), "抽屉已撤掉，不应再引用");
  assert.ok(!fs.existsSync(path.join(root, "src/components/SettingsDrawer.tsx")), "SettingsDrawer.tsx 应已删除");
});

test("厂商卡片墙：三态状态点、logo 首字块、就地展开、三步配置", () => {
  const ps = strip(read("src/views/settings/panels/ProviderSection.tsx"));
  for (const k of ["data-f2-vendor", "data-f2-card-state", "data-f2-vendor-detail", "logoColor(", "logoInitial(", "当前模型：", "重置图标", "刷新模型列表", "勾选常用模型", "设为默认模型", "强制直连", "强制代理"]) {
    assert.ok(ps.includes(k), `ProviderSection 缺少 ${k}`);
  }
  assert.ok(!ps.includes("<Modal"), "卡片详情不应弹窗");
  const shared = read("src/views/settings/shared.ts");
  assert.ok(shared.includes('"Xing-Video2.0-Reference"') && shared.includes('"Xing-Video2.1"'), "内置视频目录应同时包含 Reference 与 2.1");
  const caps = read("src/views/settings/modelCapabilities.ts");
  assert.ok(!caps.includes("deprecated: true") && !caps.includes("已弃用（用不了"), "2.1 恢复可选，不再标弃用");
  assert.ok(caps.includes("输入参考") || caps.includes("参考图≤6（Base64 reference_image）+ 首/尾帧"), "Reference 能力文案");
  assert.ok(caps.includes("input.media 仅公网 URL") && caps.includes("frame_public_base"), "2.1 能力文案");
  assert.ok(!caps.includes("支持参考图（定妆/场景/道具）"), "电信图像不得再标支持参考图");
  assert.ok(caps.includes("Subject 参考主体协议未接") && caps.includes("Inpaint 蒙版协议未接"), "Subject/Inpaint 需明确协议未接");
  assert.ok(caps.includes("当前实际均为纯文生图") && caps.includes("非电信 OpenAI 兼容"), "电信纯文生图与非电信区分");
  assert.ok(shared.includes("电信预置三款当前均为纯文生图"), "图像分类提示不再暗示电信支持参考图");
  assert.ok(ps.includes('kind === "video" || kind === "image"'), "设置页图像也展示完整能力说明");
  assert.ok(ps.includes("commitModelState") && ps.includes("至少保留一个勾选模型"), "勾选同步/取消默认回退提示");
  assert.ok(ps.includes("min-h-7 w-full") && ps.includes("justify-between"), "启用开关整行对齐不重叠");
});

test("补充 A：项目内 ⚙ 设置改为全屏浮层复用 PG-10（6 分组 / Esc / X 关闭）", () => {
  const app = read("src/App.tsx");
  assert.ok(app.includes("settingsOverlayOpen ? <SettingsView onClose={closeSettingsOverlay} />"), "应挂载全屏浮层 SettingsView");
  const shell = read("src/app/useAppShell.ts");
  assert.ok(shell.includes("openSettingsOverlay") && shell.includes("closeSettingsOverlay"), "应有浮层开合函数");
  assert.ok(!shell.includes("settingsDrawerOpen") && !shell.includes("openSettingsDrawer"), "不应残留抽屉状态");
  const sh = read("src/views/settings/SettingsShell.tsx");
  for (const g of ["模型配置", "岗位技能", "团队角色", "项目词典", "存储与工程", "关于"]) {
    assert.ok(sh.includes(g), `SettingsShell 缺分组 ${g}`);
  }
  assert.ok(sh.includes('e.key === "Escape"') && sh.includes("onClose"), "复用 Esc / X 关闭");
  assert.ok(sh.includes("fixed inset-0 z-[80]"), "全屏浮层盖住工作区");
});

test("补充 B：就地表单字段齐备（Key / 高级 Base URL / 勾选模型 / 启用开关 / 保存 / 二次确认删除）", () => {
  const ps = strip(read("src/views/settings/panels/ProviderSection.tsx"));
  for (const k of [
    'type="password"',
    "required={!activeRow && needKey}",
    "data-f2-provider-advanced",
    "data-f2-base-url",
    'role="switch"',
    "data-f2-provider-status",
    "data-f2-key-masked",
    "data-f2-key-edit",
    "确认删除",
    "保存后自动检测一次",
    "DangerAction",
  ]) {
    assert.ok(ps.includes(k), `ProviderSection 缺 ${k}`);
  }
  const iDetail = ps.indexOf("data-f2-vendor-detail");
  const iForm = ps.indexOf("data-f2-provider-status");
  assert.ok(iDetail > 0 && iForm > iDetail, "表单应就地展开在卡片下方");
});

test("后端：models_json 走 ensure_columns、logo 抓取、智能代理域名学习与脱敏日志", () => {
  const db = read("src-tauri/src/db.rs");
  assert.ok(db.includes('name: "provider_config"') && db.includes('"models_json"') && db.includes('"proxy_mode"'), "provider_config 白名单应含 models_json / proxy_mode");
  assert.ok(db.includes("CREATE TABLE IF NOT EXISTS provider_config") && db.includes("models_json TEXT"), "建表 SQL 应含 models_json");
  assert.ok(db.includes("ensure_columns(&conn)"), "老库补列应走 ensure_columns");
  const sp = read("src-tauri/src/smart_proxy.rs");
  for (const k of ["smart_proxy.json", "smart_proxy_status", "smart_proxy_set", "learned", "e.is_connect() || e.is_timeout() || e.is_request()", "本次使用代理=", "MODE_AUTO | MODE_DIRECT | MODE_PROXY"]) {
    assert.ok(sp.includes(k), `smart_proxy 缺少 ${k}`);
  }
  assert.ok(sp.includes('json!({ "smart": g.smart, "learned": g.learned })'), "学习文件只存开关与域名结论，不存地址");
  assert.ok(!sp.includes('"智能代理：{url}') && !sp.includes('"代理地址：{url}'), "日志不应打印代理地址");
  const pv = read("src-tauri/src/providers.rs");
  for (const k of ["provider_logo_fetch", "provider_logo_reset", "/favicon.ico", "/logo.svg", "/logo.png", "provider_logos", "models_fetched_at"]) {
    assert.ok(pv.includes(k), `providers.rs 缺少 ${k}`);
  }
  const main = read("src-tauri/src/main.rs");
  for (const k of ["mod smart_proxy;", "smart_proxy::smart_proxy_status", "providers::provider_logo_fetch"]) {
    assert.ok(main.includes(k), `main.rs 未注册 ${k}`);
  }
});

test("补抓机制：老配置打开设置页自动补 logo，已存在则秒回不联网，失败每会话只试一次", () => {
  const pv = read("src-tauri/src/providers.rs");
  assert.ok(pv.includes("fn existing_logo"), "后端应有本地 logo 缓存检查");
  const iExisting = pv.indexOf("existing_logo(&dir, &safe)");
  const iClient = pv.indexOf("let client = build_client", iExisting);
  assert.ok(iExisting > 0 && iClient > iExisting, "provider_logo_fetch 开头应先查已存在文件再建客户端");
  assert.ok(pv.includes('"cached": true'), "命中本地文件应直接返回 ok+path");
  assert.ok(pv.includes("厂商 logo 未抓到："), "抓取失败原因应落日志");
  const sp = strip(read("src/views/settings/settingsProviders.ts"));
  assert.ok(sp.includes("const logoTried = new Set<string>()"), "前端应有模块级每会话已尝试 Set 防护（重开设置页不重复试）");
  assert.ok(sp.includes("const logoPaths = new Map<string, string>()"), "已成功抓到的路径应缓存，重开设置页直接回填");
  const iLoadFor = sp.indexOf("for (const p of list)");
  const iLoadFn = sp.indexOf("const load = useCallback");
  assert.ok(iLoadFn > 0 && iLoadFor > iLoadFn, "load() 完成后应遍历已配置厂商补抓");
  assert.ok(sp.includes("void fetchLogoFor(p)"), "应 fire-and-forget 调 fetchLogoFor");
  assert.ok(sp.includes("const triedThisBase = logoTried.has(key) && logoTriedBase.get(key) === base;") && sp.includes("if (!force && triedThisBase) return false;"), "已尝试过的厂商不再重复抓（同一 Base；手动 force 重试或换 Base 除外）");
});

test("纯函数：勾选模型回落、默认模型、天数缓存、卡片三态、首字色块", async () => {
  const out = path.join(root, "temp", "model_config_pure.cjs");
  const esbuild = createRequire(import.meta.url)(path.join(root, "node_modules/esbuild"));
  await esbuild.build({
    entryPoints: [path.join(root, "src/lib/providerModels.ts")],
    bundle: true,
    format: "cjs",
    platform: "node",
    outfile: out,
    plugins: [{
      name: "stub-api",
      setup(build) {
        build.onResolve({ filter: /^\.\/api$/ }, () => ({ path: "api-stub", namespace: "stub" }));
        build.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
          contents: "export const api = { providers: async () => [] };",
          loader: "js",
        }));
      },
    }],
  });
  const m = createRequire(import.meta.url)(out);
  const all = ["m1", "m2", "m3"];
  assert.deepEqual(m.modelOptionsOf({ models_json: '["m1","m3"]' }, "image", all), ["m1", "m3"]);
  assert.deepEqual(m.modelOptionsOf({ models_json: "" }, "image", all), all, "未勾选回落全列表");
  assert.equal(m.defaultModelOf({ models_json: '["m1","m3"]', model: "m3" }, ["m1", "m3"]), "m3");
  assert.equal(m.defaultModelOf({ models_json: '["m1","m3"]', model: "" }, ["m1", "m3"]), "m1");
  assert.equal(m.cardStateOf(null), "unconfigured");
  assert.equal(m.cardStateOf({ enabled: 1, model: "m1" }), "active");
  assert.equal(m.cardStateOf({ enabled: 1, model: "m1", last_test_ok: 0, last_test_at: "2026-12-29T10:00:00" }), "failed");
  assert.equal(m.logoInitial("中国电信 · 星辰"), "中");
  assert.equal(m.logoInitial("OpenAI"), "O");
  assert.equal(m.logoColor("teleai"), "#2563eb");
  assert.ok(m.fetchedAgoText("").includes("还没拉过"));
  assert.ok(m.lastFailText({ last_test_ok: 0, last_test_at: "2026-12-29T10:00:00", last_test_msg: "超时" }).includes("超时"));
  // 2027-01-01 模型合并/去重/勾选单一事实源纯函数
  assert.deepEqual(
    m.mergeModelChoices(["Xing4.1-Preview"], ["xing4.1-preview", "gpt-4o", "GPT-4O"]),
    ["Xing4.1-Preview", "gpt-4o"],
    "内置目录优先作规范名，大小写不敏感去重",
  );
  assert.deepEqual(m.dedupeModelNames(["a", "A", "b"]), ["a", "b"]);
  assert.deepEqual(m.checkedModelsOf({ models_json: "", model: "m1" }), ["m1"], "老配置把行 model 视为已勾选");
  assert.deepEqual(m.checkedModelsOf({ models_json: "", model: "" }), [], "未勾选不凭空造模型");
  assert.equal(m.currentModelOf({ models_json: '["m1","m2"]', model: "m9" }), "m1", "当前模型必须是已勾选模型");
  assert.deepEqual(m.modelOptionsOf({ models_json: '["m1","m2"]', model: "m9" }, "video", ["m1", "m2", "m9"]), ["m1", "m2"], "未勾选 model 不进候选");
});

test("logo 品牌域名回退：预设 logo_host 优先、本地地址跳过、派生裸域/www 兜底", () => {
  const pv = read("src-tauri/src/providers.rs");
  for (const k of ["fn bare_host", "fn logo_origins", "fn is_loopback_host", "logo_host: Option<String>"]) {
    assert.ok(pv.includes(k), `providers.rs 缺少 ${k}`);
  }
  assert.ok(pv.includes('for p in ["api.", "apihub.", "www."]'), "派生应剥离 api. / apihub. / www. 前缀");
  assert.ok(pv.includes('"https://www.{bare}"'), "应补 www.裸域 候选");
  const fb = pv.indexOf("is_loopback_host(&host_of(&base_url))");
  const fc = pv.indexOf("let candidates = logo_origins", fb);
  assert.ok(fb > 0 && fc > fb, "本地地址应在构造候选/联网前直接返回 ok:false");
  const sh = read("src/views/settings/shared.ts");
  assert.ok(sh.includes("logo_host?: string") && sh.includes('logo_host: "www.deepseek.com"'), "DeepSeek 预设应带 logo_host");
  const sp = strip(read("src/views/settings/settingsProviders.ts"));
  assert.ok(sp.includes("matchVendorKey(VENDORS") && sp.includes("api.logoFetch(key, base, logoHost)"), "前端应解析预设 logo_host 并传给后端");
});

test("logo 首页 HTML 声明解析：固定路径失败后读前 16KB 解析 link rel=icon 并逐个下载", () => {
  const pv = read("src-tauri/src/providers.rs");
  for (const k of ["ICON_HTML_LIMIT: usize = 16 * 1024", "fn read_head_bytes", "fn icon_links_from_html", "fn resolve_icon_url", "fn tag_attrs", "apple-touch-icon", "首页 icon 声明"]) {
    assert.ok(pv.includes(k), `providers.rs 缺少 ${k}`);
  }
  assert.ok(pv.includes("bytes_stream()"), "首页只应流式读前 16KB，不下整页");
  const iFixed = pv.indexOf('for path in ["/favicon.ico", "/logo.svg", "/logo.png"]');
  const iHtml = pv.indexOf("let links = icon_links_from_html", iFixed);
  assert.ok(iFixed > 0 && iHtml > iFixed, "首页 HTML 解析应在固定三路径全失败之后");
  const sh = read("src/views/settings/shared.ts");
  assert.ok(sh.includes('logo_host: "www.teleai.com.cn"'), "teleai 预设应带品牌域名 www.teleai.com.cn");
});

test("预设厂商 logo 补全：全部已知厂商带 logo_host，未配置厂商也按厂商 key 抓一次", () => {
  const sh = read("src/views/settings/shared.ts");
  for (const h of ["openai.com", "qwen.ai", "moonshot.cn", "bigmodel.cn", "siliconflow.cn", "openrouter.ai", "ollama.com", "www.teleai.com.cn", "www.deepseek.com"]) {
    assert.ok(sh.includes(`logo_host: "${h}"`), `shared.ts 缺预设 logo_host ${h}`);
  }
  const sp = strip(read("src/views/settings/settingsProviders.ts"));
  assert.ok(sp.includes("fetchLogoForVendor") && sp.includes("async function fetchLogo(key: string, baseUrl: string, logoHost?: string, force = false)"), "应有通用 fetchLogo 与未配置厂商抓取入口");
  const iV = sp.indexOf("for (const v of VENDORS)");
  const iLoad = sp.indexOf("const load = useCallback");
  assert.ok(iLoad > 0 && iV > iLoad, "load() 内应遍历预设厂商补抓未配置厂商");
  assert.ok(sp.includes("if (!v.logo_host || !v.base) continue;") && sp.includes("if (!configured) void fetchLogoForVendor(v);"), "只对带 logo_host 且未配置的厂商抓取");
  assert.ok(sp.includes("await fetchLogo(v.key, v.base, v.logo_host)"), "未配置厂商文件 key 用厂商 key");
  const ps = strip(read("src/views/settings/panels/ProviderSection.tsx"));
  assert.ok(ps.includes('logos[String(p?.id ?? "")] || logos[v.key]'), "卡片 logo 应支持行 id 或厂商 key 两种 key 查询");
  const pv = read("src-tauri/src/providers.rs");
  assert.ok(pv.includes("host_usable") && pv.includes("&& !host_usable"), "本地 base 但显式 logo_host 非本地时仍允许抓取（Ollama → ollama.com）");
});

test("logo 占位图识别：阿里通用占位图按内容指纹拒绝，dashscope 改用 qwen.ai", () => {
  const pv = read("src-tauri/src/providers.rs");
  for (const k of ["PLACEHOLDER_LOGO_FP", "fn fnv1a64", "fn is_placeholder_logo", "占位图已跳过"]) {
    assert.ok(pv.includes(k), `providers.rs 缺少 ${k}`);
  }
  assert.ok(pv.includes("0xbb79_dcdc_82d7_4913"), "应记录阿里占位图指纹");
  const iGuard = pv.indexOf("if is_placeholder_logo(bytes)");
  const iPng = pv.indexOf('b"\\x89PNG\\r\\n\\x1a\\n"', iGuard);
  assert.ok(iGuard > 0 && iPng > iGuard, "sniff_logo 应先拒绝占位图再识别格式");
  const sh = read("src/views/settings/shared.ts");
  assert.ok(sh.includes('logo_host: "qwen.ai"') && !sh.includes("tongyi.aliyun.com") && !sh.includes('logo_host: "tongyi.ai"'), "dashscope 预设应改用 qwen.ai");
});

test("自定义厂商 logo 自动获取：失焦/保存触发，状态位三态 + 重试绕过会话去重", () => {
  const sp = strip(read("src/views/settings/settingsProviders.ts"));
  for (const k of ["async function fetchLogoForCustom", "force = false", "logoBusy", "logoTriedBase", "if (!force && triedThisBase) return false;"]) {
    assert.ok(sp.includes(k), `settingsProviders.ts 缺少 ${k}`);
  }
  assert.ok(sp.includes("setLogoBusy((m) => ({ ...m, [key]: true }))"), "抓取中应设置 busy 状态");
  const ps = strip(read("src/views/settings/panels/ProviderSection.tsx"));
  for (const k of ["data-f2-logo-state", "data-f2-logo-retry", "正在获取图标", "已获取图标", "未获取到图标，已回落首字块"]) {
    assert.ok(ps.includes(k), `ProviderSection.tsx 缺少 ${k}`);
  }
  assert.ok(ps.includes('v.key === "custom" && baseInput.trim()'), "点保存时应先静默抓一次");
  assert.ok(ps.includes("if (v.key === \"custom\") void fetchLogoForCustom(activeRow, baseInput.trim())"), "Base URL 失焦应触发自动抓取");
  assert.ok(ps.includes("fetchLogoForCustom(activeRow, baseInput.trim(), true)"), "重试按钮应传 force=true 绕过 logoTried");
  const us = strip(read("src/views/settings/useSettings.ts"));
  assert.ok(us.includes("fetchLogoForCustom: providers.fetchLogoForCustom") && us.includes("logoBusy: providers.logoBusy"), "useSettings 应透传 logoBusy 与 fetchLogoForCustom");
});

test("模型配置页改造 6 项：添加入口 / 排序 / 图标透明底 / 项目内左缝 / 模型选择器接线", async () => {
  const ps = strip(read("src/views/settings/panels/ProviderSection.tsx"));
  for (const k of [
    "data-f2-add-model",
    "添加模型",
    "data-f2-provider-name",
    "function createdMsOf",
    "createdMsOf(b) - createdMsOf(a)",
    "[...configured, ...presets]",
    "if (isAdd) setOpenKey(\"\")",
    'backgroundColor: logo ? "transparent" : logoColor(v.key)',
    'backgroundColor: formLogo ? "transparent" : logoColor("custom")',
  ]) {
    assert.ok(ps.includes(k), `ProviderSection 缺少 ${k}`);
  }
  const app = read("src/App.tsx");
  assert.ok(!app.includes('inProjectWs ? " pl-3" : ""'), "侧栏常驻后不应再补隐藏侧栏的 pl-3 左缝（2026-12-30）");
  assert.ok(app.includes("<ModelSelector projectId={projectId} ws={ws} />"), "流程条右侧应挂模型选择器");
  assert.ok(app.includes("setCurrentProjectId(projectId ?? \"\")"), "应把当前项目同步给模型选择器");
  const ms = read("src/components/ModelSelector.tsx");
  for (const k of ["data-f2-model-selector", "data-f2-model-panel", "data-f2-model-tab", "data-f2-model-option", "data-f2-model-auto", "data-f2-model-row", "data-f2-model-default-badge", "pageKindOf", "setSelection", "getSelection"]) {
    assert.ok(ms.includes(k), `ModelSelector 缺少 ${k}`);
  }
  const sel = read("src/lib/modelSelector.ts");
  for (const k of ["f2studio.model.sel", "export function resolveProviderId", "export function resolveForCurrent", "export function activeChannelOf", "export function pageKindOf"]) {
    assert.ok(sel.includes(k), `modelSelector 缺少 ${k}`);
  }
  for (const f of ["src/lib/api/clients/llm.ts", "src/lib/api/clients/media.ts", "src/lib/api/clients/production.ts", "src/lib/api/clients/render.ts"]) {
    assert.ok(read(f).includes("resolveForCurrent("), `${f} 未接模型选择器注入 provider_id`);
  }
  const sf = read("src/components/SubmitForecast.tsx");
  assert.ok(sf.includes("useSelectionTick") && sf.includes("getSelection(project.id, kind)"), "SubmitForecast 应跟随模型选择器同步变化");
  const ch = read("src/lib/channels.ts");
  assert.ok(ch.includes("activeChannelOf(rows, kind, selectedId)"), "通道摘要应按选中通道解析");

  // 纯函数：排序辅助与选择解析
  const out = path.join(root, "temp", "model_selector_pure.cjs");
  const esbuild = createRequire(import.meta.url)(path.join(root, "node_modules/esbuild"));
  await esbuild.build({
    entryPoints: [path.join(root, "src/lib/modelSelector.ts")],
    bundle: true,
    format: "cjs",
    platform: "node",
    outfile: out,
    external: ["react"],
  });
  const m = createRequire(import.meta.url)(out);
  const rows = [
    { id: "t1", kind: "text", enabled: 1, priority: 5, name: "A", model: "m1" },
    { id: "t2", kind: "text", enabled: 1, priority: 1, name: "B", model: "m2" },
    { id: "i1", kind: "image", enabled: 1, priority: 1, name: "C", model: "img" },
  ];
  assert.deepEqual(m.enabledChannels(rows, "text").map((p) => p.id), ["t2", "t1"], "启用通道按优先级升序");
  assert.equal(m.activeChannelOf(rows, "text", "").id, "t2", "未选按优先级第一条");
  assert.equal(m.activeChannelOf(rows, "text", "t1").id, "t1", "选中通道优先");
  assert.equal(m.activeChannelOf(rows, "text", "missing").id, "t2", "选中失效回落优先级");
  assert.equal(m.resolveProviderId("", "text", "explicit"), "explicit", "显式 provider_id 最优先");
  assert.equal(m.resolveProviderId("", "text"), undefined, "无项目无显式时返回 undefined（后端自动）");
  assert.equal(m.pageKindOf("writing"), "text");
  assert.equal(m.pageKindOf("shoot"), "video");
});

test("模型粒度切换：providerId::model 存储、默认/非默认模型行、chip 模型名与默认角标、生成请求带 model_override", async () => {
  // 静态：后端各生成命令都加了 model_override 透传
  const llm = read("src-tauri/src/llm.rs");
  assert.ok(
    llm.includes("model_override: Option<String>") &&
      llm.includes("pick_text_cfg(&state, provider_id.as_deref(), model_override.as_deref())"),
    "llm_generate 应透传 model_override",
  );
  assert.ok(llm.includes("fn pick_text_cfg_in") && llm.includes("fn norm_model_override"), "llm 应有可单测的 cfg 解析与空串防空");
  const media = read("src-tauri/src/media.rs");
  for (const k of ["fn pick_cfg_in(", "fn norm_model_override", "pub model_override: Option<String>"]) {
    assert.ok(media.includes(k), `media.rs 缺少 ${k}`);
  }
  assert.ok(
    media.includes("pub async fn image_generate(") &&
      media.includes("pub async fn video_generate(") &&
      media.includes("pub async fn tts_generate("),
    "media 生图/生视频/配音命令应存在",
  );
  for (const k of ["image_generate_core(", "video_generate_core(", "shot_image_edit_core(", "asset_image_generate(", "asset_sheet_generate("]) {
    assert.ok(media.includes(k), `media.rs 缺少 ${k}`);
  }
  const voice = read("src-tauri/src/voice.rs");
  assert.ok(voice.includes("model_override: Option<String>") && voice.includes("model_override,"), "voice_preview 应透传 model_override");
  const cost = read("src-tauri/src/cost.rs");
  assert.ok(cost.includes("model_override: Option<String>") && cost.includes("price_from_row(&row)"), "cost_quote 应接受 model_override 但计价逻辑不变");
  const task = read("src-tauri/src/task.rs");
  assert.ok((task.match(/g\("model_override"\)/g) ?? []).length >= 4, "task replay 应把 model_override 透传给下游");
  const recipe = read("src-tauri/src/shot_recipe.rs");
  assert.ok(recipe.includes("model_override: Option<String>") && recipe.includes('text(&req, "model_override")'), "shot_recipe 应接受/抽取 model_override");

  // 静态：前端选择器与 chip
  const ms = read("src/components/ModelSelector.tsx");
  for (const k of ["data-f2-model-row", "data-f2-model-row-default=", "data-f2-model-default-badge", "setSelection(projectId, tab, String(p.id)", "data-f2-model-override"]) {
    assert.ok(ms.includes(k), `ModelSelector 缺少 ${k}`);
  }
  const selSrc = read("src/lib/modelSelector.ts");
  for (const k of ['const SEP = "::"', "parseSelectionRaw", "setSelection", "getSelection", "resolveSelection", "modelValidForChannel", "setChannelSnapshot"]) {
    assert.ok(selSrc.includes(k), `modelSelector 缺少 ${k}`);
  }
  for (const f of ["src/lib/api/clients/llm.ts", "src/lib/api/clients/media.ts", "src/lib/api/clients/production.ts", "src/lib/api/clients/render.ts", "src/lib/api/clients/cost.ts"]) {
    assert.ok(read(f).includes("model_override"), `${f} 应透传 model_override`);
  }

  // 运行时：存储格式、旧值兼容、兜底规则
  const out = path.join(root, "temp", "model_selector_model_pure.cjs");
  const esbuild = createRequire(import.meta.url)(path.join(root, "node_modules/esbuild"));
  globalThis.localStorage = {
    store: {},
    getItem(k) {
      return Object.prototype.hasOwnProperty.call(this.store, k) ? this.store[k] : null;
    },
    setItem(k, v) {
      this.store[k] = String(v);
    },
    removeItem(k) {
      delete this.store[k];
    },
  };
  globalThis.window = { addEventListener() {}, removeEventListener() {}, dispatchEvent() {} };
  await esbuild.build({
    entryPoints: [path.join(root, "src/lib/modelSelector.ts")],
    bundle: true,
    format: "cjs",
    platform: "node",
    outfile: out,
    external: ["react"],
  });
  const m = createRequire(import.meta.url)(out);
  m.setCurrentProjectId("p1");
  m.setSelection("p1", "text", "prov_a", "B");
  assert.equal(localStorage.getItem("f2studio.model.sel.p1.text"), "prov_a::B", "存储格式应为 providerId::model");
  assert.deepEqual(m.getSelection("p1", "text"), { providerId: "prov_a", model: "B" });
  localStorage.setItem("f2studio.model.sel.p1.text", "prov_old");
  assert.deepEqual(m.getSelection("p1", "text"), { providerId: "prov_old", model: "" }, "旧值无 :: 按通道+默认解析");
  assert.equal(m.resolveForCurrent("text").providerId, "prov_old");
  assert.equal(m.resolveForCurrent("text").model, undefined, "旧值模型为空 → 不传 override");

  const rows = [{ id: "prov_a", kind: "text", enabled: 1, priority: 1, name: "A", model: "A", models_json: '["A","B"]' }];
  m.setChannelSnapshot(rows);
  m.setSelection("p1", "text", "prov_a", "B");
  assert.deepEqual(m.resolveSelection("p1", "text"), { providerId: "prov_a", model: "B" }, "勾选模型应透传 override");
  m.setSelection("p1", "text", "prov_a", "Z");
  assert.deepEqual(m.resolveSelection("p1", "text"), { providerId: "prov_a" }, "模型不在 models_json 且非默认 → 回退通道默认");
  m.setSelection("p1", "text", "prov_gone", "B");
  assert.deepEqual(m.resolveSelection("p1", "text"), {}, "记忆通道已删除 → 回退自动优先级");
  m.setChannelSnapshot([{ ...rows[0], enabled: 0 }]);
  m.setSelection("p1", "text", "prov_a", "B");
  assert.deepEqual(m.resolveSelection("p1", "text"), {}, "记忆通道已禁用 → 回退自动优先级");
  assert.deepEqual(m.activeSelectionOf(rows, "text", { providerId: "prov_a", model: "Z" }), { channel: rows[0], model: "" }, "activeSelectionOf 同样兜底模型");

  // 运行时（mock invoke）：切非默认模型后生成请求带 model_override
  const out2 = path.join(root, "temp", "model_selector_invoke.cjs");
  await esbuild.build({
    stdin: {
      contents: 'export { llm } from "./src/lib/api/clients/llm.ts"; export * as sel from "./src/lib/modelSelector.ts";',
      resolveDir: root,
      loader: "ts",
    },
    bundle: true,
    format: "cjs",
    platform: "node",
    outfile: out2,
    external: ["react"],
    plugins: [
      {
        name: "stub-core",
        setup(b) {
          b.onResolve({ filter: /^\.\.\/core$/ }, () => ({ path: "stub-core", namespace: "stub" }));
          b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
            contents:
              'export const TAURI = false; export const skillOffArg = () => null; export const invoke = async (cmd, args) => { (globalThis.__calls = globalThis.__calls || []).push({ cmd, args }); return {}; };',
            loader: "js",
          }));
        },
      },
    ],
  });
  const bundle = createRequire(import.meta.url)(out2);
  globalThis.__calls = [];
  bundle.sel.setCurrentProjectId("p1");
  bundle.sel.setChannelSnapshot(null);
  bundle.sel.setSelection("p1", "text", "prov_a", "B");
  await bundle.llm.generate("topic", {});
  assert.equal(globalThis.__calls.length, 1);
  assert.equal(globalThis.__calls[0].cmd, "llm_generate");
  assert.equal(globalThis.__calls[0].args.provider_id, "prov_a");
  assert.equal(globalThis.__calls[0].args.model_override, "B", "切非默认模型后生成请求应带 model_override");
  globalThis.__calls = [];
  bundle.sel.setSelection("p1", "text", "prov_a", "");
  await bundle.llm.generate("topic", {});
  assert.equal(globalThis.__calls[0].args.model_override, null, "选通道默认模型时 model_override 应为 null");
});

test("文档记录：接力 3.40 / 3.42 节 + 审计 §3.10 现状注记", () => {
  const hand = read("docs/F2Studio_接力_20261210.md");
  assert.ok(hand.includes("### 3.40 模型配置页改造"), "接力文档缺 3.40 节");
  assert.ok(hand.includes("### 3.42 模型配置厂商 logo 补抓机制"), "接力文档缺 3.42 节");
  assert.ok(hand.includes("HTTP 401") && hand.includes("HTTP 404") && hand.includes("HTTP 403"), "接力 3.42 应记录抓取失败原因");
  const audit = read("docs/F2Studio_功能审计_20261228.md");
  assert.ok(audit.includes("已改名「模型配置」") && audit.includes("现状注记（2026-12-29 模型配置页改造）"), "审计 §3.10 缺现状注记");
  assert.ok(audit.includes("logo 补抓（2026-12-30）"), "审计 §3.10 缺 logo 补抓注记");
  assert.ok(hand.includes("### 3.48 模型配置页改造 6 项"), "接力文档缺 3.48 节");
  assert.ok(audit.includes("模型配置页改造 6 项（2026-12-30，接力 3.48）"), "审计 §3.10 缺 3.48 注记");
  assert.ok(hand.includes("### 3.49 模型选择器整改 · 模型粒度切换"), "接力文档缺 3.49 节");
  assert.ok(audit.includes("模型粒度切换（2026-12-30，接力 3.49）"), "审计 §3.10 缺 3.49 注记");
  assert.equal((audit.match(/^\| ISS-0/gm) ?? []).length, 38, "ISS 编号不许动");
});
