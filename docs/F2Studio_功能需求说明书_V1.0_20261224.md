---
AIGC:
    Label: "1"
    ContentProducer: 001191440300708461136T1XGW3
    ProduceID: c04373de377939f328909d8ee796ca5e_bf935f6bff9511f19b6352540072b1e8
    ReservedCode1: xMBATEBgZgTdYWT8gOWc7a1KGYLfWyCG9uaOpEcZ3voI5iuAY4uJPwBTJDRHQmlo/neM1ZLRoHxMkkm0CdiX44OAKQZInUmuA5kDiL9MZJFBFKS8J46VUi6IpwQ0MIomUQ0WoYBH48Zlw4ZmEZ5ULOm76DZz7ym/C70ItZvcnBT/3yAZZPqYM/aaHkA=
    ContentPropagator: 001191440300708461136T1XGW3
    PropagateID: c04373de377939f328909d8ee796ca5e_bf935f6bff9511f19b6352540072b1e8
    ReservedCode2: xMBATEBgZgTdYWT8gOWc7a1KGYLfWyCG9uaOpEcZ3voI5iuAY4uJPwBTJDRHQmlo/neM1ZLRoHxMkkm0CdiX44OAKQZInUmuA5kDiL9MZJFBFKS8J46VUi6IpwQ0MIomUQ0WoYBH48Zlw4ZmEZ5ULOm76DZz7ym/C70ItZvcnBT/3yAZZPqYM/aaHkA=
---



# F2Studio 功能需求说明书

**版本**：V1.0　|　**日期**：2026-12-24　|　**状态**：基于代码实况核查的初版
**核查对象**：`F:\MarvisAI\F2Studio`（前端 465 个 `.ts/.tsx` / 约 42,451 行；后端 24 个 `.rs` / 约 22,194 行；Tauri 命令 92 个）
**依据文档**：《F2Studio_项目画像报告_20261224.md》《F2Studio系统产品与系统设计文档_V1.0_20261224.md》
**约定**：本文全部结论均来自代码静态核查与调用点溯源，凡代码中不存在的功能一律记为缺口，不做"应该有"的推测。

## 导读：三份文档分别干什么用

| 文档 | 回答的问题 | 读者 | 不回答什么 |
|---|---|---|---|
| 项目画像报告 | **这是什么项目？由什么构成？** 规模、技术栈、目录结构、数据模型、历史演进、现状数据 | 需要快速接手的人 | 不回答"该有什么功能" |
| 系统产品与系统设计文档 | **系统怎么设计？为什么这样设计？** 架构分层、模块职责、数据流、契约机制、存储与安全边界 | 要改代码的人 | 不回答"还缺什么" |
| **本文件（功能需求说明书）** | **应该有哪些功能？现在缺什么？先补什么？** 105 个功能点的需求定义 + 32 项缺口 + 14 项补充建议 + 优先级路线 | 要做排期和验收的人 | 不复述技术实现细节 |

**一句话结论**：F2Studio 的功能"能力不缺、连线不足"——从剧本到成片的每个动作都有对应代码，但"下一步该做什么、做完怎么确认、失败怎么回来"分散在 13 个功能域里，靠用户记忆串联。按"一个不懂技术的创作者能独立做完一集"这一标准，105 个功能点中有 16 项存在分支缺口，另缺 16 项基础型能力（门禁、恢复、导出、护栏等）。

## 目录

- 第 1 章 概述、读者与核查口径
    - 1.1 三份文档的分工：先回答"它们是干什么用的"
    - 1.2 产品定位与用户角色
    - 1.3 端到端流程的三套视图（必须对齐，否则需求会错位）
    - 1.4 证据分级口径（本文最重要的约定）
    - 1.5 术语与缩写
- 第 2 章 功能全景清单（功能域 → 功能点 → 代码入口）
    - 2.0 读表说明
    - F1 首页与项目空间（工作区 `projects`）
    - F2 制片筹划（`writing` 工作区 `focus=config`）
    - F3 剧本创作（`writing` 工作区 `focus=script`）
    - F4 资产筹备（`casting` 工作区，角色/道具/场景/音色）
    - F5 资产库（`art` 工作区）
    - F6 分镜摄制·分镜（`storyboard` 工作区）
    - F7 分镜摄制·生视频队列（`shoot` 工作区）
    - F8 成片审片（`compose` 工作区）
    - F9 任务中心（`jobs` 工作区）
    - F10 剧组编排（`components/CrewPanel`）
    - F11 技能包（`skills` 工作区）
    - F12 设置（`settings` 工作区）
    - F13 平台通用能力与边界
    - 2.9 统计与观察
- 第 3 章 功能点需求说明（上：F1–F5）
    - F1 首页与项目空间
    - F2 制片筹划
    - F3 剧本创作
    - F4 资产筹备
    - F5 资产库
- 第 4 章 功能点需求说明（中：F6 分镜摄制·分镜）
    - 4.19 跨功能点状态机约定（验收基线）
- 第 5 章 功能点需求说明（下：F7–F13）
    - F7 分镜摄制·生视频队列
    - F8 成片审片
    - F9 任务中心
    - F10 剧组编排
    - F11 技能包
    - F12 设置
    - F13 平台通用能力与边界
- 第 6 章 功能缺口分析（以"完整用户体验"为标准）
    - 6.1 评估口径
    - 6.2 缺口总览
    - 6.3 基础型缺口（16 项，逐条说明）
    - 6.4 期望型缺口（10 项）
    - 6.5 兴奋型缺口（6 项）
    - 6.6 不建议做（无差异型）
    - 6.7 缺口—功能点映射
- 第 7 章 缺口优先级建议与补充功能清单
    - 7.1 排序方法与取舍原则
    - 7.2 优先级结论：三档
    - 7.3 三批次实施路线
    - 7.4 补充功能清单（新增建议，非现有缺口）
    - 7.5 与既有审计结论的对齐
    - 7.6 一集闭环验收清单（DoD）
- 附录 A　Tauri 命令全表（92 个）
- 附录 B　核查方法与证据分级
    - B.1 核查范围与手段
    - B.2 证据分级定义
    - B.3 复现方式
- 附录 C　状态字段与数据表索引
    - C.1 决定"这一步做完没有"的六个字段
    - C.2 核心表清单（17 张在用）
- 附录 D　术语表
- 附录 E　未核实事项与假设（诚实披露）
- 附录 F　文档修订记录

---

# 第 1 章 概述、读者与核查口径

## 1.1 三份文档的分工：先回答"它们是干什么用的"

用户在拿到前两份文档后最直接的问题是：这两份东西各自解决什么。三份文档构成一条从"现状"到"实现"再到"需求"的三角关系，**缺任何一角，后续的排期和验收就没有共同语言**。

| 文档 | 回答的问题 | 内容形态 | 主要读者 | 不该在这里找什么 |
|---|---|---|---|---|
| 《F2Studio_项目画像报告_20261224》 | 这个产品**现在是什么样**：定位、技术栈、代码规模、模块分布、数据现状、质量门禁、遗留风险 | 客观盘点（现状快照） | 接手者、投资人式阅读、交接 | 不给需求、不给排期、不指定怎么做 |
| 《F2Studio系统产品与系统设计文档_V1.0_20261224》 | 这个系统**是怎么实现的**：架构分层、数据模型、92 个命令、存储与安全、关键算法（合成/契约/参考图） | 实现说明（工程语言） | 研发、维护者 | 不判断"这个功能该不该有" |
| 《F2Studio 功能需求说明书》（本文） | 这个产品**应该提供哪些功能、每条怎么验收、现在还缺什么** | 需求规格（可验收条目 + 缺口分级） | 产品负责人、研发、测试 | 不重复讲实现细节，只引用入口 |

一句话概括：**画像报告 = 体检报告；系统设计文档 = 施工图；本文 = 验收标准加缺陷清单。** 画像报告告诉你"有 10 个工作区、92 个命令、42,451 行前端"；系统设计文档告诉你"命令长什么样、表怎么建"；本文告诉你"这些命令各自服务哪条用户需求、缺哪一条用户就走不到底"。

## 1.2 产品定位与用户角色

F2Studio 是 Windows 单机桌面应用（Tauri 2 + React 19 + 本地 SQLite + 内置 FFmpeg，包名 `f2studio`、版本 `0.1.0`、标识 `com.f2studio.app`、窗口标题「F2Studio 路 frame flow」）。`package.json` 的 description 是 `frame flow: local comic-drama production pipeline`，PRD v2.0 的表述是「全自动 Multi-Agent 制片厂」：**用户扮演甲方，后台智能体扮演制片团队**。

产品本身不提供模型服务：出图、生视频、配音全部依赖用户自己配置的第三方通道（`provider_config` 表 `kind` 四类：text / image / video / tts）。这一条决定了全部需求的边界——**F2Studio 卖的是"流程 + 提示词工程 + 素材编排"，不是模型能力。**

| 角色 | 现实身份 | 核心诉求 | 本文中的代号 |
|---|---|---|---|
| 甲方 / 创作者 | 一个人（编剧、导演、美术、剪辑都是他） | 用一句话启动，拿到能发的成片；不想学提示词工程 | 创作者 |
| 后台剧组 | 内置智能体（技能包 `src-tauri/resources/skills/` 14 个 md + `crew.rs` 状态机） | 按阶段推进、可暂停确认、失败可回滚 | 剧组 |
| 通道提供方 | 用户自配的第三方 API（文本/图像/视频/语音） | 稳定可调用、失败可读 | 通道 |
| 未来角色（当前不存在） | 团队协作者、审片人、客户 | 账号、权限、批注 | — |

> **事实边界**：代码中**没有**账号体系、没有多用户、没有权限模型、没有云端同步，全部数据在本机（存储根 `root/project.db`）。因此本文所有需求按"单机单用户"定义；凡涉及协作的需求，在第 6 章统一归入兴奋型缺口。

## 1.3 端到端流程的三套视图（必须对齐，否则需求会错位）

同一件事在三个层面有三种切法，本文的功能域划分**以代码的 10 个工作区为准**，但需求描述必须回到用户的 5 步认知。

| 视图 | 内容 | 定义位置 | 用途 |
|---|---|---|---|
| UI 流程条（5 步） | 项目设定 → 剧本创作 → 角色与场景 → 分镜制作 → 合成出片 | `src/components/FlowTabs.tsx`，`FlowTabKey = "config" \| "script" \| "assets" \| "storyboard" \| "final"` | 用户看到的进度感 |
| 领域生产流程（9 阶段） | 风格 → 资产 → 分镜 → 出图 → 配音 → 合成 → 判据速查 → AI 执行顺序 → 排障 | 技能包 `PRODUCTION_FLOW.md`、`00-common.md` | 剧组实际干活顺序 |
| 代码工作区（10 个） | `projects` / `writing` / `casting` / `art` / `storyboard` / `shoot` / `jobs` / `compose` / `skills` / `settings` | `src/store.tsx` 的 `WorkspaceKey`，`LEGACY_KEY_MAP` 兼容 `prep`/`script`→`writing`、`assets`→`art` | 功能点的真实落点 |

领域生产流程的三条铁律（来自技能包，代码中体现为门禁与草案机制）：

1. **风格未定 → 不出资产**；
2. **资产未就绪 → 出的图只能是草案**（`shot.image_draft=1`，写入点 `media::draft_reason_of(has_characters, ref_empty)`）；
3. **草案不进合成**（`media::compose_skips_draft`：无视频 + 有图 + `image_draft=1` 排除出片并计入 `draft_excluded`；全部为草案时报错「本集只有草案图，未绑定参考图，不能成片」）。

全站术语唯一源在 `src/lib/flow/next.ts` 的 `FLOW_LABEL`（writing=剧本创作、casting=角色与场景、storyboard=分镜制作、compose=合成出片），**必须与 `FlowTabs.tsx` 的 `FLOW_TABS` 逐字一致**；内部 `shoot` 阶段在 `FlowBanner` 中显示「出图与配音」，不作为第六个页面入口。

### 用户视角的唯一闭环

无论切几刀，创作者要完成的事情只有一件：**写剧本 → 定人物 → 拆镜头 → 出片**。仓库内的功能审计（`docs/superpowers/specs/2026-12-24-feature-audit-and-verdict.md`）已把判定口径写死：留=每天做一集必用、合=同一件事有两个以上入口、砍=没有它流程照跑、补=没有它做不完一集，并给出结论"做一集漫剧只该有四个动作"。该判定目前**是判定而未实施**：代码里 10 个工作区、41 个入口仍然并存。本文第 6 章的缺口分析大量引用这条结论。

## 1.4 证据分级口径（本文最重要的约定）

任务要求"结论必须基于代码真实核查，禁止编造"。为让读者能判断每条结论的可信度，本文所有功能点标注证据等级：

| 等级 | 含义 | 判定方法 |
|---|---|---|
| **A 已实现可运行** | 前端有入口、后端有命令、状态有落库字段，且三者在代码中对得上 | 前端组件 + `invoke` 调用 + `#[tauri::command]` + 表字段四点闭合 |
| **B 部分实现** | 有实现但缺关键分支（如只有提示不拦截、只有后端无 UI、只改状态不中断） | 找到缺失侧证据 |
| **C 判定未实施** | 设计文档/审计已判定，代码未落地 | 文档有、代码 grep 无 |
| **D 缺失** | 代码与文档均无 | 双向 grep 无 |
| **E 存疑待验证** | 代码存在但静态阅读无法确认行为（需运行验证） | 列入附录 C |

核查基线：`src/` 465 个 `.ts/.tsx`、约 42,451 行；`src-tauri/src/` 24 个 `.rs`、约 22,194 行；`#[tauri::command]` 共 **92** 个；`src/views/` 下 10 个工作区目录；`src/components/` 约 111 个文件；技能包 14 个 md。质量门禁现状：`cargo test` 190 passed、`tsc` 0 错误、JS 单测 105 passed、release 构建通过。

## 1.5 术语与缩写

| 术语 | 含义 | 代码对应 |
|---|---|---|
| 剧集 / 集 | 一集成片的生产单元 | `episode` 表 |
| 镜 / 镜头卡 | 分镜最小单位 | `shot` 表 |
| 草案 | 未绑参考图/资产未就绪时出的图，不进合成 | `shot.image_draft=1` |
| 就绪 | 资产可被出图使用（提示词齐 + 已采用照片） | `assets::readiness` 的 `prompt_ready` / `casting_adopted` |
| 定稿 / 解锁 | 剧本锁定后不再被批量生成覆盖 | `episodeLock.ts` 的 `LOCKED_STATUS` / `unlockPatch` |
| 变更台账 | 每次写入前记录旧值，可回滚 | `working_changes` 表、`wc_*` 5 命令 |
| 契约 | 模型输出必须满足的 JSON Schema | `contract.rs::schema_for`（setting/costume/shot/shot_fix/asset/plan/outline/script） |
| 门禁 | 前置条件未满足时的阻断/提示 | `videoGate.ts`、`GateBlocked.tsx` |
| 过期（stale） | 上游变更导致下游产物失效 | `flow/stale.ts`、`episode_staleness_report` |
| 剧组 | 后台智能体编排器 | `crew.rs`、`lib/crew/` |
| 深链 | 带定位参数的页面跳转（定位到镜/资产） | `f2-goto` 自定义事件、`useShootData` |

---

# 第 2 章 功能全景清单（功能域 → 功能点 → 代码入口）

## 2.0 读表说明

- **功能域编号 F1–F13**：以代码 10 个工作区为骨，把"分镜/生视频/任务/剧组"这类跨页能力按真实落点拆开，避免同一功能被两个域重复认领。
- **入口列**：前端一律给相对 `src/` 的路径；后端一律给 `#[tauri::command]` 名字或 Rust 文件::函数。
- **实体 CRUD 的统一入口**：项目、剧集、镜头、角色、道具、场景等实体的增删改**没有专用命令**，统一走 `main.rs` 的通用四件套 `db_list` / `db_upsert` / `db_delete` / `db_path`，业务校验在前端与 `db.rs` 内部完成。这一点决定了后面很多需求"前置条件"的写法——校验不在后端接口层，而在前端流程层。
- **证据等级**：A 已实现可运行 / B 部分实现 / C 判定未实施 / D 缺失 / E 存疑待验证（口径见 §1.4）。

## F1 首页与项目空间（工作区 `projects`）

| 编号 | 功能点 | 前端入口 | 后端命令 / 关键实现 | 证据 |
|---|---|---|---|---|
| FR-1.1 | 一句话建项目（自然语言出题材、集数、人设） | `views/home/composer/sections/ComposerPanel.tsx`、`views/home/composer/shared.ts`（`buildIdeas`/`autoTitle`） | `db_upsert`（project）、`llm_generate` | A |
| FR-1.2 | 四模式胶囊（漫剧连载/品牌广告/爆款短片/口播带货） | `views/home/composer/sections/ComposerModeBar.tsx`、`shared.ts` 的 `MODES` | 无（写入 project.mode 字段） | A |
| FR-1.3 | 集数档位（1/4/8/12/24 集） | `shared.ts` 的 `EP_COUNTS` | `db_upsert`（episode 批量） | A |
| FR-1.4 | 快捷题材标签、主角/钩子预设 | `shared.ts` 的 `QUICK_TAGS`/`PICK_HEROES`/`PICK_HOOKS` | 无（纯前端拼装） | A |
| FR-1.5 | "点菜"式灵感（无想法时本地拼梗概，不调模型） | `shared.ts::buildIdeas` | 无 | A |
| FR-1.6 | 项目墙（最近项目、进度五段、打开/删除） | `views/home/ProjectShelf.tsx`、`views/home/HomeRail.tsx`、`components/EpisodeRail.tsx` | `db_list`、`db_delete`、`episode_staleness_report` | A |
| FR-1.7 | 热榜/案例榜（外网只读取样） | `views/home/HomeRail.tsx` | `http_get_json` / `http_get_text`（`netfetch.rs`，域名白名单 4 项） | A |
| FR-1.8 | 工作区切换与侧栏 | `components/Sidebar.tsx`、`store.tsx` 的 `WorkspaceKey` | 无 | A |
| FR-1.9 | 命令面板（全局搜命令/跳转） | `components/CommandPalette.tsx`、`App.tsx:97` | 无 | A |
| FR-1.10 | 五步流程条与阶段推进 | `components/FlowTabs.tsx`、`components/FlowBanner.tsx`、`lib/flow/tabStates.ts`、`lib/flow/next.ts`、`lib/flow/derive.ts` | 无（纯前端派生） | A |
| FR-1.11 | 首启引导清单（可关闭、状态记忆） | `localStorage: f2studio.startChecklist.dismissed` | 无 | A |

## F2 制片筹划（`writing` 工作区 `focus=config`）

| 编号 | 功能点 | 前端入口 | 后端命令 / 关键实现 | 证据 |
|---|---|---|---|---|
| FR-2.1 | 基础信息（片名/题材/画幅/受众） | `views/writing/prep/sections/PrepBasicInfo.tsx` | `db_upsert`（project） | A |
| FR-2.2 | 故事设定（一句话、世界观、禁区） | `views/writing/prep/sections/PrepStoryCard.tsx`、`PrepSettingBar.tsx` | `llm_generate` + `contract.rs::schema_for("setting")` | A |
| FR-2.3 | 风格库选择与风格提示词 | `views/writing/prep/sections/PrepStyleLibrary.tsx` | 无（写 project.style） | A |
| FR-2.4 | 分集规划（题材→各集钩子/梗概） | `views/writing/prep/sections/PrepPlanCard.tsx`、`lib/plan.ts` | `llm_generate` + `schema_for("plan")`、`db_upsert`（episode） | A |
| FR-2.5 | 服化造型总纲（全剧统一服装口径） | 筹划页 + 技能 `02b-costume.md` | `schema_for("costume")` | A |
| FR-2.6 | 筹划工步游标（记住上次停在哪一步） | `localStorage: f2studio.prepStep` | 无 | A |

## F3 剧本创作（`writing` 工作区 `focus=script`）

| 编号 | 功能点 | 前端入口 | 后端命令 / 关键实现 | 证据 |
|---|---|---|---|---|
| FR-3.1 | 分集大纲生成与确认 | `views/writing/script/sections/editor/OutlineCard.tsx` | `llm_generate` + `schema_for("outline")`、`db_upsert`（episode） | A |
| FR-3.2 | 正文剧本生成（技能 `04-outline`→`05-script`） | `views/writing/script/sections/editor/ScriptPipelineModal.tsx`、`lib/pipeline.ts` | `llm_generate` + `schema_for("script")` | A |
| FR-3.3 | 剧本编辑器与工具条（改写/续写/局部重写） | `sections/editor/ScriptToolbar.tsx` | `llm_generate`、`db_upsert` | A |
| FR-3.4 | 定稿/解锁（锁定后不被批量覆盖） | `lib/episodeLock.ts`（`LOCKED_STATUS`/`lockPatch`/`unlockPatch`） | `db_upsert`（episode.status） | A |
| FR-3.5 | 剧本版本历史（保存/列表/回滚/删除/清空） | `ScriptHistoryModal.tsx` | `script_version_save` / `_list` / `_restore` / `_delete` / `_clear`（`script_version.rs`） | A |
| FR-3.6 | 剧本文本清洗与规范化 | `lib/scriptClean.ts` | 无（前端） | A |
| FR-3.7 | 连戏审查（前后镜一致性检查） | `lib/pipeline/review.ts`、技能 `09-review.md` | `llm_generate` | A |
| FR-3.8 | 剧本→拆镜预览与提交 | `ScriptPipelineModal.tsx`、`lib/shotRebuild.ts` | `llm_generate` + `schema_for("shot")`、`db_upsert`（shot） | A |
| FR-3.9 | 剧集管理（多集列表、批量建集、剧集资产总览） | `views/writing/epmgr/sections/EpMgrEpisodeTable.tsx`、`EpMgrAssetGrid.tsx` | `db_list`/`db_upsert`、`episode_asset_readiness` | A |

## F4 资产筹备（`casting` 工作区，角色/道具/场景/音色）

| 编号 | 功能点 | 前端入口 | 后端命令 / 关键实现 | 证据 |
|---|---|---|---|---|
| FR-4.1 | 角色台账（新增/改名/删除/筛选） | `views/casting/sections/CastModals.tsx`、`views/CastingView.tsx` | `db_upsert`/`db_delete`（character） | A |
| FR-4.2 | 角色小传/性格/口吻（cast sheet） | `views/casting/sections/detail/CastSheetCard.tsx` | `llm_generate` + `schema_for("asset")`、`db_upsert` | A |
| FR-4.3 | 结构化造型（外观/服装/发型枚举） | `sections/detail/AnchorCard.tsx`、`lib/look.ts` | `db_upsert`（character.look_json） | B |
| FR-4.4 | 三视图/定妆提示词（anchor prompt） | `sections/detail/AnchorCard.tsx`、技能 `07-image.md` | `asset_sheet_generate`（`media.rs`） | A |
| FR-4.5 | 定妆出图、候选采用、多图对比 | `sections/PhotoCompare.tsx`、`useCastingImageActions.ts` | `asset_image_generate`、`asset_photo_adopt`、`asset_photo_ensure_adopted`、`asset_frame_fit` | A |
| FR-4.6 | 参考照片上传/删除 | `views/casting/sections/CastModals.tsx` | `asset_photos`、`asset_photo_delete`、`db_upsert`（asset_photos 15 列） | A |
| FR-4.7 | 资产就绪体检 + 变更影响面（谁会被牵连） | `sections/ImpactCard.tsx` | `episode_asset_readiness`、`casting_impact`（`refimage.rs`） | A |
| FR-4.8 | 音色档案（保存/列表/试听/解析） | `sections/VoiceCard.tsx`、`voice.rs` | `voice_profile_save` / `_list` / `_preview` / `_resolve` | A |
| FR-4.9 | 道具与场景条目管理 | `views/casting/`（道具/场景子页）、`lib/assetBinding.ts` | `db_upsert`/`db_delete`（prop/location） | A |
| FR-4.10 | 跨集角色同步与绑定 | `lib/characterSync.ts`、`lib/characterBinding.ts` | `db_upsert` | B |

## F5 资产库（`art` 工作区）

| 编号 | 功能点 | 前端入口 | 后端命令 / 关键实现 | 证据 |
|---|---|---|---|---|
| FR-5.1 | 资产台账与筛选（类型/就绪/集数） | `views/assets/sections/AssetsToolbar.tsx`、`AssetsCharacterGrid.tsx` | `asset_list`、`episode_asset_readiness` | A |
| FR-5.2 | 新增/删除资产条目 | `views/assets/sections/AssetCreateModal.tsx` | `db_upsert`/`db_delete` | A |
| FR-5.3 | 资产出图与候选采用 | `views/assets/sections/AssetDetailModal.tsx`、`useAssetsActions.ts` | `asset_image_generate`、`asset_sheet_generate`、`asset_photo_adopt` | A |
| FR-5.4 | 就绪提示与缺件说明 | `views/assets/sections/AssetsNotices.tsx` | `episode_asset_readiness` | A |
| FR-5.5 | 配乐（BGM）管理 | `views/assets/sections/AssetsBgmGrid.tsx` | `media_import`/`media_list`（`media_lib.rs`） | A |
| FR-5.6 | 跨集引用视图（一个角色被几集用） | `views/assets/useAssetsDerived.ts` | `casting_impact`、`episode_asset_readiness` | B |
| FR-5.7 | 参考条联动与预览 | `components/storyboard/RefStrip.tsx`、`image_ref_probe` | `image_ref_probe`、`image_thumb` | A |
| FR-5.8 | 参考资产去重/清理 | — | `assets_dedup_refs`、`audio_cleanup_orphans` | B |

## F6 分镜摄制·分镜（`storyboard` 工作区）

| 编号 | 功能点 | 前端入口 | 后端命令 / 关键实现 | 证据 |
|---|---|---|---|---|
| FR-6.1 | 剧本自动拆镜 / 重建分镜 | `lib/shotRebuild.ts`、`views/storyboard/useStoryboardState.ts` | `llm_generate` + `schema_for("shot")`、`db_upsert` | A |
| FR-6.2 | 手动加镜/删镜/复制 | `components/storyboard/SbToolbar.tsx`、`SbMoreActions.tsx` | `db_upsert`/`db_delete` | A |
| FR-6.3 | 镜头卡列表 / 网格 / 拍摄表三种视图 | `ShotCard.tsx`、`ShotGrid.tsx`、`ShotDrawer.tsx`、`SbToolbar.tsx` | 无（视图切换） | A |
| FR-6.4 | 构图与镜头语言（景别/机位/运镜枚举） | `shotEdit/sections/CompositionSection.tsx` | `contract.rs` 枚举 `SHOT_SIZES`7/`CAMERAS`7/`CAMERA_POSITIONS`9 | A |
| FR-6.5 | 角色 @ 绑定与轴线/站位（谁在左谁在右） | `shotControls/sections/CastAxis.tsx`、`ShotControls.tsx` | `shot_cast_panel`、`db_upsert`（shot.character_ids JSON） | A |
| FR-6.6 | 场景/道具绑定 | `shotControls/sections/`（场景行）、`lib/assetBinding.ts` | `shot_scene_bind`、`db_upsert` | A |
| FR-6.7 | 提示词组装（风格+描述+术语改写） | `lib/shots.ts`、`lib/glossary.ts`、`shotEdit/sections/PromptSection.tsx` | `shot_prompt_build`、`shot_prompt_build_episode`（`prompt_build.rs`） | A |
| FR-6.8 | 提示词体检与补词建议 | `components/storyboard/PromptAuditModal.tsx`、`lib/promptcheck.ts` | `llm_generate` | A |
| FR-6.9 | 参考图/参考视频绑定与选取 | `RefStrip.tsx`、`RefVideoRow.tsx`、`AssetCandidatesModal.tsx` | `shot_video_refs`、`shot_assets_list`、`shot_asset_adopt`、`shot_reference_preview` | A |
| FR-6.10 | 逐镜出图（含候选图） | `ShotControls.tsx`、`views/storyboard/shotTaskSubmit.ts` | `image_generate`、`image_thumb` | A |
| FR-6.11 | 逐镜生视频 + 门禁 | `ShotControls.tsx`、`lib/videoGate.ts`、`notices/GateBlocked.tsx` | `video_generate` | B |
| FR-6.12 | 逐镜配音与音效行 | `shotControls/sections/AudioRow.tsx` | `tts_generate`、`voice_resolve` | A |
| FR-6.13 | 连戏链（相邻镜衔接） | `shotControls/sections/ChainRow.tsx`、`lib/pipeline/review.ts` | `llm_generate` | A |
| FR-6.14 | 按角色名批量回填 character_ids | `RebindByCharacterNameModal.tsx` | `db_upsert`（前端匹配） | A |
| FR-6.15 | 健康度/门禁汇总提示 | `notices/HealthBar.tsx`、`lib/flow/stale.ts` | `episode_staleness_report`、`episode_production_plan` | A |
| FR-6.16 | 一键成片（整集串跑） | `components/storyboard/OneTakeAction.tsx`、`lib/oneTake/run.ts`、`lib/oneTake/plan.ts` | `llm_generate`/`image_generate`/`video_generate`/`tts_generate`/`compose_render` 串联 | B |
| FR-6.17 | 任务提交与进度（单镜/批量） | `components/TaskPill.tsx`、`components/taskPill/useTaskPill.ts` | `task_list`、`task_cancel`、`task_retry` | A |
| FR-6.18 | 从任务/提示深链回镜头 | `views/shoot/useShootData.ts`、`f2-goto` 事件 | 无 | A |

## F7 分镜摄制·生视频队列（`shoot` 工作区）

| 编号 | 功能点 | 前端入口 | 后端命令 / 关键实现 | 证据 |
|---|---|---|---|---|
| FR-7.1 | 批量生视频与"挑图"（为每镜选参考帧） | `views/shoot/sections/ShootToolbar.tsx`、`AssetPickerModal.tsx` | `video_generate`、`shot_assets_list` | A |
| FR-7.2 | 生产统计与筛选（待生成/已生成/失败） | `views/shoot/sections/ShootStats.tsx`、`useShootDerived.ts` | `episode_production_plan` | A |
| FR-7.3 | 队列重试/取消 | `views/shoot/assetActions.ts`、`shotTaskOps.ts` | `task_retry`、`task_cancel` | B |
| FR-7.4 | 生产计划与排障提示 | `lib/productionView.ts`、技能 `08-video.md` | `episode_production_plan` | A |

## F8 成片审片（`compose` 工作区）

| 编号 | 功能点 | 前端入口 | 后端命令 / 关键实现 | 证据 |
|---|---|---|---|---|
| FR-8.1 | 合成参数（分辨率/帧率/转场/字幕/BGM/音量/是否带配音） | `views/compose/sections/ComposeSidePanel.tsx`、`lib/exportProfile.ts` | `compose_render`（`ComposeParams`） | A |
| FR-8.2 | 执行合成（FFmpeg 拼轨、硬切/淡入淡出） | `views/compose/useComposeActions.ts` | `compose_render` → `media.rs::compose_render_core` | A |
| FR-8.3 | 成片播放与按镜定位 | `ComposeStage.tsx`、`ComposeShotsTable.tsx` | `media_list` | A |
| FR-8.4 | 草案排除与跳过明细 | `useComposeData.ts` | `compose_skips_draft`、`draft_excluded` | A |
| FR-8.5 | 音频路由（原声/配音/无音） | `ComposeShotsTable.tsx`、`useComposeActions.ts` | `media::resolve_audio_source`、`voice_resolve` | A |
| FR-8.6 | 素材过期/脏标记提示 | `useComposeData.ts`、`lib/flow/stale.ts` | `episode_staleness_report` | A |
| FR-8.7 | 导出规格与打开成片目录 | `lib/exportProfile.ts`（`EXPORT_SPECS`/`profileTag`） | `storage_open`、`media_list` | A |
| FR-8.8 | 媒体库（导入/列表/改名/删除） | — | `media_import`/`media_list`/`media_update`/`media_delete` | B |

## F9 任务中心（`jobs` 工作区）

| 编号 | 功能点 | 前端入口 | 后端命令 / 关键实现 | 证据 |
|---|---|---|---|---|
| FR-9.1 | 任务台账、状态筛选、按集/镜过滤 | `views/jobs/sections/JobsToolbar.tsx`、`table/JobsFilterBar.tsx`、`lib/tasks.ts` | `task_list` | A |
| FR-9.2 | 重试与取消 | `views/jobs/useJobsActions.ts` | `task_retry`、`task_cancel`（`task.rs`） | B |
| FR-9.3 | 三层错误（用户语/技术码/原始报文） | `views/jobs/`（明细区）、`lib/tasks.ts` | `task.rs` 错误结构 | A |
| FR-9.4 | 变更台账（接受/拒绝/全接受/回滚记录） | `views/jobs/sections/JobsChanges.tsx` | `wc_list`/`wc_accept`/`wc_reject`/`wc_accept_all`/`wc_record`（`wc.rs`） | A |
| FR-9.5 | 任务角标与常驻提示 | `components/TaskPill.tsx` | `task_list` | A |

## F10 剧组编排（`components/CrewPanel`）

| 编号 | 功能点 | 前端入口 | 后端命令 / 关键实现 | 证据 |
|---|---|---|---|---|
| FR-10.1 | 启动/暂停/恢复/查询剧组运行 | `components/CrewPanel.tsx`、`components/crew/ChatStream.tsx`、`lib/crew/runner.ts` | `crew_start`/`crew_pause`/`crew_resume`/`crew_state`/`crew_run_get` | A |
| FR-10.2 | 计划与作业 DAG、需确认节点暂停 | `lib/crew/plan`、`lib/crew/dispatch/*`、`lib/crew/runner/control.ts` | `crew_plan`、`crew_report` | A |
| FR-10.3 | 消息流与待处理确认 | `ChatStream.tsx`、`lib/crew/store.ts` | `crew_messages`、`crew_message_upsert`、`crew_message_pending` | A |
| FR-10.4 | 剧组技能偏好（每个职能用哪个技能） | `views/settings/panels/CrewSkillPanel.tsx`、`lib/crew/skillPrefs.ts` | `localStorage: f2studio.crew.skills`、`skill_list` | A |
| FR-10.5 | 费用估算 | `lib/crew/cost.ts` | 无 | B |
| FR-10.6 | 剧组动作撤销 | `lib/crew/undo.ts` | `db_upsert`（还原旧值） | B |
| FR-10.7 | 面板宽度与自动模式偏好 | `localStorage: f2studio.crew.width` / `f2studio.crew.auto` | 无 | A |

## F11 技能包（`skills` 工作区）

| 编号 | 功能点 | 前端入口 | 后端命令 / 关键实现 | 证据 |
|---|---|---|---|---|
| FR-11.1 | 技能列表与正文预览（14 个 md） | `views/SkillsView.tsx`、`views/skills/` | `skill_list`、`skill_preview`（`skills.rs`，读 `src-tauri/resources/skills/`） | A |
| FR-11.2 | 技能与剧组职能映射 | `lib/crew/skillPrefs.ts`、`lib/crew/roles.ts`（146 行） | 无 | A |

## F12 设置（`settings` 工作区）

| 编号 | 功能点 | 前端入口 | 后端命令 / 关键实现 | 证据 |
|---|---|---|---|---|
| FR-12.1 | 四类通道配置（text/image/video/tts）CRUD | `views/settings/panels/ModelPanel.tsx`、`ProviderSection.tsx` | `providers_list`/`provider_upsert`/`provider_delete`（`providers.rs`） | A |
| FR-12.2 | 通道连通性测试与探测、拉模型列表 | `ProviderSection.tsx` | `provider_test`、`provider_probe`、`provider_models` | A |
| FR-12.3 | API Key 加密落库（DPAPI）、界面不回显明文 | `ProviderSection.tsx` | `dpapi.rs`、`provider_config.api_key_enc` | A |
| FR-12.4 | 网络代理（开关+地址，仅本机保存） | `lib/netProxy.ts`（`NET_PROXY_KEY=f2studio.net.proxy`） | `net_proxy_set`（`media.rs`） | A |
| FR-12.5 | 存储根查看/选择/切换/重置/打开目录 | `views/settings/panels/StoragePanel.tsx` | `storage_info`/`storage_pick_dir`/`storage_set_root`/`storage_reset_root`/`storage_open` | A |
| FR-12.6 | 工程备份 | `StoragePanel.tsx` | `project_backup`（`VACUUM INTO`） | A |
| FR-12.7 | 可移植工程（相对路径导出/绝对化/路径报告） | `StoragePanel.tsx` | `project_export_movable`/`project_paths_absolutize`/`project_paths_report`（`portable.rs`） | B |
| FR-12.8 | 关于页与安全说明（脱敏口径公示） | `views/settings/panels/AboutPanel.tsx` | `app_info` | A |
| FR-12.9 | 界面偏好重置（清 `f2studio.*`） | `views/settings/shared.ts`、`SettingsShell.tsx`（4 分组：model/crew/storage/about） | 无 | A |

## F13 平台通用能力与边界

| 编号 | 功能点 | 前端入口 | 后端命令 / 关键实现 | 证据 |
|---|---|---|---|---|
| FR-13.1 | 项目术语表读取/写入（风格词/外观词/禁用词/改写规则） | **无 UI**（`lib/glossary.ts` 只在拆镜时被调用） | `project_glossary_get`/`project_glossary_set`、`prompt_build.rs::apply_glossary` | B |
| FR-13.2 | 运行日志（追加/取路径/读尾部） | `StoragePanel.tsx`（仅"打开日志"）、`app/useAppShell.ts:133` | `app_log_append`/`app_log_path`/`app_log_tail`（`applog.rs`） | B |
| FR-13.3 | 文本契约三级降级（tool calling → json_object → prompt） | — | `llm.rs::generate_core`、`contract.rs`、环境变量 `F2_CONTRACT_MODE_OVERRIDE` | A |
| FR-13.4 | 原始报文导出与脱敏 | — | `llm_dump_raw`（`redact.rs` 屏蔽 Bearer/api_key/sk-） | A |
| FR-13.5 | 外网只读取样与 SSRF 防护 | `HomeRail.tsx` | `http_get_json`/`http_get_text`、`guard_url`（拒非 http/https、空主机、回环/内网段） | A |
| FR-13.6 | 内容哈希与变更追踪（16 位十六进制） | `lib/hash.ts::contentHash` | 各表 `*_hash`、`base_version` | A |
| FR-13.7 | 浏览器预览 Mock 通道 | `lib/mock/*`、`invoke.ts`、`f2studio.mockdb.v1` | 无（前端拦截 invoke） | A |
| FR-13.8 | 通用 DB 操作与库文件路径查询 | `lib/api/clients/base.ts` | `db_list`/`db_upsert`/`db_delete`/`db_path` | A |

## 2.9 统计与观察

| 指标 | 数值 | 说明 |
|---|---|---|
| 功能域 | 13 | 由 10 个工作区扩展而来 |
| 功能点 | 105 | FR-1.1 ~ FR-13.8 |
| Tauri 命令 | 92 | 见附录 A |
| 专用命令覆盖率 | 约 46%（43/92） | 其余为通用 DB / 日志 / 网络 / 存储等平台命令 |
| 证据 A 级 | 89 条 | 可直接验收 |
| 证据 B 级 | 16 条 | 缺关键分支或只有单侧实现 |
| C/D 级（未实现） | 见第 6 章 | 缺口清单按 KANO 重新组织 |

三条结构性观察：

1. **能力不缺、连线不足。** 从剧本到成片的每一个动作都有对应命令，但"什么时候该做哪一步、做完怎么确认、失败怎么回来"分散在 13 个域里，靠用户记忆串联。
2. **状态字段是验收的唯一抓手。** `*_hash`、`image_draft`、`readiness`、`episode.status`、`task.status`、`working_changes` 六个字段决定了"这一步到底做完没有"，凡不落这些字段的动作都无法被系统识别。
3. **入口重复是主要体验损耗。** 出图在分镜页、生视频页、资产库三处都有入口；配音在分镜页与合成页两处出现；同一件事两个以上入口，是新用户迷路的首要原因（审计文档的"合"类判定即指此）。

---

# 第 3 章 功能点需求说明（上：F1–F5）

> 本章逐条给出 F1–F5 共 46 个功能点的需求定义。字段固定为：**角色/目标、前置条件、主流程、异常流程、后置状态与验收标准**。凡"前置"中出现通道依赖的，统一指 `provider_config` 中 `kind=text` 的通道。

## F1 首页与项目空间

### FR-1.1 一句话建项目
- **角色/目标**：创作者｜用一句话描述想法，直接得到可开工的项目骨架，不必先填 20 个字段。
- **前置**：已配置 `text` 通道；未配置时首页给出引导而非静默失败。
- **主流程**：①在 Composer 输入一句话 → ②`shared.ts::buildIdeas` 本地补出模式、集数、主角、钩子（不调模型）→ ③确认后 `db_upsert(project)` 并批量建 `episode` → ④`goWorkspace("writing")` 跳转。
- **异常**：模型调用失败按 `llm.rs` 三级降级重试；JSON 解析失败走三级解析（原文→代码围栏→清洗切片）；仍失败则保留输入不清空，允许用户改口径重试。
- **后置/验收**：`project`、`episode` 落库，`f2studio.lastProjectId` 更新，流程条回到第 1 步。验收：创建后重启应用项目仍在；集数与所选档位（`EP_COUNTS`）一致。

### FR-1.2 四模式胶囊
- **角色/目标**：创作者｜用"我要做漫剧连载/品牌广告/爆款短片/口播带货"一句话选定生产范式。
- **前置**：处于首页 Composer 新建态。
- **主流程**：①点击模式胶囊 → ②写入 `project.mode` → ③带动集数档位、分镜密度、时长默认值联动。
- **异常**：切换模式时若已生成故事梗概，需明确提示"梗概将按新模式重算"，不得静默覆盖。
- **后置/验收**：`project.mode` 持久化；四种模式各自的默认集数、默认时长可见且不同。验收：模式切换后重建草稿，字段随之变化。

### FR-1.3 集数档位
- **角色/目标**：创作者｜按更新节奏选 1/4/8/12/24 集，一次把剧集壳建好。
- **前置**：项目已创建或正在创建。
- **主流程**：①选集数 → ②按档位批量 `db_upsert(episode)` → ③剧集轨（`EpisodeRail`）出现对应集号。
- **异常**：中途失败需报告"已建 N 集、失败 M 集"，允许只补失败部分，不得整批回滚后静默丢失。
- **后置/验收**：`episode` 行数=档位值；剧集轨可直接切集；集号连续无空洞。

### FR-1.4 快捷题材/主角/钩子预设
- **角色/目标**：创作者｜不想从零想题材时，点标签直接组合出可用故事方向。
- **前置**：无。
- **主流程**：①点 `QUICK_TAGS`/`PICK_HEROES`/`PICK_HOOKS` 中的标签 → ②标签进入输入词条 → ③参与 `buildIdeas` 组合。
- **异常**：标签数量上限需有约束与提示（避免拼出不可读长句）。
- **后置/验收**：所选标签可在输入框回显并可删除；多次组合结果不重复率可感知。

### FR-1.5 "点菜"式灵感
- **角色/目标**：创作者｜完全没有想法时，让系统端出 3 个可选项，而不是空白输入框。
- **前置**：无网络、无通道也应可用（本地拼装）。
- **主流程**：①点"给我几个方向" → ②`buildIdeas` 本地组合题材+主角+钩子 → ③展示候选卡片 → ④选一个即进入 FR-1.1。
- **异常**：候选重复或语义撞车时应重新抽；不得返回空数组。
- **后置/验收**：断网可用；每次给出 ≥3 条互不相同的方向。

### FR-1.6 项目墙
- **角色/目标**：创作者｜一眼看出"哪个项目卡在哪一集、哪一步"，并快速打开或删除。
- **前置**：至少一个项目。
- **主流程**：①进入 `projects` 工作区 → ②`db_list(project)` + 每项目五段进度（由 `flow/derive.ts` 派生）→ ③点击打开（写入 `lastProjectId`）；删除走 `db_delete`。
- **异常**：删除需二次确认并说明"含该项目的剧集/镜头/资产记录"；若项目正在被任务占用，应提示先停任务。
- **后置/验收**：卡片显示的进度阶段与进入项目后流程条所在阶段一致（这是当前最容易不一致的地方，必须作为硬验收）。

### FR-1.7 热榜/案例榜取样
- **角色/目标**：创作者｜参考当下热点选题材。
- **前置**：可联网；`netfetch` 域名白名单（`top.baidu.com`、`baidu.com`、`zongyimi.com`、`www.zongyimi.com`）内。
- **主流程**：①首页加载时 `http_get_json`/`http_get_text` → ②解析成榜单卡片 → ③点击可把热点词带入选题。
- **异常**：白名单外域名拒绝；超时/解析失败降级为"今日暂无榜单"并保留手动选题入口；**不得阻塞首页渲染**。
- **后置/验收**：断网情况下首页仍可正常新建项目；不产生落盘缓存文件（`netfetch` 仅 GET 不落盘）。

### FR-1.8 工作区切换与侧栏
- **角色/目标**：创作者｜在 10 个工作区间自由跳转且不迷路。
- **前置**：已打开项目。
- **主流程**：①侧栏点击 → ②`store.tsx` 切换 `WorkspaceKey` → ③兼容旧 key（`prep`/`script`→`writing`、`assets`→`art`）。
- **异常**：未选项目时点生产类工作区应提示"先选项目"，不得进入空白页。
- **后置/验收**：当前工作区可持久化；旧链接/旧状态不报错。

### FR-1.9 命令面板
- **角色/目标**：熟练用户｜不点鼠标，用键盘直接到功能。
- **前置**：应用内任意页面。
- **主流程**：①快捷键唤起 `CommandPalette` → ②输入关键字 → ③回车执行命令或跳转。
- **异常**：无匹配项时提示"无匹配"，保留输入。
- **后置/验收**：面板中出现的每个条目都能真实执行（不得出现无效条目）；Esc 关闭。

### FR-1.10 五步流程条
- **角色/目标**：创作者｜知道"我现在在第几步、下一步做什么"。
- **前置**：已打开项目。
- **主流程**：①进度由 `flow/derive.ts` 从数据派生 → ②`FlowTabs` 渲染 5 步 → ③点击可跳转对应工作区。
- **异常**：派生逻辑与页面实际能力不一致时，必须修派生而不是改标签；术语必须与 `FLOW_LABEL` 逐字一致。
- **后置/验收**：五步名称与 `lib/flow/next.ts` 的 `FLOW_LABEL` 完全一致；完成某步后该步状态即时变化。
- **新手引导补充**：`FlowBanner` 必须逐页解释“当前在做什么 / 还缺什么 / 下一步去哪里”；内部 `shoot` 阶段对用户统一显示为「出图与配音」，不暴露重复技术页名。
- **状态验收**：上游未真实完成时，下游不得显示完成勾；项目设定 12 集已建时，同页不得同时显示「未识别任何分集 / 按规划建 0 集」。

### FR-1.11 首启引导清单
- **角色/目标**：新用户｜第一次打开知道"先配通道、再建项目"。
- **前置**：首次启动或清单被重置。
- **主流程**：①显示 3–5 条待办 → ②完成一项自动勾选 → ③可整体关闭（`f2studio.startChecklist.dismissed`）。
- **异常**：关闭后不再打扰；重置偏好后应恢复显示。
- **后置/验收**：清单状态持久化；已完成项在重启后仍为完成态。

## F2 制片筹划

### FR-2.1 基础信息
- **角色/目标**：创作者｜把片名、题材、画幅、受众一次定死，作为后续提示词的全局约束。
- **前置**：项目已建。
- **主流程**：①填写字段 → ②`db_upsert(project)` → ③画幅写入后影响合成默认分辨率（`exportProfile.ts`）。
- **异常**：字段为空时允许保存草稿，但进入拆镜前必须补齐（给出阻断提示）。
- **后置/验收**：`project` 字段落库；画幅与合成预设一致。

### FR-2.2 故事设定生成
- **角色/目标**：创作者｜用一句话设定生成世界观、人物关系、禁区，避免后续各集自相矛盾。
- **前置**：`text` 通道可用；基础信息已填。
- **主流程**：①点生成 → ②`llm_generate` 走 `schema_for("setting")` 契约 → ③校验通过后写入 `project.setting_json` → ④界面展示结构化设定。
- **异常**：契约校验失败按 `errors_hint` 提示模型重试；多次失败降级为纯 prompt 解析；仍失败保留原文供人工编辑，不丢内容。
- **后置/验收**：设定 JSON 可被后续 `prompt_build` 引用；重复生成可选择"覆盖"或"另存"，不得静默覆盖。

### FR-2.3 风格库
- **角色/目标**：创作者｜选定全剧视觉风格，保证所有出图风格一致。
- **前置**：项目已建。
- **主流程**：①从风格库选风格（或自定义）→ ②写入 `project.style` → ③成为所有镜头提示词的前缀。
- **异常**：未选风格直接去出图时须阻断（对应铁律"风格未定→不出资产"）。
- **后置/验收**：风格未选时，资产出图与分镜出图入口给出阻断提示；风格变更后旧图进入"过期"（`flow/stale.ts`）。

### FR-2.4 分集规划
- **角色/目标**：创作者｜先看整季节奏再逐集写，避免写到第 5 集没钩子。
- **前置**：故事设定已生成。
- **主流程**：①点生成规划 → ②`schema_for("plan")` 返回各集钩子/梗概 → ③`db_upsert(episode)` 回填 → ④可单集手改。
- **异常**：集数与档位不一致时提示；部分集回填失败需按集报告。
- **后置/验收**：每集都有钩子与梗概；规划变更不覆盖已定稿剧本（`episodeLock` 生效）。

### FR-2.5 服化造型总纲
- **角色/目标**：创作者｜全剧服装口径统一，避免"同一个人每集换风格"。
- **前置**：故事设定已生成。
- **主流程**：①生成服装总纲（`schema_for("costume")`）→ ②写入项目级服装约束 → ③角色造型默认继承。
- **异常**：单角色覆盖总纲时需留痕迹（记录覆盖来源）。
- **后置/验收**：角色造型未手改时，出图提示词包含总纲服装描述。

### FR-2.6 筹划工步游标
- **角色/目标**：创作者｜中断后回到筹划页能接着上次那一步。
- **前置**：无。
- **主流程**：①每完成一步写 `f2studio.prepStep` → ②重进页面定位到该步。
- **异常**：游标指向的步骤数据已被清空时，回退到第一个未完成步骤。
- **后置/验收**：重启应用后游标仍在；不会停在"已完成但没有数据"的步骤。

## F3 剧本创作

### FR-3.1 分集大纲生成
- **角色/目标**：创作者｜先确认大纲再写正文，避免整集重写。
- **前置**：该集有规划梗概；`text` 通道可用。
- **主流程**：①点生成大纲 → ②`schema_for("outline")` → ③展示分段大纲 → ④用户确认后才允许生成正文。
- **异常**：大纲与设定冲突（人物/地名不存在）时应标红提示而不是直接通过。
- **后置/验收**：大纲落库；未确认大纲时正文生成按钮为阻断态。

### FR-3.2 正文剧本生成
- **角色/目标**：创作者｜一键得到可拆镜的正文剧本。
- **前置**：大纲已确认；本集未定稿（`episodeLock`）。
- **主流程**：①选择技能 `05-script` → ②`llm_generate` 走 `schema_for("script")` → ③结果写入 `episode.script` → ④计算 `script_hash`。
- **异常**：定稿集被再次生成时必须拦截并提示"先解锁"；生成中断需保留已生成段落。
- **后置/验收**：`episode.script` 非空且 `script_hash` 更新；同集会话中 `source_script_hash` 同步以便识别过期分镜。

### FR-3.3 剧本编辑器
- **角色/目标**：创作者｜局部改词，不必重跑整集。
- **前置**：本集已有正文。
- **主流程**：①选中段落 → ②工具条选"改写/扩写/精简/加冲突" → ③`llm_generate` 返回替换文本 → ④用户确认后写回。
- **异常**：AI 返回内容超长/格式错乱时提供"仅替换选中段"兜底；撤销需可用。
- **后置/验收**：每次 AI 改写前自动生成 `script_version` 快照（保证可回滚）；正文 hash 变化后分镜标记过期。

### FR-3.4 定稿与解锁
- **角色/目标**：创作者｜锁住满意的剧本，防止后续批量操作覆盖。
- **前置**：正文非空。
- **主流程**：①点定稿 → ②`lockPatch` 写 `episode.status=LOCKED_STATUS` → ③相关生成入口转为只读。
- **异常**：解锁需明确提示"解锁后剧本可能被重生成覆盖"。
- **后置/验收**：定稿集的所有重新生成入口被禁用或二次确认；解锁后恢复。

### FR-3.5 剧本版本历史
- **角色/目标**：创作者｜改坏了能一键回到上一版。
- **前置**：至少保存过一次版本。
- **主流程**：①编辑器每次大改前 `script_version_save` → ②打开 `ScriptHistoryModal` 列表（`script_version_list`）→ ③选版本 `script_version_restore` → ④可单删/清空。
- **异常**：回滚前应自动把当前版本另存一份（防止回滚即丢失）。
- **后置/验收**：回滚后 `episode.script` 与目标版本逐字一致；版本数上限策略明确（超出时按最旧淘汰并提示）。

### FR-3.6 剧本清洗
- **角色/目标**：创作者｜去掉模型产生的"以下是剧本""场景一："等冗余壳。
- **前置**：正文非空。
- **主流程**：①点清洗 → ②`scriptClean.ts` 规则处理 → ③预览差异 → ④确认写回。
- **异常**：清洗后行数骤减需二次确认（防止误删正文）。
- **后置/验收**：清洗可逆（走版本历史）；不改变有效对白内容。

### FR-3.7 连戏审查
- **角色/目标**：创作者｜发现前后镜/前后集人物、道具、时间断裂。
- **前置**：已有剧本或分镜。
- **主流程**：①触发审查（`pipeline/review.ts`、技能 `09-review.md`）→ ②输出问题清单（位置+原因+建议）→ ③可逐条跳转定位。
- **异常**：审查失败不阻断主流程，降级为提示"未完成审查"。
- **后置/验收**：每条问题都能定位到具体集/镜；问题清单可重复生成且结果稳定。

### FR-3.8 剧本→拆镜预览与提交
- **角色/目标**：创作者｜先看拆出多少镜、每镜写什么，再决定是否入库。
- **前置**：本集正文已定稿（推荐）；资产已建。
- **主流程**：①打开 `ScriptPipelineModal` → ②`schema_for("shot")` 拆镜 → ③预览镜头表 → ④确认后 `db_upsert(shot)` 批量入库并写 `source_script_hash`。
- **异常**：角色名匹配不上时列出未匹配镜次并允许人工绑定（`RebindByCharacterNameModal`）；重建分镜需提示"将覆盖手工修改"。
- **后置/验收**：镜头数、镜号连续；`shot.character_ids` 非空比例可见；覆盖前已生成版本快照。

### FR-3.9 剧集管理与资产总览
- **角色/目标**：创作者｜在多集之间横向对比进度与资产就绪度。
- **前置**：项目有多集。
- **主流程**：①`EpMgrEpisodeTable` 展示集号/状态/字数/镜数 → ②`EpMgrAssetGrid` 展示各集资产就绪 → ③点击进集。
- **异常**：无剧集时给"按规划建集"入口，不得空白。
- **后置/验收**：表格中每列数据均来自真实字段（不得有占位假数据）。

## F4 资产筹备

### FR-4.1 角色台账
- **角色/目标**：创作者｜把角色当"演员"管理：能加、能改名、能删。
- **前置**：项目已建。
- **主流程**：①新增角色（`db_upsert(character)`）→ ②编辑名称/性别/角色定位（`ROLES` 3 项）→ ③删除走 `db_delete`。
- **异常**：角色已被镜头引用时，删除必须提示影响（几集几镜）并要求确认；不得静默置空引用。
- **后置/验收**：删除后相关镜头 `character_ids` 同步清理或标记，且可被"未绑定角色"体检发现。

### FR-4.2 角色小传
- **角色/目标**：创作者｜让模型在写台词与出图时保持同一人格。
- **前置**：角色已建。
- **主流程**：①点生成小传 → ②`schema_for("asset")` → ③写入角色档案 → ④可手改。
- **异常**：生成内容与已有设定冲突需提示。
- **后置/验收**：小传进入提示词上下文；同一角色多次生成可选择保留旧版。

### FR-4.3 结构化造型
- **角色/目标**：创作者｜把"外观"拆成可复用的结构化字段（发型/上装/下装/鞋/配饰），保证跨镜一致。
- **前置**：角色已建。
- **主流程**：①填写或生成结构化造型 → ②写入 `character.look_json` → ③`look.ts` 拼成提示词片段。
- **异常**：字段缺失时出图应提示"造型不完整"（当前仅以 `prompt_ready` 判定，未覆盖完整性）。
- **后置/验收**：同一角色在两集出图中，造型段落逐字一致；`look_json` 可被导出复用。

### FR-4.4 三视图/定妆提示词
- **角色/目标**：创作者｜一次生成"正面/侧面/背面"标准参考，作为全剧锚点。
- **前置**：造型已结构化；`image` 通道可用。
- **主流程**：①点生成定妆图（`asset_sheet_generate`）→ ②返回多视图候选 → ③选一张作为锚图（adopt）。
- **异常**：通道不支持参考图时回退纯文生图并标注"非一致性结果"。
- **后置/验收**：锚图与角色卡绑定；后续出图默认引用该锚图。

### FR-4.5 定妆出图、候选采用、多图对比
- **角色/目标**：创作者｜在 4 张候选里挑一张，并对比不同参数效果。
- **前置**：角色提示词就绪。
- **主流程**：①`asset_image_generate` 出候选 → ②`PhotoCompare` 并排对比 → ③`asset_photo_adopt` 采用 → ④`asset_frame_fit` 校正构图。
- **异常**：全部失败需给出错误可读原因（通道/额度/尺寸）；采用失败不得留下"半采用"状态。
- **后置/验收**：`asset_photos.adopted=1` 唯一；`casting_adopted` 就绪判定随之为真。

### FR-4.6 参考照片上传/删除
- **角色/目标**：创作者｜上传真实参考（素颜照/服装照），提高生成一致性。
- **前置**：角色已建。
- **主流程**：①选择本地图片 → ②落盘到 `root/assets/refs` → ③写 `asset_photos`（15 列，三条库级约束）→ ④可删除。
- **异常**：重复上传去重（`assets_dedup_refs`）；删除被引用照片需提示影响面。
- **后置/验收**：照片文件与库记录一一对应；删除后引用它的镜头进入"参考待绑定"。

### FR-4.7 就绪体检与影响面
- **角色/目标**：创作者｜在出图前知道"还差什么"，在改人设前知道"会牵连哪些集"。
- **前置**：资产与镜头已存在。
- **主流程**：①`episode_asset_readiness` 返回每集就绪明细 → ②`casting_impact` 返回改动影响面（集/镜清单）→ ③点击可跳转修正。
- **异常**：无资产时返回"未就绪"而非空列表；计算超时需可取消。
- **后置/验收**：就绪判定字段（`prompt_ready`/`casting_adopted`）与出图实际行为一致（体检说就绪就必须能出正式图）。

### FR-4.8 音色档案
- **角色/目标**：创作者｜给角色定一把声音，全剧复用。
- **前置**：`tts` 通道可用。
- **主流程**：①选/试听音色（`voice_preview`）→ ②保存（`voice_profile_save`）→ ③绑定角色 → ④合成时 `voice_resolve` 解析。
- **异常**：未绑定音色时合成应按 `resolve_audio_source` 回退（有视频取原声/无则静音）并明示；未支持协议报错「语音通道「{}」暂未支持」需可读。
- **后置/验收**：同一角色跨集音色一致；`rate_method` 记录语速处理方式（`ffmpeg atempo`）。

### FR-4.9 道具与场景条目
- **角色/目标**：创作者｜管理反复出现的道具与场景，避免每镜重写描述。
- **前置**：项目已建。
- **主流程**：①新增条目（`db_upsert`）→ ②出参考图或填描述 → ③镜头绑定时可引用（`shot_scene_bind`）。
- **异常**：条目被引用时删除需提示；未绑场景的镜头在体检中列为缺件。
- **后置/验收**：镜头绑定的场景/道具在提示词中被正确插入。

### FR-4.10 跨集角色同步
- **角色/目标**：创作者｜第 2 集新增角色能自动出现在后续集，不必重复建。
- **前置**：多集项目，角色已建。
- **主流程**：①`characterSync.ts` 比对集间角色差集 → ②提示"本集缺少 X 角色" → ③一键补建或忽略。
- **异常**：同名不同角色需人工区分，禁止自动合并。
- **后置/验收**：同步后各集角色台账一致；不产生重复角色行。

## F5 资产库

### FR-5.1 资产台账与筛选
- **角色/目标**：创作者｜以"库"的视角看全部资产（角色/道具/场景/造型/配乐）并就绪度筛选。
- **前置**：项目内有资产。
- **主流程**：①`asset_list` 拉全量 → ②按类型/就绪/集数筛选 → ③点击进详情。
- **异常**：资产量大于一屏时须分页或虚拟滚动；筛选无结果显示空态提示。
- **后置/验收**：列表数量与库内行数一致（不因软删而错乱，`deleted_at` 非空即排除）。

### FR-5.2 新增/删除资产
- **角色/目标**：创作者｜在库内直接补资产。
- **前置**：无。
- **主流程**：①`AssetCreateModal` 选类型填名 → ②`db_upsert` → ③回到列表。删除走 `db_delete`（软删）。
- **异常**：重名提示；被引用时删除需二次确认并列出引用位置。
- **后置/验收**：删除为软删（`deleted_at` 赋值），可在需要时恢复；关联镜头进入缺件状态。

### FR-5.3 资产出图与候选采用
- **角色/目标**：创作者｜在库内批量出图，不必逐镜操作。
- **前置**：提示词就绪；`image` 通道可用。
- **主流程**：①`AssetDetailModal` 触发出图 → ②候选列表 → ③采用（`asset_photo_adopt`）→ ④候选保留可换。
- **异常**：批量出图部分失败需按条报告；超时任务进入任务中心而非静默丢弃。
- **后置/验收**：采用后该资产为"可出正式图"状态；旧候选仍可回溯。

### FR-5.4 就绪提示
- **角色/目标**：创作者｜在出片前收到"哪些资产还不能用"的清单。
- **前置**：有镜头与资产。
- **主流程**：①`AssetsNotices` 展示缺件原因 → ②点击跳转修正。
- **异常**：无缺件时不显示（不得常驻占位）。
- **后置/验收**：提示条数与体检结果一致。

### FR-5.5 配乐管理
- **角色/目标**：创作者｜为成片准备 BGM。
- **前置**：有本地音频文件。
- **主流程**：①`media_import` 导入 → ②`media_list` 列出 → ③合成时选 BGM 与音量（`bgm_volume`）。
- **异常**：格式不支持需明确报错并给可接受格式；文件丢失时标记失效。
- **后置/验收**：合成时 BGM 可被正确混入（音量参数生效）。

### FR-5.6 跨集引用视图
- **角色/目标**：创作者｜知道"这个角色被哪几集用、改他会牵连谁"。
- **前置**：多集。
- **主流程**：①`useAssetsDerived` 聚合引用关系 → ②展示集/镜维度引用数 → ③跳转定位。
- **异常**：引用关系计算量大时需缓存，避免每次渲染重算。
- **后置/验收**：引用数与 `casting_impact` 一致。

### FR-5.7 参考条联动与预览
- **角色/目标**：创作者｜在镜头内直接看到参考图缩略并确认可用。
- **前置**：镜头已绑参考。
- **主流程**：①`RefStrip` 渲染缩略（`image_thumb`）→ ②`image_ref_probe` 探测有效性 → ③点开大图。
- **异常**：文件缺失时显示占位并标记"参考失效"。
- **后置/验收**：缩略图加载不影响主流程；失效参考不参与出图。

### FR-5.8 参考资产去重/清理
- **角色/目标**：维护者｜清理重复参考与孤儿音频，控制磁盘。
- **前置**：库内有重复项。
- **主流程**：①`assets_dedup_refs` 去重 → ②`audio_cleanup_orphans` 清理孤儿音频 → ③报告清理条数与释放空间。
- **异常**：清理必须只针对"无引用"对象；有引用一律跳过并报告。
- **后置/验收**：清理后所有引用仍可解析；报告数字与实际删除一致。

---

# 第 4 章 功能点需求说明（中：F6 分镜摄制·分镜）

> F6 是全产品最重的功能域：18 个功能点承载"把文字变成画面"的全部动作，也是门禁、草案、参考图、任务这四条机制交汇处。本章对每个功能点单列需求，并在末尾给出跨功能点的状态机约定。

### FR-6.1 剧本自动拆镜 / 重建分镜
- **角色/目标**：创作者｜让系统把自己写的剧本切成一镜一镜的拍摄单元。
- **前置**：本集正文非空；`text` 通道可用；角色/场景条目已建（否则拆出的镜无法绑定）。
- **主流程**：①选本集点"拆镜" → ②`llm_generate` 按 `schema_for("shot")` 输出镜头数组（景别/机位/运镜/角色/描述/台词）→ ③`validate` 通过后 `db_upsert(shot)` 批量写入 → ④每镜写入 `source_script_hash`。
- **异常**：契约校验失败按 `repair_partial_json` 修复后再校验；仍失败则按"成功 N 镜、失败 M 镜"报告并保留已成功部分；重建已有分镜时必须先提示"将覆盖手工修改"并生成快照。
- **后置/验收**：镜号连续、`source_script_hash` 与 `episode.script_hash` 一致；重建前后镜头数变化可见；历史库中 `source_script_hash` 为空的老数据被识别为"来源不明"而非当作最新。

### FR-6.2 手动加镜/删镜/复制
- **角色/目标**：创作者｜在自动结果上补空镜、拆长镜、删废镜。
- **前置**：本集已有分镜或允许从零建。
- **主流程**：①工具条"加镜"→ `db_upsert(shot)` 生成空镜卡 → ②"复制镜"克隆上一镜参数 → ③"删镜"走 `db_delete`（软删）→ ④自动重排序号。
- **异常**：删镜需提示"该镜已有生成的图/视频将被保留为孤儿素材"；复制镜不得复制 `image_draft` 与已生成媒体。
- **后置/验收**：序号连续；删除后合成镜头数与列表一致；孤儿素材可在 FR-5.8 中清理。

### FR-6.3 三种视图（列表/网格/拍摄表）
- **角色/目标**：创作者｜不同阶段用不同密度看镜头（写词用列表、审图用网格、排期用拍摄表）。
- **前置**：有分镜数据。
- **主流程**：①`SbToolbar` 切换视图 → ②列表（`ShotDrawer`）/网格（`ShotGrid`）/拍摄表（紧凑行）→ ③选择状态持久化。
- **异常**：切换视图不得丢失选中镜与滚动位置。
- **后置/验收**：三种视图显示的镜头集合、序号、状态一致。

### FR-6.4 构图与镜头语言
- **角色/目标**：创作者｜用结构化枚举确定景别/机位/运镜，避免"好看一点"这类无法执行的描述。
- **前置**：镜头存在。
- **主流程**：①在 `CompositionSection` 选景别（`SHOT_SIZES` 7 项）、机位（`CAMERA_POSITIONS` 9 项）、机位类型（`CAMERAS` 7 项）→ ②写入 `shot` 字段 → ③提示词自动拼接这些词。
- **异常**：非法枚举值必须被 `contract.rs::validate` 拒绝并提示可选值，不得原样落库。
- **后置/验收**：修改枚举后该镜提示词立即变化，且该镜标记为"图过期"（已有图与新提示词不符）。

### FR-6.5 角色 @ 绑定与轴线/站位
- **角色/目标**：创作者｜确保同一场戏里谁在左谁在右不出错（越轴是漫剧最常见硬伤）。
- **前置**：角色已建；镜头存在。
- **主流程**：①在镜头内 @ 选择出场角色 → ②写入 `shot.character_ids`（JSON 数组）→ ③`CastAxis` 设定站位与朝向 → ④提示词按站位生成"左/右/前景/背景"描述。
- **异常**：未绑定角色时出图只能是草案（`draft_reason_of` 判定 `has_characters=false`）；绑定已删角色需提示重新选择。
- **后置/验收**：`character_ids` 非空则草案标记可解除（仍需参考图）；轴线设置在同场景相邻镜中默认继承。

### FR-6.6 场景/道具绑定
- **角色/目标**：创作者｜把镜头挂到具体场景与道具上，保证多镜同场景描述一致。
- **前置**：场景/道具条目已建。
- **主流程**：①选场景（`shot_scene_bind`）→ ②挂道具 → ③提示词引用条目描述与参考图。
- **异常**：未绑场景的镜在健康度中计为缺件；场景参考图缺失时降级为文字描述。
- **后置/验收**：同场景多镜的场景描述段落逐字一致。

### FR-6.7 提示词组装与术语改写
- **角色/目标**：创作者｜不用学提示词工程，系统把风格+镜头语言+角色+场景拼成一条可用提示词。
- **前置**：风格已定；镜头已绑角色/场景。
- **主流程**：①`shot_prompt_build`（单镜）/`shot_prompt_build_episode`（整集）→ ②`prompt_build.rs::apply_glossary` 套用项目术语表 → ③结果回填 `shot.prompt` → ④界面展示可读分段。
- **异常**：术语表含禁用词时应替换并留痕；空字段不得拼出"undefined"式残句。
- **后置/验收**：提示词变更后该镜标记过期；同一镜重复组装结果稳定（可复现）。

### FR-6.8 提示词体检与补词
- **角色/目标**：创作者｜在花钱出图前，知道提示词哪一项不合格。
- **前置**：镜头提示词已生成。
- **主流程**：①`promptcheck.ts` 规则检查 → ②不合格项列清单（缺景别/缺角色外观/描述过长等）→ ③`PromptAuditModal` 提供"一键补词" → ④补词后重新体检。
- **异常**：补词需模型参与时走 `text` 通道；失败则只给建议不自动改。
- **后置/验收**：体检项与出图失败原因高度对应（体检通过后出图失败率应显著下降）；补词不改变用户已定的镜头语言。

### FR-6.9 参考图/参考视频绑定
- **角色/目标**：创作者｜给每镜指定"照这张图/这段视频生成"，实现画面一致性。
- **前置**：资产已出图或已有参考照片。
- **主流程**：①`RefStrip` 选参考图（`AssetCandidatesModal` 挑图）→ ②`shot_assets_list`/`shot_asset_adopt` 落绑定 → ③参考视频走 `shot_video_refs`（首/尾帧语义）→ ④`shot_reference_preview` 预览。
- **异常**：参考图为空时出图只能是草案；视频参考通道要求公网 URL（`Xing-Video2.0-Reference` 的 `input.media` 仅接受公网 URL 且仅作首/尾帧），本地文件不支持时必须明确提示而非静默失败。
- **后置/验收**：绑定后 `ref_empty=false`，草案可解除；解绑后回到草案状态。

### FR-6.10 逐镜出图
- **角色/目标**：创作者｜一镜一镜出图，每镜可控成本。
- **前置**：提示词就绪；`image` 通道可用。
- **主流程**：①镜头内点"出图" → ②`image_generate`（参考图存在则走 `/v1/images/edits` multipart，字段先试 `image[]`，400/422 换 `image`）→ ③返回候选并落 `shot_assets` → ④采用后 `image_draft` 置 0。
- **异常**：草案判定（`draft_reason_of(has_characters, ref_empty)`）为真时必须把结果标为草案而不是正式图；通道报错需可读（区分额度/尺寸/内容审核）。
- **后置/验收**：正式图（`image_draft=0`）才可进合成；草案在合成时被 `compose_skips_draft` 排除并计数。

### FR-6.11 逐镜生视频 + 门禁
- **角色/目标**：创作者｜把定稿图变成 3–5 秒动态镜头。
- **前置**：该镜已有采用图；资产就绪；合规门禁（`videoGate.ts` 的 `videoPendingShots`/`videoPendingCount`）通过。
- **主流程**：①点"生视频" → ②门禁检查：未就绪则 `GateBlocked` 说明原因 → ③通过后 `video_generate` → ④结果写入镜头媒体。
- **异常**：批量生视频与流程门禁冲突时（历史 P0 问题）必须以"门禁优先、明确提示"处理，不得静默跳过；通道选路优先级为"显式选中 > 默认通道（自身支持参考）> Reference 通道"。
- **后置/验收**：有视频的镜在合成中被视为可用（即使图为草案，有视频正常入片）；门禁提示文案须指出"缺哪一项、去哪里补"。

### FR-6.12 逐镜配音与音效
- **角色/目标**：创作者｜给有台词的镜配人声，给需要的镜加音效。
- **前置**：镜头有台词文本；角色已绑音色；`tts` 通道可用。
- **主流程**：①`AudioRow` 点"配音" → ②`voice_resolve` 解析音色 → ③`tts_generate` 合成 → ④语速用 ffmpeg `atempo` 后处理（单级 0.5–2.0，超范围链式串两段）→ ⑤`rate_method` 留痕。
- **异常**：无音色时提示绑定；协议不支持语速字段时只能后处理，`pitch` 仅记录不下发；合成失败保留失败原因供重试。
- **后置/验收**：每镜音频可独立试听；合成时按 `resolve_audio_source(declared, has_video, has_tts)` 决定取 `tts`/`video_native`/`none`。

### FR-6.13 连戏链
- **角色/目标**：创作者｜检查相邻镜的衔接（服装、光线、道具位置、情绪连续）。
- **前置**：至少两镜有描述。
- **主流程**：①`ChainRow` 展示与上一镜的衔接要点 → ②触发连戏检查（`pipeline/review.ts`）→ ③问题以标签形式挂在镜上。
- **异常**：首镜无上游时不显示链；检查失败不阻断出图。
- **后置/验收**：连戏结论可定位到具体镜；重复检查结果稳定。

### FR-6.14 按角色名批量回填
- **角色/目标**：创作者｜修复历史数据里 `character_ids` 全为空的镜头（真实库存中 15 个镜头全部为空）。
- **前置**：镜头描述中出现了角色名；角色台账存在同名条目。
- **主流程**：①打开 `RebindByCharacterNameModal` → ②扫描描述匹配角色名 → ③预览匹配结果（谁匹配到谁）→ ④确认后 `db_upsert` 批量写 `character_ids`。
- **异常**：未匹配镜需单列（真实案例：15 镜中匹配 12 镜，第 6/8/14 镜正文只写"剑仙""执法者"而角色名为"陈小满"等，无法匹配）；匹配歧义（一镜多人同名）需人工确认。
- **后置/验收**：回填前先备份库；回填后草案限制可解除；未匹配镜在报告中可导出。

### FR-6.15 健康度/门禁汇总
- **角色/目标**：创作者｜一眼看出本集"能不能出片"。
- **前置**：本集有分镜。
- **主流程**：①`HealthBar` 汇总缺角色/缺参考/缺图/草案/过期 → ②`episode_staleness_report` 给出过期明细 → ③`episode_production_plan` 给出建议执行顺序。
- **异常**：数据量大的集需异步计算并显示进度。
- **后置/验收**：健康度结论与逐镜实际状态一致（点进去就是那几镜）。

### FR-6.16 一键成片
- **角色/目标**：创作者｜确认剧本与资产后，让系统整集串跑到成片。
- **前置**：剧本定稿；资产就绪；三类通道（image/video/tts）可用；合成参数已设。
- **主流程**：①`OneTakeAction` 触发 → ②`oneTake/plan.ts` 生成步骤计划（拆镜→出图→生视频→配音→合成）→ ③`oneTake/run.ts` 顺序执行并按步汇报 → ④失败步骤可续跑。
- **异常**：任一步骤无可用通道时应在开始前整体阻断（而不是跑到一半失败）；中途取消需保留已完成产物与断点。
- **后置/验收**：整集跑完后 `compose` 页有可播放成片；断点续跑不重复已完成的付费动作（这是成本红线）。

### FR-6.17 任务提交与进度
- **角色/目标**：创作者｜长任务不阻塞界面，随时知道进度。
- **前置**：触发了任一生成动作。
- **主流程**：①提交任务写 `job` 表 → ②`TaskPill` 显示进行中数量 → ③`task_list` 轮询/事件刷新（`jobEvents.ts`、`useJobRefresh.ts`）→ ④完成/失败提示。
- **异常**：应用重启后任务状态须与实际一致（不得显示"进行中"但后端已无任务）。
- **后置/验收**：`job` 状态机（`TASK_ACTIVE`/`TASK_RETRYABLE`/`TASK_STATUS_LABEL`）与实际结果一致。

### FR-6.18 深链定位
- **角色/目标**：创作者｜从任务、提示、体检结果直接跳到那一镜。
- **前置**：存在可定位对象。
- **主流程**：①点击提示/任务行 → ②派发 `f2-goto` 事件（带 `episodeId`/`shotId`）→ ③`useShootData`/`useStoryboardState` 接收并展开对应镜。
- **异常**：目标已删除时应提示"对象已不存在"并停留在当前页。
- **后置/验收**：从任意提示跳转后，定位到的镜就是问题镜（零错位）。

## 4.19 跨功能点状态机约定（验收基线）

| 状态字段 | 取值含义 | 谁写 | 影响 |
|---|---|---|---|
| `shot.image_draft` | 0 正式 / 1 草案 | `media::draft_reason_of` | 草案不进合成（`compose_skips_draft`） |
| `shot.source_script_hash` | 该镜来源剧本哈希 | 拆镜写入 | 与 `episode.script_hash` 不等即"过期" |
| `shot.character_ids` | JSON 数组 | @ 绑定/回填 | 为空即出草案 |
| `shot_assets.draft` | 目前仅"参考待绑定" | 绑定流程 | 影响可用性文案 |
| `episode.status` | 草稿/定稿（`LOCKED_STATUS`） | `episodeLock.ts` | 定稿后禁批量覆盖 |
| `job.status` | 排队/进行/成功/失败 | `task.rs` | 决定可重试/可取消 |

> 验收硬约定：**任何"这一步做完了"的判断，必须能落到上表某一字段**；靠界面颜色或文案判断完成度的，一律视为未实现。

---

# 第 5 章 功能点需求说明（下：F7–F13）

## F7 分镜摄制·生视频队列

### FR-7.1 批量生视频与"挑图"
- **角色/目标**：创作者｜按集批量出动态镜头，并为每镜指定用哪张图作首帧。
- **前置**：本集有已采用的图；`video` 通道可用；门禁通过。
- **主流程**：①`ShootToolbar` 点"批量生视频" → ②`AssetPickerModal` 逐镜挑图（默认取采用图）→ ③确认后逐镜提交 `video_generate` → ④进度回填到镜头行。
- **异常**：某镜无可用图时跳过并计入"跳过"清单（不得静默）；通道不支持参考帧时降级为纯文生视频并标注。
- **后置/验收**：提交条数 = 实际任务数；跳过项可定位复原。

### FR-7.2 生产统计与筛选
- **角色/目标**：创作者｜知道"还有几镜没出视频、几镜失败要重跑"。
- **前置**：本集有分镜。
- **主流程**：①`ShootStats` 显示待生成/已生成/失败计数 → ②筛选（`useShootDerived`）→ ③按状态批量操作。
- **异常**：计数口径必须与列表行数一致（当前易出现"统计 12、列表 15"的不一致）。
- **后置/验收**：任一筛选下统计数字 = 当前列表可见行数。

### FR-7.3 队列重试/取消
- **角色/目标**：创作者｜失败任务单独重试，误提交可撤回。
- **前置**：存在失败或进行中任务。
- **主流程**：①`task_retry` 重试单任务 → ②`task_cancel` 取消（`task.rs` 取消令牌）→ ③状态回写 `job` 表。
- **异常**：取消为"尽力而为"，已发出的付费请求不可退款，需在取消前明示；已知遗留 `task_cancel` 缺完整取消令牌路径、`detachJobEventBridge` 无人调用（存在事件监听泄漏风险）。
- **后置/验收**：取消后任务不再产出结果、不写脏数据；事件桥在页面卸载时被正确解绑。

### FR-7.4 生产计划与排障
- **角色/目标**：创作者｜不知道下一步干什么时，让系统给出执行顺序与常见故障处置。
- **前置**：本集有分镜。
- **主流程**：①`productionView.ts` + `episode_production_plan` 输出计划 → ②按计划逐步执行 → ③失败项链接到技能 `08-video.md` 的排障段。
- **异常**：计划失败时回退为静态清单，不得空白。
- **后置/验收**：计划步骤与真实按钮一一对应（点得动）。

## F8 成片审片

### FR-8.1 合成参数
- **角色/目标**：创作者｜设定分辨率、帧率、转场、字幕、BGM 与音量、是否保留配音。
- **前置**：本集有可入片镜头。
- **主流程**：①在 `ComposeSidePanel` 设置 `ComposeParams`（`width`/`height`/`fps`/`srt_text`/`subtitle_style`/`bgm_path`/`bgm_volume`/`include_voice`/`transition`）→ ②`exportProfile.ts` 提供预设（含平台规格与 `profileTag`）→ ③参数持久化。
- **异常**：分辨率与画幅（FR-2.1）冲突时提示；BGM 路径失效时阻断并提示重选。
- **后置/验收**：参数改动后若尚未渲染，界面标记"参数已变更，需重新渲染"。

### FR-8.2 执行合成
- **角色/目标**：创作者｜把镜头串成一条可发布的 MP4。
- **前置**：非草案镜头 ≥1（全部为草案时按规则报错「本集只有草案图，未绑定参考图，不能成片」）。
- **主流程**：①点"合成" → ②`compose_render` → `media.rs::compose_render_core` → ③硬切时先 `-f concat -c copy` 无损拼整轨再统一编码；淡入淡出用 `xfade`+`acrossfade` → ④输出到 `root/exports`。
- **异常**：FFmpeg 缺失（应随包 `bin/ffmpeg.exe`）报可读错误；路径含 `%` 时 `ffmpeg_filter_path` 转义；VBR 无时长按 Xing/Info 标签帧数，否则按首帧比特率估算（时长可能偏差，需在结果中标注）。
- **后置/验收**：成片可播放、时长与镜头总时长一致（误差 <0.5s）；失败时保留完整 ffmpeg 命令行供排障。

### FR-8.3 成片播放与按镜定位
- **角色/目标**：创作者｜审片时直接跳到不满意的那一镜重做。
- **前置**：已渲染成片。
- **主流程**：①`ComposeStage` 播放 → ②`ComposeShotsTable` 点击某镜 → ③播放器 seek 到该镜起点。
- **异常**：成片与当前镜头表不一致（改了镜头未重渲）时提示"成片已过期"。
- **后置/验收**：点击任一镜，跳转位置误差 <0.3s。

### FR-8.4 草案排除与跳过明细
- **角色/目标**：创作者｜知道"为什么成片少了三镜"。
- **前置**：存在草案镜。
- **主流程**：①`compose_skips_draft` 计算排除项 → ②界面展示 `draft_excluded` 数量与清单 → ③点击跳转补参考图。
- **异常**：排除后若镜头为 0，必须给出明确错误而非生成空文件。
- **后置/验收**：成片实际镜头数 = 总镜数 − 排除数，且清单可核对。

### FR-8.5 音频路由
- **角色/目标**：创作者｜明确每镜的音从哪来（原声/配音/静音）。
- **前置**：镜头有视频或配音。
- **主流程**：①按 `resolve_audio_source` 决策 → ②`include_voice` 为真时优先 TTS → ③无音轨镜头静音处理并标注。
- **异常**：`video_native` 但视频无音轨时应回退 tts 或静音，不得报错中断整条合成。
- **后置/验收**：成片音画同步；每镜音频来源可在表中看到。

### FR-8.6 过期与脏标记
- **角色/目标**：创作者｜改完剧本/造型后知道哪些成片已失效。
- **前置**：有 `*_hash` 记录。
- **主流程**：①`episode_staleness_report` 比对 hash → ②界面标"过期" → ③提示重渲范围。
- **异常**：hash 为空的历史数据应标"未知"，不得当作最新。
- **后置/验收**：过期标记与真实改动一致（改了就过期、没改不误报）。

### FR-8.7 导出规格与打开目录
- **角色/目标**：创作者｜按平台要求出规格，出完直接找到文件。
- **前置**：已渲染。
- **主流程**：①选 `EXPORT_SPECS` 预设 → ②渲染 → ③`storage_open` 打开 `exports` 目录。
- **异常**：目录不存在时自动创建并提示。
- **后置/验收**：文件名含 `profileTag` 与集号，便于识别。

### FR-8.8 媒体库
- **角色/目标**：创作者｜统一管理导入的图片/音频/视频素材。
- **前置**：有本地素材。
- **主流程**：①`media_import` 导入 → ②`media_list` 浏览 → ③`media_update` 改名/备注 → ④`media_delete` 删除（软删）。
- **异常**：被引用素材删除需提示；同名文件不覆盖（自动重命名）。
- **后置/验收**：素材记录与磁盘文件一致；删除后引用处标记失效。

## F9 任务中心

### FR-9.1 任务台账与筛选
- **角色/目标**：创作者｜集中看所有生成任务的状态与归属。
- **前置**：有任务记录。
- **主流程**：①`task_list` 拉取 → ②按状态/类型/集/镜筛选（`JobsFilterBar`）→ ③点击定位到镜。
- **异常**：任务量大需分页；历史任务可批量清理（仅清记录不清产物，需明示）。
- **后置/验收**：筛选结果与实际任务数一致；点击可定位（FR-6.18）。

### FR-9.2 重试与取消
- **角色/目标**：创作者｜失败即重试，误发即取消。
- **前置**：任务处于失败/进行中。
- **主流程**：①`task_retry` → ②`task_cancel` → ③状态刷新。
- **异常**：成功后不允许重试（避免重复计费）——按钮应置灰并说明原因。
- **后置/验收**：重试生成新任务记录并保留原任务（可追溯）。

### FR-9.3 三层错误信息
- **角色/目标**：创作者｜看不懂技术错误时也能知道"该怎么办"。
- **前置**：任务失败。
- **主流程**：①展示用户语结论（如"通道额度不足"）→ ②展开看技术码 → ③再展开看原始报文（已脱敏）。
- **异常**：脱敏必须覆盖 `Authorization: Bearer`、`api_key`、`sk-` 行，不得泄露密钥。
- **后置/验收**：任取一条失败任务，三层信息均可读且无密钥。

### FR-9.4 变更台账
- **角色/目标**：创作者｜AI 批量改过的内容逐条决定留或撤。
- **前置**：有变更记录（`working_changes`）。
- **主流程**：①`wc_list` 列出变更（含 `base_version`）→ ②逐条 `wc_accept`/`wc_reject` → ③或 `wc_accept_all` → ④`wc_record` 记录新变更。
- **异常**：拒绝时需回滚到 `base_version` 对应内容；若期间内容已被再次修改，需提示冲突而非强行覆盖。
- **后置/验收**：接受/拒绝后字段值与预期一致；冲突场景有明确提示。

### FR-9.5 任务角标
- **角色/目标**：创作者｜在任何页面都知道后台还在跑几件事。
- **前置**：有进行中任务。
- **主流程**：①`TaskPill` 常驻显示数量 → ②点击进入任务中心 → ③完成时提示。
- **异常**：无任务时不占位。
- **后置/验收**：角标数字与 `task_list` 中进行中条数一致（允许 ≤2s 延迟）。

## F10 剧组编排

### FR-10.1 启动/暂停/恢复/查询
- **角色/目标**：创作者｜让"剧组"自动推进多步生产，而非自己逐步点。
- **前置**：剧本与资产基本就绪；`crew.roles.ts` 职能可用。
- **主流程**：①`crew_start` 落内存 + `crew_messages` + 广播 `crew_event:start` → ②前端按事件执行并 `crew_report` → ③后端更新状态并广播 `step|paused|done|failed` → ④`crew_state`/`crew_run_get` 查询。
- **异常**：需确认节点自动转 `paused`，等 `crew_resume`；应用重启后内存态丢失，需能重建或明确提示"运行已中断"。
- **后置/验收**：`RunState`（`run_id`/`queue`/`done`/`status`/`confirm_at`/`job_dag`/`awaiting_action`）与实际进度一致。

### FR-10.2 计划与作业 DAG
- **角色/目标**：创作者｜看到剧组打算按什么顺序做事，并可在关键节点刹车。
- **前置**：剧组已启动。
- **主流程**：①`crew_plan` 生成步骤计划 → ②`dispatch/*` 分派到具体动作 → ③`job_dag` 展示依赖 → ④确认节点暂停。
- **异常**：DAG 中有环或缺失依赖时必须在启动前拒绝。
- **后置/验收**：DAG 中每个节点都能落到具体 `ActionId`（`lib/actions.ts`）。

### FR-10.3 消息流与待处理确认
- **角色/目标**：创作者｜用聊天的方式了解进度、回答剧组的提问。
- **前置**：剧组运行中。
- **主流程**：①`ChatStream` 展示消息 → ②`crew_message_pending` 拉待处理 → ③`crew_message_upsert` 回填答复 → ④继续执行。
- **异常**：消息乱序需按时间戳排序；重复消息去重。
- **后置/验收**：消息流完整可回溯（`crew_messages` 落库）。

### FR-10.4 技能偏好
- **角色/目标**：创作者｜指定每个职能用哪个技能（例如"编剧用 05-script 还是自定义技能"）。
- **前置**：技能包存在。
- **主流程**：①`CrewSkillPanel` 为各职能选技能 → ②写 `f2studio.crew.skills` → ③运行时按偏好取技能正文。
- **异常**：技能文件缺失时回退默认并提示。
- **后置/验收**：偏好生效于实际调用（可在日志中核对使用了哪个技能）。

### FR-10.5 费用估算
- **角色/目标**：创作者｜开始前知道大概要花多少。
- **前置**：有计划。
- **主流程**：①`cost.ts` 按步骤与单价估算 → ②显示预估区间。
- **异常**：单价未知时显示"无法估算"而非 0。
- **后置/验收**：估算是区间且标注"仅供参考"，与实际计费不承诺一致。

### FR-10.6 剧组动作撤销
- **角色/目标**：创作者｜剧组改错了能撤。
- **前置**：有可撤销动作记录。
- **主流程**：①`undo.ts` 取最近动作 → ②还原旧值（`db_upsert`）→ ③记录撤销。
- **异常**：已产生付费产物（图/视频）的撤销只回滚数据不回滚费用，需明示。
- **后置/验收**：撤销后字段回到动作前值；撤销本身可再撤销。

### FR-10.7 面板偏好
- **角色/目标**：创作者｜面板宽度与自动模式按自己习惯。
- **前置**：无。
- **主流程**：①拖拽宽度写 `f2studio.crew.width` → ②切换自动模式写 `f2studio.crew.auto`。
- **异常**：宽度超界需夹取到合理区间。
- **后置/验收**：重启后保持。

## F11 技能包

### FR-11.1 技能列表与预览
- **角色/目标**：创作者｜知道系统内置了哪些"专业规范"，并读懂它要求什么。
- **前置**：`src-tauri/resources/skills/` 下 14 个 md 存在。
- **主流程**：①`skill_list` 列出 → ②`skill_preview` 读正文 → ③界面按 Markdown 渲染。
- **异常**：文件缺失时列出但标"缺失"；预览失败给路径方便排查。
- **后置/验收**：14 个技能全部可预览；改动 md 后重启生效（纯资源，不需重编译 Rust）。

### FR-11.2 技能与职能映射
- **角色/目标**：创作者｜搞清楚"哪个环节该用哪份规范"。
- **前置**：技能与剧组已就绪。
- **主流程**：①`roles.ts` 定义职能 → ②`skillPrefs.ts` 建立映射 → ③界面展示映射表。
- **异常**：一职能映射多技能时需明确主/辅。
- **后置/验收**：映射表与运行实际一致。

## F12 设置

### FR-12.1 四类通道 CRUD
- **角色/目标**：创作者｜接入自己的模型服务（文本/图片/视频/语音）。
- **前置**：有第三方服务账号与 Key。
- **主流程**：①新建通道选 `kind`（text/image/video/tts）→ ②填 base URL、模型名、Key → ③`provider_upsert` 落库（Key 走 DPAPI 存 `api_key_enc`）→ ④可设默认通道。
- **异常**：Key 缺失/格式错时保存应拒绝并提示；重复通道名提示；删除被使用中的默认通道需先改默认。
- **后置/验收**：界面永不回显明文 Key；重启后通道仍可用。

### FR-12.2 连通性测试与模型列表
- **角色/目标**：创作者｜配完立刻知道通不通、有哪些模型可用。
- **前置**：通道已保存。
- **主流程**：①`provider_test` 发最小请求 → ②`provider_probe` 探测能力（是否支持参考图/异步）→ ③`provider_models` 拉模型列表供选择。
- **异常**：代理/证书问题时提示检查网络代理（FR-12.4）；探测超时给可读错误。
- **后置/验收**：探测结论与实际出图行为一致（探测说支持参考图，就必须走 edits 路径成功）。

### FR-12.3 密钥加密与脱敏
- **角色/目标**：安全要求｜Key 不落明文、不进日志。
- **前置**：保存通道。
- **主流程**：①`dpapi.rs` 加密 → ②存 `provider_config.api_key_enc` → ③`llm_dump_raw` 落盘前按行屏蔽敏感串。
- **异常**：DPAPI 不可用（跨机器拷贝配置）时应报"需重新填写 Key"而非静默失败。
- **后置/验收**：直接查库看不到明文；任意日志文件搜不到 `sk-`。

### FR-12.4 网络代理
- **角色/目标**：创作者｜公司网络需代理时能出网。
- **前置**：有代理地址。
- **主流程**：①`netProxy.ts` 保存 `{enabled,url}` 到 localStorage → ②改动与启动各推一次 `net_proxy_set` → ③后续请求走代理。
- **异常**：代理不可用时请求超时需可读；关闭代理后应恢复直连（不得残留）。
- **后置/验收**：切换代理后无需重启即可生效；不读系统注册表或环境变量（口径已定）。

### FR-12.5 存储根管理
- **角色/目标**：创作者｜把工程数据放在大容量盘或移动盘。
- **前置**：有可写目录。
- **主流程**：①`storage_info` 显示当前根 → ②`storage_pick_dir` 选目录 → ③`storage_set_root` 切换（迁移走 `VACUUM INTO`）→ ④可 `storage_reset_root`、`storage_open`。
- **异常**：迁移中断需可回退且不损坏旧库；目标盘空间不足需前置校验；禁止直接复制 `-wal`/`-shm`。
- **后置/验收**：切换后项目数据完整（表行数一致）；旧根保留可回退。

### FR-12.6 工程备份
- **角色/目标**：创作者｜升级或大改前留一份可回滚的备份。
- **前置**：库可读。
- **主流程**：①`project_backup` → ②`VACUUM INTO` 生成单文件备份 → ③提示备份路径。
- **异常**：备份文件同名时自动加时间戳，不覆盖旧备份。
- **后置/验收**：备份文件可被直接打开使用（一致性由 VACUUM 保证）。

### FR-12.7 可移植工程
- **角色/目标**：创作者｜把工程拷给别人或换机器继续做。
- **前置**：工程已完成。
- **主流程**：①`project_export_movable` 导出（路径相对化）→ ②目标机器 `project_paths_absolutize` 绝对化 → ③`project_paths_report` 报告缺失文件。
- **异常**：缺失文件需列出清单并允许"仅导出数据不含媒体"。
- **后置/验收**：导出包在另一台机器可打开且媒体路径正确。

### FR-12.8 关于与安全说明
- **角色/目标**：所有人｜知道版本、数据位置、隐私口径。
- **前置**：无。
- **主流程**：①`app_info` 取版本 → ②展示存储位置、日志位置、密钥加密方式、外网白名单。
- **异常**：无。
- **后置/验收**：显示内容与代码实际行为一致（不得写"全程本地"却又上传素材）。

### FR-12.9 界面偏好重置
- **角色/目标**：创作者｜界面错乱时一键恢复。
- **前置**：无。
- **主流程**：①在 `SettingsShell`（4 分组 model/crew/storage/about）点重置 → ②清空 `f2studio.*` 前缀 localStorage → ③刷新默认态。
- **异常**：重置不得影响通道配置与工程数据（只清界面偏好），须明示范围。
- **后置/验收**：重置后通道与项目仍在，仅界面偏好回默认。

> **2026-12-27 变更**：设置页移除「制作偏好」区块（整体档位 极速试稿/均衡推荐/电影精修 + 按工位配置模型 4 工位下拉）。两项偏好原先只写 localStorage、全仓无人读取（未接线，选了不起作用）。用哪条通道改由用户在「设置 → 模型通道」直接启用 / 停用、按 `priority`（越小越优先）决定；不再提供档位 / 工位偏好。

## F13 平台通用能力与边界

### FR-13.1 项目术语表
- **角色/目标**：创作者｜统一风格词/外观词、屏蔽禁用词。
- **前置**：项目存在。
- **主流程**：①`project_glossary_get` 读取 → ②`project_glossary_set` 写入（存 `project.glossary` TEXT JSON）→ ③`prompt_build.rs::apply_glossary` 与 `lib/glossary.ts` 语义等价地应用。
- **异常**：术语表 JSON 损坏需回退空表并提示；前后端两套实现必须行为一致（否则同一镜提示词两端算出不同结果）。
- **后置/验收**：**当前无任何 UI 入口**（`project_glossary` 在前端 0 处调用），属"能力已在、入口缺失"，见第 6 章 KANO 基础型缺口 G-12。

### FR-13.2 运行日志
- **角色/目标**：排障者｜出问题能拿到日志。
- **前置**：有日志写入。
- **主流程**：①`app_log_append` 写 `root/data/logs/f2studio.log` → ②`app_log_path` 返回路径 → ③`app_log_tail` 读尾部（前端仅 1 处调用 `lib/api/clients/media.ts:82`）。
- **异常**：日志超限需轮转，避免撑爆磁盘（当前未见轮转实现）。
- **后置/验收**：可从设置页一键打开日志（`storage_open`）；日志不含密钥。

### FR-13.3 契约三级降级
- **角色/目标**：维护者｜不同模型能力不同，都要能用。
- **前置**：通道已配。
- **主流程**：①先试 `tool calling` → ②失败降级 `response_format.json_object` → ③再降级纯 `prompt` 解析 → ④`F2_CONTRACT_MODE_OVERRIDE=tool|json_object|prompt` 可从指定级开始。
- **异常**：三级全失败需返回结构化错误码，供任务中心展示。
- **后置/验收**：同一 schema 在弱模型上也能产出可解析结果（或明确失败原因）。

### FR-13.4 原始报文导出与脱敏
- **角色/目标**：维护者｜复现问题需要原始报文，但不能泄密。
- **前置**：有调用记录。
- **主流程**：①`llm_dump_raw` 导出 → ②`redact.rs` 按行屏蔽 `Authorization: Bearer`/`api_key`/`sk-`。
- **异常**：脱敏规则应可扩展（新增密钥形态）。
- **后置/验收**：导出文件可直接发给他人。

### FR-13.5 外网只读取样与 SSRF 防护
- **角色/目标**：安全要求｜只访问白名单，且拒绝内网。
- **前置**：联网。
- **主流程**：①`guard_url` 校验协议与主机 → ②白名单 4 项放行 → ③`http_get_json`/`http_get_text` 仅 GET、不落盘。
- **异常**：回环/内网地址（localhost、127.*、10.*、192.168.*、169.254.*、0.0.0.0、172.16–31.*）一律拒绝并记日志。
- **后置/验收**：构造内网 URL 必被拒；无临时缓存文件残留。

### FR-13.6 内容哈希与变更追踪
- **角色/目标**：系统｜判断"过期/脏"的唯一依据。
- **前置**：有内容字段。
- **主流程**：①`contentHash()` 生成 16 位十六进制（LF 归一 + 双 32 位滚动哈希）→ ②各表 `*_hash` 写入 → ③`base_version` 记录变更前值。
- **异常**：哈希碰撞概率需可接受；空值与空串要区分。
- **后置/验收**：内容不变则哈希不变（跨平台一致）。

### FR-13.7 浏览器预览 Mock
- **角色/目标**：开发者｜不开 Tauri 也能看界面。
- **前置**：`vite dev` 环境。
- **主流程**：①`invoke.ts` 拦截调用 → ②`lib/mock/*` 返回种子数据（`f2studio.mockdb.v1`）。
- **异常**：Mock 未覆盖的命令必须报"未实现"而非返回假数据。
- **后置/验收**：Mock 数据不会进入生产库。

### FR-13.8 通用 DB 操作
- **角色/目标**：系统｜为实体 CRUD 提供统一通道。
- **前置**：库已打开。
- **主流程**：①`db_list` 查询 → ②`db_upsert` 写入（含 `deleted_at` 软删语义）→ ③`db_delete` 软删 → ④`db_path` 返回库文件路径。
- **异常**：非白名单表名需拒绝；字段类型不匹配需报错而非静默截断。
- **后置/验收**：所有实体操作可在日志中追溯（表名+主键+操作类型）。

---

# 第 6 章 功能缺口分析（以"完整用户体验"为标准）

## 6.1 评估口径

本章不使用"功能清单是否勾满"作标准，而用一条更硬的标准：

> **一个不懂技术的创作者，在没有任何人教的情况下，能否独立做完一集，并在第二集、第三个项目上稳定复现同样的结果。**

据此拆成七个可检验维度，任一维度断裂都算体验不完整：

| 维度 | 检验问句 | 断裂时的表现 |
|---|---|---|
| 可发现性 | 我不知道下一步该点哪里时，界面告诉我了吗 | 功能存在但找不到入口 |
| 可完成性 | 我能不能从头到尾不断线地做完一集 | 中途被阻断且无解法 |
| 可预期性 | 我点下去之前知不知道要花多久、花多少钱 | 等待无进度、扣费无提示 |
| 可恢复性 | 我做错了、系统崩了，能不能回到原样 | 数据丢失、状态错乱 |
| 可复用性 | 这次调好的东西下次能不能直接用 | 每集从零调 |
| 可协作性 | 我能不能把中间产物交给别人 | 只能自己从头做到尾 |
| 可信任性 | 系统说"好了"我能不能信 | 界面说完成但产物不可用 |

KANO 归类沿用 pm-master 的判定：**基础型**=缺了会极度不满（做不到一集即属此类）；**期望型**=越好越满意（做一集能做，但做十集很累）；**兴奋型**=没想到但会给惊喜。

## 6.2 缺口总览

| 编号 | 缺口名称 | KANO | 主要断裂维度 | 代码证据（核查位置） | 落地状态 |
|---|---|---|---|---|---|
| G-01 | 装完即用的开机自检缺失 | 基础型 | 可完成性 | `app_info` 仅展示，不校验通道/FFmpeg/磁盘 | 已落地（最小版，仅单功能测试，未整套 build 验收） |
| G-02 | 开局"能不能做完一集"预检缺失 | 基础型 | 可完成性 | 门禁分散在 `videoGate.ts`、`HealthBar`、`AssetsNotices`，无统一预检 | 已落地（最小版，仅单功能测试，未整套 build 验收） |
| G-03 | 术语表有能力无入口 | 基础型 | 可发现性 | `project_glossary_get/set` 后端已注册，前端 `project_glossary` 调用 0 处 | 已落地（最小版，仅单功能测试，未整套 build 验收） |
| G-04 | 无回收站/无全局撤销 | 基础型 | 可恢复性 | `db_delete` 为软删（`deleted_at`），但无恢复界面；`wc_*` 只覆盖 AI 变更 | 已落地（最小版，仅单功能测试，未整套 build 验收） |
| G-05 | 无过程产物导出（剧本/分镜表/资产清单） | 基础型 | 可协作性 | `EXPORT_SPECS`/`exportProfile.ts` 只针对成片；无分镜表导出命令 | 已落地（最小版，仅单功能测试，未整套 build 验收） |
| G-06 | 崩溃/重启后状态不一致 | 基础型 | 可恢复性 | `crew.rs` `RunState` 在内存；重启后无重建；`detachJobEventBridge` 无人调用 | 已落地（最小版，仅单功能测试，未整套 build 验收） |
| G-07 | 无自动保存与并发写提示 | 基础型 | 可恢复性 | 编辑即时 `db_upsert`，无 `working_changes` 之外的用户侧快照 | 已落地（最小版，仅单功能测试，未整套 build 验收） |
| G-08 | 跨集批量改动缺失 | 基础型 | 可复用性 | `characterSync.ts` 只提示差集，不做造型批量下发 | 已落地（最小版，仅单功能测试，未整套 build 验收） |
| G-09 | 无成本护栏与扣费确认 | 基础型 | 可预期性 | 批量出图/生视频直接提交 `job`，无预算上限与二次确认 | 已落地（最小版，仅单功能测试，未整套 build 验收） |
| G-10 | 无自动重试与退避策略 | 基础型 | 可完成性 | `task_retry` 需手动；无重试次数/间隔配置 | 已落地（最小版，仅单功能测试，未整套 build 验收） |
| G-11 | 长任务无 ETA 与百分比 | 基础型 | 可预期性 | `TaskPill`/`JobsView` 只给状态，不给进度百分比 | 已落地（最小版，仅单功能测试，未整套 build 验收） |
| G-12 | 无内容级检索（角色名/台词/镜号） | 基础型 | 可发现性 | `CommandPalette` 只覆盖命令跳转，未见镜头内容全文检索入口 | 已落地（最小版，仅单功能测试，未整套 build 验收） |
| G-13 | 主流程无键盘流 | 基础型 | 可完成性 | 镜头级操作（下一镜/采用第 N 张/播放）无快捷键定义 | 二期待办（入口收敛二期/自动派发待办） |
| G-14 | "为什么不能用"的解释不统一 | 基础型 | 可信任性 | 草案/过期/缺件三类状态文案分散在 `HealthBar`、`ShotCard`、`GateBlocked` | 二期待办（入口收敛二期/自动派发待办） |
| G-15 | 无环境体检（FFmpeg/磁盘/库完整性） | 基础型 | 可完成性 | 打包含 `bin/ffmpeg.exe`、`bin/ffprobe.exe`，但无启动校验 | 二期待办（入口收敛二期/自动派发待办） |
| G-16 | 出错无"一键交给我"通道 | 基础型 | 可信任性 | `app_log_tail` 仅 `media.ts:82` 1 处调用，无诊断包导出 | 已落地（最小版，仅单功能测试，未整套 build 验收） |
| G-17 | 角色一致性未到 IP 级 | 期望型 | 可复用性 | 计划中的性别/上装/下装/鞋结构化、anchor 写全、三视图"服装修完整"未完成 | 已落地（最小版，仅单功能测试，未整套 build 验收） |
| G-18 | 图像编辑能力缺失 | 期望型 | 可复用性 | 只有整图重生成，无局部重绘/姿态控制 | 已落地（最小版，仅单功能测试，未整套 build 验收） |
| G-19 | 视频参考受限 | 期望型 | 可完成性 | `Xing-Video2.0-Reference` 仅公网 URL 且仅首/尾帧 | 二期待办（入口收敛二期/自动派发待办） |
| G-20 | 配音表达力单薄 | 期望型 | 可复用性 | `pitch` 只记录不下发；无口型对齐、无对白分轨 | 二期待办（入口收敛二期/自动派发待办） |
| G-21 | 无时间轴编辑 | 期望型 | 可完成性 | `ComposeStage` 只有播放+按镜跳转，无裁剪/重排 | 已落地（最小版，仅单功能测试，未整套 build 验收） |
| G-22 | 字幕无逐句对轴 | 期望型 | 可完成性 | `srt_text` 直接进 `compose_render` | 已落地（最小版，仅单功能测试，未整套 build 验收） |
| G-23 | 无模板与预设包 | 期望型 | 可复用性 | 风格库/技能包存在，但无项目级模板导出导入 | 已落地（最小版，仅单功能测试，未整套 build 验收） |
| G-24 | 无项目数据洞察 | 期望型 | 可预期性 | `crew/cost.ts` 只做单次预估，无累计耗时/成本看板 | 已落地（最小版，仅单功能测试，未整套 build 验收） |
| G-25 | 零协作能力 | 期望型 | 可协作性 | 无账号/权限/同步模块 | 已落地（最小版，仅单功能测试，未整套 build 验收） |
| G-26 | 无移动端/分享审片 | 期望型 | 可协作性 | 成片仅本地 `exports` 目录 | 二期待办（入口收敛二期/自动派发待办） |
| G-27 | 真·全自动档 | 兴奋型 | 可完成性 | `oneTake` 已接近，但仍需多次确认 | 已落地（最小版，仅单功能测试，未整套 build 验收） |
| G-28 | 自然语言单镜返工 | 兴奋型 | 可复用性 | 需重建提示词再出图，无"改一句话只重生该镜" | 已落地（最小版，仅单功能测试，未整套 build 验收） |
| G-29 | 候选自动选优 | 兴奋型 | 可信任性 | 候选全靠人眼挑（`PhotoCompare`/`AssetCandidatesModal`） | 已落地（最小版，仅单功能测试，未整套 build 验收） |
| G-30 | 观众视角预演 | 兴奋型 | 可信任性 | 无钩子强度/前 3 秒评估 | 已落地（最小版，仅单功能测试，未整套 build 验收） |
| G-31 | 跨项目资产沉淀 | 兴奋型 | 可复用性 | 资产绑定单项目，无个人库 | 已落地（最小版，仅单功能测试，未整套 build 验收） |
| G-32 | 平台化交付建议 | 兴奋型 | 可协作性 | 只出视频文件，无标题/封面/话题建议 | 已落地（最小版，仅单功能测试，未整套 build 验收） |

## 6.3 基础型缺口（16 项，逐条说明）

### G-01 装完即用的开机自检缺失
- **现状**：`app_info` 返回版本与路径，`storage_info` 返回根目录，但二者都不判断"能不能干活"。四类通道（text/image/video/tts）是否齐备、`bin/ffmpeg.exe` 是否可执行、磁盘剩余是否够一集（按每集素材量级估）、数据库是否可读写，全部要等用户真正点"生成"才暴露。
- **体验断裂**：新用户第一次跑，最可能的结局是在第 30 分钟遇到"语音通道未配置"，前 30 分钟的活白做。
- **补齐定义**：启动时执行一次 `env_check`，产出 5 项结论（文本/图像/视频/语音通道、FFmpeg、磁盘、库完整性），首页固定显示一行"环境状态：4/5 就绪"并可点开看缺项，缺项直接给"去配置"按钮。

### G-02 开局"能不能做完一集"预检缺失
- **现状**：门禁存在但分散——`videoGate.ts` 管视频前置、`HealthBar` 管缺件汇总、`AssetsNotices` 管资产、`episode_asset_readiness` 管就绪、`compose_skips_draft` 管成片排除。五处口径各自为政，用户在"分镜"页看到绿灯，到"成片"页才被告知全是草案。
- **体验断裂**：门禁是"拦在最后一米"，不是"拦在第一米"。
- **补齐定义**：进入 `storyboard` 时给一次"本集能否出片"体检（角色绑定率、参考图覆盖率、图就绪率、通道可用性、预计费用），列出阻塞项与修复入口；五项全绿才点亮"一键成片"。

### G-03 术语表有能力无入口
- **现状**：后端 `project_glossary_get`/`project_glossary_set` 已注册，前端 `lib/glossary.ts` 有两端等价实现，`prompt_build.rs::apply_glossary` 也在用，但前端从未调用这两个命令（全仓 `project_glossary` 命中 0 处）。
- **体验断裂**：用户无法统一"我这部戏叫'剑仙'而不是'剑士'"这类口径，只能逐镜手改提示词。
- **补齐定义**：在制片筹划或设置内提供术语表编辑页（词条+替换+禁用词），保存即生效于所有后续提示词组装，并显示"已应用 N 条"。

### G-04 无回收站、无全局撤销
- **现状**：`db_delete` 全部为软删（写 `deleted_at`），技术上完全可恢复，但界面没有"回收站"，也没有任何"恢复"入口；`wc_accept/wc_reject` 只覆盖 AI 产生的变更，用户自己的手改没有任何回滚通道（仅剧本有 `script_version`）。
- **体验断裂**：删错了只能重建；这是"不敢动手"的根源。
- **补齐定义**：全局回收站（按类型/时间列出软删项，可单个/批量恢复，30 天后提示彻底清理）；镜头与资产编辑保留最近 20 步本地快照，Ctrl+Z 可用。

### G-05 无过程产物导出
- **现状**：`exportProfile.ts`/`EXPORT_SPECS` 只服务成片；92 个 Tauri 命令中没有"导出分镜表/剧本/资产清单"的专用命令，只能靠 `db_list` 的原始 JSON。
- **体验断裂**：创作者要把剧本发给配音、把分镜表发给外包、把资产清单给校对，一律做不到。
- **补齐定义**：三个一键导出——剧本（含集/场/角色/台词，docx 或 md）、分镜表（Excel，含镜号/景别/机位/角色/描述/台词/参考图路径）、资产清单（角色/场景/道具/音色/参考图）。导出规格与成片同级对待。

### G-06 崩溃或重启后状态不一致
- **现状**：`crew.rs` 的 `RunState`（`run_id`/`queue`/`done`/`status`/`confirm_at`/`job_dag`/`awaiting_action`）存在内存，进程退出即消失，`crew_messages` 有落库但无"重建运行态"逻辑；`jobEvents.ts` 的 `detachJobEventBridge` 定义了却无人调用，页面卸载后监听可能残留。
- **体验断裂**：重启后剧组面板显示"运行中"但实际没有任何推进，用户以为在跑，白等一小时。
- **补齐定义**：启动时用 `crew_run_get` 与 `job` 表交叉校验，把不可能继续的运行态标为"已中断"并给"从第 N 步续跑"按钮；`detachJobEventBridge` 在组件卸载时强制调用。

### G-07 无自动保存提示与并发写保护
- **现状**：编辑基本是即时写库（`db_upsert`），单窗口下体验尚可；但没有"正在保存/已保存"反馈，也没有窗口级互斥。同一工程开两个窗口，后写的会覆盖先写的，且无提示。
- **体验断裂**：误以为没保存又改一遍，或双窗口互相覆盖。
- **补齐定义**：字段级"已保存"状态标识；检测到同一 `project.db` 被另一实例占用时，第二个实例强制只读并提示。

### G-08 跨集批量改动缺失
- **现状**：`characterSync.ts` 只做"本集缺少 X 角色"的差集提示，不做造型/小传/音色的批量下发。改一个角色的服装，要进 24 集逐集改。
- **体验断裂**：连载剧的"人设统一"在工程上无法一次完成。
- **补齐定义**：角色卡增加"应用到所有集"动作，带影响面预览（将改动 N 集 M 镜）与二次确认，落 `working_changes` 以便整体撤销。

### G-09 无成本护栏与扣费确认
- **现状**：批量出图、批量生视频、一键成片均直接提交 `job`；`crew/cost.ts` 只在剧组侧给预估；没有单集预算上限、没有"预计/已花"看板、没有付费动作的二次确认。
- **体验断裂**：一次误点"批量生视频"，24 镜 × 多家通道的账单不可逆；这是 BYOK 模式最危险的一处。
- **补齐定义**：付费动作前弹出"预计调用 N 次、约 ¥X（按通道单价，未知则显示'未知'）"确认框；项目级可设单集预算上限，超限阻断；任务中心显示本集累计调用数与费用。

### G-10 无自动重试与退避
- **现状**：`task_retry` 只能手点；无重试次数、无指数退避、无"失败 N 次后停止"的策略配置。
- **体验断裂**：网络抖动导致的 20 条失败要手点 20 次。
- **补齐定义**：任务级重试策略（默认 2 次、退避 5s/20s、可关）；批量失败给"全部重试"；连续失败自动熔断并提示检查通道。

### G-11 长任务无 ETA 与百分比
- **现状**：`TaskPill` 与 `JobsView` 只给状态（排队/进行/成功/失败），无百分比、无剩余时间、无总步数。
- **体验断裂**：不知道要不要等，只能反复刷新。
- **补齐定义**：一键成片按"步骤总数 + 已完成数"给百分比与 ETA；单任务按已用时长给"预计还需"（基于同类任务历史均值）。

### G-12 无内容级检索
- **现状**：`CommandPalette` 覆盖"命令跳转"；镜头区的筛选只到状态维度；未见"按角色名/台词关键词/镜号"检索镜头内容的入口（`lib/shots.ts`、`store.tsx` 中无检索实现）。
- **体验断裂**："陈小满在第几集第几镜说了这句话"无法回答，只能翻。
- **补齐定义**：全局搜索框（Ctrl+K 扩展）：可搜角色名、台词片段、镜号、资产名，结果按类型分组并深链到镜（复用 FR-6.18）。

### G-13 主流程无键盘流
- **现状**：全局命令面板有，但镜头级没有任何快捷键定义：切下一镜、采用第 1/2/3/4 张候选、播放/暂停、标为草案、批量选中。
- **体验断裂**：一集 24 镜、每镜 4 张候选，全靠鼠标点击意味着上千次点击。
- **补齐定义**：镜头区快捷键表（J/K 切镜、1–4 采用候选、Space 预览、D 标草案），并在界面提供 `?` 快捷键帮助。

### G-14 "为什么不能用"的解释不统一
- **现状**：草案原因来自 `media::draft_reason_of(has_characters, ref_empty)`，成片排除来自 `compose_skips_draft`，缺件来自 `HealthBar`/`AssetsNotices`，门禁文案来自 `GateBlocked`——四套文案，同一个"这镜不能用"有四种说法。
- **体验断裂**：用户学不会规则，每次都要重新理解。
- **补齐定义**：统一为"不可用原因"单一组件与单一词表（缺角色绑定 / 缺参考图 / 图为草案 / 图已过期 / 缺视频 / 缺音色），任何位置点击都展开同一个解释面板并给同一句修复动作。

### G-15 无环境体检
- **现状**：`tauri.conf.json` 打包了 `bin/ffmpeg.exe`、`bin/ffprobe.exe`，但代码中没有启动时的可执行性校验；磁盘空间、`project.db` 完整性（`PRAGMA integrity_check`）均未在启动流程中出现。
- **体验断裂**：FFmpeg 被杀软隔离后，只有到合成那一步才报错，且错误是一串英文命令行。
- **补齐定义**：并入 G-01 的环境体检项，每项失败给中文结论与修复建议（如"重新安装或从隔离区恢复"）。

### G-16 出错无"一键交给我"通道
- **现状**：`app_log_append`/`app_log_path`/`app_log_tail` 三个命令齐备，但 `app_log_tail` 前端只有 1 处调用；无"导出诊断包"（日志+版本+通道配置脱敏+失败任务清单）。
- **体验断裂**：出问题只能截图。
- **补齐定义**：设置页"生成诊断包"按钮，产出一个 zip（日志尾部 2000 行 + `app_info` + 脱敏后的通道清单 + 最近 20 条失败任务），并复制路径到剪贴板。

## 6.4 期望型缺口（10 项）

| 编号 | 缺口 | 现状要点 | 补齐方向（可验收） |
|---|---|---|---|
| G-17 | 角色一致性未到 IP 级 | `look_json` 结构化但未拆到性别/上装/下装/鞋；anchor 未强制写全；三视图缺"服装修完整"约束（均为已记录遗留项） | 造型字段拆分至 6 项必填；anchor 生成时缺项即阻断；同一角色跨 3 集出图的造型段落逐字一致率 100% |
| G-18 | 无局部重绘/姿态控制 | 只有整图重生成与 `asset_frame_fit` 构图校正 | 支持框选局部重绘、支持用参考图锁姿态；失败不破坏原图 |
| G-19 | 视频参考受限 | `Xing-Video2.0-Reference` 的 `input.media` 仅公网 URL、仅首/尾帧 | 本地素材可直接作首/尾帧（自动上传或本地代理）；支持时长自适应 |
| G-20 | 配音表达力单薄 | 仅 TTS + `atempo` 语速后处理；`pitch` 只记录不下发；无对白分轨、无口型 | 支持情绪/语气参数（有则下发、无则明示不支持）；多角色对白自动分轨；口型对齐（可选） |
| G-21 | 无时间轴编辑 | `ComposeStage` 播放+按镜跳转；无裁剪/重排/单镜替换 | 提供时间轴：拖拽重排、单镜时长调整、局部重渲 |
| G-22 | 字幕无逐句对轴 | `srt_text` 直入 `compose_render` | 提供逐句时间轴校对界面，可微调起止时间并即时预览 |
| G-23 | 无模板与预设包 | 有风格库与 14 个技能 md，无项目级模板 | 支持导出/导入"项目模板"（风格+设定骨架+分镜模板+技能偏好） |
| G-24 | 无项目数据洞察 | `cost.ts` 单次预估；无累计统计 | 项目看板：单集耗时、调用次数、失败率、素材复用率 |
| G-25 | 零协作 | 无账号/权限/同步 | 最小可用版：工程包（`project_export_movable`）已具备，补"审片反馈清单"导出，让导演/甲方在外部给意见后回填 |
| G-26 | 无移动端审片 | 成片只在 `root/exports` | 生成带镜头标记的审片清单（含时间码），可直接发给他人对照反馈 |

## 6.5 兴奋型缺口（6 项）

| 编号 | 缺口 | 为什么是兴奋型 | 建议做法 |
|---|---|---|---|
| G-27 | 真·全自动档 | `oneTake` 已能整集串跑，但仍需逐步确认；把它推到"零确认、事后集中返工"即质变 | 提供"我只要成片"模式：默认参数一次跑完，产出"待返工清单"而不是中途打断 |
| G-28 | 自然语言单镜返工 | 用户真正想说的是"把这镜改成黄昏"，而不是改 6 个枚举字段 | 镜头内一句话指令 → 只重算该镜提示词并重出图，其余镜不动 |
| G-29 | 候选自动选优 | 人眼挑图是一集里最耗神的动作 | 对候选按一致性/清晰度/构图打分并默认选最高分，人只做否决 |
| G-30 | 观众视角预演 | 漫剧生死在前 3 秒，但没人能在本地判断 | 生成前对开场镜给"钩子强度"评估与三条改写建议 |
| G-31 | 跨项目资产沉淀 | 调好的角色/风格是用户真正的资产 | 个人资产库：角色卡、风格预设、成功提示词跨项目复用 |
| G-32 | 平台化交付建议 | 导出即带运营物料，省掉一轮工作 | 按 `EXPORT_SPECS` 同步产出标题/封面候选/话题建议 |

## 6.6 不建议做（无差异型）

以下方向在 KANO 上属"做不做用户都没感觉"，且会加重当前最严重的问题（入口过多、流程分裂）：

| 方向 | 判定理由 |
|---|---|
| 再增加工作区/再加一套并列入口 | 现存 10 个工作区、41 个入口已被内部审计判定为"应砍"；再加只会加深迷失 |
| 再内置一套提示词编辑器 | 与现有 `PromptSection`/`shot_panel` 重复，属"同一件事两个以上入口" |
| 界面换肤/多主题 | 与"做完一集"无关，边际价值为零 |
| 继续扩通道数量 | 已支持 4 类通道 + 多家厂商，瓶颈不在"能接多少家"，而在"接了能不能一次跑通" |

## 6.7 缺口—功能点映射

| 缺口 | 直接相关的功能点 | 说明 |
|---|---|---|
| G-01/G-02/G-15 | FR-1.11、FR-6.15、FR-6.11、FR-8.2 | 门禁与体检应统一为一处 |
| G-03 | FR-13.1、FR-6.7 | 术语表入口缺失直接影响提示词一致性 |
| G-04/G-07 | FR-5.2、FR-6.2、FR-9.4 | 软删已具备，缺恢复界面 |
| G-05 | FR-3.9、FR-8.7 | 导出能力只覆盖成片 |
| G-06/G-10/G-11 | FR-10.1、FR-6.17、FR-7.3、FR-9.2 | 任务与运行态的一致性 |
| G-08 | FR-4.10、FR-4.3 | 跨集下发缺失 |
| G-09 | FR-6.10、FR-6.11、FR-6.16、FR-12.1 | 付费动作无护栏 |
| G-12/G-13 | FR-1.9、FR-6.3、FR-6.18 | 检索与键盘流 |
| G-14 | FR-6.10、FR-6.15、FR-8.4 | 状态解释不统一 |
| G-16 | FR-13.2、FR-13.4 | 诊断包 |
| G-17~G-20 | FR-4.3、FR-4.4、FR-6.9、FR-6.11、FR-6.12 | 一致性能力上限 |
| G-21/G-22 | FR-8.1、FR-8.2、FR-8.3 | 成片可控性 |
| G-23~G-26 | FR-12.7、FR-4.10、FR-10.5 | 复用与协作 |
| G-27~G-32 | FR-6.16、FR-6.7、FR-4.5、FR-2.3 | 体验跃迁点 |

> 说明：G-24 的"成本看板"与真实账单之间只能是估算关系（单价来自各通道配置，非结算数据），验收时须标注"估算值"，不得承诺与实际账单一致。

---

# 第 7 章 缺口优先级建议与补充功能清单

## 7.1 排序方法与取舍原则

**打分方法**：采用 ICE（Impact × Confidence × Ease，各 1–10）对第 6 章的 32 个缺口排序，折算为 0–1000 分。打分只服务排序，不代表工期承诺。

- **Impact（I）**：对"能不能独立做完一集"的影响。阻断流程 = 9–10；明显拖慢 = 6–8；锦上添花 ≤ 5。
- **Confidence（C）**：代码现状对该缺口的确定程度。有明确缺失点（如某命令未注册、某函数无调用方）= 9–10；只有能力不足的推断 = 5–7。
- **Ease（E）**：在现有代码结构上的可落地程度。已有字段/命令只缺界面 = 8–10；需新增后端模块或外部协议 = 3–5。

**三条排序纪律**：

1. **先补"看不见的前提"，再补"用得到的功能"。** 体检、门禁、恢复、导出属于"没有它就跑不完整"的基础型，必须先于任何体验增强。
2. **同一处代码解决多个缺口的优先。** 例如"统一门禁中心"可一次覆盖 G-01/G-02/G-14/G-15，其实际性价比远高于 ICE 单项分数。
3. **兴奋型缺口一律排在基础型之后**，但需在本章保留明确条目，防止后续版本遗忘（兴奋型是差异化来源，不是可选项）。

## 7.2 优先级结论：三档

### P0 — 发版阻断（必须在对外发布前完成，10 项）

| 缺口 | 名称 | ICE | 为什么是 P0 |
|---|---|---|---|
| G-01 | 开机自检 | 9×9×9=729 | 用户第一次打开就可能因为没配通道/没 FFmpeg 而全线失败，且失败点分散在 5 处，无法自行定位 |
| G-15 | 环境体检（FFmpeg/磁盘/库完整性） | 9×10×8=720 | 打包已带 `bin/ffmpeg.exe`、`bin/ffprobe.exe` 却无校验，属"装了但没用上"的直接损失 |
| G-02 | 开局预检"能不能做完一集" | 9×8×7=504 | 现有门禁分散在 `videoGate.ts`/`HealthBar`/`AssetsNotices`，用户要跑完 5 步才知道卡在哪 |
| G-04 | 回收站与全局撤销 | 8×10×8=640 | 软删（`deleted_at`）已实现但无恢复入口，等于"能删不能救"，误删即数据损失 |
| G-06 | 崩溃/重启后状态一致 | 8×8×6=384 | `crew.rs` 的 `RunState` 在内存、`detachJobEventBridge` 无调用方，重启后剧组与任务显示与实际脱节 |
| G-09 | 成本护栏与扣费确认 | 9×8×6=432 | 批量出图/生视频直接提交 `job`，无预算上限、无二次确认，一次误点就是真金白银 |
| G-10 | 自动重试与退避 | 7×9×8=504 | `task_retry` 需人工逐个点，一集 30 镜时失败重试本身成为主要工作量 |
| G-14 | "为什么不能用"统一解释 | 8×8×8=512 | 草案/过期/缺件三类状态文案分散在三处组件，用户看到的是三种说法 |
| G-05 | 过程产物导出 | 8×10×7=560 | 只有成片能导出（`EXPORT_SPECS` 仅覆盖成片），剧本、分镜表、资产清单无法交付给他人 |
| G-03 | 术语表入口 | 7×10×10=700 | 后端 `project_glossary_get/set` 已注册、前端调用 0 处，是"改一行 UI 就能拿到"的能力 |

### P1 — 快速跟进（发布后 30 天内，12 项）

| 缺口 | 名称 | ICE | 说明 |
|---|---|---|---|
| G-07 | 自动保存与并发写保护 | 7×7×7=343 | 现为即时 `db_upsert`，缺用户侧快照与冲突提示 |
| G-08 | 跨集批量改动 | 7×8×6=336 | `characterSync.ts` 只提示差集，缺批量下发 |
| G-11 | 长任务 ETA 与百分比 | 6×8×8=384 | `TaskPill`/`JobsView` 只有状态，无进度 |
| G-12 | 内容级检索 | 6×9×7=378 | `CommandPalette` 只搜命令 |
| G-13 | 键盘流 | 6×8×8=384 | 镜头级高频操作无快捷键 |
| G-16 | 一键交诊断包 | 6×9×8=432 | `app_log_tail` 仅 1 处调用，无法生成可交付的诊断包 |
| G-17 | 角色一致性到 IP 级 | 9×7×5=315 | 造型字段拆分与 anchor 强约束均为已记录遗留项 |
| G-20 | 配音表达力 | 7×7×5=245 | `pitch` 只记录不下发；无对白分轨 |
| G-21 | 时间轴编辑 | 9×7×3=189 | 影响成片可控性，但需新建渲染交互，成本高 |
| G-22 | 字幕逐句对轴 | 7×7×4=196 | `srt_text` 直入合成，错了只能整片重渲 |
| G-19 | 视频参考约束 | 7×8×4=224 | 仅公网 URL 且仅首/尾帧，本地素材需绕路 |
| G-24 | 项目数据洞察 | 5×8×5=200 | 只有单次估算，无累计耗时/成本 |

### P2 — 持续跟踪（下一版本，10 项）

| 缺口 | 名称 | ICE | 说明 |
|---|---|---|---|
| G-18 | 局部重绘/姿态控制 | 8×7×4=224 | 需引入遮罩/姿态链路 |
| G-23 | 模板与预设包 | 7×8×5=280 | 有 14 份技能 md 与风格库，缺项目级模板封装 |
| G-25 | 最小协作能力 | 7×7×3=147 | 无账号/权限/同步，只能靠工程包传递 |
| G-26 | 审片清单外发 | 6×8×6=288 | 可先做"带时间码的反馈清单"降低成本 |
| G-27 | 真·全自动档 | 9×6×4=216 | `oneTake` 已接近，差"零确认+集中返工" |
| G-28 | 自然语言单镜返工 | 9×6×5=270 | 高价值、可复用现有契约层 |
| G-29 | 候选自动选优 | 7×5×4=140 | 依赖视觉评估能力，不确定性高 |
| G-30 | 观众视角预演 | 7×5×4=140 | 需外部方法论支撑 |
| G-31 | 跨项目资产沉淀 | 8×7×4=224 | 单项目绑定是架构级改动 |
| G-32 | 平台化交付建议 | 6×7×6=252 | 可与导出规格一起做 |

> ICE 分数只用于同档内排序，不跨档比较：P0 的入选依据是"阻断性"，即使某项分数低于 P1 项也仍属 P0。

## 7.3 三批次实施路线

### 批次一：一集能跑通（对应 P0，约覆盖 G-01、G-02、G-03、G-04、G-05、G-06、G-09、G-10、G-14、G-15）

**目标**：一个不懂技术的创作者，在没人教的情况下，能从零做完一集并把剧本、分镜表、成片三类产物交付出去。

| 交付物 | 内容 | 落地位置（现有代码） |
|---|---|---|
| 统一体检与门禁中心 | 把 `videoGate.ts`、`HealthBar`、`AssetsNotices`、`assets::readiness`、`compose_skips_draft` 的门禁结论收敛到一个"体检面板"，一处可看全部阻塞项与可点跳转 | 新增前端组件 + 复用 `app_info`、`episode_production_plan`、`episode_staleness_report` |
| 开机自检脚本化 | 首次启动检测通道配置、`bin/ffmpeg.exe`/`bin/ffprobe.exe` 可执行、存储根可写、库完整性 | `app_info` 扩字段 + `storage_info` |
| 回收站 | 复用软删 `deleted_at`，为 `db_delete` 增加 `db_restore` 与回收站视图 | `db.rs`、`views/*` |
| 过程产物导出 | 剧本（md/docx）、分镜表（xlsx）、资产清单（xlsx）三类导出，与成片导出口径统一 | 新增命令 + `exportProfile.ts` 扩展 |
| 运行态恢复 | 启动时从 `crew_messages`/`job` 表重建展示态，接上 `detachJobEventBridge` 的清理调用 | `crew.rs`、`lib/jobEvents.ts` |
| 成本护栏 | 批量提交前给出"预计次数×单价"确认，可设单集上限 | `lib/crew/cost.ts`、提交入口 |

### 批次二：十集不返工（对应 P1）

**目标**：第二集、第三个项目不用重新调参，失败不用从头再来。

交付重点：跨集批量下发（G-08）、自动重试与退避（G-10 的通用化）、进度与 ETA（G-11）、内容级检索与键盘流（G-12/G-13）、诊断包（G-16）、角色一致性（G-17）、字幕对轴（G-22）。

### 批次三：交付与协同（对应 P2）

**目标**：把"我能做"变成"别人能配合我做"。

交付重点：审片清单外发（G-26）、模板与预设包（G-23）、个人资产库（G-31）、平台化交付建议（G-32）、真·全自动档（G-27）、自然语言单镜返工（G-28）。

## 7.4 补充功能清单（新增建议，非现有缺口）

以下 14 项不是"现有功能没做完"，而是"按完整用户体验标准，产品应具备但当前完全没有"的能力。编号 NF（New Feature），与第 6 章 G 编号互不复用。

| 编号 | 补充功能 | KANO | 解决的核心问题 | 验收口径 | 落地状态 |
|---|---|---|---|---|---|
| NF-01 | 单集"开工单" | 基础型 | 用户不知道这一集要花多少钱、几步、多久 | 开工前生成一张单：预计调用次数、预计耗时、必经步骤、可跳过步骤；完成后回填实际值 | 已落地（最小版，仅单功能测试） |
| NF-02 | 镜头一致性看板 | 基础型 | 同一角色跨镜长相漂移，肉眼逐镜比对不可行 | 一屏呈现同角色全部出图缩略，差异项高亮并可一键重出 | 已落地（最小版，仅单功能测试） |
| NF-03 | 项目健康分 | 期望型 | 没有整体"这个项目完成到几成"的量化 | 按五步流程加权给出 0–100 分与失分原因清单，可点击跳到失分处 | 已落地（最小版，仅单功能测试） |
| NF-04 | 一键返工包 | 期望型 | 客户提意见后要逐镜找、逐镜改 | 从审片意见批量生成"返工任务包"，按镜聚合后一次性提交重出 | 已落地（最小版，仅单功能测试） |
| NF-05 | 角色/道具"已用/未用"标记 | 基础型 | 资产攒了一堆但不知道哪些真的进了成片 | 台账标注被引用集数与镜数，未被引用者单独归组 | 已落地（最小版，仅单功能测试） |
| NF-06 | 台词-字幕-配音三方对齐表 | 期望型 | 改了台词忘了配音或字幕，成片出现错位 | 一张表并列三列，任一列变更即标红未同步 | 已落地（最小版，仅单功能测试） |
| NF-07 | 分镜模板库 | 期望型 | 每集都从零拆镜，节奏全凭手感 | 内置若干节奏模板（3 秒钩子型/悬念递进型），套用后生成镜头骨架 | 已落地（最小版，仅单功能测试） |
| NF-08 | 项目归档与解档 | 基础型 | 项目做完后占空间，删了又舍不得 | 一键归档为单文件（复用 `project_backup`），可解档还原 | 已落地（最小版，仅单功能测试） |
| NF-09 | 出图/生视频"参数配方"记录 | 期望型 | 偶然调出的好效果无法复现 | 每次成功的通道+参数+提示词组合可存为配方并一键套用 | 已落地（最小版，仅单功能测试） |
| NF-10 | 失败样本保留 | 基础型 | 失败即丢失，无法复盘 | 失败请求的提示词与原始报文一并归档，可"用原参数重试" | 已落地（最小版，仅单功能测试） |
| NF-11 | 版本对比视图 | 期望型 | 剧本/分镜改了什么看不出来 | 任两个版本并排 diff，镜头级高亮增删改 | 已落地（最小版，仅单功能测试） |
| NF-12 | 新手三分钟样片 | 兴奋型 | 新用户不知道这软件能做出什么 | 内置一个可一键跑通的迷你案例（1 集 3 镜），跑完即懂 | 已落地（最小版，仅单功能测试） |
| NF-13 | 团队角色视图（导演/编剧/后期） | 兴奋型 | 一人全包时缺少分工视角 | 按角色过滤界面元素，只显示该角色关心的步骤 | 已落地（最小版，仅单功能测试） |
| NF-14 | 成片质量自检报告 | 期望型 | 交付前没人检查黑帧、静音、错位 | 渲染后自动输出质检报告：时长、黑帧、静音段、字幕越界，逐项可跳转 | 已落地（最小版，仅单功能测试） |

## 7.5 与既有审计结论的对齐

仓库内 `docs/superpowers/specs/2026-12-24-feature-audit-and-verdict.md` 已给出"留/合/砍/补"的定性判断：**做一集漫剧只该有四个动作：写剧本→定人物→拆镜头→出片**。本次核查确认该判断是"已判定、未实施"状态——代码中 10 个工作区、大量重复入口依然并存（出图在分镜页/生视频页/资产库三处、配音在分镜页与合成页两处）。

因此本说明书的建议顺序是：**先"补"后"合"，最后才"砍"**。

1. **先补**（第 7.2 节 P0）：门禁、恢复、导出、护栏。这些不改变界面结构，风险最低。
2. **再合**：入口收敛必须在补完之后做，否则用户会在收敛过程中同时遭遇"功能缺失"与"位置变了"两重困惑。
3. **最后砍**：合并不掉的入口再砍，并保留旧键映射（现有 `LEGACY_KEY_MAP` 已将 `prep`/`script`→`writing`、`assets`→`art`，说明兼容机制已具备，可继续沿用）。

> **现状（2026-12-27 更新）**
> - **低/中风险入口收敛已落地**（commit `64f31a7`）：出图/配音的重复单镜入口改走跳转兜底（`src/lib/entryConverge.ts`：`gotoImageMain`→storyboard、`gotoVoiceMain`→shoot、`gotoComposeMain`→compose），旧按钮点下去跳主入口而非重复调用命令；分镜页/生视频页/合成页的批量入口与主入口保留，旧工作区 key 继续走 `LEGACY_KEY_MAP` 归一。
> - **高风险剧组自动派发 4 处仅留 TODO 标记为二期待办**，本轮未动逻辑：`src/lib/crew/actions/episode.ts`（episode.compose）、`src/lib/crew/dispatch/control.ts`（runOne 合成）、`src/lib/crew/actions/shot.ts`（shot.tts）、`src/lib/crew/actions/task.ts`（shot.regenerate）。
> - 口径：以上均属"最小版落地、仅单功能测试"，未做全量回归与整套 build 实机验收。

## 7.6 一集闭环验收清单（DoD）

以下 15 项是本说明书对"完整用户体验"的操作化定义。全部通过，才算"一集真的做完了"。

| # | 验收项 | 判定依据（状态字段/可见结果） |
|---|---|---|
| 1 | 首次启动即知能否工作 | 自检面板显示通道/FFmpeg/存储根/库五项均绿 |
| 2 | 一句话能建出项目 | `project` 记录生成，标题非空 |
| 3 | 筹划四件套齐备 | 基础信息、故事设定、风格、分集规划均非空 |
| 4 | 剧本有版本且可回滚 | `script_version` 至少 1 条，可回滚并校验 `script_hash` |
| 5 | 剧本可定稿并解锁 | `episode.status` 在锁定/解锁间可逆 |
| 6 | 角色造型结构化完整 | 造型必填项无空值，`look_json` 可解析 |
| 7 | 角色有参考锚点 | `asset_photos` 存在 `adopted=1` 且未软删记录 |
| 8 | 就绪判定可解释 | 未就绪时能指出缺哪一项（`readiness`） |
| 9 | 分镜可拆、可改、可回填 | `shot` 行数正确，`character_ids` 无 NULL |
| 10 | 提示词可体检 | 体检能列出问题词并给替换建议 |
| 11 | 每镜有正式图或明确草案原因 | `image_draft=0` 或草案原因非空 |
| 12 | 失败任务可自动或一键重试 | `task.status` 从 failed 可回 running 并最终 done |
| 13 | 成片合成前后一致 | 合成成功且 `draft_excluded` 明细与实际跳过数一致 |
| 14 | 成品可交付三类对象 | 成片 mp4、剧本文档、分镜表三份文件均在 `exports` 可打开 |
| 15 | 误删可恢复 | 软删记录可在回收站找回且引用关系不变 |

> 上述 15 项中，当前代码可直接满足的第 2、3、4、5、7、9、10、11、13 共 9 项；第 1、6、8、12、14、15 共 6 项需要第 7.2 节 P0 补齐后才能通过。这是"功能缺口"最直接的量化表述。

---

# 附录 A　Tauri 命令全表（92 个）

下表由脚本扫描 `F:\MarvisAI\F2Studio\src-tauri\src\*.rs` 中带 `#[tauri::command]` 属性的函数自动提取，命令名与源文件均为代码原文，未做人工改写。归属功能域为人工判断，仅供检索。

| # | 命令名 | 源文件 | 归属功能域 |
|---|---|---|---|
| 1 | `app_log_append` | `applog.rs` | F13 |
| 2 | `app_log_path` | `applog.rs` | F13 |
| 3 | `app_log_tail` | `applog.rs` | F13 |
| 4 | `episode_asset_readiness` | `assets.rs` | F4/F5 |
| 5 | `asset_list` | `assets.rs` | F4/F5 |
| 6 | `asset_photos` | `assets.rs` | F4/F5 |
| 7 | `asset_frame_fit` | `assets.rs` | F4/F5 |
| 8 | `asset_photo_delete` | `assets.rs` | F4/F5 |
| 9 | `asset_photo_adopt` | `assets.rs` | F4/F5 |
| 10 | `asset_photo_ensure_adopted` | `assets.rs` | F4/F5 |
| 11 | `crew_start` | `crew.rs` | F10 |
| 12 | `crew_report` | `crew.rs` | F10 |
| 13 | `crew_pause` | `crew.rs` | F10 |
| 14 | `crew_resume` | `crew.rs` | F10 |
| 15 | `crew_plan` | `crew.rs` | F10 |
| 16 | `crew_state` | `crew.rs` | F10 |
| 17 | `crew_messages` | `crew.rs` | F10 |
| 18 | `crew_message_upsert` | `crew.rs` | F10 |
| 19 | `crew_message_pending` | `crew.rs` | F10 |
| 20 | `crew_run_get` | `crew.rs` | F10 |
| 21 | `llm_generate` | `llm.rs` | F2/F3/F13 |
| 22 | `llm_dump_raw` | `llm.rs` | F2/F3/F13 |
| 23 | `app_info` | `main.rs` | F1 |
| 24 | `db_list` | `main.rs` | F1 |
| 25 | `db_upsert` | `main.rs` | F1 |
| 26 | `db_delete` | `main.rs` | F1 |
| 27 | `db_path` | `main.rs` | F1 |
| 28 | `net_proxy_set` | `media.rs` | F6/F7/F8 |
| 29 | `ffmpeg_probe` | `media.rs` | F6/F7/F8 |
| 30 | `image_generate` | `media.rs` | F6/F7/F8 |
| 31 | `tts_generate` | `media.rs` | F6/F7/F8 |
| 32 | `audio_cleanup_orphans` | `media.rs` | F6/F7/F8 |
| 33 | `compose_render` | `media.rs` | F6/F7/F8 |
| 34 | `asset_image_generate` | `media.rs` | F6/F7/F8 |
| 35 | `asset_sheet_generate` | `media.rs` | F6/F7/F8 |
| 36 | `shot_video_refs` | `media.rs` | F6/F7/F8 |
| 37 | `video_generate` | `media.rs` | F6/F7/F8 |
| 38 | `shot_assets_list` | `media.rs` | F6/F7/F8 |
| 39 | `shot_asset_adopt` | `media.rs` | F6/F7/F8 |
| 40 | `image_thumb` | `media.rs` | F6/F7/F8 |
| 41 | `image_ref_probe` | `media.rs` | F6/F7/F8 |
| 42 | `assets_dedup_refs` | `media.rs` | F6/F7/F8 |
| 43 | `media_import` | `media_lib.rs` | F8 |
| 44 | `media_list` | `media_lib.rs` | F8 |
| 45 | `media_update` | `media_lib.rs` | F8 |
| 46 | `media_delete` | `media_lib.rs` | F8 |
| 47 | `http_get_json` | `netfetch.rs` | F1/F13 |
| 48 | `http_get_text` | `netfetch.rs` | F1/F13 |
| 49 | `project_export_movable` | `portable.rs` | F12 |
| 50 | `project_paths_absolutize` | `portable.rs` | F12 |
| 51 | `project_paths_report` | `portable.rs` | F12 |
| 52 | `shot_prompt_build` | `prompt_build.rs` | F6 |
| 53 | `shot_prompt_build_episode` | `prompt_build.rs` | F6 |
| 54 | `providers_list` | `providers.rs` | F12 |
| 55 | `provider_upsert` | `providers.rs` | F12 |
| 56 | `provider_delete` | `providers.rs` | F12 |
| 57 | `provider_test` | `providers.rs` | F12 |
| 58 | `provider_probe` | `providers.rs` | F12 |
| 59 | `provider_models` | `providers.rs` | F12 |
| 60 | `casting_impact` | `refimage.rs` | F6 |
| 61 | `script_version_save` | `script_version.rs` | F3 |
| 62 | `script_version_list` | `script_version.rs` | F3 |
| 63 | `script_version_restore` | `script_version.rs` | F3 |
| 64 | `script_version_delete` | `script_version.rs` | F3 |
| 65 | `script_version_clear` | `script_version.rs` | F3 |
| 66 | `shot_cast_panel` | `shot_panel.rs` | F6 |
| 67 | `shot_reference_preview` | `shot_panel.rs` | F6 |
| 68 | `episode_production_plan` | `shot_panel.rs` | F6 |
| 69 | `episode_staleness_report` | `shot_panel.rs` | F6 |
| 70 | `shot_scene_bind` | `shot_panel.rs` | F6 |
| 71 | `skill_list` | `skills.rs` | F11 |
| 72 | `skill_preview` | `skills.rs` | F11 |
| 73 | `storage_info` | `storage.rs` | F12 |
| 74 | `storage_pick_dir` | `storage.rs` | F12 |
| 75 | `storage_open` | `storage.rs` | F12 |
| 76 | `storage_set_root` | `storage.rs` | F12 |
| 77 | `project_backup` | `storage.rs` | F12 |
| 78 | `storage_reset_root` | `storage.rs` | F12 |
| 79 | `project_glossary_get` | `storage.rs` | F12 |
| 80 | `project_glossary_set` | `storage.rs` | F12 |
| 81 | `task_list` | `task.rs` | F7/F9 |
| 82 | `task_cancel` | `task.rs` | F7/F9 |
| 83 | `task_retry` | `task.rs` | F7/F9 |
| 84 | `voice_profile_save` | `voice.rs` | F4/F6 |
| 85 | `voice_profile_list` | `voice.rs` | F4/F6 |
| 86 | `voice_resolve` | `voice.rs` | F4/F6 |
| 87 | `voice_preview` | `voice.rs` | F4/F6 |
| 88 | `wc_list` | `wc.rs` | F9 |
| 89 | `wc_accept` | `wc.rs` | F9 |
| 90 | `wc_reject` | `wc.rs` | F9 |
| 91 | `wc_accept_all` | `wc.rs` | F9 |
| 92 | `wc_record` | `wc.rs` | F9 |

按源文件分布：`media.rs` 15、`crew.rs` 10、`storage.rs` 8、`assets.rs` 7、`providers.rs` 6、`main.rs` 5、`script_version.rs` 5、`shot_panel.rs` 5、`wc.rs` 5、`media_lib.rs` 4、`voice.rs` 4、`applog.rs` 3、`portable.rs` 3、`task.rs` 3、`llm.rs` 2、`netfetch.rs` 2、`prompt_build.rs` 2、`skills.rs` 2、`refimage.rs` 1；合计 **92** 个，与正文口径一致。

---

# 附录 B　核查方法与证据分级

## B.1 核查范围与手段

| 手段 | 具体做法 | 覆盖对象 |
|---|---|---|
| 源码静态核查 | 全量遍历 `F:\MarvisAI\F2Studio\src\`（465 个 `.ts/.tsx`，约 42,451 行）与 `src-tauri\src\`（24 个 `.rs`，约 22,194 行） | 全部功能点 |
| 命令扫描 | 脚本提取 `#[tauri::command]` 声明，逐个与前端调用点比对，识别"后端有、前端无入口"与"前端调、后端无实现" | 92 个后端命令 |
| 调用点溯源 | 对关键能力（术语表、日志、诊断、剧组事件、撤销）做全仓符号检索，统计调用次数 | G-03、G-06、G-16 等 |
| 交叉核对 | 与仓库内既有文档（`f2studio_pc_prd.md`、`DATA_MODEL.md`、`PRODUCTION_FLOW.md`、`2026-12-24-feature-audit-and-verdict.md` 等）逐条对照，冲突处以代码为准 | 全部结论 |
| 现状数据核查 | 引用 2026-12-08 只读核查结果（15 个镜头 `character_ids` 全 NULL 等）作为"功能是否被真正使用"的实证 | G-08、FR-6.14 |

## B.2 证据分级定义（与第 1.4 节同一把尺）

沿用第 1.4 节的 A–E 五级口径，全文结论均可回溯到某一级：

| 级别 | 含义 | 判定方法 | 本文中的数量 |
|---|---|---|---|
| **A 已实现可运行** | 前端有入口、后端有命令、状态有落库字段，四点闭合 | 组件 + `invoke` + `#[tauri::command]` + 表字段逐一对上 | 89 个功能点 |
| **B 部分实现** | 有实现但缺关键分支（只有提示不拦截、只有后端无 UI、只改状态不中断） | 定位缺失侧证据 | 16 个功能点 |
| **C 判定未实施** | 设计文档/审计已判定，代码未落地 | 文档有、代码检索无 | 32 项缺口（第 6 章 G-01~G-32） |
| **D 缺失** | 代码与文档均无，按完整体验标准应具备 | 双向检索均无 | 14 项补充功能（第 7.4 节 NF-01~NF-14） |
| **E 存疑待验证** | 代码存在但静态阅读无法确认行为，需运行验证 | 列入附录 E | 6 项（Q-01~Q-06） |

> 一处口径说明：C 级缺口指"已有明确判定或计划但未实施"，D 级补充功能指"连判定都没有"。两者在排期上都必须处理，但 C 级有现成判定可直接转任务，D 级需先补齐需求定义。

## B.3 复现方式

任何结论都可按以下方式复现：

1. **功能是否存在**：在 `src-tauri\src\` 检索对应命令名，确认 `#[tauri::command]` 声明；在 `src\` 检索同名调用，确认前端入口。
2. **状态字段是否落库**：在 `src-tauri\src\db.rs` 检索表名与列名，确认建表语句与约束。
3. **门禁逻辑是否生效**：在 `src\lib\videoGate.ts`、`src-tauri\src\media.rs` 检索对应判定函数。
4. **是否只是"有命令无入口"**：对命令名做全仓符号检索，调用次数为 0 即判定为 B 级（如 `project_glossary_get/set`）。

# 附录 C　状态字段与数据表索引

## C.1 决定"这一步做完没有"的六个字段

| 字段 | 所在表 | 含义 | 影响的功能点 |
|---|---|---|---|
| `script_hash` | `episode` | 剧本内容哈希，用于判断分镜是否过期 | FR-3.4、FR-3.8、FR-8.6 |
| `source_script_hash` | `shot` | 该镜拆镜时的剧本版本 | FR-6.1、FR-6.15、FR-8.6 |
| `image_draft` | `shot` | 0=正式图、1=草案图 | FR-6.10、FR-8.4 |
| `readiness`（派生） | 由 `assets` 计算 | `prompt_ready` 且 `casting_adopted` | FR-4.7、FR-5.4、FR-6.15 |
| `status` | `episode` / `job` | 剧本锁定状态 / 任务状态 | FR-3.4、FR-9.1、FR-10.1 |
| `base_version` | `working_changes` | 变更前的 `*_hash`，用于接受/拒绝 | FR-9.4、FR-10.6 |

## C.2 核心表清单（17 张在用）

| 表 | 用途 | 关键约束 |
|---|---|---|
| `project` | 项目主表 | 含 `glossary` TEXT（JSON） |
| `episode` | 分集 | `script_hash`、`status` |
| `shot` | 镜头 | `character_ids`（JSON 数组）、`image_draft`、`source_script_hash` |
| `shot_assets` | 镜头-资产绑定 | `draft` 标记 |
| `character` / `prop` / `location` | 三类资产台账 | `look_json`、`deleted_at` |
| `asset_photos` | 参考照片与候选 | 15 列、3 条库级约束、`adopted` |
| `job` | 后台任务 | `status`、错误字段 |
| `provider_config` | 通道配置 | `kind` 四类、`api_key_enc`（DPAPI） |
| `working_changes` | AI 变更台账 | `base_version` |
| `script_version` | 剧本版本 | 与 `script_hash` 联动 |
| `voice_profile` | 音色档案 | 参考音频路径 |
| `media_asset` | 媒体库 | 导入素材 |
| `crew_messages` | 剧组消息 | 兼作运行态重建依据 |

> 已废弃表 `scene`、`shot_version` 保留不 DROP（历史数据兼容）。

# 附录 D　术语表

| 术语 | 含义 |
|---|---|
| 制片筹划 | 五步流程第一步，确定基础信息、故事设定、风格、分集规划 |
| 资产筹备 / `casting` | 角色、道具、场景、音色的台账建立与锚点（参考照片）确定 |
| 资产库 / `art` | 全部资产素材的统一浏览与管理 |
| 分镜 / `storyboard` | 由剧本拆出的镜头表，含构图、角色绑定、提示词 |
| 生视频 / `shoot` | 按镜生成视频并管理队列 |
| 成片审片 / `compose` | 合成参数配置、渲染、播放与导出 |
| 草案（draft） | `image_draft=1` 的图；不进合成，只能作参考 |
| 锚点（anchor） | `adopted=1` 的参考照片，决定角色长相基准 |
| 就绪（readiness） | 提示词齐备且已采用参考，才能进入分镜出图 |
| 契约（contract） | LLM 结构化输出的三级保障：tool calling → json_object → prompt |
| 剧组 / `crew` | 后台智能体编排状态机（`crew.rs`），不含生成逻辑本身 |
| 术语表（glossary） | 项目级词表，用于提示词术语替换（`apply_glossary`） |
| 变更台账（working_changes） | AI 改动记录，支持逐条接受/拒绝 |
| 可移植工程（portable） | 路径绝对化的工程导出，便于迁移 |
| 门禁（gate） | 出图/出片前置条件校验 |

# 附录 E　未核实事项与假设（诚实披露）

以下 6 项在代码中找不到充分依据，本文不做结论，需产品或代码负责人确认：

| 编号 | 待澄清事项 | 现状 | 影响 |
|---|---|---|---|
| Q-01 | 真实用户画像 | 无访谈、无埋点、无留存/转化数据 | 第 6 章"完整用户体验"的判断依据是产品结构而非用户证据 |
| Q-02 | 成本核算依据 | 无定价/套餐/计费代码与文档；`cost.ts` 仅单次估算 | G-09、G-24 的"预算上限"缺基准值 |
| Q-03 | 性能与并发基线 | 无 SLA、无分辨率矩阵文档、无通道成功率统计 | 验收标准中不给量化性能指标 |
| Q-04 | 发布与分发渠道 | `version 0.1.0`、`bundle targets=["nsis"]`，无分发说明 | 无法判断"发版阻断"的真实时间窗 |
| Q-05 | `assetProtocol.scope` 收窄计划 | `tauri.conf.json` 仍为 `["**"]` | 属安全面技术债，未列入功能缺口 |
| Q-06 | `docs/` 是否纳入版本控制 | 已移出 git 跟踪 | 文档与代码可能不同步，本说明书以代码为准 |

**一处口径约定**：G-24 的"成本看板"与真实账单之间只能是估算关系，验收时须标注"估算值"，不得承诺与实际账单一致。

# 附录 F　文档修订记录

| 版本 | 日期 | 修订说明 |
|---|---|---|
| V1.0 | 2026-12-24 | 首次发布。基于 `F:\MarvisAI\F2Studio` 代码实况（前端 465 文件 / 后端 24 文件 / 92 个 Tauri 命令）核查撰写；含 13 功能域 105 功能点、32 项功能缺口、14 项补充功能建议、15 项一集闭环验收项 |

---

**配套文档**

| 文档 | 用途 | 与本文件的关系 |
|---|---|---|
| `F2Studio_项目画像报告_20261224.md` | 回答"这个项目是什么、由什么构成"（规模、技术栈、数据结构、历史演进） | 提供事实底座，本文件不复述 |
| `F2Studio系统产品与系统设计文档_V1.0_20261224.md` | 回答"系统怎么设计、为什么这样设计"（架构、模块、数据流、契约、存储） | 提供设计依据，本文件据此判定功能边界 |
| **本文件** | 回答"应该有哪些功能、现在缺什么、先补什么" | 三份文档的最后一份，面向执行 |

> 阅读建议：若只想回答"这两个文档是干什么用的"，读第 1.1 节即可；若要做排期，读第 7 章；若要验收某一集，直接翻第 7.6 节。
*（内容由AI生成，仅供参考）*
*（内容由AI生成，仅供参考）*
