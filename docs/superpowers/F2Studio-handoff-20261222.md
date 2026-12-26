# F2Studio 接力文档（2026-12-22）

> 上一份交接：`docs/superpowers/F2Studio-crew-panel-handoff-20261220.md`（CrewPanel 专项）
> 上一份设计基线：`docs/superpowers/specs/2026-12-21-ux-rework-design.md`（P1/P2/P3 三批，现已全部完成）
> 项目总状态机：`PLAN.md`（全局状态 `COMPLETED`，剩余项见本文 §4）

## 1. 一句话现状

前端 UX 重构三批（P1 设计令牌与公共组件、P2 删死代码与统一动作词表、P3 拆分巨视图）**全部完成并逐文件提交**；全仓已无超过 300 行的 `.ts` / `.tsx`；工作区干净，`src-tauri` 的 `shot_cast` 场景改动也已单独提交。剩下的都是**只能在界面上或需要真实模型调用才能验证**的项。

## 2. 本轮（2026-12-22）做了什么

### 2.1 P3 拆分收口：20 个超限文件 → 0

| 文件 | 前 | 后 | 拆分结构 |
| --- | --- | --- | --- |
| `lib/api.ts` | 3434 | 29 | `mock/`(6) + `api/model/`(9) + `api/clients/`(10) + `api/core.ts`；`api` 对象 spread 组合，82 个键顺序不变 |
| `lib/pipeline.ts` | 1310 | 29 | `pipeline/`：shared / setting / episodeStage / episode / refimg / review / project |
| `pipeline/episode.ts` | 404 | 87 | `episodeText` / `episodeShots` / `episodeMedia` + 共享 `episodeCtx` |
| `views/writing/script/useScriptActions.ts` | 584 | 102 | `scriptActionBase` + versions / changes / generate / pipeline |
| `lib/mock/shots.ts` | 555 | 6 | `shotsData/`：castPanel / production / assetPlan / refPreview / sceneBind |
| `views/settings/useSettings.ts` | 528 | 114 | `settingsProviders` / `settingsStorage` / `settingsMaint` / `settingsPrefs`（各组自持 state） |
| `lib/crew/actions.ts` | 506 | 31 | `actions/`：types / helpers + status / task / shot / ledger / episode 五个动作分片 |
| `lib/mock/invoke.ts` | 481 | 20 | `invokeHandlers/`：db / providers / llm / media / prompts |
| `lib/crew/dispatch.ts` | 386 | 5 | `dispatch/`：control / pump / job / report / status / state / types / scene |
| `lib/crew/runner.ts` | 379 | 11 | `runner/`：exec / parse / msg / state / chips / control / types |
| `views/home/mockHome.ts` | 378 | 4 | `mockHomeData/`：ideas / covers / templates / shows |
| `lib/oneTake.ts` | 376 | 7 | `oneTake/`：run / cast / types / plan / helpers |
| `views/storyboard/useCastPanel.ts` | 367 | 19 | `castPanelCore` + `castPanelActions` + types |
| `views/storyboard/useShotPrompt.ts` | 352 | 30 | `shotPromptAudit` / `shotPromptEdit` / `shotPromptBuild` + types |
| `lib/mock/prompt.ts` | 339 | 3 | `promptData/`：build / episode / helpers |
| `views/storyboard/useShotAssets.ts` | 330 | 22 | `shotAssetsSplit` / `shotAssetsRebind` / `shotAssetsPanel` + types |
| `lib/flow.ts` | 328 | 5 | `flow/`：stale / types / derive / next |
| `views/storyboard/useShotTasks.ts` | 326 | 22 | `shotTaskQueue` / `shotTaskOps` / `shotTaskSubmit` + types |
| `views/jobs/shared.ts` | 322 | 5 | `shared/`：types / format / resolve / labels |
| `lib/writing/shared.ts` | 313 | 7 | `shared/`：presets / topic / scenes / types / format / epmgr |
| `lib/crew/store.ts` | 309 | 4 | `store/`：sync / map / state / types |
| `views/shoot/useShootActions.ts` | 307 | 33 | `shotOneActions` / `batchActions` / `assetActions` + 装配 |

拆分口径（全批次一致）：

1. **只搬不改业务判断**，函数体逐字搬运。
2. 原文件降为**聚合入口**（re-export / 装配层），原导出名与返回键**名称与顺序不变**（已逐项核对：`api` 82 键、`useSettings` 79 键、`useCastPanel` 37 键、`useShotTasks` 29 键、`useShotActions` 12 键，均 0 差异）。
3. 视图层 `sections/` 内 `api.*` 调用数必须为 0。
4. 每个文件一次 commit，跑满三道门禁再提交；跨文件可变状态收敛进 `dstate`（dispatch 的 `pending`+`stopFlag`）/ `rstate`（runner 的 `chain`+`aborted`）对象。

### 2.2 Rust：`shot_cast` 场景（commit `065a728`）

按角色名单判定每镜出场角色，返回纯 JSON 数组：

- `contract.rs`：`is_json_scene` 纳入 `shot_cast`（无 schema，走 prompt 模式 + 解析失败重试 + 原文落盘）
- `llm.rs`：新增 `scene_system` / `scene_user` 两段（只输出数组、三字段 `index_no`/`character_ids`/`why`、只许从名单选 id、不许编造、判不出给空数组、禁 markdown、禁包一层对象）；`parse_scene` 走 `extract_json_array`；`scene_parsed_ok` 空数组合法；`max_tokens=6000`；`generate_core` 原样返回 `out["shot_cast"]`，**写不写库由前端确认后决定**
- 新增 2 条单测：`shot_cast_scene_system_has_hard_constraints`、`shot_cast_is_json_scene`

### 2.3 测试适配（两处，测试意图未变）

`scripts/tests/crew_parse.test.mjs` 的 `actionIds()` / `chipIds()` 原本静态读 `actions.ts` / `runner.ts` 单文件文本。拆分后改为扫 `actions/`、`runner/` 目录下全部 `.ts`，仍校验「29 个动作」「chips 必须都在 ACTIONS 内」。

## 3. 门禁实测（12-22 收口时）

| 命令 | 结果 |
| --- | --- |
| `npx tsc --noEmit` | RC=0 |
| `npx vite build --minify false` | RC=0 |
| `node --test scripts/tests/*.test.mjs` | 102 passed / 0 failed |
| `cargo build --bins` | RC=0（29 warnings，均为存量 dead_code / unused doc） |
| `cargo test --bin f2studio` | 187 passed / 0 failed / 20 ignored |

## 4. 尚未完成（都不是代码能自行闭环的）

| 项 | 类型 | 说明 |
| --- | --- | --- |
| PLAN.md **Step 3** 审片页包装栏可视化 | 未开工 | 字幕样式 4 宫格 / 转场节奏三联 / 人声闪避开关 / 导出规格弹窗，需要产品口径（样式与参数映射） |
| PLAN.md **Step 15** 台账收口 | 待人类审批 | `docs/PENDING_DELETIONS.md` 待逐条勾选后物理删除；`OUTBOUND_REQUESTS.md` 待补记录 |
| PLAN.md **A17** 界面侧最终验证 | 待实跑 | 用真实定妆图点一次资产出图，确认 `reference_used=true`、`reference_mode=generations`，看脸与性别是否锁住（消耗额度） |
| PLAN.md **A17** 星辰参考图 | 未接 | `Xing-Image2.0-Subject` 异步 multimodal 字段名未核对，`call_image_generations_with_refs` 对 teleai 直接降级，不猜字段名 |
| PLAN.md **Step 13** 标脏链路 | 待实跑 | 需一次真实批量生成，验证 `working_changes` 出现 active 行 |
| PLAN.md **Step 21** 群聊「定位查看」 | 待真实数据 | 代码已就绪，`working_changes` 为 0 行时按钮不出现 |
| crew 交接文档 **§7 人工验收用例 1–7 + 用例 8** | 待人工 | 用例 8 是 `crew_intent` 的真实模型调用，此前从未跑过 |
| 12-20 交接遗留 | 部分待确认 | 「Rust 侧远程叫停前端执行」「参考视频选择 UI」据 A10 / A3-Step20 记录已闭环，建议人工复核后从遗留清掉 |

## 5. 下一步建议顺序

1. 先跑一次真实链路（Step 13 + Step 21 + A17 出图验证），这三项共用一次「跑一集」就能一起验。
2. 审批 `PENDING_DELETIONS.md`（11 条），把死代码与测试副本物理清掉。
3. `crew_intent` 真实模型调用（用例 8）—— 这是剧组自然语言路由的唯一未验证环节。
4. 最后再开 Step 3（审片页包装栏），需要先定 UI 与合成参数的映射口径。

## 6. 接手时先看什么

- 目录结构：`src/lib/api.ts` 现在是薄入口（29 行），真实内容在 `src/lib/api/model/`（类型）与 `src/lib/api/clients/`（命令）；`src/lib/mock/` 是浏览器预览（无 Tauri）时的回退层。
- 拆分后的 hook：`views/*/use*` 各目录内形如 `xxxCore` / `xxxActions` / `xxxTypes`，原 `useXxx.ts` 只做装配，改逻辑优先去子文件。
- 剧组链路：`lib/crew/actions.ts`（动作表，29 个 id 分五个分片）、`lib/crew/runner.ts`（执行器，串行链在 `runner/state.ts` 的 `rstate`）、`lib/crew/dispatch.ts`（派单 DAG，运行态在 `dispatch/state.ts` 的 `dstate`）。
- 门禁三件套（每次改完必跑）：`npx tsc --noEmit`、`npx vite build --minify false`、`node --test scripts/tests/*.test.mjs`；动 Rust 再加 `cargo build --bins` 与 `cargo test --bin f2studio`。

## 7. 变更摘要

- 2026-12-23（下午）：UI 精修落地（设计稿 `specs/2026-12-23-ux-refine-design.md`）——顶栏集数下拉宽屏撤除（`md:hidden` 兜底，窄屏才是唯一入口）；`ShotControls` 新增「参考图」行（新组件 `RefStrip`，读后端 `shot_video_refs`，与 `video_generate` 取材同源：本镜静帧 → 角色已采用定妆正面，上限 6 张）；`VideoPreviewModal` 重做（胶片条 + ←→ 切镜 + 右侧参考事实栏，不再是播放器 + 一行绝对路径）；`index.css` 补 `select option` 深底浅字，修掉原生下拉弹层白底白字。

- 2026-12-23：右上角控件归位 —— `hasFlowBar` 判据改为只认 `activeFlowTab`，shoot（生成视频）页恢复流程条，集数下拉不再掉到独立细行（规则写入 `specs/2026-12-21-feature-map.md` §3.10.1）；任务状态改为后端广播 `job_event` + 六个页面事件驱动刷新；Lightbox 全站改多图翻页（选角抽屉 / 角色照片墙 / 参考集 / 任务查看）；视频接入 `Xing-Video2.0-Reference` 参考图通道（`input.media[].type=reference_image`，Base64，最多 6 张；取材为本镜静帧 → 角色定妆正面照）。

- 2026-12-22：P3 收口，20 个超限文件拆分完成（含 `api.ts` / `pipeline.ts` 两条最大链路），全仓 >300 行文件归零；`shot_cast` 场景提交；两份测试适配；工作区清零。
- 2026-12-22（上午）：P2 完成（删 8 个死文件 3106 行、动作词表统一、侧栏补 skills 入口）。
- 2026-12-21：P1 完成（字号 14→4 档、色值归令牌、圆角 3 档、新增公共件与 `ConfirmDialog`）。
*（内容由AI生成，仅供参考）*
