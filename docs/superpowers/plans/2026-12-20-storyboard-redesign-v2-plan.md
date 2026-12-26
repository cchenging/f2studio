# 分镜摄制页重构 v2 — 实施计划

对应设计：`docs/superpowers/specs/2026-12-20-storyboard-redesign-v2-design.md`
执行顺序：Task 0 → 11，逐个 Task 完成后再单独验证，失败不进入下一个。
每个 Task 内含「改动 / 验收」两段，验收必须给可粘贴的命令或可数的现象。

---

## Task 0 基线快照

**改动**：无。跑一遍现状门禁，确认起点干净。

```powershell
cd F:\MarvisAI\F2Studio
npx tsc --noEmit
npx vite build --minify false
cargo build --bins --manifest-path src-tauri\Cargo.toml
```

**验收**：三条 RC 均为 0（tsc 允许 warnings，vite 允许 chunk size 提示）。起点报错先记清单，后续只针对新增错误。

---

## Task 1 数据侧加两列

**改动**：

- `src-tauri/src/db.rs`：`SHOT_COLUMNS` 由 42 项扩到 44 项，追加 `"chain_prev"`、`"video_drive"`；建表语句同处加 `chain_prev INTEGER NOT NULL DEFAULT 0` 与 `video_drive TEXT`；幂等加列分支（老库 `ALTER TABLE shot ADD COLUMN`）沿用现有 `ensure_columns` 写法。
- 迁移断言（`db.rs:2684`、`db.rs:2754`）里的列数常量随 `SHOT_COLUMNS.len()` 自动对齐，若有硬编码 42 改成 44。
- `src/lib/api.ts` `Shot` 接口追加：

```ts
chain_prev?: number | null;      // 1 = 承接上一镜尾帧
video_drive?: string | null;     // first_frame | first_last | ref_video | multi_asset
```

**验收**：

```powershell
cargo test --manifest-path src-tauri\Cargo.toml db:: -- --nocapture
npx tsc --noEmit
Select-String -Path src-tauri\src\db.rs -Pattern "chain_prev|video_drive"
```

单测全绿；`db.rs` 两条命中；tsc RC=0。用老库副本启动一次 `cargo run --bin f2studio`，打开分镜页不报列缺失。

---

## Task 2 handler 清单与目录骨架

**改动**：

- 先落清单，再动代码。导出 `StoryboardView.tsx` 全部交互入口：

```powershell
Select-String -Path src\views\StoryboardView.tsx -Pattern "onClick=|onChange=|onBlur=|onKeyDown=" |
  Measure-Object | Select-Object Count
Select-String -Path src\views\StoryboardView.tsx -Pattern "^\s+const (\w+) = (async )?\(" |
  ForEach-Object { $_.Matches[0].Groups[1].Value } | Sort-Object -Unique
```

- 建目录 `src/components/storyboard/`，建 7 个空壳文件（`SbToolbar.tsx` / `ShotCard.tsx` / `ShotGrid.tsx` / `ShotDrawer.tsx` / `ShotAdvanced.tsx` / `ShotControls.tsx` / `shotView.ts`），首行写职责注释，内容先 `export {}`。
- 把 handler 清单与本轮 PRD 动作做一张对照表，写进 `temp\sb_handlers.md`，作为后续迁移的对勾表。

**验收**：`npx tsc --noEmit` RC=0；`temp\sb_handlers.md` 里每个 handler 标注「保留 / 删除 / 改名」，无未定项。

---

## Task 3 SbToolbar

**改动**：

- 新建 `SbToolbar.tsx`，props：`{ episode, shots, view, onView, onAutoSplit, splitBusy, onAddShot, onBatchVideo, batchBusy, onGoReview, moreActions }`。
- 左侧：集数徽章（`第3集`，`bg-ink-850` 圆角）+ 统计胶囊 `12 镜 · 1:48 · 已出图 9/12 · 已配音 6/12`（数字 `tabular-nums`）。
- 中部：视图切换两按钮（`导演拍摄表` / `故事板网格`），沿用现有 segmented 样式。
- 右侧：`AI 自动分镜`（primary，绑定 `buildPreview()`）、`+ 加镜`、`批量生视频`、`去审片`、`更多工具▾`。
- `更多工具` 原样搬入现有入口：本集生产向导、提示词体检、跨集复制、锚点修复、变更记录、重绑场景、节点详情、J/K 提示。
- `StoryboardView.tsx` 顶部四行区间替换为 `<SbToolbar />` 一次调用。

**验收**：页面上按钮顺序为 `AI 自动分镜 → + 加镜 → 批量生视频 → 去审片 → 更多工具`；`更多工具` 展开项数量与 Task 2 清单一致；统计数字与实际镜数一致；`Select-String -Pattern "节点状态|AI 修改"` 在 `StoryboardView.tsx` 中降到 0（体检条的渲染块留到 Task 10 一并删）。

---

## Task 4 shotView.ts 视图模型

**改动**（`src/components/storyboard/shotView.ts`）：

```ts
export type Badge = { kind: "noImage" | "draftImage" | "noVideo" | "stalePrompt" | "ok"; text: string };
export function badgesOf(s: Shot, episode: Episode | null, health?: HealthState): Badge[];
export function statsOf(shots: Shot[]): { count: number; totalSec: number; withImg: number; voiced: number };
export function driveOf(s: Shot): "first_frame" | "first_last" | "ref_video" | "multi_asset";
export function chainReady(shots: Shot[], i: number): boolean;   // 上一镜是否有 video_path
export function dash(v: unknown): string;                        // 空值统一渲染 "—"
```

- `driveOf` 口径：`s.video_drive` 有值取之，否则 `reference_video` 非空 → `ref_video`，否则 `first_frame`。
- `badgesOf` 按设计 §5.3 五档，`ok` 只出一个。

**验收**：`npx tsc --noEmit` RC=0；单元自查：构造 3 个假 `Shot`（无图 / 有图无视频 / 齐全），`badgesOf` 分别返回长度 1 / 2 / 1；`dash(undefined) === "—"`。

---

## Task 5 ShotCard 左视觉区

**改动**（`ShotCard.tsx`）：

- 卡 `rounded-[16px]`、`bg-ink-900`、padding 16、gap 16，两栏 `grid-template-columns: 196px 1fr`。
- 头行：`镜号 03`（`tabular-nums`）+ 徽章组 + 右侧 `⋮`（删除本镜、上移、下移）。
- 左栏 9:16 预览：`video_path` → `<video preload="metadata" muted>`；否则 `image_path` → `<img>`；都无 → 虚线空槽 + 居中一句「还没有画面」。
- 预览内浮层（`group-hover:opacity-100`，150ms）：左上 `重画画面`、右上 `高级详情`。
- 预览下：`生成本镜视频`（无视频） / `重拍动态视频`（有视频），全宽 h-8。
- 点击 `重画画面` 走 `imageGenerate(shotId)`；`高级详情` 走 `onAdvanced(shot)`。

**验收**：1440 宽下每张卡预览框量得 176×313（比值 1.0）；无图卡显示虚线槽而非灰块；hover 时两个浮层按钮出现且不改变卡片尺寸；点 `重画画面` 后按钮进入 busy，任务列表出现新任务。

---

## Task 6 ShotControls 上半（右栏）

**改动**（新建 `ShotControls.tsx`，卡与抽屉共用）：

- 控件行统一：标签宽 56px `text-ink-500`、控件 h-8、`text-[12px]`。
- 拍摄技巧：`景别`（`shot_size`）、`机位视角`（`camera_position`）、`运镜方式`（`camera`）、`单镜时长`（`duration_sec`，选项 2/3/4/5/6/8s）四个 select，`onChange` 直接 `saveShot`。
- 连戏：`承接上一镜尾帧` Switch，写 `chain_prev`；上一镜无视频时开关禁用 + tooltip「上一镜还没有动态视频」。
- 站位与轴线：折叠区。读 `cast_state`（`[{"id":"ch_x","state":"..."}]`），按 `character_ids` 列出角色，每个角色给 `左 / 中 / 右` 三选 + 轴线方向（`180° 轴线 保持 / 越轴`），写回 `cast_state` JSON。
- 画面描述：textarea（autosize，3 行起）+ 下方 `@资产` 胶囊行，胶囊点击弹资产选择，选中插入 `@角色名` 并写入 `character_ids`。
- 生视频参考行：`驱动方式` select（四选，写 `video_drive`）+ 参考缩略图 + `+ 添加参考视频` / `更换`（写 `reference_video`，走 `mediaList("video")` 选择器）；驱动方式为 `ref_video` 但未选视频时给 amber 提示。

**验收**：改任一下拉后 600ms 内落库（重启应用仍在）；`cast_state` 写回 JSON 可被既有解析函数读出；`chain_prev` 在上一镜无视频时开关为禁用态；四个驱动方式切换后 `reference_video` 不被清空。

---

## Task 7 ShotControls 下半（台词与声音）

**改动**：

- 台词：textarea 绑 `dialogue`，右上一个字数 `tabular-nums`。
- 声音行：`音频路由` select，三项 `纯模型原声`(`native`) / `专属配音 + 原生音效`(`tts_native`) / `专属配音 + AI自动补音效`(`tts_ai_sfx`)，写 `audio_route`。
- 环境与动效音标签：胶囊 + 输入框。已有 `sfx_path` 时展示文件名胶囊（可删）；`+ 加音效` 打开 `mediaList("sfx")` 选择器，写入 `sfx_path`；音量 `sfx_volume` 用 0–100 小滑杆，默认 100。
- 已有配音时展示 `audio_path` 播放条（时长读 `audio_duration`）。

**验收**：音频路由三项文案与 PRD 逐字一致；加两个音效后 `sfx_path` 为可解析的多值串且刷新不丢；滑杆值落到 `sfx_volume`；删除胶囊后该音效从 `sfx_path` 移除。

---

## Task 8 ShotAdvanced 抽屉

**改动**（`ShotAdvanced.tsx`，宽 480，右侧滑出）：

- 三段，段间 16px 分隔线：
  1. 预览大图/视频 + 镜号 + 徽章
  2. 提示词区：`出图提示词`、`生视频提示词` 两个 textarea，各带 `重新生成`（`regenShotPrompt`）与来源标记（`prompt_auto=0` 显示「已手改，重建不覆盖」）；`提交` 走 `commitShotPrompt`
  3. 技术字段：`动作 / 情绪 / 光位 / 本镜补充`（`action` / `emotion` / `lighting` / `scene_note`）、`转场`（`transition`）、`叠化秒`（`transition_sec`）、`字幕`（`subtitle_mode`）、`草稿图`（`image_draft`）、场景绑定（`scene_id`，给 `重绑场景` 入口）
- 底部：`接受变更` / `回滚`（有 `changes` 时）。
- 卡上的 `高级详情` 与网格抽屉都挂这一个组件。

**验收**：提示词在两个 textarea 内可编辑并保存；`已手改` 标记在 `prompt_auto=0` 时出现；转场与字幕改动后落库；抽屉内不再出现 `展开全文` 与 `按量` 文案。

---

## Task 9 故事板网格与抽屉

**改动**（`ShotGrid.tsx` + `ShotDrawer.tsx`）：

- 网格 `repeat(auto-fill, minmax(160px, 1fr))`，gap 12；9:16 单元；镜号右上 `tabular-nums`；徽章左上（最多 2 个）。
- 缺图格：虚线边 + 居中镜号；生成中：底部 2px 进度条。
- 点击任意格 → 打开 480 抽屉（`ShotDrawer`），抽屉内容 = 头行（镜号/徽章）+ `ShotControls` + 底部「高级详情」按钮。
- `J / K` 在网格视图改为左右切格并 keep 高亮。

**验收**：1440 宽下 5 列；12 镜时网格首屏不漏镜；点格开抽屉不跳页、不丢滚动位置；抽屉内改 `景别` 后关闭抽屉，网格徽章同步刷新。

---

## Task 10 空态与删除清单

**改动**：

- 空态组件：虚线 9:16 剪影 + 「这一集还没有镜头」+ 副文案 + `一键 AI 自动分镜` / `+ 手动加镜`；剧本正文为空时主按钮禁用并提示去剧本页。
- 执行设计 §11 删除清单 9 条：`节点状态` 条、`AI 修改 N 处` 横幅、`table` 视图、`canvas` 视图与 `zoom`、两行 `按量`、`门控` 文案、三个占位文案、`Expandable` 在提示词区的使用、提示词源码直铺区。
- 视图 state 类型改 `"table" | "grid"`（`table` = 导演拍摄表），`selId / focusId / zoom` 中仅 `focusId` 保留（网格切格用）。

**验收**：

```powershell
Select-String -Path src\views\StoryboardView.tsx,src\components\storyboard\*.tsx `
  -Pattern "节点状态|AI 修改|视频·空|未选·点这里选|默认默认|按量|只看该产线待办|展开全文|画布"
```

命中数 0。空集下截图 `sb_v2_empty.png` 出现两个按钮；点 `一键 AI 自动分镜` 走与 `AI 自动分镜` 相同的 `buildPreview()`。

---

## Task 11 批量生视频、去审片与门禁

**改动**：

- `批量生视频`：串行队列，仅取 `image_path && !video_path` 的镜；每镜 `videoGenerate`，间隔 800ms；失败不重试，末尾 toast `已提交 N 镜 · 失败 M 镜（03,07）`；运行中按钮变 `停止`，`停止` 只停后续不杀在跑任务。
- `去审片`：`f2-goto` → `compose`。
- `StoryboardView.tsx` 行数核对，超 1300 行则继续外提（优先提弹层）。

**验收**：

```powershell
cd F:\MarvisAI\F2Studio
npx tsc --noEmit
npx vite build --minify false
cargo build --bins --manifest-path src-tauri\Cargo.toml
(Get-Content src\views\StoryboardView.tsx).Count
```

三条 RC=0；行数 ≤ 1300。真机 CDP 9222 截图 5 张：`temp\sb_v2_table.png`、`temp\sb_v2_grid.png`、`temp\sb_v2_drawer.png`、`temp\sb_v2_empty.png`、`temp\sb_v2_advanced.png`。`批量生视频` 在 2 镜待办时跑完得到 2 条新任务、失败 0；`去审片` 落到成片审片页。

---

## 验收记录

（Task 执行完成后在此逐条填写，未完成不填）

### 2026-12-20 验收（Task 0–11）

**门禁**：`npx tsc --noEmit` RC=0；`npx vite build --minify false` RC=0；`cargo build --bins --manifest-path src-tauri\Cargo.toml` RC=0；`src\views\StoryboardView.tsx` 1154 行（≤1300）；禁用文案巡检命中 0（`节点状态|AI 修改|视频·空|未选·点这里选|默认默认|按量|只看该产线待办|展开全文|画布`）。

**真机验收**（WebView2 CDP 9222，页面 `http://127.0.0.1:1430/`，项目「单集大片 开场即高峰 一」/ `project_1a2840c3113000`，第 1 集 `episode_1a28425984a000`，20 镜 · 已出图 9/20）：截图 `temp\sb_v2_table.png`、`temp\sb_v2_grid.png`、`temp\sb_v2_drawer.png`、`temp\sb_v2_empty.png`、`temp\sb_v2_advanced.png`、`temp\sb_v2_batch_stop.png`；第 2 集空态显示「这一集还没有镜头 / 一键 AI 自动分镜(禁用) / 手动加镜 / 去剧本页补正文」；「去审片」落到成片审片页（出现「第1集 · 麻辣烫闯剑仙洞（剧集级 · 只合成这一集）」「合成前缺项 · 3 类待补」「尚未合成」）。

**批量生视频串行队列**：待办 9 镜（index_no 1–9，均有图无视频）。点「批量生视频」后按钮即时变「停止」；仅 index_no=1 提交新任务 `job_1a292d79db7000`（kind=video、shot=`shot_1a2842fe08700e`、attempt=1），此后 40s 观察窗内无第 2 镜提交 → 串行确证（非并行）。点「停止」后 2.0s 内批次结束，提示依次为「停止中…（不再提交新镜）」→「批量生视频结束：成功 1 镜 · 已中途停止」，按钮回「批量生视频」；job 总数 147→148，第 2–9 镜未提交。第 1 镜任务 running → completed，attempt 保持 1 且无同镜重复记录（失败不重试路径本轮未触发，失败 0）。

**范围说明**：按要求仅跑到停止即收尾，未跑第 1 集其余 7 个待办镜。
*（内容由AI生成，仅供参考）*
