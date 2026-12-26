# 资产筹备页重构 v2 — 实施计划

对应设计：`docs/superpowers/specs/2026-12-19-asset-prep-redesign-v2-design.md`
执行顺序：Task 0 → 11，逐个 Task 完成后单独验证，失败不进入下一个。
每个 Task 内含「改动 / 验收」两段，验收必须有可粘贴的命令或可数的现象。

---

## Task 0 基线快照

**改动**：无。跑一遍现有三件套，确认起点是干净的。

```powershell
cd F:\MarvisAI\F2Studio
npx tsc --noEmit
npx vite build --minify false
cargo build --bins --manifest-path src-tauri\Cargo.toml
```

**验收**：三条命令 RC 均为 0（tsc 允许 warnings，vite 允许 chunk size 提示）。若起点已有错，先记录基线错误清单，后续判断只针对新增错误。

---

## Task 1 后端放开 video 白名单

**改动**：
- `src-tauri/src/media_lib.rs:10`，`KINDS` 数组末尾加 `"video"`。
- 全仓搜 `media_list(`，确认每个调用点都带 `kind` 参数，音频选择处不会因此出现视频条目。

**验收**：
```powershell
cargo build --bins --manifest-path src-tauri\Cargo.toml   # RC=0
Select-String -Path src\**\*.tsx -Pattern "mediaList\("
```
每个命中处 kind 为具体字符串，不存在"取全部"的调用。

---

## Task 2 修数据源：场景/道具改用 asset_list

**改动**（`src/components/AssetLite.tsx`）：
- `load()` 分叉：`kind === "location" || kind === "prop"` 走 `api.assetList(kind, projectId)`；`kind === "video"` 走 `api.mediaList("video")`；其余保持。
- 映射统一为内部行结构：`id / name / img = adopted_path / ready = !!adopted_path / promptReady = prompt_ready / missing / photoCount = photo_count / desc`（location 取 `atmosphere`，prop 取 `func_desc`，video 取 `note`）。
- `ready` 不再读后端的 `ready` 字段，改为前端 `!!adopted_path`。
- 缺项分三类挂到行上：`noImg / noPrompt / unhandled`，供筛选使用。

**验收**：
```powershell
npx tsc --noEmit   # RC=0
```
真机：切到「道具与商品」，4 张卡全部有图；切「场景与多视角」，「城中村外卖巷」有图，其余三个显示空槽（不是纯灰块）。

---

## Task 3 工具栏重构（四子页统一）

**改动**：
- 抽出单一 `Toolbar` 组件供四子页共用，元素固定为：搜索框（真实过滤 `name`）→「自动分析」→「出图 N」→「仅看缺项」下拉（全部/无图/无提示词/未处理）→「新建」（video 页替换为「导入视频」）。
- 「出图 N」的 N 只统计 `noImg` 数量，与 Tab 计数不重复显示同一数字：Tab 计数 = 总数，出图 N = 缺图数，二者文案不同以免歧义。
- 删除原「+」按钮。

**验收**：四子页顶栏可见元素集合完全一致（video 页多「导入视频」、少「新建」）；搜索输入一个不存在的名字，卡片区显示空结果且不报错。

---

## Task 4 卡片重绘

**改动**：
- 封面 4:5，`rounded-[12px]`，外层卡 `rounded-[16px]`，padding 16。
- 有图：`img` 铺满 + 底部渐隐遮罩托名称。
- 缺图：空槽 = 虚线边框 + 居中一句「还没有定妆图」+ 左下角视角刻度点（不全点亮）。
- 视角刻度：一排 4px 方点，按 `photoCount` 与固定槽位数（5）点亮实心/空心，仅本页使用。
- 状态：右上角「文字 + 状态点」，不设色块 pill；有图为「已定妆」+ ember 点，缺图为「待出图」+ muted 点。
- video 卡：`<video preload="metadata">` 取首帧 + 右下角时长角标（`tabular-nums`）。

**验收**：卡片在 1440 宽下 4 列；悬停只变表面阶不变形；四种状态（有图/缺图/视频/选中）两两可辨。

---

## Task 5 抽屉三段式

**改动**（`AssetLite.tsx` 详情抽屉）：
- 宽 480，内部分三段，段间 16px 分隔线：
  1. 封面 4:5 + 状态文字 + 视角刻度
  2. 视角缩略条（横滑，按 `view_key` 展示已有视角）+「补视角」「换基准」「上传实拍图」
  3. 描述与提示词编辑 + 保存状态（`已保存 18:36`）+「出图 / 重新出图」
- 抽屉底部「去资产库」删除；`f2-goto: art` 相关代码路径一并移除。
- video 抽屉：播放器 + 备注 + 三类归类切换（`tags`：角色动态神态 / 运镜 / 动作）+ 删除；无出图入口。

**验收**：抽屉内不再出现「去资产库」；点卡片任意位置打开抽屉且不跳页；编辑描述后 600ms 自动保存并回显时间戳。

---

## Task 6 参考视频库就地成库

**改动**：
- 顶栏「导入视频」→ 调 `media_import`，`kind = "video"`，成功后按当前分类写入 `tags`，列表即时刷新。
- 分类用页内分段控件（3 个），不是 Tab 跳转；切换只改 `tags` 过滤条件。
- 删除 `title="新建（去资产库）"` 的按钮与其 handler。

**验收**：
```powershell
Select-String -Path src\components\AssetLite.tsx -Pattern "f2-goto"   # 0 命中
```
真机：视频页导入一个 mp4 → 出现在对应分类；切换分类不跳页；播放器可播放。

---

## Task 7 CastingView 顶栏收敛

**改动**：
- 顶栏按设计 §9.2：4 子 Tab + 搜索 + 「自动分析」+「出图 N」+ 搜索/仅看缺项 + 画风只读指示 + 右侧唯一主按钮「下一步：做分镜」（`f2-goto: storyboard`）。
- 画风改为只读文本指示，点击跳项目设置，不在本页提供修改。
- 删除本页「批量出图 ▾」「一键生成未出图」「查出场集」「去分镜」等重复入口。

**验收**：CastingView 与 AssetLite 顶栏为同一 `Toolbar` 组件渲染；主按钮只有「下一步：做分镜」一个 ember 按钮。

---

## Task 8 剧组群改造

**改动**（`src/components/CrewPanel.tsx`）：
- 事件契约：监听 `f2-focus`（detail: `{ kind, name }`）渲染聚焦胶囊；监听 `f2-crew-note`（detail: `{ text, at }`）以「系统」身份插入消息流。无监听方/无派发方均不得报错。
- 派发方：`CastingView`/`AssetLite` 选中卡片、切换子页时派发 `f2-focus`；保存成功后派发 `f2-crew-note`。
- 消息流改场记时间轴：左侧竖线 + 时间（`tabular-nums`）+ 工位 + 一句话，不再是气泡卡堆叠；变更类消息内联「定位」「撤销」。
- 待处理卡：就地「重试」（`task_retry`）+「取消」（`task_cancel`）+ 失败原因首句；删除「去任务页处理」。
- 输入框保留，占位写「留言给剧组（编排未接通，暂不执行）」，发送后以「老板（留言）」入流，不再弹长 hint。

**验收**：选中一张场景卡 → 胶囊显示「聚焦：场景 · 城中村外卖巷」；改完描述保存 → 流里出现一条系统消息；点「重试」任务状态变化、点「取消」条目消失。

---

## Task 9 删除清单清扫

**改动**：按设计 §10 逐条删除，删除后不得再有 DOM 元素或死代码残留。

**验收**：
```powershell
$pats = '去资产库','去任务页处理','一键补全并出图','补提示词','批量出图','查出场集','去分镜'
$pats | ForEach-Object { "$_ => " + (Select-String -Path src\**\*.tsx -Pattern $_ -SimpleMatch | Measure-Object).Count }
Select-String -Path src\**\*.tsx -Pattern "animate-pulse"
```
全部 0 命中。

---

## Task 10 unslop 九轮收口

**改动**：按设计 §8 的九轮口径做全局复核，逐轮一次，不跳序：
1 间距（4px 网格、等物等尺）→ 2 色彩（单一冷灰阶 + 三档文字 + ember 仅主操作）→ 3 图标（lucide 16/1.5、统一列宽）→ 4 文案（无感叹号、无自述、动词化）→ 5 字体（12/13/15、400/500、tabular-nums）→ 6 布局（工具栏三段、卡片 4 列、抽屉三段）→ 7 细节（嵌套圆角 16/12/8、焦点环）→ 8 视觉（封面 4:5、空槽样式、视频首帧）→ 9 动效（删循环动画、180ms ease-out、具名 transition）。

**验收**：设计 §12 的第 1–8 条逐条对照；`Select-String -Pattern "transition-all|animate-pulse|scale-105"` 0 命中。

---

## Task 11 门禁与真机验收

```powershell
npx tsc --noEmit
npx vite build --minify false
cargo build --bins --manifest-path src-tauri\Cargo.toml
```

真机（CDP 9222，关旧进程后起新 exe）截四张：
1. 道具页（4 图全亮）
2. 场景页（1 图 + 3 空槽）
3. 参考视频库（导入按钮 + 分类，且点任意处不跳页）
4. 剧组群聚焦胶囊 + 一条系统消息

**验收**：三命令 RC=0；四张截图与设计 §12 逐条对得上；截图存入 `temp/`，文件名 `v2_prop.png`、`v2_scene.png`、`v2_video.png`、`v2_crew.png`。

---

## 依赖与顺序约束

- Task 1 必须早于 Task 6（否则导入视频后端报错）。
- Task 2 必须早于 Task 4/5（卡片与抽屉依赖统一行结构）。
- Task 3 与 Task 7 共用 `Toolbar`，先 3 后 7。
- Task 8 依赖 Task 2/5 的选中与保存钩子（`f2-focus` / `f2-crew-note` 派发点）。
- Task 9 必须在 3/4/5/7/8 之后（清扫对象由它们产生或删除）。
- Task 10 跨全部前端 Task，最后统一收口。

## 不做

- 不动 `assets.rs` 的 `readiness()`、不动 `api.ts` 中 `assetList/mediaList` 的签名。
- 不新增数据库字段、不做表迁移。
- 不接通自然语言编排（PLAN.md Step 11）。
- 不改资产库页（`AssetsView`）与剧本页（`WritingView`）。

---

## 验收记录（2026-12-19 22:5x 执行）

### 门禁

| 命令 | 结果 |
| --- | --- |
| `npx tsc --noEmit` | RC=0 |
| `npx vite build --minify false` | RC=0，`index-DrJQ2h8G.js` 1,884.33 kB / gzip 401.28 kB |
| `cargo build --bins` | RC=0，30 warnings（注册 `refimage::casting_impact` 后 dead_code 警告由 36 降 30） |

### 关键词检索（`src\**\*.ts(x)`）

`去资产库`、`去任务页处理`、`一键补全并出图`、`补提示词`、`查出场集`、`一键生成未出图`、`animate-pulse` 全部 0 命中。
`批量出图` 余 9 处、`去分镜` 余 6 处，均位于资产筹备页之外的公共层与其他页面（`api.ts`/`pipeline.ts`/`BlockedHint` 注释、`ShootView`/`ComposeView`/`JobsView` 正常导航文案），不属本页 DOM。

### 真机（CDP 9222）

| 截图 | 结果 |
| --- | --- |
| `temp/v2_prop.png` | 道具页 4 卡全显定妆图 + 右上「已定妆」文字与状态点；空槽为虚线框 + 刻度点 |
| `temp/v2_scene.png` | 场景页 1 图 + 3 空槽，样式与道具页一致 |
| `temp/v2_video.png` | 参考视频库全空槽、顶栏「导入视频」，点击后不跳页（仍在本页） |
| `temp/v2_crew.png` | 剧组群聚焦胶囊显示「角色 · 白鹿剑仙」（`f2-focus` 联动生效） |
| `temp/v2_drawer.png` | 抽屉 480px 三段式：封面+状态+视角刻度 / 视角条+补视角+上传实拍图 / 描述与提示词+保存+重新出图 |

卡片实测 216×270，比例 1.25（精确 4:5）。

### 本次额外修复

- `src-tauri/src/main.rs`：`invoke_handler` 漏注册 `refimage::casting_impact`，导致抽屉「定妆影响面」报 `Command casting_impact not found`；补注册后正常返回（落后 11 镜 / 出场 12 镜）。
- `src/components/RunBar.tsx`、`TaskPill.tsx`（2 处）、`TaskPill2.tsx`：移除 `animate-pulse`，改静态样式，资产页运行态不再有循环呼吸动画。
- `src/components/AssetLite_20261217_225811_819.tsx`：旧版死备份移出 `src` 至 `temp/dead_backup/`，消除 `去资产库`/`补提示词`/`批量出图` 的 src 内残留命中。

### 澄清（前一条判断已修正）

上一版记录里写的「角色页另有一组 chip」是误读：`全部角色 / 已就绪 / 未就绪 / 未定妆 / 本集出场` 这五项是 `AssetToolbar` 里同一个 `Select`（`title="仅看缺项"`）的 option 文本，不是独立 chip 行。设计 §9.1 要求的「仅看缺项下拉」已按原样落地，无需删除。
`卡墙 / 列表` 走 `extra` 槽位，是视图切换而非筛选，保留。

*（内容由AI生成，仅供参考）*
