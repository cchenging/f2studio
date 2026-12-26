# F2Studio 接力文档 · 从这里开始

> ⚠️ **本文件已被取代（2026-12-10）**。最新状态请看 [`F2Studio_接力_20261210.md`](./F2Studio_接力_20261210.md)，流程改造执行细节看 [`F2Studio_流程改造_施工计划.md`](./F2Studio_流程改造_施工计划.md)。
> 本文保留仅作 P7 阶段（2026-12-09）的历史参考：其中描述的流水线顺序（`assets` 在末尾）、exe/库列数、构建方式均已过时，**不要再照它执行**。

> 生成时间：2026-12-09 15:28（本机）
> 用途：新会话接手时**只看这一份**即可开始干活，不必重读历史对话。
> 核查方式：本文件所有结论均来自本轮对仓库的**只读核查**（文件读取、`PRAGMA table_info`、文件时间戳、SQLite 只读连接）。凡未实测的项，一律标注「未验证」。
> 本轮**未修改任何源码、未写入真实库**。

---

## 0. 三句话结论

1. **P7-1（镜头字段化地基）已完整验收闭环**（2026-12-09 16:15）：代码在位 + debug exe 已重建（含 P7-1）+ 真实库 `shot` 已由 `ensure_columns` 从 25 列迁到 **34 列**、15 条镜头一条不少 + `docs\DATA_MODEL.md` 已补 9 列 + 测试闸门全绿。
2. 迁移证据：`C:\Users\<用户>\AppData\Roaming\com.f2studio.app\f2studio.log` 里有 9 行「老库补列完成：shot.xxx」，退出前 checkpoint 已把 WAL 清零（`-wal` / `-shm` 均已消失），`PRAGMA integrity_check = ok`。
3. **P7 六个阶段代码全部落地**（P7-1/P7-2 已验收，P7-3/P7-4/P7-5/P7-6 代码完成、等待界面走查）：命令登记增至 57（P7 六个阶段新增 6 个），测试 **105 passed / 0 failed / 20 ignored**，debug exe 2026-12-10 12:28:08 重建。**P7 剩下的纯粹是界面走查与两处体验打磨**（批量统计文案、组装器回填超长）。

---

## 1. 项目身份与路径速查

| 项目 | 值 |
|---|---|
| 项目名 / 版本 | F2Studio / `0.1.0`（`src-tauri\tauri.conf.json` 与 `src-tauri\Cargo.toml` 一致） |
| 项目根 | `F:\MarvisAI\F2Studio` |
| 版本控制 | **无 git**（`F:\MarvisAI\F2Studio` 下没有 `.git`，`git status` 报 `fatal: not a git repository`）。判断改动只能用**文件时间戳 + 内容核查**，不要指望 `git diff` |
| 前端 | `src\`（React + TS + Vite）；入口视图 `src\views\StoryboardView.tsx`、`src\views\AssetsView.tsx`；API 封装 `src\lib\api.ts`；拆镜重建 `src\lib\shotRebuild.ts` |
| 后端 | `src-tauri\src\`（Rust / Tauri 2）：`main.rs`（`generate_handler!` 命令登记）、`db.rs`（SCHEMA + `ensure_columns`）、`assets.rs`、`media.rs`、`providers.rs`、`storage.rs` |
| 真实库 | `src-tauri\target\debug\data\project.db`（266,240 B，mtime 2026-12-08 19:59:03；`-wal` 0 B、`-shm` 32,768 B） |
| 数据目录 | `src-tauri\target\debug\data\{assets,cache,exports,logs}\` |
| 日志 | `src-tauri\target\debug\data\logs\f2studio.log`（最后写入 2026-12-08 13:53:57，最后一轮是 `character_苏晚` 三视角出图） |
| 技能包（源） | `src-tauri\resources\skills\`（`06-shot.md` / `07-image.md` / `10-asset.md` …） |
| 技能包（运行时副本） | `src-tauri\target\debug\skills\`、`src-tauri\target\release\skills\` ← **改完源要重启桌面版才生效** |
| 前端产物 | `dist\`（最近一次 `vite build`：2026-12-09 13:58:17） |
| 设计文档 | `docs\STORYBOARD_REDESIGN.md`（55,904 B / 760 行，2026-12-08 23:42） |
| 数据字典 | `docs\DATA_MODEL.md`（20,778 B，2026-12-08 19:00）|
| 生产流程 | `docs\PRODUCTION_FLOW.md`（15,254 B） |
| 临时 / 副本库 | `temp\`（当前有 `p71_copy_135208.db` 262,144 B，2026-12-09 13:52 —— P7-1 的实测副本库） |
| 工具链 | rustc 1.100.0 (0ef1bc386, 2026-11-09)，host `x86_64-pc-windows-gnu`；mingw 工具在 `F:\MarvisAI\tools\mingw64\bin` |
| 系统 | Windows 11 Build 26300 |

### 1.1 两个 exe 的现状（关键）

| 产物 | 大小 | mtime | 含 P7-1？ |
|---|---|---|---|
| `src-tauri\target\debug\f2studio.exe` | 347,197,177 B | 2026-12-09 16:15:08 | **是**（16:06 重建并已完成真实库迁移验证；16:15 因测试卫生改动重编，二进制等价） |
| `src-tauri\target\release\f2studio.exe` | 7,714,816 B | 2026-12-08 23:23:35 | **否**（早于源码，仍未重建；要用发行版需重跑一次 release 构建） |

对照源码 mtime（均为 2026-12-08 23:5x）：`db.rs` 2026-12-09 13:54（P7-1 补列）+ 2026-12-09 16:1x（测试卫生）、`assets.rs` 23:54:25、`media.rs` 23:54:01、`shotRebuild.ts` 23:57:49、`api.ts` 23:56:03、`StoryboardView.tsx` 23:59:20。
→ 结论（已执行）：debug exe 已于 2026-12-09 16:06 重建、并已用它完成真实库迁移；release exe 仍未重建。前端 `dist`（2026-12-09 13:58:17）比所有 `src\` 源码新，本轮**未重跑** `vite build`。

---

## 2. 已完成的修复与验证结论（逐条带证据）

### 2.1 P7-1 镜头字段化 —— 代码已全部落地 ✅

**9 个新列**：`camera_position` / `action` / `emotion` / `lighting` / `scene_note` / `cast_state` / `prompt_auto` / `video_prompt_auto` / `prompt_meta`。

| 位置 | 证据 |
|---|---|
| `src-tauri\src\db.rs` 建表 SCHEMA | 355–363 行：`camera_position TEXT DEFAULT '平视正面'`、`action TEXT`、`emotion TEXT`、`lighting TEXT`、`scene_note TEXT`、`cast_state TEXT`、`prompt_auto INTEGER DEFAULT 1`、`video_prompt_auto INTEGER DEFAULT 1`、`prompt_meta TEXT` |
| 补列清单（`TABLES[].cols`） | 86–90 行起（注释 87 行「P7-1：镜头字段化」；89 行明确「`camera` 是运镜，`camera_position` 是机位」），9 列连续登记 |
| 类型映射 `column_type()` | 594–596 行：`prompt_auto` / `video_prompt_auto` → `INTEGER`（注释：0=人工 / 1=组装器） |
| 重建表搬运清单 | 628–638 行（注释 629 行「重建表必须一并搬运，否则列集合自检会失败」） |
| 自检 / 单测 | 1684–1693 行遍历 9 列；单测 `ensure_columns_adds_p71_shot_fields_to_old_shot_table`（1651 行起）覆盖 |
| 前端 DTO | `src\lib\api.ts`：`Shot` 类型 60–75 行、`ShotUpsert` 类型 342–352 行（`cast_state` 支持数组或字符串） |
| 前端 UI | `src\views\StoryboardView.tsx`：387–388 行默认 `prompt_auto:1 / video_prompt_auto:1`；417–419 行提交时归一化；1422 / 1450 / 1674 行展示；1766–1879 行编辑表单（机位下拉 `CAMERA_POSITIONS`、`scene_note` / `lighting` / `cast_state` 文本域、提示词「自动/人工」双态与「恢复自动」按钮） |

**唯一缺的不是代码，而是落库与验收**（见 §4 P7-1 行）。

### 2.2 D1 回流污染定妆照 —— 已修 ✅

- `src-tauri\src\assets.rs` 375 行：签名已改为 `backflow_from_shot(conn, shot_id, path, draft: bool)`。
- 同文件 372–374 行注释写明「D1 修复：`draft = true` 时草案图只进照片墙留档，**不得**自动立为定妆照」；内部据此把 `adopt_if_none` 置 false（`adopt_if_none` 字段在 185 行、使用在 285/294 行、默认 false 在 353 行）。
- 唯一调用点已同步：`src-tauri\src\media.rs` 4201 行 `crate::assets::backflow_from_shot(&conn, &shot_id, &path, !draft.is_empty())?` —— 仍在 `shot_asset_adopt` 的同一事务里执行，事务边界未破坏。

### 2.3 D2 / D3 拆镜重建丢草案标记、覆盖人工提示词 —— 已修 ✅

`src\lib\shotRebuild.ts`：

- 69–70 行注释「D2 修复」，79–80 行 `carry` 已带上 `image_draft` 与 `adopted_from_task_id`（此前只搬 `image_path/video_path/audio_path/audio_duration/duration_sec`，且 `status` 强制写 `"draft"`）。
- 85 行注释「D3 修复」，87–88 行 `keepPrompt` / `keepVideo` 按 `prompt_auto === 0` / `video_prompt_auto === 0` 判定「人工改过」，108–114 行在 `inserts` 里据此回填 `prompt / video_prompt / prompt_auto / video_prompt_auto / prompt_meta`，不再无条件用脚本新提示词覆盖。

### 2.4 `providers.rs` 参数命名口径 —— 已修且仍在位 ✅

`src-tauri\src\providers.rs` 6 个命令均带 `#[tauri::command(rename_all = "snake_case")]`：

| 行号 | 命令 |
|---|---|
| 44 | `providers_list` |
| 51 | `provider_upsert` |
| 86 | `provider_delete` |
| 370 | `provider_test` |
| 377 | `provider_probe` |
| 390 | `provider_models` |

与项目其余命令口径一致（此前的 bug 是这几个命令用默认 camelCase，前端传 snake_case 参数时静默失效）。

### 2.5 弹窗遮罩误关 / 拖拽误触 —— 已修且仍在位 ✅

- `src\components\ui.tsx` 131 行 `overlayDownRef`；148–153 行 `onMouseDown` 记录 `e.target === e.currentTarget`，`onClick` 再判断来源后关窗；159 行内层 `onClick={e => e.stopPropagation()}`。注释（142 行起）记录了「浏览器把 click 派发给 mousedown/mouseup 的共同祖先」这条根因。
- `src-tauri\tauri.conf.json` 19 行 `"dragDropEnabled": false`（此前 `true` 导致拖选文字触发文件拖放）。

### 2.6 gnu 目标下 `0xC0000139` 闪退 —— 已修 ✅

- `src-tauri\build.rs`：97 行 `resolve_windres()` 四级探测、130 行 `expose_toolchain()`、146 行 warning 输出资源编译器路径、155–156 行注释点明根因 —— exe 静态导入 `comctl32!TaskDialogIndirect`（仅 Common-Controls v6 提供），无 `RT_MANIFEST` 应用清单时加载器直接失败。
- 触发条件：`windres` 不在 PATH 会导致资源编译失败 → 无清单 → 启动即 `0xC0000139`。**构建时前置 `F:\MarvisAI\tools\mingw64\bin` 到 PATH** 即可。
- 历史验证结论：修复后 debug exe `Subsystem=3 (CONSOLE)`、release exe `Subsystem=2 (WINDOWS_GUI)`，两者窗口标题 `[F2Studio · frame flow]` 且 `Responding=True`。

### 2.7 测试基线（2026-12-09 16:1x 已复跑 ✅）

`cargo test --bins`：

- 默认线程数：65 passed / 5 failed / 20 ignored。
- 加 `-- --test-threads=1`：**70 passed / 0 failed / 20 ignored**，12.67s。

5 项失败全在 `storage::tests`（`db_probe_readonly_returns_values`、`db_probe_does_not_block_when_write_locked`、`reset_stale_wal_clears_zero_wal_and_shm` 报 `UNIQUE constraint failed: project.id`；两个 `migrate_*` 报 `no such table: main.episode`）。根因已定位为 `storage::tests::tmp_db()` 用**固定文件名**（`probe_ro.db` / `probe_locked.db` / `probe_stale.db` / `probe_keep.db`）导致并行测试互相踩库，不是 SCHEMA 或迁移缺陷（用 SCHEMA 原文在独立库 `executescript`，13 表 + 14 索引全部创建成功）。

→ **跑测试必须带 `-- --test-threads=1`**。

**本轮（2026-12-09 16:1x）复跑结果：80 passed / 0 failed / 20 ignored**（新增 10 项即 P7-1 的 `ensure_columns_adds_p71_shot_fields_to_old_shot_table`、`p71_upgrade_real_db_copy` 等）。首次复跑时 `p71_upgrade_real_db_copy` 失败过一次，根因是**测试卫生**而非功能缺陷：该测试只 `remove_file(p71_upgrade_copy.db)`、不删配对的 `-wal` / `-shm`，上一轮留在 `src-tauri\temp\` 的旧 WAL 被回放到新复制的库上，让上一轮写进副本的测试数据「复活」，于是 `assert!(first["action"].is_null())` 失败。已在 `db.rs::p71_upgrade_real_db_copy` 里连同 `-wal` / `-shm` 一起清理。**写副本类测试都要注意这条**：只删 `.db` 不等于删干净。

---

## 3. 真实库现状（2026-12-09 16:08 迁移后只读核查）

13 张表：`asset_photos` / `character` / `episode` / `job` / `location` / `media_asset` / `project` / `prop` / `provider_config` / `shot` / `shot_assets` / `voice_profile` / `working_changes`。

| 表 | 行数 | 备注 |
|---|---|---|
| `project` | 2 | `proj_demo_p1`「保温箱渡劫」（当前）、`project_1a248eda950000`「斤斤计较」 |
| `episode` | 5 | 含 `ep_demo_p1_1`「麻辣烫订单」、`ep_demo_p1_2`「第2集 误认邪修」、`ep_demo_p1_3`「第3集 界门开启」、`episode_1a248edc966001`、`episode_1a24bd1d793033` |
| `shot` | 15 | **34 列（已补出 9 个新列）**；`prompt_auto` / `video_prompt_auto` / `camera_position` 历史行均为 **NULL**（`ensure_columns` 不带 DEFAULT，符合预期，前端按 `Number(x ?? 1)` 兜底）；`image_draft=1` 的 0 条；`character_ids` 为空的 **15 条（全部）**；`source_script_hash` 全 NULL；`deleted_at` 全 NULL；`status` 全 `imaged` |
| `character` | 7 | 仅「林渡」有参考图 5 张 |
| `prop` | 8 | |
| `location` | 8 | |
| `asset_photos` | 10 | **`adopted=1` 的 0 条** —— 全部资产在界面上显示「未就绪」，属预期（旧库 `casting_ref` 本来就空），需用户在资产页点一次「设为定妆图」 |
| `shot_assets` | 2 | |
| `provider_config` | 6 | |
| `job` | 11 | |
| `media_asset` / `voice_profile` / `working_changes` | 0 / 0 / 0 | |

**结论**：`shot` 已由 `ensure_columns` 就地补成 **34 列**（2026-12-09 16:08 完成），15 条镜头一行不少、各表计数不变、`PRAGMA integrity_check = ok`。迁移证据见 `%APPDATA%\com.f2studio.app\f2studio.log` 中的 9 行「老库补列完成：shot.xxx」。历史行新列为 NULL 是**预期状态**，不是迁移失败。

`episode.script_hash` 5 条全 NULL（历史遗留，与 P7 无关）。

### 3.1 已有备份（都在 `data\` 下，可直接用）

| 文件 | 大小 | mtime |
|---|---|---|
| `project.db.before_p71_20261209` | 262,144 B | 2026-12-09 15:51:22（P7-1 迁移前 `VACUUM INTO` 现做，**shot 25 列 / 15 行**，回滚首选） |
| `project.db.before_asset_photos_20261208_154347` | 237,568 B | 2026-12-08 15:43:47 |
| `project.db.before_drop_scene_20261208_005153` | 217,088 B | 2026-12-08 00:51:53 |
| `project.db.bak_20261206_095941` | 155,648 B | 2026-12-06 08:44:08 |
| `project.db.bak_20261206_084408` | 118,784 B | 2026-12-04 12:58:18 |

注意：这些文件大小普遍**小于**当前库（266,240 B），说明备份不完全是同一时刻的快照，**不要拿它们覆盖当前库**，只作最后手段的参考。下一次动库前请用 `VACUUM INTO` 现做一份新备份。

---

## 4. 未完成待办（P7 阶段盘点）

> 阶段划分的原始定义见 `docs\STORYBOARD_REDESIGN.md` §9（566–627 行）。

| 编号 | 内容 | 状态 | 缺口 / 判断依据 |
|---|---|---|---|
| **P7-1** | 镜头字段化地基（9 列 + DTO + 表单，不改生产行为） | **✅ 已完成并验收（2026-12-09 16:15）** | 代码在位（§2.1）→ debug exe 已重建 → 真实库已迁到 34 列（15 行无损、`integrity_check=ok`、补列日志 9 行齐全）→ `DATA_MODEL.md` 已补 9 列 → `cargo test --bins -- --test-threads=1` = 80 passed / 0 failed / 20 ignored。**唯一未做的是前端肉眼验收**：分镜页机位下拉、`scene_note` / `lighting` / `cast_state` 文本域、提示词「自动/人工」双态与「恢复自动」按钮需要人工打开界面确认（见 §6 第 7 步） |
| **P7-2** | 提示词组装器 `shot_prompt_build` / `shot_prompt_build_episode` + 体检 + 过期感知 | **✅ 已完成（后端 + UI 入口，2026-12-09 21:5x）** | 后端 `prompt_build.rs` 1454 行 + `main.rs` 179-180 登记 + `api.ts` 封装与 mock；UI 在 `StoryboardView.tsx`：镜头弹窗「重组提示词」（先 dry_run 预览七段/字数/告警/裁剪，再 write 落库，手改稿 skipped 原样提示）、工具栏「本集重组提示词」（出图/生视频 × 只补空/只重装过期/全部重装 + 统计面板 + 前 5 条告警）。实测预览正常：215 字/目标 110-190、硬告警「偏长」、体检告警「缺光位」、空段跳过。**已知两处待优化**：①批量 `only=missing` 在当前库写入 0 镜是正确语义（15 镜提示词均非空），但 UI 统计把 skipped 显示成「未命中字段」，措辞易误解，建议改成「该范围无命中（提示词均非空）」；②素材稀薄时回填会顶到 215 字超上限（硬告警偏长），需在组装器里调整回填优先级。测试 100 passed |
| **P7-3** | 行内定妆 + 参考集预览 `shot_reference_preview` / `shot_cast_panel` | **✅ 代码完成（待界面走查）** | 后端 `shot_panel.rs`（cast_panel / reference_preview）+ `refimage.rs::build_preview_composite` 拼图；前端 `StoryboardView.tsx` 新增「定妆」抽屉：角色条（就绪灯 / 定妆徽章 / 照片墙）、四个就地操作（出三视图 / 选图 / 设为定妆 / 补锚点，全部复用既有命令）、参考集预览行（used 来源、dropped 原因、拼图缩略）。测试 105 passed |
| **P7-4** | 草案 / 门禁内联 + 候选条 + 回流修正（D1） | **✅ 代码完成（待界面走查）** | D1 后端已修；草案徽章改为「草案 · {draft_reason}」（成因来自 `episodeProductionPlan`），并加「补定妆重出」入口；门禁横幅可展开为逐角色可操作清单（补锚点就地写 `sheet_prompt`、去定妆直达抽屉、末尾附未绑定镜号与「按角色名回填」） |
| **P7-5** | 本集批量向导 `episode_production_plan` + 资产页瘦身 | **✅ 代码完成（待界面走查）** | 向导三段（状态总览 10 chip / steps 待办与「去做」/ 合成前 can_compose 与 blocked）；资产页已移除一次出齐、逐视角出图、重出选中、设为定妆、批量补锚点、AI 生成锚点等生图入口，保留浏览/照片墙/大图/文字编辑/只读概览，新增「生图已迁至分镜页」一次性提示与「去分镜页第 N 镜处理」跳转 |
| **P7-6** | （可选）场景精确绑定 `shot_scene_bind` + 画布视图 | **✅ 代码完成（待界面走查）** | `shot_scene_bind` 已登记（单镜精确绑定，空串=解绑，含项目归属校验）；`refimage::resolve_scene` 改为 `scene_id` 优先、失效不回退猜测；前端加「画布」只读网格视图与镜头卡「场景」下拉 + 「scene_id 命中 / 文案兜底」标签。**D4 已修**（`shot.scene_id` 现在会被写入） |

**跨阶段遗留（P6 时代留下，仍未做）**：

1. 重新拆镜后写回 `character_ids`（当前 15 个镜头全 NULL）。
2. 资产定妆收尾（`asset_photos` 10 行全 `adopted=0`，需人工点一次）。
3. 清理 `data\assets\refs\` 下的旧物理文件（`character_苏晚_back/face/detail_*.jpg` 等）。
4. ~~`DATA_MODEL.md` 补齐（含 P7-1 的 9 列）~~ —— **已完成**（2026-12-09 16:2x，`shot` 行已补 9 列 + NULL 兜底说明）。
5. ~~`cargo test --bins` 并行踩库问题（固定文件名 `tmp_db()`）~~ —— **未修，但已规避**：一律带 `-- --test-threads=1`，稳定 80 passed。若要根治，需把 `storage::tests::tmp_db()` 的固定文件名换成带进程号 / 时间戳的唯一名。
6. **副本库测试只删 `.db` 不删 `-wal` / `-shm` 的污染**：`p71_upgrade_real_db_copy` 已修（见 §2.7）；`temp\` 下其它 `*_copy.db` 类测试若将来新增，同样要连 `-wal` / `-shm` 一起清。
7. 技能包改动生效确认（改完必须重启桌面版）。

---

## 5. 已知坑与禁令（违反会出真事）

### 5.1 数据库

1. **禁止强杀 `f2studio` 进程**。强杀会留下 0 字节 `-wal` + 32KB `-shm`，旧版启动会**永久卡死**。要关就正常关窗口。
   - 2026-12-09 已补自愈兜底：`db::open` 首开失败时，若 `<db>-wal` **恰好 0 字节**且 `<db>-shm` 存在，则把两者改名备份成 `project.db.stale_wal_<ts>` / `project.db.stale_shm_<ts>` 后重试一次；正常打开路径完全不碰 WAL/SHM。`-wal` 非 0 字节时绝不改名（有已提交帧，改名等于丢数据）。
2. **备份只能用 `VACUUM INTO`**，禁止直接拷 `project.db`（WAL 模式下裸拷会丢未检查点的事务、或带走脏 `-shm`）。
3. **实测先在副本库上跑**（如 `temp\p71_copy_135208.db`），跑通再动本体。
4. `remove_file` 在 `data` 目录可能**永久阻塞**；启动期的文件删除必须套超时。
5. **SQLite 重命名表会改变列顺序**，代码一律按列名访问，禁止按索引取值；重建表的列搬运清单（`db.rs` 628 行区段）漏一列就会触发列集合自检失败。
6. **`ensure_columns` 是幂等补列的唯一正路**，禁止手写 `ALTER`。它内部用 `column_type(c)` 拼 DDL，**不带 DEFAULT** —— 由此产生两个必须记住的后果：
   - 老库迁移后 `camera_position` 是 `NULL`，而新建库是 `'平视正面'`；
   - 老库迁移后 15 条历史镜头的 `prompt_auto` / `video_prompt_auto` 是 **`NULL` 而不是 1**。
   - 因此代码里一律用 `Number(x ?? 1)` 兜底（前端已这么做），**禁止**在 SQL 里用 `prompt_auto = 1` 过滤（`NULL` 不参与等值匹配，会漏掉所有历史镜头）。
7. 真实库 `shot` 表已于 2026-12-09 16:08 迁到 **34 列**（25 + 9）。校验就查这个数；若哪天又变成 25 列，说明库被旧备份覆盖过。

### 5.2 构建

8. **构建顺序**：先 `npx vite build`，再 `cargo build --bins`；反了会把旧前端嵌进 exe。
9. **PATH 必须前置 `F:\MarvisAI\tools\mingw64\bin`**（`windres` 在里面），否则资源编译失败 → exe 无 `RT_MANIFEST` → 启动 `0xC0000139`。
10. `cargo test --bins` 必须加 `-- --test-threads=1`（固定文件名 `tmp_db()` 会并行踩库）。**当前基线：80 passed / 0 failed / 20 ignored**。
10.1 副本库类测试（`temp\*_copy.db`）重建副本前必须连 `-wal` / `-shm` 一起删，否则上一轮的旧 WAL 会回放到新副本、把旧测试数据带回来。
10.2 迁移日志的真实落点是 `C:\Users\<用户>\AppData\Roaming\com.f2studio.app\f2studio.log`，**不是** `data\logs\f2studio.log`（后者是旧文档写法，去找会扑空）。
11. 技能包（`src-tauri\resources\skills\`）改完**必须重启桌面版**才会复制到 `target\{debug,release}\skills\` 生效。

### 5.3 前端

12. **后端返回的本地路径不能直接当 `<img src>`**，必须 `assetUrl()` → `http://asset.localhost/<encodeURIComponent>`。
13. 弹窗遮罩关窗必须走 `ui.tsx` 现有的 `onMouseDown` 记录 + `onClick` 判定模式，不要再写无条件 `onClick={onClose}`。
14. `rename_all` 口径：新命令若参数含下划线字段，必须显式写 `#[tauri::command(rename_all = "snake_case")]`，否则前端传参会静默失效（`providers.rs` 就是踩过这个坑）。

### 5.4 电信通道取结果（2026-12-09 已定案并修复）

16. **`teleai_abs_link` 曾漏拼文件网关前缀**：电信返回的是**签名相对路径**，正确拼法是 `{origin}/aipaas-file/lm` + 原路径（`origin` = `https://api-maas.teleai.com.cn`）。
    - 图片（`Xing-Image2.0`）返回的路径不带前导斜杠，老实现走 `{origin}/aipaas-file/lm/{link}`，一直是对的；
    - 视频（`Xing-Video2.1`）返回的路径**带前导斜杠**（`/xinghe-model/aipaas/algo_temp/task_xxx_video.mp4?X-Amz-...`），老实现走 `{origin}{link}`，打到裸域名 → openresty 直接裸 404。**这条视频链路从上线起从未成功过一次**（2 次全失败），不是回归。
    - 实测对照（同一份签名）：`{origin}/xinghe-model/...` = 404；`{origin}/aipaas-file/lm/xinghe-model/...` = **200 + 3.4MB MP4**；`{origin}/aipaas/algo_temp/...` = 应用层 `No static resource`。
    - 已修为 `format!("{o}/aipaas-file/lm{l}")`，并由回归用例 `teleai_video_signed_path_gets_gateway_prefix` 钉死。
17. **X-Amz-\* 签名参数必须原样保留**：`X-Amz-SignedHeaders=host`，只拼路径、不要重排或裁剪 query；换域名会导致签名失效。返回路径与签名串**一个字都不要改**。
18. **视频链路原先零日志**：`media.rs` 视频段一次 `log_line` 都没有，`task.rs::dump_raw` 只落 `error_detail` 一句话，`job` 表不存 URL —— 这是本次排查一度无法定案的唯一原因。现已补：提交 / 进轮询 / 轮询取到链接（含命中字段、是否会被改写、改写前后对照）/ 开始下载 / 下载失败各一条日志，轮询原始 JSON 落 `target\debug\temp\task_raw_video_poll_*.txt`，`error_detail` 也带上了脱敏下载地址（path 完整、query 只留参数名与长度）。

### 5.5 其它

19. **本仓库没有 `.git`**，任何「先 `git diff` 看看改了什么」的流程都不成立；用时间戳 + 内容核查替代。
20. LLM `max_tokens` 按场景配：setting 20000、shot 20000、script 8000、plan/outline/topic 4000。

---

## 6. 下一步第一动作（P7-1 已完成，下面留作记录 + P7-2 起手）

> **状态：本节 1~6 步已于 2026-12-09 16:08 全部执行完毕**（备份 → 重建 debug exe → 启动触发补列 → 校验 34 列 → 测试 80 passed / 0 failed）。以下命令保留作参考，**不要重复执行第 1 步**（备份已存在，重做会覆盖 `before_p71_20261209`）。

```powershell
cd F:\MarvisAI\F2Studio

# 0) 确认没有进程在跑（当前实测：not running）
Get-Process f2studio -ErrorAction SilentlyContinue

# 1) 用 VACUUM INTO 现做备份（禁止拷 project.db）
#    备份名建议：project.db.before_p71_20261209
python -c "import sqlite3; c=sqlite3.connect(r'src-tauri\target\debug\data\project.db'); c.execute(\"VACUUM INTO 'src-tauri/target/debug/data/project.db.before_p71_20261209'\"); c.close()"

# 2) 前端已 rebuild 过（dist 13:58），可跳过；要保险就重跑
npx vite build

# 3) 重建 exe（务必前置 mingw64\bin）
$env:PATH = "F:\MarvisAI\tools\mingw64\bin;" + $env:PATH
cargo build --bins
```

4) **启动一次新 `target\debug\f2studio.exe`，正常关闭**（这一步触发 `db.rs::ensure_columns` 补齐 9 列；不要强杀）。
5) **校验**（只读）：
   - `PRAGMA table_info(shot)` → 应为 **34 列**，且包含 9 个新列名；
   - 计数不变：`shot` 15、`asset_photos` 10、`character` 7、`episode` 5、`project` 2；
   - 抽一条 `shot` 看 `image_draft` / `character_ids` 原值未被改写；
   - `%APPDATA%\com.f2studio.app\f2studio.log`（**不是** `data\logs\f2studio.log`）里出现 9 行「老库补列完成：shot.xxx」—— 已确认齐全，退出前 checkpoint 已把 `-wal` / `-shm` 清零。
6. ~~跑闸门：`cargo test --bins -- --test-threads=1`~~ → **已跑：80 passed / 0 failed / 20 ignored**（含 `ensure_columns_adds_p71_shot_fields_to_old_shot_table`、`p71_upgrade_real_db_copy`）。
7. **唯一遗留：人工打开分镜页肉眼验收**（代码与库都已就绪，只差人眼）：
   - 机位下拉能选：`平视正面 / 平视侧面 / 过肩 / 主观视角 / 背面 / 俯拍 / 仰拍 / 低角度 / 高角度`；
   - `action` / `emotion` / `lighting` / `scene_note` / `cast_state` 可编辑，保存后重进页面值还在；
   - 提示词「自动（组装器）/ 人工」双态显示正常，「恢复自动」按钮可点；
   - **历史 15 条镜头必须显示「自动」而不是空白** —— 它们库里 `prompt_auto` 是 `NULL`，靠前端 `Number(x ?? 1)` 兜底，显示空白就说明兜底漏了。
8. ~~补 `DATA_MODEL.md`~~ → **已补**（`shot` 行 9 列 + NULL 兜底说明）。

**P7-2 起手（下一轮从这里开始）**：

- 新增 `shot_prompt_build` / `shot_prompt_build_episode`，按 `STORYBOARD_REDESIGN.md` §4.1 的**七段结构**组装，写回 `prompt_auto=1` 并把组装快照落 `prompt_meta`；
- 在 `src-tauri\src\main.rs` 的 `generate_handler!` 里登记命令，`src\lib\api.ts` 同步加 camelCase 封装**并同步 mock**（漏 mock 会让浏览器预览模式报未实现）；
- 三条不能违：七段顺序、超长时按优先级裁剪、**角色锚点段与风格段必须原样出现**（后端用 `contains` 判重）；
- 收尾闸门：`npx tsc --noEmit` → `cargo test --bins -- --test-threads=1`（基线 80 passed）→ `npx vite build` → `cargo build --bins`（先前端后后端）。

> 若第 5 步列数不是 34，或日志里没有补列记录 → 立刻停手，用第 1 步的备份回滚（把备份复制成 `project.db` 前先确保无进程，且同时删掉配对的 `-wal` / `-shm`），并把报错原文带回来。

---

## 7. `docs\STORYBOARD_REDESIGN.md` 设计要点摘要

（全文 760 行，此处只摘接手时要用的骨架；细节请直接读该文件。）

### 7.1 方案四块

1. **镜头字段化**：`shot` 从「两段自由提示词」升级为结构化字段（9 列全部走 `ensure_columns`）；顺带激活长期空转的 `shot.scene_id`（P7-6）。
2. **提示词组装器**（核心增量）：`shot_prompt_build` 按**七段结构**把字段拼成提示词（§4.1 映射表）；超长时**按优先级裁剪**；**角色锚点段与风格段必须原样出现**，因为后端用 `contains` 判断「提示词里有没有锚点」，改写会导致判重失效。自动/手动来源用 `prompt_auto` / `video_prompt_auto` 标记，组装快照落 `prompt_meta`。
3. **定妆与出图收进分镜页**：不新增写入语义，复用 `asset_photo_adopt` / `asset_sheet_generate`；新增命令**全部是聚合读**（`shot_reference_preview` / `shot_cast_panel` / `episode_production_plan` 读；`shot_prompt_build` 计算；只有 `shot_scene_bind` 是写）。
4. **状态机拆成 7 个正交维度**：内容 / 绑定 / 定妆 / 出图 / 采用 / 配音 / 视频（§7.1）。一个镜头同时拥有 7 个状态，不再是一个 `status` 枚举。

### 7.2 新增命令（§8.2 / 附录 B）

`shot_prompt_build`、`shot_prompt_build_episode`、`shot_reference_preview`、`shot_cast_panel`、`episode_production_plan`、`shot_scene_bind`（6 个，全部**尚未**在 `main.rs` 登记）。前端对应 camelCase 封装需同步加进 `src\lib\api.ts`，**并同步 mock 实现**（`api.ts` 现有 mock 约定，漏了会导致浏览器预览模式报未实现）。

### 7.3 兼容红线（§10，写死不要动）

- `readiness()` 口径、`draft_reason_of`、`compose_skips_draft`、回流去重逻辑 —— **一行不改**，本轮重构只换入口与呈现方式。
- P6 门禁语义保持：无视频 + 有图 + `image_draft=1` → 排除出片，计入 `draft_excluded`。
- 拆镜重建（`shotRebuild`）必须继续搬运 `image_draft` / `adopted_from_task_id`，并按 `prompt_auto` 决定是否保留人工提示词（即 §2.3 的 D2/D3 修复，**不得回退**）。

### 7.4 现存缺陷 D1~D4 现状

| 编号 | 描述 | 状态 |
|---|---|---|
| D1 | `media.rs::shot_asset_adopt` 同事务调 `backflow_from_shot`，后者写死 `adopt_if_none: true` 且不传 `draft` → 草案图被自动立为定妆照 | **已修**（§2.2） |
| D2 | `planShotRebuild` 的 `carry` 不含 `image_draft` / `adopted_from_task_id`，且 `status` 强制写 `"draft"` → 草案图变正式混进成片 | **已修**（§2.3） |
| D3 | 重建直接覆盖人工改过的提示词 | **已修**（§2.3） |
| D4 | `shot.scene_id` 从未写入，场景参考靠文案猜测命中 | **未修**（P7-6 范围） |

---

## 8. 交接检查清单（新会话开场自检）

- [ ] 已确认 `f2studio` 进程未在运行（或已正常关闭，未强杀）
- [ ] 已确认本轮要动的是**副本库**还是本体库，动本体前已 `VACUUM INTO` 备份
- [ ] 已确认 `PATH` 前置了 `F:\MarvisAI\tools\mingw64\bin`
- [ ] 已确认改动落在正确位置：数据层 `db.rs`（走 `ensure_columns`）、拆镜 `src\lib\shotRebuild.ts`、界面 `src\views\StoryboardView.tsx`、API `src\lib\api.ts`
- [ ] 已确认没有回退 D1/D2/D3 修复
- [ ] 已确认本仓库无 git，改动核对靠时间戳与内容
*（内容由AI生成，仅供参考）*
