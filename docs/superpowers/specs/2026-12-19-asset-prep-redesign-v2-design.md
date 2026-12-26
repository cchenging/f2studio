# 资产筹备页重构 v2 — 设计文档

日期：2026-12-19
状态：待用户审定
范围：`CastingView.tsx`（资产筹备工作区）、`AssetLite.tsx`（场景/道具/参考视频库三子页）、`CrewPanel.tsx`（剧组工作群）、`media_lib.rs`（一处白名单）

---

## 1. 用户报告的三个问题

1. 场景和道具有定妆图，页面卡片仍是空白。
2. 参考视频库为什么一点就跳转到资产库。
3. 需要结合 PRD 重新设计资产筹备页、AI 对话与剧组群，删掉多余内容。

## 2. 根因（已核实，非推测）

### 2.1 有图不回显：数据源用错

`AssetLite.tsx` 的 `load()` 用 `api.list(kind, "project_id", projectId)` → 后端 `db_list`，返回 `location` / `prop` 的**原始表行**。这两张表的列只有：

```
id, project_id, name, appearance, created_at, updated_at,
atmosphere | func_desc, ref_images, sheet_prompt, views_json
```

**没有 `adopted_path` 列。** 于是：

- `String(r.adopted_path ?? "").trim()` 恒为空 → `img` 恒 `undefined`
- `ready` 恒 `false`
- 卡片渲染分支恒走「待出图/视频」文字

后端本来就有专用命令 `assets::asset_list`（`assets.rs:624`，内部 `list_with_status`），会给每行挂 `adopted_path / prompt_ready / casting_adopted / photo_count / ready / missing`，且 `main.rs:176` 已注册，前端 `api.assetList` 已封装。角色页用了它，所以角色有图；场景/道具没用，所以全空。

现场证据（CDP 截图，2026-12-19 18:36）：道具页 4 张卡全空白，而库中 4 个道具各有 1 张 adopted 定妆图；角色页同机截图有图。

### 2.2 视频库跳资产库：页面上只剩跳转按钮

视频是导入物，`canGen = kind !== "video"` 为 false，生成类按钮全部隐藏。该页可点元素只剩：

- 顶栏「+」，`title="新建（去资产库）"` → `f2-goto` `detail: "art"`
- 抽屉底部「去资产库」→ `f2-goto` `detail: "art"`（`AssetLite.tsx:341`、`508`）

页面本身零就地动作，用户点任何东西都被弹到资产库。

## 3. 需求决定（本轮问答已确认）

| # | 决定 | 结论 |
|---|---|---|
| 1 | 参考视频库定位 | **就地成库**：页内上传本地 MP4，按「角色动态神态 / 运镜 / 动作」三类陈列，不再跳资产库 |
| 2 | 「已就绪」判定 | **有定妆图即就绪**；「出图 N」只统计真没图的；提示词缺失另给轻量提示，不拦使用 |
| 3 | 多视角深度 | 卡上 1 张封面；详情面板内横向视角缩略条 + 「补视角 / 换基准」+「上传实拍图」 |
| 4 | 剧组群范围 | 全量对齐 PRD §5.1：聚焦胶囊跟随选中、@工位、失败/待处理卡就地处理、手动改动沉系统消息、档位切换；输入框保留但标注未接通 |
| 5 | 顶栏 | 4 子 Tab + 搜索 + 「自动分析」+ 「出图 N」+ 「仅看缺项」+ 画风只读指示 + 右侧「下一步：做分镜」；不设「全自动成片」（剧本页 `WritingView.tsx:2002` 已有唯一入口） |
| 6 | 「仅看本集」 | **不做**，改为「仅看缺项」 |

## 4. 事实纠正（原 PRD 与实际后端不一致，按实际实现）

### 4.1 「审批卡就地通过」不存在审批通道

`task.rs` 中 `action_required` 的语义是：可重试的配置类错误（`task.rs:285`），或启动时把遗留 `running/queued` 标出来（`task.rs:322`）。系统没有任何「人审批后放行」的命令。

因此剧组群卡片给的是 **「重试」（`task_retry`）+「取消」（`task_cancel`）+ 失败原因**，不摆点了没反应的「审定通过」。PRD 该条按后端能力降级，并在 UI 上直说「这批任务停住了，原因如下」。

### 4.2 「仅看本集」没有数据基础

`character` / `location` / `prop` / `media_asset` 四张表只有 `project_id`，无 `episode_id`；`shot_assets` 挂在 `shot_id` 上且没有 `asset_id`。资产是**项目级全剧复用**，按集过滤无从计算。改为「仅看缺项」。

### 4.3 页内上传 MP4 必须动后端一行

`media_lib::KINDS` 只有 `["bgm","sfx","opening","ending","transition"]`（`media_lib.rs:10`），`media_import` 校验不在白名单即报错。要让页内上传视频，需把 `"video"` 加入 `KINDS`。旧 spec 中「不改后端」约束到此作废。

三类视频不新增数据库字段，用 `media_asset.tags` 承载（`pose` / `camera` / `action`），表结构不动。

## 5. 数据口径

### 5.1 四类统一走 asset_list

| 类型 | 数据源 | 封面 | 就绪判定（前端自算） | 备注字段 |
|---|---|---|---|---|
| location | `api.assetList("location", projectId)` | `adopted_path` | `adopted_path` 非空 | `atmosphere` |
| prop | `api.assetList("prop", projectId)` | `adopted_path` | `adopted_path` 非空 | `func_desc` |
| video | `api.mediaList("video")` | 无封面，用 `<video>` 首帧 | `path` 非空 | `note` |
| character | 维持现状（已正确） | — | — | — |

`ready` 不再用后端的 `prompt_ready && casting_adopted`，前端改为 `!!adopted_path`，与决定 2 一致。后端 `readiness()` 不改。

### 5.2 缺项三分类（「仅看缺项」筛选项）

- **无图**：`adopted_path` 为空
- **无提示词**：`sheet_prompt` 为空（或 `prompt_ready` 为 false）
- **未处理**：`missing` 非空（后端已返回）

### 5.3 视角刻度（签名细节的数据来源）

`asset_list` 已返回 `photo_count`；详情面板再按 `view_key` 聚合 `asset_photos` 得到各视角有无。卡面上只用 `photo_count` 画刻度点，不额外请求。

## 6. 视觉方向（unslop 五行）

- **Product**：一个人把小说改成漫剧，在这页给角色、场景、道具定妆，然后交给分镜与成片。
- **Character**：克制、精确、有点冷。
- **World**：片场与暗房。场记板、镜号、胶片、暗房安全灯。中性色偏冷灰（沿用现有 ink 冷蓝灰），强调色用 ember 橙，等于暗房红灯，只照在需要动手的地方。
- **Moments**：① 定妆图本身。它是屏幕上唯一带色彩、带光的东西，所以所有 chrome 必须退成灰，不许跟图抢；② 剧组群的任务播报，做成一条竖直细线串起来的场记时间轴，而不是一堆气泡卡片。
- **Signature**：卡片封面左下角一排 4px 方点，代表视角槽位，有图的实心、缺的空心。只在资产筹备页出现，别处不用。

## 7. 审计：当前页面的 slop 症状

（真机截图 + 代码核对，按 unslop references/signs.md 口径）

| 症状 | 位置 |
|---|---|
| 空槽用文字「待出图」硬撑，卡片看起来像坏了 | AssetLite 卡片封面区 |
| 同页两套工具条：角色页一套、三子页一套 | CastingView vs AssetLite |
| 白色叠加 `/8` `/14` `/10` 混用，层级靠透明度而非表面阶 | 全站 |
| 计数角标用色块 pill，且和 tab 计数重复 | 卡片右上、Tab |
| 解释性小字过长，出现"工程语"和兜底说明 | 剧组群 hint、抽屉底部 |
| 跳转按钮把页面职责搅混（去资产库 / 去任务页） | AssetLite、CrewPanel |
| 抽屉固定 420px，内容不分段，编辑区与操作按钮挤在一起 | AssetLite 抽屉 |
| 文案有感叹号与「绝不」「绝不伪装」类自述 | CrewPanel 注释与提示 |

## 8. 九轮 pass（按 unslop 顺序，逐轮全页完成）

1. **间距**：一律 4px 网格。卡片 padding 16、卡间距 12、页边距 24、工具栏高 40；抽屉 480 宽、内部分 24/16；侧栏行高 32、行间距 2。
2. **色彩**：只留一条冷灰阶（ink-950→ink-600），三档文字角色（primary/secondary/muted）；ember 仅用于主操作与选中；语义色降饱和；边框统一 hairline 8%；删除所有色相渐变、发光、彩色阴影。
3. **图标**：lucide 单集，16px / 1.5 stroke；图标列宽统一、与文字间距固定 8；删掉卡片标题里的装饰图标；「+」改为文字按钮「新建」。
4. **文案**：删感叹号与自述句；空态写人话；按钮动词化（「出图」「补视角」「上传实拍图」「下一步：做分镜」）；短标签不加句号；「去资产库」「去任务页处理」这类甩锅文案全部移除。
5. **字体**：12/13/15 三档，400/500 两档权重；计数与镜号用 `tabular-nums`；不用 700；不出现大写宽字距标签。
6. **布局**：工具栏左 Tab、中搜索、右主按钮；卡片 4 列（1440 下）自适应；抽屉分三段（封面与状态 / 视角条 / 编辑与操作）；剧组群消息改时间轴单列。
7. **细节**：嵌套圆角 16/12/8 递减；角标改「文字 + 状态点」；hover 只换表面阶；键盘焦点环可见。
8. **视觉**：封面 4:5；缺图显示「定妆位空槽」——虚线框 + 视角刻度点 + 一句「还没有定妆图」，而不是坏的灰块；视频卡用首帧 + 时长角标。
9. **动效**：删除 `animate-pulse` 等循环动效；抽屉 180ms ease-out 单次进入；`transition-colors` 具名，不用 `transition-all`；hover 位移不超过 2px。

## 9. 结构性改动清单（只描述行为，不写实现）

### 9.1 AssetLite

- 数据源：location/prop 改 `api.assetList`，`img ← adopted_path`，`ready ← !!adopted_path`，缺项字段取 `prompt_ready / missing / photo_count`。
- 工具栏：搜索（真实过滤 name）、「自动分析」、「出图 N」、「仅看缺项」下拉（无图/无提示词/未处理/全部）、「新建」。
- 卡片：封面 + 名称 + 视角刻度点 + 状态点；缺图走空槽样式；视频卡走 `<video>` 首帧。
- 抽屉三段式：
  - 段一：封面 4:5、状态、视角刻度
  - 段二：视角缩略条（横滑）+ 「补视角」「换基准」「上传实拍图」
  - 段三：描述与提示词编辑 + 「出图 / 重新出图」
- 视频抽屉：播放器 + 备注 + 「归类」（切 tags 三类）+「删除」。无出图。
- 视频顶栏：多一个「导入视频」（`media_import`，kind=video），导入后按 tags 归到当前分类。

### 9.2 CastingView

- 顶栏收敛为决定 5 的形态；画风做成只读指示（点击跳项目设置）；右侧唯一主按钮「下一步：做分镜」（`f2-goto: storyboard`）。
- 子 Tab 计数与「出图 N」口径统一，不重复显示同一数字。

### 9.3 CrewPanel

- 聚焦胶囊跟随选中：CastingView/AssetLite 选中卡片或切换子页时 `dispatchEvent("f2-focus", {detail})`，侧栏显示「聚焦：场景 · 城中村外卖巷」或「聚焦：第 3 集」。
- 消息流改场记时间轴：竖线 + 时间 + 工位 + 一句话；变更类消息内联「定位」「撤销」。
- 待处理卡：就地「重试」「取消」，附失败原因首句；不再跳任务页。
- 手动改动沉系统消息：AssetLite/CastingView 保存成功后 `dispatchEvent("f2-crew-note", {text})`，以「系统」身份进流。
- 输入框：保留，占位文案写清「留言给剧组（编排未接通，暂不执行）」，发送后以「老板（留言）」身份入流，不再弹长 hint。

## 10. 删除清单（逐条，删除后不得再出现在 DOM）

- AssetLite 顶栏「+（去资产库）」
- 抽屉底部「去资产库」
- 「一键补全并出图」「补提示词」「一键生成未出图」「批量出图 ▾」「查出场集」「去分镜」
- 剧组群「去任务页处理」按钮及其长解释段
- 剧组群 hint 中的编排自述长句（改为一句话标注）
- 上一轮遗留的 3.2 节工程语小字（复核确认 0 命中）
- 卡片与 Tab 上重复的计数色块
- 一切 `animate-pulse` / 循环动效

## 11. 后端改动（唯一一处）

`src-tauri/src/media_lib.rs:10`：`KINDS` 加 `"video"`。
影响面：`media_import` 允许导入 mp4；`media_list("video")` 已有过滤逻辑不变；不涉及表结构迁移。

## 12. 验收清单

1. 道具页 4 张卡全部显示定妆图，右上角为「已定妆」。
2. 场景页「城中村外卖巷」显示图，其余三个显示空槽（虚线 + 刻度点），不是纯灰块。
3. 参考视频库页无任何 `f2-goto` 跳转；「导入视频」可选中本地 mp4 并出现在对应分类下。
4. 四个子页顶栏元素一致，均含「自动分析」与「仅看缺项」。
5. 「出图 N」在有图资产上不再计数；对全项目执行一次核对：N = 无图资产数。
6. 全文检索以下字符串均 0 命中：`去资产库`、`去任务页处理`、`一键补全并出图`、`批量出图`、`查出场集`、`去分镜`。
7. 剧组群：选中一张场景卡后，聚焦胶囊显示该场景名；保存描述后消息流出现一条「系统」消息。
8. 剧组群待处理卡点「重试」后任务状态变化，点「取消」后任务不再出现在待处理。
9. `npx tsc --noEmit` RC=0；`npx vite build --minify false` RC=0；`cargo build --bins` RC=0。
10. 无 `animate-pulse`；抽屉动效单次进入，无循环。

## 13. 非目标

- 不改 `genOne / genCasting / genBatch / analyzeRun / editBio / adoptedOf / missingOf / viewProgress` 的签名与行为。
- 不改 `assets.rs` 的 `readiness()` 语义。
- 不做「全自动成片」入口（唯一入口在剧本页）。
- 不做「仅看本集」。
- 不新增数据库字段，不迁移表结构。
- 不动资产库页（`AssetsView`）的职责与布局。
- 不接通自然语言编排（PLAN.md Step 11）。

## 14. 风险

- `asset_list` 返回的 `adopted_path` 若在部分历史数据上为空，仍会显示空槽 —— 属数据问题，不属渲染问题，验收第 2 条已按实际数据区分。
- `media_import` 放开 `video` 后，音频库下拉（若有）不应出现视频条目，需确认 `media_list` 调用处均带 kind 过滤。
- 剧组群的 `f2-focus` / `f2-crew-note` 为新增前端事件，需保证无监听方时不报错。
*（内容由AI生成，仅供参考）*
