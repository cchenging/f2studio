# 分镜摄制页重构 v2 — 设计文档

日期：2026-12-20
状态：待用户审定（用户已选方案 A：双视图重做）
范围：`src/views/StoryboardView.tsx`（4127 行）、新增 `src/components/storyboard/*`、`src-tauri/src/db.rs`（幂等加两列）、`src/lib/api.ts`（Shot 类型）

---

## 1. 目标

把分镜摄制页从「自制表格工作台」改成 PRD 页面 5 的「导演拍摄表 + 故事板网格」，复用资产筹备 v2 已验收的 Toolbar / 卡片 / 抽屉三件套语言，删掉表格与画布两个自制视图。

三条判断：

1. 这一页的问题不是「功能少」，而是**功能全堆在一屏**：4127 行里 60% 是弹层与体检逻辑，视图渲染被挤成上下堆叠的 Excel 化卡片。
2. 现有数据能力已够 PRD 用：`reference_video`、`audio_route`、`cast_state`、`character_ids`、`sfx_path`、`sfx_volume` 六列都在，缺的只是 UI。
3. 真正缺的数据只有两处（连戏开关、生视频驱动方式），且都是 1 个 INTEGER / TEXT 列能解决的，不需要动表结构语义。

---

## 2. 现状核实（实测，非推测）

### 2.1 文件与视图轴

```
StoryboardView.tsx                     4127 行
view state: "card" | "table" | "canvas"   (setView 6 处：171/422/1868/1878/1888/2772)
```

三个自制视图与 PRD 要求的两个视图**完全不对齐**。

### 2.2 顶部区（1856–1940 实测）

| 位置 | 现状 | 占高 |
|---|---|---|
| 第 1 行 | `第N集 · 标题 · N 镜 · 合计 mm:ss · 已出图 x/y · 已配音 a/b` | 32px |
| 第 2 行 | 视图切换 三按钮 + `本集生产向导` + `拆本集镜` + `新增镜头` + `更多工具` | 36px |
| 第 3 行 | `节点状态` 体检条（`healthSegments()`，2024 / 3652） | 约 56px |
| 第 4 行 | `AI 修改 N 处` 变更横幅（2222 / 2251） | 约 44px |

四行合计约 168px，按 1440×900 视口算占纵向 18.7%，PRD 要求这两条横幅彻底消失。

### 2.3 文案命中统计（全文件）

| 期望文案 | 命中 |
|---|---|
| `导演拍摄表` / `故事板网格` | 0 / 0 |
| `AI 自动分镜` / `批量生视频` / `去审片` / `加镜` | 0 / 0 / 0 / 0 |
| `高级详情` / `重画` / `连戏` | 0 / 0 / 0 |
| `sfx_path` | 0（音效文件列在后端有，前端零 UI） |
| `audio_route` | 2（2531 / 2537，已有下拉） |
| `reference_video` | 6（2551–2584，已有参考视频行） |
| `cast_state` | 8（站位编辑已有） |

### 2.4 后端列现状（`db.rs` `SHOT_COLUMNS` = 42 列）

已存在、PRD 直接可用：

```
shot_size / camera_position / camera / duration_sec      拍摄技巧四件套
cast_state                                               站位与 180° 轴线（JSON）
character_ids                                            @资产引用
description / dialogue / action / emotion / lighting     文本与表演
scene_note
reference_video                                          生视频参考视频
audio_route (native | tts_native | tts_ai_sfx)           音频路由
audio_source / audio_path / audio_duration               配音产物
sfx_path / sfx_volume                                    环境与动效音
transition / transition_sec / subtitle_mode              转场与字幕
prompt / video_prompt / prompt_auto / video_prompt_auto  提示词与来源标记
prompt_meta                                              组装快照
image_path / video_path / image_draft                    产物与草稿标记
```

**缺**：连戏开关（无列）、生视频驱动方式（无列）。这两项 PRD 页面 5 显式要求（`承接上一镜尾帧（连戏）`、`首帧图生视频 / 首尾帧过渡 / 参考视频驱动 / 多资产图参考生视频`）。

---

## 3. PRD 页面 5 对照表

| PRD 要求 | 现状 | 处理 |
|---|---|---|
| 顶部集数徽章 + 镜头总数 + 已生成动态统计 | 已有文字统计，非徽章 | 保留数据，改徽章样式 |
| 视图切换 `导演拍摄表` / `故事板网格` | `卡片` / `表格` / `画布` | 换轴，删两个旧视图 |
| `AI 自动分镜` | `拆本集镜`（同一动作 `buildPreview()`） | 改名，动作不变 |
| `+ 加镜` | `新增镜头` | 改名，动作不变 |
| `批量生视频` | 无 | 新增前端串行队列 |
| `去审片` | 无 | 新增 `f2-goto` → `compose` |
| 空态引导卡 + `一键 AI 自动分镜` | 无空态，直接是空列表 | 新增整页空态 |
| 左视觉区 / 右导演控制区两栏 | 上下堆叠 | 重排 |
| 内部质检徽章 | `节点状态` 条 + `提示词体检` 弹层 | 收进单卡徽章，点开弹层 |
| 悬停 `重画画面` / `高级详情` | 按钮常驻 | 改为 hover 浮层 |
| `出图提示词` 源码铺开 + `展开全文` | 源码直铺，`Expandable` | 折进高级详情抽屉 |
| 拍摄技巧四件套下拉 | 有（但混在小按钮里） | 归位到右栏控件行 |
| 连戏开关 | 无 | 新增列 + Switch |
| 站位与 180° 轴线 | `cast_state` 有编辑 | 右栏折叠区 |
| `@资产` 胶囊 | 有锚点 chip（2642 / 2656） | 改胶囊样式 |
| 生视频参考行 | 有 `reference_video` 控件 | 加驱动方式下拉 |
| 台词文本框 | 有 | 归位 |
| 音频路由下拉 | 有 | 归位 |
| 环境与动效音标签 | 后端有列，前端无 UI | 新增标签编辑器 |
| 删 `就绪体检` 横幅 | 存在 | 删 |
| 删 `AI修改 0处` 横幅 | 存在 | 删（改顶部静默徽章） |
| 删 `电信Xing-Image2.0 按量` / `Xing-Video2.1 按量` | 存在（每镜两行） | 删 |
| 删 `门控：纯文字出图...不吃参考图` | 存在 | 删 |
| 删 11 行密集 Excel 表格 + `只看该产线待办` | `table` 视图 | 删视图 |
| 删 `视频·空` / `未选·点这里选` / `默认默认` 占位 | 存在 | 统一空值渲染 `—` |

---

## 4. 视图轴（方案 A）

```
导演拍摄表（默认）  竖向卡片流，一屏 1–2 张卡，左视觉 / 右控制
故事板网格          9:16 缩略图墙，一屏 4–6 列，点卡开右侧抽屉
```

两者共用同一套数据与同一批动作，只是密度不同。表格与画布删除，其独有能力（整集静帧排布看节奏）由故事板网格承接。

---

## 5. 数据口径

### 5.1 加两列（幂等，`db.rs`）

```sql
ALTER TABLE shot ADD COLUMN chain_prev INTEGER NOT NULL DEFAULT 0;   -- 1=承接上一镜尾帧
ALTER TABLE shot ADD COLUMN video_drive TEXT;                        -- first_frame|first_last|ref_video|multi_asset
```

- `SHOT_COLUMNS` 42 → 44，`db.rs` 的迁移断言（`cols.len() == SHOT_COLUMNS.len()`，2684 / 2754）同步。
- 老库默认值：`chain_prev = 0`、`video_drive = NULL`。
- 前端读：`video_drive ?? (reference_video ? "ref_video" : "first_frame")`，NULL 不写回库，避免迁移期脏写。

### 5.2 连戏与驱动方式的实际作用

- `chain_prev = 1`：生视频时取 `index_no - 1` 那一镜的 `video_path` 作为首帧参考；上一镜无视频时按钮置灰并提示「上一镜还没有动态视频」。
- `video_drive`：
  - `first_frame` 只用本镜 `image_path`
  - `first_last` 需同场景下一镜的 `image_path`
  - `ref_video` 用 `reference_video`
  - `multi_asset` 用 `character_ids` 对应定妆图（最多 3 张）
- 该字段本轮只写库 + 影响首帧取图，不改 `videoGenerate` 签名（`(shotId, providerId?, prompt?, durationSec?)`）；取图在调用前组装 prompt 与参考路径完成。

### 5.3 质检徽章口径（前端派生，不新增命令）

| 徽章 | 条件 | 颜色 |
|---|---|---|
| 缺图 | `!image_path` | muted |
| 草稿图 | `image_draft === 1` | amber |
| 缺视频 | `image_path && !video_path` | muted |
| 提示词过期 | `source_script_hash !== episode.script_hash` | amber |
| 合格 | 有图 + 有提示词 + hash 一致 | emerald |

`health`（`fresh / stale / unknown`）只在徽章 tooltip 与「更多工具 → 节点详情」里出现，不再占横幅。

---

## 6. 组件拆分

`StoryboardView.tsx` 只留状态编排与数据加载，目标 ≤ 1300 行。

| 文件 | 预算 | 职责 |
|---|---|---|
| `src/views/StoryboardView.tsx` | 1300 | state、加载、所有 handler、弹层挂载 |
| `src/components/storyboard/SbToolbar.tsx` | 180 | 徽章 + 统计 + 视图切换 + 四主操作 + 更多工具 |
| `src/components/storyboard/ShotCard.tsx` | 420 | 导演拍摄表卡片（左右两栏） |
| `src/components/storyboard/ShotGrid.tsx` | 220 | 故事板网格 + 缺图槽 |
| `src/components/storyboard/ShotDrawer.tsx` | 360 | 480px 右侧编辑抽屉（网格视图用） |
| `src/components/storyboard/ShotAdvanced.tsx` | 240 | 高级详情：提示词源码、技术字段、转场字幕、变更记录 |
| `src/components/storyboard/shotView.ts` | 160 | 视图模型：派生徽章、统计、空值渲染、驱动方式推导 |

props 全部走「值 + 回调」，不在子组件里直接调 `api.*`，保证 `StoryboardView` 仍是唯一数据入口。

---

## 7. 卡片信息架构（导演拍摄表）

```
┌──────────────────────────────────────────────────────────────────┐
│ 镜号 03   [徽章]        第3镜 · 景别 中景 · 4.0s        ⋮        │  头行 40px
├───────────────┬──────────────────────────────────────────────────┤
│               │  拍摄技巧   [景别▾][机位▾][运镜▾][时长▾]         │
│   9:16 预览   │  连戏       [承接上一镜尾帧 ◯]                    │
│   静态图/视频 │  站位轴线   [角色A 左][角色B 右]  轴线 [▾]  (折叠) │
│               │  画面描述   textarea + @资产胶囊行                 │
│   [重画][详情]│  生视频参考 [驱动方式▾] [缩略图][+ 参考视频][更换] │
│   质检徽章 xN  │  台词       textarea                              │
│  ─────────    │  声音       [音频路由▾]  [环境音标签][动效音标签]  │
│  [生成本镜视频]│                                                   │
└───────────────┴──────────────────────────────────────────────────┘
```

- 左栏宽 196px（9:16 预览 176×313），右栏自适应，卡间距 16px，卡内 padding 16px。
- 预览框：有 `video_path` 显示 `<video preload="metadata">`，否则 `image_path`，都没有显示虚线空槽 + 一句「还没有画面」。
- 预览内浮层：hover 出现 `重画画面`、`高级详情`（`opacity-0 → 100` 150ms）。
- 底部主按钮：无 `video_path` 时 `生成本镜视频`，有时 `重拍动态视频`。
- 右栏控件全部 h-8、`text-[12px]`，标签左对齐固定宽 56px + `text-ink-500`。
- 空值统一 `—`，禁止出现 `视频·空`、`未选·点这里选`、`默认默认`。

---

## 8. 故事板网格

- 列宽 160px，`grid-template-columns: repeat(auto-fill, minmax(160px, 1fr))`，gap 12px。
- 单元格 9:16，徽章在左上，镜号 `01` 在右上（`tabular-nums`）。
- 缺图：虚线边 + 居中镜号，不显示灰块。
- 生成中：底部 2px 进度条 + `RunBar` 复用。
- 点击任意位置 → 右侧 480px 抽屉；抽屉内是同一套右栏控件（复用 `ShotCard` 的右栏子组件）。
- 键盘：`J/K` 上下切镜在网格里改为左右切格。

---

## 9. 顶部工具栏

```
第3集  [ 12 镜 · 1:48 · 已出图 9/12 · 已配音 6/12 ]   [导演拍摄表|故事板网格]   AI 自动分镜  + 加镜  批量生视频  去审片  更多工具▾
```

- `AI 自动分镜`：主按钮（ember），`buildPreview()` 原逻辑。
- `+ 加镜`：常驻。
- `批量生视频`：串行队列，仅处理「有图无视频」的镜，跑的时候按钮变 `停止`（复用 `splitBusy` 同款 busy 态），完成提示 `已提交 N 镜`。
- `去审片`：`window.dispatchEvent(new CustomEvent("f2-goto", { detail: "compose" }))`。
- `更多工具`：本集生产向导 / 提示词体检 / 跨集复制 / 锚点修复 / 变更记录（有变更时带红点）/ 重绑场景 / 节点详情 / J•K 快捷键提示。全部现有 `onClick` 原样搬入。
- 变更记录入口在有变更时显示 `· N`，无变更时不显示（消灭 `AI 修改 0 处`）。

---

## 10. 空态

无条件（`shots.length === 0`）占满内容区：

```
        剪影占位（虚线 9:16 + 三格网格）
        这一集还没有镜头
        从剧本自动拆一版，或手动加第一镜
        [ 一键 AI 自动分镜 ]   [ + 手动加镜 ]
```

剧本正文为空时主按钮置灰，副文案「先去剧本页保存正文」。

---

## 11. 删除清单（删除后不得再出现在 DOM）

1. `节点状态` 体检条（`healthSegments()` 渲染块，2024 / 3652 两处）
2. `AI 修改 N 处` 横幅（2222 / 2251）
3. `table` 视图整块渲染 + `只看该产线待办` 过滤
4. `canvas` 视图整块渲染 + `zoom` 缩放控件
5. `电信Xing-Image2.0 按量` / `Xing-Video2.1 按量` 两行
6. `门控：纯文字出图...不吃参考图` 文案
7. `视频·空` / `未选·点这里选` / `默认默认` 占位
8. `展开全文`（`Expandable` 在提示词区的使用，提示词进抽屉）
9. `出图提示词` / `生视频提示词` 源码直铺区

---

## 12. 非目标

- 不改 `genOne / genCasting / genBatch / analyzeRun / editBio / adoptedOf / missingOf / viewProgress` 签名与行为。
- 不改 `assets.rs readiness()`、不动 `AssetsView`、不动剧本页与资产库页。
- 不接通自然语言编排（`PLAN.md` Step 11）。
- 不做批量并发（`批量生视频` 串行，并发控制留给 provider 层）。
- 不改 `videoGenerate` 签名：驱动方式只影响调用前组装的参考路径与 prompt。
- 不动 `CrewPanel` 与本页的剧组群入口。

---

## 13. 风险

| 风险 | 处理 |
|---|---|
| 加列触发迁移断言失败（42→44） | 先跑 `cargo test --manifest-path src-tauri\Cargo.toml db::` 确认断言同步 |
| 4127 → 1300 行拆分丢 handler | 拆前先 `grep` 出全部 `onClick` 清单（Task 2），逐个对勾迁移 |
| `批量生视频` 打爆 provider 限流 | 串行 + 每镜间隔 800ms，失败镜不重试，末尾汇总失败镜号 |
| 网格与卡片两套控件不同步 | 右栏控件抽成 `ShotControls`，两处共用同一组件 |
| 抽屉里编辑导致列表抖动 | 抽屉编辑走局部 state，`保存` 后才刷新 `shots` |

---

## 14. 验收门禁

```powershell
cd F:\MarvisAI\F2Studio
npx tsc --noEmit                                              # RC=0
npx vite build --minify false                                 # RC=0
cargo build --bins --manifest-path src-tauri\Cargo.toml        # RC=0
```

文案门禁（全部命中数须为 0）：

```powershell
Select-String -Path src\views\StoryboardView.tsx,src\components\storyboard\*.tsx `
  -Pattern "节点状态|AI 修改|视频·空|未选·点这里选|默认默认|按量|只看该产线待办|展开全文"
```

真机 CDP 9222 截图 5 张：`sb_v2_table.png`（导演拍摄表）、`sb_v2_grid.png`（网格）、`sb_v2_drawer.png`（抽屉）、`sb_v2_empty.png`（空态）、`sb_v2_advanced.png`（高级详情）。
*（内容由AI生成，仅供参考）*
