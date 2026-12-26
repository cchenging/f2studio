---
AIGC:
    Label: "1"
    ContentProducer: 001191440300708461136T1XGW3
    ProduceID: c04373de377939f328909d8ee796ca5e_c97e7dfdff9511f19b6352540072b1e8
    ReservedCode1: 4Ae7EynCbxqTUbOGp2K9rQKQSn8LYmeNkK7p6m9sgxRJnHOapzKDoXNPRAf0gSFbU2ZGOq1tpidz4+Lk950Ap6M6oULJ6cyYQD/OGL9WEBAiMjUtzMsHtaKt/eMgumtfoxCrk+IaBBZVB8cZLuXiB0PNTdw2zRHFPnDB5t4lufKBpAgIYO32YN6yN9o=
    ContentPropagator: 001191440300708461136T1XGW3
    PropagateID: c04373de377939f328909d8ee796ca5e_c97e7dfdff9511f19b6352540072b1e8
    ReservedCode2: 4Ae7EynCbxqTUbOGp2K9rQKQSn8LYmeNkK7p6m9sgxRJnHOapzKDoXNPRAf0gSFbU2ZGOq1tpidz4+Lk950Ap6M6oULJ6cyYQD/OGL9WEBAiMjUtzMsHtaKt/eMgumtfoxCrk+IaBBZVB8cZLuXiB0PNTdw2zRHFPnDB5t4lufKBpAgIYO32YN6yN9o=
---



# F2Studio 系统 — 产品与系统设计文档

## 1. 文档概览

| 项目 | 内容 |
|------|------|
| 产品名称 | F2Studio（窗口标题「F2Studio 路 frame flow」） |
| 应用标识 | `com.f2studio.app` |
| 包名 / 版本 | `f2studio` / `0.1.0`（private，ESM） |
| 文档版本 | V1.0 |
| 文档状态 | 草稿（待评审） |
| 创建日期 | 2026-12-24 |
| 编写依据 | `F:\MarvisAI\F2Studio` 代码与文档只读核查（README、package.json、tauri.conf.json、`src/`、`src-tauri/src/`、`docs/`、真实 SQLite 库） |
| 文档性质 | 产品需求 + 系统设计合并文档，面向研发交接、需求评审与后续迭代 |
| 适用读者 | 产品负责人、前端/后端开发、测试、接手维护者 |

### 1.1 证据等级标注约定

本文档所有结论均标注来源可信度，避免把声明当事实：

| 标记 | 含义 |
|------|------|
| ✅ | 代码/数据/配置文件可直接验证的事实 |
| 📄 | 来自 `docs/f2studio_pc_prd.md` 等文档的声明，未获代码或数据佐证 |
| ⚠️ | 事实缺口，需业务方确认或后续验证 |

### 1.2 修订记录

| 版本 | 日期 | 修改人 | 修改内容 |
|------|------|--------|----------|
| V1.0 | 2026-12-24 | PM Master（AI 辅助） | 首版：整合代码事实、PRD 声明与最新功能盘点结论，形成完整产品与系统文档 |

---

## 2. 背景与目标

### 2.1 业务背景

短视频与漫剧内容生产长期存在一条能力断层：创作者有故事与审美，但缺少分镜语言、提示词工程、剪辑合成三项专业技能；而模型服务方有能力出图出声出视频，却不解决「一部片子怎么组织起来」的问题。

F2Studio 切入的是这条断层之间的**编排层**：✅ 产品本身不提供任何模型服务，出图、生视频、配音全部依赖用户在设置里自配的第三方通道（`provider_config` 表，`kind` 四类：text / image / video / tts），只负责把「创意 → 剧本 → 资产 → 分镜 → 成片」这条链路用固定工序串起来，并在本地用内置 FFmpeg 完成合成。

**产品一句话定位**（✅ `package.json` description 原文）：`frame flow: local comic-drama production pipeline`（本地漫剧生产流水线）。

📄 PRD v2.0 的表述更进一步，称其为「全自动 Multi-Agent 制片厂」：用户扮演甲方/制片老板，后台多个智能体扮演专业制片团队。

### 2.2 要解决的核心问题

| 问题 | 现状痛点 | F2Studio 的应对 |
|------|----------|-----------------|
| 角色一致性崩塌 | 每张图单独生成，人物换脸、服装漂移 | 资产筹备阶段先锁定定妆照，出图/出视频强制引用参考图 ✅ |
| 工序失控 | 素材散落在多个工具，返工时不知道改哪一步 | 5 步流程条 + 阶段锁定 + 分镜过期检测（`source_script_hash` 对比） ✅ |
| 草案混入成片 | 未绑定参考图的图直接进合成，成片质量不可控 | `image_draft` 标记 + 合成阶段排除草案并明示原因 ✅ |
| 隐私与成本 | 云端 SaaS 需上传素材，按次计费不可控 | 全本地存储（SQLite + 本地素材目录），模型通道用户自选自付 ✅ |
| 环境依赖 | 剪辑软件安装门槛高、版本冲突 | 内置 `ffmpeg.exe` / `ffprobe.exe` 随包分发，无需用户环境 ✅ |

### 2.3 产品目标

📄 PRD v2.0 未给出可量化的目标值。⚠️ 本节为建议目标，需产品负责人确认后固化为正式 OKR：

| 目标维度 | 建议目标（待确认） | 衡量方式 |
|----------|---------------------|----------|
| 端到端可用性 | 单集（10–20 镜）从建项目到导出成片，零人工干预成功率 ≥ 80% | 任务表 `job` 成功/失败统计 |
| 首集上手成本 | 新用户 30 分钟内完成第一集成片 | 操作路径埋点（当前无埋点，需补） |
| 返工效率 | 剧本改动后，受影响镜头重拆重出比例 ≤ 30% | `source_script_hash` 过期桶统计 |
| 资产质量 | 角色定妆照采用率（`adopted=1`）≥ 90% 的角色 | `asset_photos` 表统计 |
| 稳定性 | 任务重试成功率 ≥ 70% | `job.attempt` 与终态统计 |

### 2.4 用户角色矩阵

📄 PRD 声明的三类目标用户（⚠️ 仓库内无任何访谈、埋点、留存或转化数据佐证，属待验证假设）：

| 角色 | 核心诉求 | 痛点 |
|------|----------|------|
| 零基础创作者 | 一句话到成片，不学分镜术语与提示词工程 | 术语门槛、参数复杂、失败不知道哪里改 |
| 电商商家 | 批量生产短视频素材，快速换款 | 量大、需模板化、要求出片速度 |
| 短剧/漫剧运营团队 | 连续多集生产，角色与风格高度一致 | 一致性维护、剧本频繁改动导致返工 |

**系统内的角色映射** ✅：这三类用户在产品里都是同一种操作身份——「甲方」，通过剧组编排（`crew.rs`）把执行权交给后台智能体队列，自己只在确认节点（`paused`）介入。

### 2.5 JTBD 三层需求拆解

| 层级 | 用户真实诉求 | 对应产品能力 |
|------|--------------|--------------|
| 功能性 | 我要把一个故事变成能发的片子 | 5 步流程 + 剧组自动跑 + 本地合成导出 |
| 社交性 | 我要被看成专业的内容生产者，而不是玩玩具的人 | 导演级分镜字段（景别/运镜/机位/光影/情绪 9 列）、术语体系统一 |
| 情感性 | 我不想因为「生成不出来」被人质疑能力，也不想反复试错丢面子 | 门禁提前拦截（缺什么先去哪儿）、任务错误可读化、草案机制防止半成品流出 |

---

## 3. 范围定义

### 3.1 包含范围（In Scope）✅

| 能力域 | 具体内容 |
|--------|----------|
| 项目管理 | 新建项目（一句话/模板/热榜选题）、项目墙、项目备份、可移动目录导出 |
| 创意与剧本 | 世界观设定生成与解析入库、分集规划、大纲/正文生成、编辑定稿、历史版本、连戏审查、拆镜预览 |
| 资产筹备 | 角色/场景/道具三库、提示词体检、设定图生成、照片库（生成/上传/取自镜头）、定妆采用、就绪判定 |
| 分镜摄制 | 拆镜/重建、逐镜九维结构化、提示词组装（七段式）、单镜/批量出图、参考图出图、生视频、配音 |
| 成片审片 | 合成参数（分辨率/帧率/字幕/转场/BGM）、字幕样式（srt/ass）、本地渲染导出 |
| 任务体系 | 队列、状态机、重试（按请求重放）、取消、错误详情脱敏落盘 |
| 基础设施 | SQLite 存储、存储根切换与迁移、模型通道管理、网络代理、技能包运行时知识、日志 |

### 3.2 不包含范围（Out of Scope）✅

| 不做的内容 | 依据 |
|------------|------|
| 模型服务本身（不提供算力、不代理计费） | 无任何模型托管代码，全部走用户配置通道 |
| 账号体系、云同步、多端协作 | 无登录模块、无同步代码、无权限模型 |
| 团队权限与审片批注流 | 无用户/角色表 |
| 移动端 / 网页版 | 仅 Windows 桌面（Tauri 2 + NSIS 打包） |
| 素材版权校验、内容合规审核 | 无相关实现 |
| 商业化模块（套餐、计费、License） | 无相关代码与文档 |

### 3.3 MVP 边界（MoSCoW）

| 级别 | 内容 |
|------|------|
| **Must（必须交付的最小闭环）** | 项目创建 → 设定生成 → 剧本正文 → 角色定妆 → 拆镜 → 出图/出视频/配音 → 合成导出；配套：模型通道配置、存储根、任务队列 |
| **Should（增强）** | 剧组自动编排、草案/门禁机制、分镜过期重拆、历史版本回滚、AI 改写台账、连戏审查 |
| **Could（加分）** | 技能包自定义、素材库（BGM/音效/片头片尾）、资产去重引用、项目可移动导出 |
| **Won't（本期不做）** | 账号与云同步、团队协作、移动端、内置模型服务 |

> ✅ 现状判定：Must 与 Should 已在代码中实现（92 个 Tauri 命令覆盖全部链路）；Could 部分实现；Won't 明确未做。

---

## 4. 价值主张与产品形态

### 4.1 价值主张四要素

| 维度 | 内容 |
|------|------|
| 现状（What before） | 创作者用聊天窗口写剧本、用绘图工具出图、用剪辑软件拼接，角色一致性靠人肉记忆，返工靠重新做一遍 |
| 解决方案（How） | 用固定工序把链路锁死：风格未定不出资产、资产未就绪只出草案、草案不进合成；每一步的产物落库，改动能被检测到 |
| 改变后（What after） | 一集片子在一个应用内闭环完成，角色形象由定妆照锁定，剧本改动后系统告诉你哪些镜头过期，成片前自动剔除草案图 |
| 替代方案（Alternatives） | 剪映/达芬奇 + 手工提示词；在线 AI 视频平台（如可灵、即梦的工作流）；自建 ComfyUI 工作流 |

### 4.2 产品形态事实（可与定位互校）✅

| 事实 | 含义 |
|------|------|
| 无账号/登录模块、无云端同步代码 | 单机离线产品，数据只在本机 |
| 数据落 SQLite + 本地素材目录，可整目录迁移（`portable.rs`） | 面向个人/小团队本地生产 |
| 全部生成能力依赖用户自配第三方模型通道 | 产品是「编排层 + 本地合成层」，非模型服务商 |
| 内置 ffmpeg.exe / ffprobe.exe（各约 110 MB） | 合成不依赖用户环境 |

### 4.3 防御性（为什么难以被复制）

| 壁垒 | 说明 |
|------|------|
| 工序知识固化 | 三条铁律、门禁判据、七段式提示词组装器（1,674 行纯函数）、14 个技能包 md 组成的运行时知识，是领域 know-how 而非通用代码 |
| 本地化资产链 | 参考图 → 出图 → 定妆 → 出视频的引用链全部本地维护，迁移到云端需重构整个存储假设 |
| 契约韧性 | LLM 侧三级契约降级（tool calling → json_object → prompt）+ 三级 JSON 解析 + 半损修复，兼容大量非标第三方通道 |
| 多协议适配 | OpenAI 兼容 / 电信 Xing-Image 异步 multimodal / 星辰 / Xing-Video2.0-Reference 多套协议已适配 |

---

## 5. 系统总体架构

### 5.1 架构总览（✅ 代码结构实测）

```mermaid
graph TD
    A[React 19 前端<br/>Vite + TS + Tailwind] -->|invoke 92 个命令| B[Tauri 2 IPC 层]
    B --> C[Rust 后端 24 模块]
    C --> D[(SQLite project.db)]
    C --> E[本地素材目录<br/>assets / exports]
    C --> F[内置 FFmpeg<br/>ffmpeg.exe / ffprobe.exe]
    C -->|HTTP| G[第三方模型通道<br/>text / image / video / tts]
    A --> H[localStorage 偏好<br/>f2studio.*]
    C --> I[技能包 resources/skills/*.md]
```

**分层职责**：

| 层 | 职责 | 关键位置 |
|----|------|----------|
| 视图层 | 10 个工作区页面、约 111 个 UI 组件、流程条与门禁提示 | `src/views/`、`src/components/` |
| 逻辑层 | 流程锁定、绑定、就绪判定、提示词体检、任务事件桥、各场景流水线 | `src/lib/`（30+ 模块，8 个子域） |
| 桥接层 | Tauri 命令封装（前端唯一出口） | `src/lib/api.ts`、`src/lib/api/` |
| 业务层 | 媒体生成、资产、分镜面板、LLM、提示词、剧组、任务、通道 | `src-tauri/src/*.rs` |
| 持久层 | SQLite 建表/迁移/通用 upsert、存储根管理、备份 | `db.rs`、`storage.rs`、`portable.rs` |
| 外部资源 | FFmpeg 二进制、技能包 md | `src-tauri/resources/` |

### 5.2 技术栈（✅ 版本实测）

| 层 | 选型 | 版本 |
|----|------|------|
| 前端框架 | React + React DOM | ^19.0.0 |
| 语言 | TypeScript | ^5.7.0 |
| 构建 | Vite / @vitejs/plugin-react | ^6.0.0 / ^4.3.4 |
| 样式 | Tailwind CSS（+ @tailwindcss/vite）、clsx、tailwind-merge、CVA | ^4.0.0 |
| 图标 | lucide-react | ^0.469.0 |
| 桌面桥 | @tauri-apps/api / plugin-dialog | ^2.1.1 / ^2.9.0 |
| 状态管理 | 自建 Context Store（`src/store.tsx`），无 Redux/Zustand | — |
| 后端 | Rust（24 模块，约 22,194 行） | — |
| 数据库 | SQLite（本地文件 `project.db`） | — |
| 音视频 | 内置 FFmpeg / FFprobe | 随包分发 |
| 打包 | Tauri 2 + NSIS（仅 Windows） | — |

### 5.3 代码规模与目录结构（✅ 实测）

| 维度 | 规模 |
|------|------|
| 前端文件 | `src/` 465 个 `.ts/.tsx`，约 42,451 行 |
| 后端文件 | `src-tauri/src/` 24 个 `.rs`，约 22,194 行 |
| 命令面 | 92 个 `#[tauri::command]` |
| 最大模块 | `media.rs` 6,444 行、`db.rs` 2,848 行、`llm.rs` 2,154 行 |

```
F2Studio/
├─ src/                     前端
│  ├─ App.tsx               应用壳与路由装配
│  ├─ store.tsx             WorkspaceKey / 全局状态 / LEGACY_KEY_MAP
│  ├─ app/sections/         工作区装配层
│  ├─ components/           UI 组件（约 111 文件）
│  ├─ views/                10 个页面级视图
│  └─ lib/                  逻辑层
│     ├─ api.ts / api/      Tauri 命令封装
│     ├─ flow.ts + flow/    流程锁定与步态（FLOW_LABEL / pickNextStep）
│     ├─ pipeline/          各场景生成流水线
│     ├─ crew/              剧组面板前端逻辑
│     ├─ shotRebuild.ts / plan.ts / productionView.ts   分镜与生产视图
│     ├─ characterBinding.ts / assetBinding.ts / assetState.ts  绑定与就绪
│     ├─ promptcheck.ts     提示词体检
│     ├─ jobctx.ts / jobEvents.ts / tasks.ts   任务上下文与事件桥
│     ├─ settings/prefs.ts  localStorage 偏好台账
│     ├─ netProxy.ts        网络代理偏好
│     └─ mock/              浏览器预览种子（f2studio.mockdb.v1）
├─ src-tauri/               后端
│  ├─ src/*.rs              24 个模块
│  ├─ tauri.conf.json
│  └─ resources/            bin/ffmpeg.exe、bin/ffprobe.exe、skills/*.md
├─ scripts/tests/           node --test 单测
├─ docs/                    产品/技术/接力文档（已移出 git 跟踪）
└─ src-tauri/target/        构建产物
```

### 5.4 运行时与存储布局（✅ `storage.rs`）

| 项 | 规则 |
|----|------|
| 存储根优先级 | exe 同级 `data` 子目录 → 不可写时回退 `%APPDATA%\com.f2studio.app`（legacy） |
| `storage.json` | 始终写在可写 appdata 目录，防止换根后找不到配置 |
| 换根迁移 | 首次切换自动迁移 `project.db` / `exports` / `assets`，旧文件保留不删；迁移一律 `VACUUM INTO`，禁止直接复制 `-wal` / `-shm` |
| 切换顺序 | 先验证新库可打开 → 再落配置 → 最后切连接（配置写失败整体中止，不留半切换状态） |
| 目录结构 | `root/project.db`、`root/exports`、`root/assets/{images,videos,refs}`、`root/data/logs/f2studio.log` |

### 5.5 窗口与打包配置（✅ `tauri.conf.json`）

| 配置 | 值 |
|------|-----|
| 窗口 | 1440×900，最小 1180×760，`decorations:false`（无边框自绘），`dragDropEnabled:false`，Dark 主题，`withGlobalTauri:true` |
| CSP | `default-src 'self'`，允许 self 脚本、内联样式、`asset:` 图片媒体、`http://asset.localhost`、`blob:`、`ipc:` |
| 打包目标 | `nsis`，图标 `icons/icon.ico` |
| 内嵌资源 | `bin/ffmpeg.exe`、`bin/ffprobe.exe`、`skills/` |
| 已知遗留 | `assetProtocol.scope` 仍为 `["**"]`（原因：存储根可由用户指向任意目录，收窄会导致换根后图片打不开） |

---

## 6. 核心业务流程

### 6.1 两套流程口径必须分清

项目内并存两套流程表述，混淆会导致需求与实现错位：

| 层级 | 结构 | 数量 | 权威文件 |
|------|------|------|----------|
| **UI 流程条**（用户可见） | 制片筹划 → 剧本创作 → 资产筹备 → 分镜摄制 → 成片审片 | 5 步 | `src/components/FlowTabs.tsx`（依据 PRD v2.0 §2.3；2026-12-17 由 7 步合并而来） |
| **领域生产流程**（背部门禁） | 风格 → 资产 → 分镜 → 出图 → 配音 → 合成 等 | 9 阶段（含判据速查表、AI 执行顺序、排障） | `docs/PRODUCTION_FLOW.md` |

✅ 归属关系：`storyboard` 与 `shoot` 两个工作区同属「分镜摄制」一格；`compose` 属「成片审片」；资产库（`art`）是产物查询库，不点亮任何流程格（`activeFlowTab` 返回 `null`）。

### 6.2 三条生产铁律与代码实现

| 铁律 | 语义 | 代码落点 ✅ |
|------|------|-------------|
| 风格未定 → 不出资产 | 项目 `style_prompt` 为空时，资产生成被门禁拦截 | 前端流程锁 `lib/flow` + 后端就绪判定 |
| 资产未就绪 → 只出草案 | 角色无 `sheet_prompt`/`appearance` 或无采用定妆照时，出的图打 `image_draft=1` | `media::draft_reason_of(has_characters, ref_empty)` |
| 草案不进合成 | 无视频 + 有图 + `image_draft=1` 的镜头被排除，计入 `draft_excluded` | `media::compose_skips_draft`；全部草案时明确报错「本集只有草案图，未绑定参考图，不能成片」 |

**门禁柔性设计** ✅：单镜/批量出图 `gateBlocked` 时先弹 confirm 说明代价，允许用户手动强制；强制后的草案出图成功走琥珀色 toast 警告，不静默通过。

### 6.3 主链路数据流（写路径逐段）

| 步骤 | 触发动作 | 写入/更新 | 关键代码 |
|------|----------|-----------|----------|
| 1 制片筹划 | 生成世界观/设定、解析入库、分集规划 | `project.style_prompt`/`world`/`genre`/`platform`，`character`/`prop`/`location`，`episode` 行 | `pipeline/setting.ts`、`contract.rs` |
| 2 剧本创作 | 生成大纲 → 生成正文 → 编辑/定稿 → 历史版本 | `episode.outline`、`episode.script`、`episode.script_hash`、`script_version` 表 | `script_version.rs`、`hash.ts` |
| 3 资产筹备 | 生成角色/场景/道具设定图，采用定妆照 | `asset_photos`（`adopted=1`）、`character.ref_images`、`casting_ref` | `assets.rs`、`refimage.rs` |
| 4 分镜摄制 | 拆镜/重建 → 逐镜出图/出视频/配音 | `shot`（九列结构化字段 + `image_path`/`video_path`/`audio_path`）、`shot_assets`、`job` | `shot_panel.rs`、`media.rs`、`prompt_build.rs` |
| 5 成片审片 | 合成、导出 | `episode.compose_*`、`exports/` 下 mp4 | `media.rs::compose_render_core` |
| 旁路 | AI 改写结果确认 | `working_changes`（接受/按 `base_version` 回滚） | `wc.rs` |

### 6.4 资产就绪与草案机制

**就绪判据**（✅ `assets.rs::readiness`）：

```
ready = prompt_ready AND casting_adopted
  prompt_ready    = sheet_prompt 非空 OR appearance 非空
  casting_adopted = 存在 adopted=1 且未软删的 asset_photos；无照片时回退判断 casting_ref
输出：ready / photo_count / missing=[prompt, casting]
```

**草案原因**：`shot.image_draft`（0 正式 / 1 草案）；`shot_assets.draft` 当前只有一种原因串「参考待绑定」。

**合成排除**：无视频 + 有图 + `image_draft=1` 的镜头被排除并计入 `draft_excluded`；有视频的镜头不受影响。

### 6.5 角色绑定与过期判定

| 环节 | 实现 ✅ |
|------|---------|
| 写入链路 | `StoryboardView.applyPreview` → `planShotRebuild` → `lib/characterBinding::bindShotCharacterIds`；历史回填 `planCharacterRebind` |
| 匹配规则 | 只取 `description` + `dialogue` 文本；角色名去空白；同名只认第一个；长名优先；命中即去重；结果存 JSON 数组字符串 |
| 过期判定 | `shot.source_script_hash !== episode.script_hash` |
| 哈希算法 | `contentHash()` 16 位十六进制（LF 归一 + 双 32 位滚动哈希） |

⚠️ **存量数据现状**（2026-12-08 只读核查）：真实库 15 个镜头的 `character_ids`、`source_script_hash` 全为 NULL，5 条 `episode.script_hash` 全为 NULL。副本库回填实测：第 1 集 15 镜回填 12 镜，3 镜未匹配（正文只用「剑仙」「执法者」代称，未出现角色名）。→ **存量迁移尚未执行**，这是当前最影响老用户体验的数据债。

### 6.6 音频来源分流（单一真源）

`media::resolve_audio_source(declared, has_video, has_tts)` ✅：

| `shot.audio_source` | 有视频 | 有 TTS | 实际生效 |
|---------------------|--------|--------|----------|
| `tts` | — | 有 → `tts`；无 → `none` | 配音优先，视频原音丢弃 |
| `video_native` | 有 → `video_native`；无且有配音 → `tts`；都无 → `none` | | 视频原音优先 |
| `none` | — | — | 恒为静音 |

补充规则：生视频时 ffprobe 检测到音轨即记 `video_native`；TTS 成功后覆盖为 `tts` 并记日志；合成前按 `shot_compose_duration` 幂等补写 `duration_sec`（有配音取配音时长 + 0.15s 收尾）。

### 6.7 剧组编排状态机（AI 自动跑）

`crew.rs` 只做状态机 + 事件总线 + 持久化，**不重复实现生成逻辑**（生成仍由前端 `pipeline.ts` / `runEpisode` 执行）✅：

```mermaid
stateDiagram-v2
    [*] --> running: crew_start
    running --> running: crew_report(step)
    running --> paused: 到达 confirm_at 节点
    paused --> running: crew_resume
    running --> done: 队列清空
    running --> failed: 步骤报错
    done --> [*]
    failed --> [*]
```

运行态结构：`RunState{run_id, project_id, episode_id, queue, done, status, confirm_at, job_dag, awaiting_action, started_at, updated_at}`；消息落 `crew_messages` 表供面板回读；事件经 `crew_event:start` 与 `step|paused|done|failed` 广播。

---

## 7. 功能模块详细说明

### 7.0 工作区全量总表 ✅

`src/store.tsx` 定义 `WorkspaceKey` 共 10 个：`projects`、`writing`、`casting`、`art`、`storyboard`、`shoot`、`jobs`、`compose`、`skills`、`settings`（`LEGACY_KEY_MAP` 兼容旧键：`prep`/`script` → `writing`，`assets` → `art`）。

| 工作区 | 视图文件 | 流程归属 | 主职责 |
|--------|----------|----------|--------|
| `projects` | `ProjectsView.tsx` | 侧栏首页 | 项目墙、新建、模板、热榜选题 |
| `writing`(config) | `WritingView.tsx` | 第 1 步 制片筹划 | 世界观、设定入库、分集规划、风格库 |
| `writing`(script) | `WritingView.tsx` | 第 2 步 剧本创作 | 大纲/正文、定稿、版本、连戏审查 |
| `casting` | `CastingView.tsx` | 第 3 步 资产筹备 | 三库提示词与定妆照、就绪关口 |
| `art` | `AssetsView.tsx` | 侧栏资产库 | 产物检索与复用 |
| `storyboard` | `StoryboardView.tsx` | 第 4 步 分镜摄制 | 分镜表、逐镜出图、绑定、门禁 |
| `shoot` | `ShootView.tsx` | 第 4 步（无独立导航入口） | 生视频、参考图通道选择 |
| `compose` | `ComposeView.tsx` | 第 5 步 成片审片 | 合成参数、字幕、BGM、导出 |
| `jobs` | `JobsView.tsx` | 侧栏任务 | 队列、错误面板、重试/取消 |
| `skills` | `SkillsView.tsx` | 侧栏 | 技能包浏览与预览 |
| `settings` | `SettingsView.tsx`（壳） | 侧栏 | 4 个面板：模型通道、存储根、网络代理、偏好重置 |

### 7.1 模块一：项目管理（`projects`）

| 项 | 内容 |
|----|------|
| 功能描述 | 项目墙展示全部项目；支持一句话建项目、点菜式生成故事、类型/集数高级选项、热榜选题刷新 |
| 前置条件 | 存储根可写 |
| 主流程 | 输入一句话 → LLM 生成项目骨架（题材/平台/世界观）→ 落 `project` 行 → 进入制片筹划 |
| 异常流程 | LLM 通道未配 → 引导去设置；解析失败 → 契约三级降级后仍失败则报可读错误 |
| 后置条件 | 项目存在且 `style_prompt` 可能为空（此时后续资产门禁生效） |
| 关联命令 | `app_info`、`db_upsert`、`llm_generate`、`http_get_json`（热榜，白名单限定） |

### 7.2 模块二：制片筹划（`writing` focus=config）

| 项 | 内容 |
|----|------|
| 功能描述 | 生成世界观/风格设定；解析入库为 `character`/`prop`/`location`；分集规划建 `episode` 行；风格库选择 |
| 主流程 | 生成设定文本 → 契约校验（`setting` schema）→ 解析入库 → 按规划批量建集 |
| 关键约束 | 未设 `style_prompt` 时资产阶段被锁；设定解析必须通过 `contract.rs` 的 schema 校验 |
| 关联命令 | `llm_generate`、`db_upsert`、`project_glossary_get/set` |

### 7.3 模块三：剧本创作（`writing` focus=script）

| 项 | 内容 |
|----|------|
| 功能描述 | 生成本集大纲 → 生成正文 → 编辑 → 定稿/解锁 → 历史版本回滚；AI 改写对比（接受/拒绝）；连戏审查；拆镜预览；批量处理 |
| 关键约束 | 定稿写入 `episode.script_hash`；正文改动后镜头 `source_script_hash` 不匹配即标记过期 |
| 版本机制 | `script_version` 表（保存/列表/恢复/删除/清空）；AI 改写走 `working_changes` 台账，`base_version` 为变更前哈希，可回滚 |
| 关联命令 | `llm_generate`、`script_version_*`、`wc_record/list/accept/reject/accept_all` |

### 7.4 模块四：资产筹备（`casting`）

| 项 | 内容 |
|----|------|
| 功能描述 | 角色/场景/道具三库；提示词体检（`promptcheck.ts` 与后端 `prompt_build` 口径对齐）；设定图生成；照片库（生成/上传/取自镜头）；设为定妆图；只看未就绪筛选 |
| 就绪关口 | `episode_asset_readiness` 返回 `ready`/`photo_count`/`missing`；未就绪在分镜阶段降级为草案图 |
| 数据约束 | `asset_photos` 三条库级唯一约束：`uq_asset_photos_adopted (asset_type,asset_id) WHERE adopted=1 AND deleted_at IS NULL`、`uq_asset_photos_path (asset_type,asset_id,path) WHERE deleted_at IS NULL`、软删行不占位 |
| 关联命令 | `asset_list`、`asset_photos`、`asset_photo_adopt/delete/ensure_adopted`、`asset_frame_fit`、`asset_sheet_generate`、`asset_image_generate`、`episode_asset_readiness`、`casting_impact` |

### 7.5 模块五：资产库（`art`）

| 项 | 内容 |
|----|------|
| 功能描述 | 产物查询库：图片/视频/音频等素材检索、预览、去重引用（`assets_dedup_refs`） |
| 定位说明 | 只读性质为主，不点亮流程条；属于「已生成产物的索引视图」而非生产步骤 |
| 关联命令 | `media_list`、`media_import`、`media_update`、`media_delete`、`assets_dedup_refs`、`image_thumb` |

### 7.6 模块六：分镜摄制 · 分镜（`storyboard`）

| 项 | 内容 |
|----|------|
| 功能描述 | 分镜表（镜头九维结构化：景别/运镜/机位/动作/情绪/光影/场景注记/时长/台词）；逐镜提示词与产物；门禁横幅；10 个二级弹窗 |
| 主流程 | 拆镜（`llm_generate` + `shot` schema）→ 绑定角色/场景 → 提示词组装（七段式）→ 单镜出图/批量出图 → 采用产物（`shot_asset_adopt`） |
| 异常流程 | 过期横幅（`episode_staleness_report`）→ 一键重拆；门禁拦截 → confirm 强制或去补资产；出图失败 → 任务面板查看脱敏错误 |
| 关键约束 | 参考图缺失时产出草案（`image_draft=1`）；`character_ids` 为 JSON 数组字符串；`source_script_hash` 用于过期判定 |
| 关联命令 | `shot_prompt_build`、`shot_prompt_build_episode`、`shot_cast_panel`、`shot_reference_preview`、`episode_production_plan`、`episode_staleness_report`、`shot_scene_bind`、`shot_assets_list`、`shot_asset_adopt`、`image_generate` |

### 7.7 模块七：分镜摄制 · 生视频（`shoot`）

| 项 | 内容 |
|----|------|
| 功能描述 | 单镜/批量生视频；参考图通道选择（`shot_video_refs` 解析镜头参考集） |
| 入口说明 | 无独立导航入口，靠任务事件跳转进入（设计债，详见 9.2 功能审计） |
| 选路优先级 | 显式选中通道 > 默认通道（若其自身支持参考）> 才回落 Reference 通道（`pick_video_cfg_in`，P0 修复后口径） |
| 关联命令 | `video_generate`、`shot_video_refs`、`ffmpeg_probe` |

### 7.8 模块八：任务中心（`jobs`）

| 项 | 内容 |
|----|------|
| 功能描述 | 任务队列查看、失败重试、取消、查看脱敏原文 |
| 状态机 | `queued` → `running` → `completed` / `failed` / `cancelled` / `action_required`（启动时遗留 `running` 一律标为 `action_required`） |
| 重试机制 | 按 `job.request_json` 原样重放；`attempt` 自增 |
| 错误呈现 | `error_code`/`error_message`/`error_detail`（脱敏原文，另落盘 `temp\task_raw_*.txt`） |
| 已知缺陷 | `task_cancel` 无取消令牌（仅改状态，不中断在途请求）；`detachJobEventBridge` 无人调用 |
| 关联命令 | `task_list`、`task_retry`、`task_cancel` |

### 7.9 模块九：成片审片（`compose`）

| 项 | 内容 |
|----|------|
| 功能描述 | 合成参数设置（分辨率/帧率）、字幕（srt 生成或 ass 内嵌样式、是否烧入）、BGM 与音量、是否包含配音、转场（cut 硬切默认 / fade 交叉淡化）、导出 mp4 |
| 关键实现 | 硬切时画面轨先 `-f concat -c copy` 无损拼整轨再统一编码；`fade` 用 `xfade` + `acrossfade`；`atempo` 处理语速；路径 `%` 转义为 `\%`；VBR 文件优先用 Xing/Info 标签帧数否则按首帧比特率估算 |
| 门禁 | 草案镜头被排除（`draft_excluded`）；全部草案时报错不合成 |
| 关联命令 | `compose_render`、`image_thumb`、`ffmpeg_probe` |

### 7.10 模块十：技能包（`skills`）与设置（`settings`）

| 子模块 | 内容 |
|--------|------|
| 技能包 | `resources/skills/` 共 14 个 md（`00-common` … `11-crew`、`SOURCE.md`），为 AI 运行时知识；改动无需重编译 Rust，但桌面版需重启进程生效；命令 `skill_list`、`skill_preview` |
| 模型通道 | `kind` 四类（text/image/video/tts），字段 `base_url`、`api_key_enc`（DPAPI 密文）、`model`、`priority`（越小越优先）、`enabled`、`timeout_sec`；命令 `providers_list`、`provider_upsert`、`provider_delete`、`provider_test`、`provider_probe`、`provider_models` |
| 存储根 | 选择/迁移/备份/恢复；命令 `storage_info/pick_dir/open/set_root/reset_root`、`project_backup`、`project_paths_report` |
| 网络代理 | 仅当用户在设置页显式开启并填地址才走代理（`localStorage["f2studio.net.proxy"]` → `net_proxy_set`）；后端不再读环境变量或注册表 |
| 偏好重置 | `src/lib/settings/prefs.ts` 管理 9 个 `f2studio.*` 键（原「模型档位」「岗位默认模型」两项已随「制作偏好」区块移除），支持按组（model/skills/ui）重置并回读校验 |

---

## 8. AI 能力与外部服务集成

### 8.1 文本生成（LLM）

| 项 | 内容 ✅ |
|----|---------|
| 入口 | `llm.rs::generate_core`（`llm.rs:1347`） |
| 契约三级链 | `tool calling` → `response_format.json_object` → 纯 `prompt`，逐级降级；可用环境变量 `F2_CONTRACT_MODE_OVERRIDE=tool\|json_object\|prompt` 强制起点（排错用） |
| 契约场景 | `setting`、`costume`、`shot`、`shot_fix`、`asset`、`plan`、`outline`、`script` |
| 解析三级递进 | 原文 → 代码围栏正文 → 清洗 + 配平切片；`repair_partial_json` 处理半损 JSON |
| 输出审计 | 返回含 `contract_mode`、`contract_errors`、`contract_tool`，可定位实际走的路径 |
| 领域枚举 | `SHOT_SIZES` 7 项（大远景/远景/全景/中景/近景/特写/大特写）、`CAMERAS` 7 项（固定/推/拉/摇/移/跟/升降）、`CAMERA_POSITIONS` 9 项、`ROLES` 3 项（主角/反派/配角） |
| 脱敏 | `dump_raw` 落盘前按行屏蔽 `Authorization: Bearer`、`api_key`、`sk-` |

### 8.2 图像生成

| 通道类型 | 协议 | 代码位置 |
|----------|------|----------|
| OpenAI 兼容 | `POST {base}/v1/images/generations` | `media.rs:90-100`、`call_image_api` |
| 参考图出图 | `POST {base}/v1/images/edits`（multipart）；先试字段 `image[]`，400/422 时换 `image` | `call_image_edits`（`media.rs:827`）、`call_image_edits_field`（`media.rs:861`） |
| 电信 Xing-Image | 异步 multimodal（`/aipaas/mllm/v1/aiGeneratedImage/multimodal` → 轮询 → 下载首图），不走 `/images/generations`；OpenAI 风格 size 折算 7 种比例 | `teleai_image_generate`（`media.rs:574`，通道判定 `509`） |
| 星辰 | 同为异步 multimodal；误走 generations 会明确报错「不是它的入口」 | `media.rs:1088-1090` |

调用链：`image_generate` → `image_generate_core` → `generate_with_refs` / `try_ref_step`（参考图优先，失败降级）→ 通道选择。

### 8.3 视频生成

| 项 | 内容 ✅ |
|----|---------|
| 入口 | `video_generate` + `shot_video_refs`（镜头参考集解析） |
| 参考通道 | `Xing-Video2.0-Reference`，`input.media` 只接受公网 URL，仅作首/尾帧；与 2.1 通道能力不同 |
| 选路优先级 | 显式选中通道 > 默认通道（若自身支持参考）> 回落 Reference（`pick_video_cfg_in`，P0 修复后） |

### 8.4 语音合成（TTS）

| 项 | 内容 ✅ |
|----|---------|
| 入口 | `tts_generate` → `tts_generate_core` |
| 协议限制 | 电信 Xing 实时合成协议无 WebSocket 之外的语速字段，语速在本地用 ffmpeg `atempo` 后处理（单级 0.5~2.0，超范围链式串两段）；输出 PCM 16bit 单声道 16kHz；`pitch` 只记录不下发 |
| 未支持通道 | 明确报错「语音通道「{}」暂未支持」 |
| 音色解析 | `voice_resolve`：角色 adopted → 项目默认 adopted → 全局参数，返回 `voice_source` |

### 8.5 本地合成（FFmpeg）

| 项 | 内容 ✅ |
|----|---------|
| 依赖 | `src-tauri/resources/bin/ffmpeg.exe`、`ffprobe.exe`（`tauri.conf.json` bundle.resources 随包分发） |
| 入口 | `compose_render` → `compose_render_core`（`media.rs:2498`） |
| 参数面 | `width`/`height`/`fps`、`srt_path`/`srt_text`、`subtitle`、`subtitle_style`（srt 默认 / ass 内嵌 `SUBTITLE_STYLE`）、`bgm_path`/`bgm_volume`、`include_voice`、`transition`（`cut` 默认 / `fade`：`xfade` + `acrossfade`） |

### 8.6 出站网络与安全边界

| 项 | 事实 ✅ |
|----|---------|
| 网络代理 | 仅当用户显式开启并填地址才走代理；后端不读环境变量或注册表 |
| `netfetch` | 仅 GET、不落盘；域名白名单 4 项：`top.baidu.com`、`baidu.com`、`zongyimi.com`、`www.zongyimi.com`；拒绝 localhost/127.x/10.x/192.168.x/169.254.x/0.0.0.0/172.16-31（SSRF 防护） |
| API Key | 落库为 DPAPI 密文（`api_key_enc`），界面不回显明文 |
| 日志脱敏 | `dump_raw` 落盘前屏蔽 `Authorization: Bearer`、`api_key`、`sk-` |
| CSP | 已从 `null` 改为最小可用策略（`default-src 'self'` + `asset:` + `ipc:` + `blob:` + `http://asset.localhost`），实测界面/图片/字体正常 |

### 8.7 技能包（运行时知识）

`src-tauri/resources/skills/` 共 14 个文件：`00-common.md`、`01-topic.md`、`02-setting.md`、`02b-costume.md`、`03-plan.md`、`04-outline.md`、`05-script.md`、`06-shot.md`、`07-image.md`、`08-video.md`、`09-review.md`、`10-asset.md`、`11-crew.md`、`SOURCE.md`。纯资源文件，改动无需重编译 Rust，桌面版需重启进程生效。

---

## 9. 数据模型

### 9.1 核心业务表

| 表 | 关键字段 | 说明 |
|----|----------|------|
| `project` | `title`、`logline`、`style_prompt`、`genre`、`platform`、`topic`、`world`、`topic_options`、`topic_pick`、`status` | 项目根；`style_prompt` 是第 1 步门禁判据 |
| `episode` | `project_id`、`index_no`、`title`、`outline`、`script`、`status`、`script_hash`、`compose_*` | 集；`script_hash` 是分镜过期判定基准 |
| `shot` | `episode_id`、`index_no`、`description`、`dialogue`、`shot_size`、`camera`、`camera_position`、`duration_sec`、`prompt`、`video_prompt`、`image_path`、`image_draft`、`video_path`、`audio_path`、`audio_duration`、`status`、`source_script_hash`、`deleted_at`、`character_ids`、`adopted_from_task_id`、`action`、`emotion`、`lighting`、`scene_note`、`cast_state`、`prompt_auto`、`video_prompt_auto`、`prompt_meta` | 镜头；P7-1 新增 9 列结构化字段；`character_ids` 为 JSON 数组字符串 |
| `shot_assets` | `shot_id`、`kind`(image/video/audio)、`path`、`task_id`、`adopted`、`draft`、`prompt`、`params_snapshot`、`deleted_at` | 镜头产物多版本；`draft` 非空即草案原因 |
| `character` | `name`、`role`、`identity`、`personality`、`appearance`、`goal`、`voice`、`sheet_prompt`、`views_json`、`ref_images`、`casting_ref`、`deleted_at` | 角色（`deleted_at` 于 2026-12-24 新增软删） |
| `prop` / `location` | `name`、`appearance`/`atmosphere`、`sheet_prompt`、`views_json`、`ref_images`、`deleted_at` | 道具 / 场景 |
| `asset_photos` | 15 列：`project_id`、`asset_type`(character/prop/location)、`asset_id`、`name`、`path`、`view_key`、`adopted`、`source`(gen/upload/from_shot)、`source_shot_id`、`width`、`height`、时间戳、`deleted_at` | 资产照片库，三条唯一约束见 7.4 |

### 9.2 支撑与运行表

| 表 | 关键字段 | 说明 |
|----|----------|------|
| `job` | `kind`、`status`、`scope_project_id/scope_episode_id/scope_shot_id`、`request_json`、`result_path`、`error_code`、`error_message`、`error_detail`、`attempt`、`started_at`、`finished_at`、`deleted_at` | 任务；重试按 `request_json` 重放；启动时把遗留 `running` 标为 `action_required` |
| `provider_config` | `kind`、`base_url`、`api_key_enc`（DPAPI）、`model`、`priority`、`enabled`、`timeout_sec` | 模型通道 |
| `working_changes` | `resource_type`、`resource_id`、`resource_path`、`field`、`change_type`、`source`、`summary`、`old_text`、`new_text`、`base_version`、`status` | AI 改写台账；`base_version` 为变更前 `*_hash`，回滚依据 |
| `script_version` | 由 `script_version.rs` 管理 | 剧本版本历史 |
| `voice_profile` | `project_id`、`character_id`、`provider_id`、`voice`、`rate`、`pitch`、`emotion`、`language`、`note`、`adopted` | 角色音色；同角色或同项目默认只允许一个 `adopted=1` |
| `media_asset` | `kind`(bgm/sfx/opening/ending/transition)、`name`、`path`、`duration_sec`、`tags`、`note`、`deleted_at` | 素材库 |
| `crew_messages` | 剧组消息 | 运行态以内存 `RunState` 为主，消息落库供面板回读 |

### 9.3 已废弃/保留表

| 表 | 状态 |
|----|------|
| `scene` | 已废弃，保留不动，不 DROP |
| `shot_version` | 已被 `shot_assets` 取代，保留不动，不 DROP |

### 9.4 字段级约定

| 约定 | 说明 |
|------|------|
| `deleted_at` | 非空 = 软删，列表查询须过滤 |
| `*_hash` | `contentHash()` 16 位十六进制（LF 归一 + 双 32 位滚动哈希） |
| `character_ids` | JSON 数组字符串，空为 `"[]"` |
| `base_version` | 变更前 `*_hash`，回滚依据 |
| `scope_*` | 任务作用域锚点（项目/集/镜头三级） |
| `contract_mode` / `tool` / `json_object` / `prompt` | LLM 契约相关记录字段 |

### 9.5 数据模型风险

| 风险 | 说明 |
|------|------|
| 软删与唯一约束耦合 | `adopted` 唯一约束带 `deleted_at IS NULL` 条件，跨表修改需注意部分索引语法兼容性 |
| 哈希空值兜底 | 存量数据哈希全为 NULL，过期判定逻辑对空值的语义未在文档中固化（NULL ≠ NULL 会误判过期） |
| 本地产物路径绝对化 | 迁移目录时依赖 `project_paths_absolutize` / `project_paths_report` 重写路径，未经路径重写的库换根后素材不可用 |

---

## 10. 接口层清单（92 个 Tauri 命令）

| 模块 | 命令 |
|------|------|
| `main.rs` | `app_info`、`db_list`、`db_upsert`、`db_delete`、`db_path` |
| `llm.rs` | `llm_generate`、`llm_dump_raw` |
| `media.rs` | `image_generate`、`video_generate`、`shot_video_refs`、`tts_generate`、`compose_render`、`asset_image_generate`、`asset_sheet_generate`、`shot_assets_list`、`shot_asset_adopt`、`image_thumb`、`image_ref_probe`、`assets_dedup_refs`、`ffmpeg_probe`、`audio_cleanup_orphans`、`net_proxy_set` |
| `media_lib.rs` | `media_import`、`media_list`、`media_update`、`media_delete` |
| `assets.rs` | `asset_list`、`asset_photos`、`asset_photo_adopt`、`asset_photo_delete`、`asset_photo_ensure_adopted`、`asset_frame_fit`、`episode_asset_readiness` |
| `shot_panel.rs` | `shot_cast_panel`、`shot_reference_preview`、`episode_production_plan`、`episode_staleness_report`、`shot_scene_bind` |
| `prompt_build.rs` | `shot_prompt_build`、`shot_prompt_build_episode` |
| `task.rs` | `task_list`、`task_retry`、`task_cancel` |
| `providers.rs` | `providers_list`、`provider_upsert`、`provider_delete`、`provider_test`、`provider_probe`、`provider_models` |
| `crew.rs` | `crew_start`、`crew_report`、`crew_pause`、`crew_resume`、`crew_plan`、`crew_state`、`crew_run_get`、`crew_messages`、`crew_message_upsert`、`crew_message_pending` |
| `storage.rs` | `storage_info`、`storage_pick_dir`、`storage_open`、`storage_set_root`、`storage_reset_root`、`project_backup`、`project_glossary_get`、`project_glossary_set` |
| `voice.rs` | `voice_profile_save`、`voice_profile_list`、`voice_resolve`、`voice_preview` |
| `script_version.rs` | `script_version_save`、`script_version_list`、`script_version_restore`、`script_version_delete`、`script_version_clear` |
| `wc.rs` | `wc_record`、`wc_list`、`wc_accept`、`wc_reject`、`wc_accept_all` |
| `applog.rs` | `app_log_append`、`app_log_path`、`app_log_tail` |
| `netfetch.rs` | `http_get_json`、`http_get_text` |
| `portable.rs` | `project_export_movable`、`project_paths_absolutize`、`project_paths_report` |
| `skills.rs` | `skill_list`、`skill_preview` |
| `refimage.rs` | `casting_impact` |

**接口层设计约定**：

| 约定 | 说明 |
|------|------|
| 前端唯一出口 | 前端不得绕过 `src/lib/api.ts` 直接 `invoke`（便于统一错误处理与类型约束） |
| 错误可读化 | 后端返回结构化错误（`error_code` + 可读 `error_message` + 脱敏 `error_detail`），前端不展示原始 JSON |
| 长任务异步化 | 出图/生视频/TTS/合成一律落 `job` 表异步执行，IPC 只返回任务 ID，进度经事件总线回传 |
| 命令注册 | 新增命令必须同步注册进 `generate_handler!`（历史 P0 事故：`project_backup` 定义未注册导致功能不可用） |

---

## 11. 非功能需求

### 11.1 性能

| 指标 | 现状 | 需求建议 ⚠️ |
|------|------|-------------|
| 前端首屏 | 未测 | ≤ 2s（本地资源，冷启动可放宽至 3s） |
| 分镜表渲染 | 未测 | 100 镜以内滚动无卡顿 |
| 出图/生视频耗时 | 完全取决于第三方通道，无统计 | 需在 `job` 表补充耗时字段并出成功率/耗时看板 |
| 合成耗时 | 未固化基线 | 10 镜 1080p 成片 ≤ 3 分钟（本机中端 CPU 基准） |
| 并发上限 | 无明确约束 | 建议并发生成任务上限可配（默认 2–3），避免通道限流 |

### 11.2 稳定性与可靠性

| 要求 | 现状 |
|------|------|
| 崩溃后可恢复 | ✅ 启动时把遗留 `running` 任务标记 `action_required`，不假装成功 |
| 数据可迁移 | ✅ `portable.rs` + `VACUUM INTO`，禁止复制 wal/shm |
| 数据可备份 | ✅ `project_backup` |
| 失败可重试 | ✅ `job.request_json` 原样重放 |
| 中途取消 | ⚠️ `task_cancel` 只改状态，无取消令牌，在途 HTTP 请求仍会跑完 |
| 事件桥清理 | ⚠️ `detachJobEventBridge` 已实现但无人调用，存在监听泄漏风险 |

### 11.3 安全

| 项 | 要求 |
|----|------|
| 凭据保护 | API Key 必须 DPAPI 加密落库，任何界面与日志不得出现明文 |
| 网络出站 | 非用户配置的通道地址一律不出站；`netfetch` 保持白名单 + SSRF 黑名单 |
| 模板注入 | CSP 保持最小可用，禁止回到 `null` |
| 调试端口 | release 构建禁止携带 `--remote-debugging-port` |
| 本地文件 | 用户素材不上传，除用户显式配置的模型通道外无外部传输 |

### 11.4 兼容性

| 项 | 现状 |
|----|------|
| 操作系统 | Windows（Tauri 2）；`tauri.conf.json` 仅 NSIS 目标 |
| 分辨率 | 窗口最小 1180×760，设计基准 1440×900 |
| 中文字体 | 依赖系统字体，无内嵌字体 |
| 第三方通道兼容 | 覆盖 OpenAI 兼容、电信 Xing（图/视频/语音）、星辰，非标通道通过契约降级兜底 |

### 11.5 可维护性

| 项 | 现状与建议 |
|----|-----------|
| 模块拆分 | ✅ 24 个 Rust 模块职责清晰；⚠️ `media.rs` 6,444 行过大，建议按 image/video/tts/compose 拆分 |
| 单元测试 | ✅ JS 105 passed、`cargo test` 190 passed |
| 文档 | ⚠️ `docs/` 已移出 git 跟踪，演进不可追溯 |
| 术语一致性 | ✅ `FLOW_LABEL` 为全站唯一术语源，注释明确禁止同义别名（编剧/写剧本/摄制） |

---

## 12. 指标与数据埋点

### 12.1 现状：指标体系为零 ⚠️

仓库内**没有**任何埋点方案、事件上报、留存/转化统计或看板实现。产品决策目前只能依赖代码审视与人工体验，属于治理性缺口。

### 12.2 建议的最小指标集（待确认）

| 层级 | 指标 | 计算口径（基于本地表可算出） |
|------|------|------------------------------|
| 北极星 | 单集成片完成率 | 有 `exports/*.mp4` 的 `episode` 数 / 总 `episode` 数 |
| 过程 | 首集路径完成时长 | 项目创建时间 → 首集合成完成时间 |
| 过程 | 门禁触发率 | `gateBlocked` 次数 / 出图请求数 |
| 过程 | 草案产出率 | `image_draft=1` 的图数 / 出图总数 |
| 质量 | 定妆采用覆盖率 | 有 `adopted=1` 照片的角色数 / 角色总数 |
| 质量 | 过期重拆比 | 过期镜头数 / 镜头总数（按 `source_script_hash` 统计） |
| 稳定性 | 任务成功率 / 重试成功率 | `job.status` 分组统计 + `attempt>1` 的成功率 |
| 效率 | 各通道平均耗时 | 需给 `job` 补 `duration_ms` 字段 |

### 12.3 埋点实现建议

1. 优先用本地 `job` / `episode` / `asset_photos` 表离线算指标，不引入第三方 SDK（保持产品「全本地」承诺）。
2. 如需上报，必须走用户显式开关 + 脱敏（不含剧本正文、素材路径、API Key）。
3. 建议新增 `app_metric` 事件表（`event`、`payload_json`、`created_at`），由前端统一埋点函数写入，后端不感知业务语义。

---

## 13. 风险与待确认事项

### 13.1 预死亡分析（这个产品为什么会失败）

| 失败路径 | 机制 | 警示信号 | 缓解手段 |
|----------|------|----------|----------|
| 通道不可控 | 生成质量完全取决于用户自配的第三方通道，通道抖动/涨价/关停直接导致产品不可用 | 用户反馈「出不来图」占比上升，任务失败率 > 40% | 通道健康度检测（`provider_test`/`provider_probe` 已有）、失败降级链、多通道优先级 |
| 入口冗余导致迷失 | 10 个工作区、41 个动作入口并存，同一件事多入口且文案不一致 | 用户反复问「我该点哪个」 | 执行功能审计结论：收敛到 4 个动作（见 13.3） |
| 一致性承诺落空 | 参考图链路依赖定妆照被正确采用，存量数据哈希与角色绑定为空 → 一致性机制对新老用户均可能失效 | 角色换脸投诉、草案图大量流入 | 执行存量回填（`planCharacterRebind`）+ 首集引导式定妆 |
| 术语与心理模型错位 | 「剧组/甲方/制片」隐喻若用户不买账，会变成理解成本 | 新手在前 3 分钟流失 | 保留隐喻但每个概念给一句人话解释；术语源统一 |
| 单人维护成本失控 | 前端 4.2 万行 + 后端 2.2 万行，`media.rs` 6,444 行，单点模块过重 | 改动引发回归 | 拆分 `media.rs`、补齐测试、恢复 `docs/` 版本管理 |
| 无商业化路径 | 当前无定价、无计费、无授权，产品为纯自用工具形态 | — | 明确是否商业化；如需商业化，先定计费对象（软件授权 or 通道代购） |

### 13.2 关键假设与验证方式

| 假设 | 验证方式 | 成本 |
|------|----------|------|
| 零基础用户能在 30 分钟内完成第一集 | 5 名目标用户可用性测试，全程录屏计时 | 低 |
| 用户愿意自配第三方模型通道 | 观察新装用户设置页停留与放弃率 | 低（需埋点） |
| 角色一致性是首要付费理由 | 用户访谈 + 竞品对比 | 中 |
| 团队协作不是必要能力 | 用户画像调研 | 中 |

### 13.3 已判定未实施的事项（最重要的一条）

📄 `docs/superpowers/specs/2026-12-24-feature-audit-and-verdict.md` 给出的统计口径：**6 个页面、41 个动作入口、5 条能跑通的链路**；结论是「做一集漫剧只该有四个动作：写剧本 → 定人物 → 拆镜头 → 出片」。

✅ 但代码现状是 10 个工作区、41 个入口仍然并存 → 属**已判定未实施**。典型症状：

| 症状 | 具体表现 |
|------|----------|
| 同一件事多入口 | 「分镜摄制」一格下藏着 `storyboard` 与 `shoot` 两个页面 |
| 隐藏页面 | `shoot` 在导航上无入口，只能靠任务事件跳转进入 |
| 文案不一致 | 同一操作在不同位置用不同措辞（历史遗留，`FLOW_LABEL` 已开始收敛） |

### 13.4 事实缺口清单（写文档/做决策前需补齐）

| 序号 | 缺口 | 影响 |
|------|------|------|
| 1 | 用户画像无一手验证（无访谈/埋点/留存数据） | 需求优先级缺乏依据 |
| 2 | 无商业化、定价、成本核算设计 | 无法判断投入产出 |
| 3 | 无非功能基线（出图/合成耗时 SLA、并发上限、分辨率矩阵） | 无法做性能验收 |
| 4 | 无通道成功率/耗时统计，降级策略仅两处（参考图降级、契约三级降级） | 稳定性靠运气 |
| 5 | 无账号/协作/权限模型 | 团队场景不可用 |
| 6 | 无发布说明、分发渠道、反馈通道；版本仍 `0.1.0` | 上线状态不明 |
| 7 | `docs/` 未纳入版本控制 | 文档演进不可追溯 |
| 8 | 存量库哈希与角色绑定为空，回填未执行 | 老项目一致性机制失效 |

---

## 14. 交付状态与后续路线

### 14.1 现状评级

| 维度 | 状态 ✅ | 说明 |
|------|---------|------|
| 质量门禁 | 绿 | `tsc` 0 错误；JS 单测 105 passed；`cargo test` 190 passed；release 构建通过 |
| P0（功能直接失效类） | 已闭环六项 | `project_backup` 未注册、`schema_for("shot")` 缺 `props`、批量生视频门禁与流程冲突、视频通道被静默劫持、`gender/role` 从未落库、场景/道具/角色条目无法删除 |
| 安全面 | 已闭环三项 | 移除 release 的 `--remote-debugging-port=9222`、`netfetch` 白名单 + SSRF 防护、CSP 从 `null` 改为最小可用并实测 |
| 工程卫生 | 大部分完成 | `build.cmd` 去硬编码、`test:unit` 改通配、README 更正、22 个 md 的 AIGC 元数据清理、7 个测试脚本改 node 直调 esbuild、docs 与两个 110MB 二进制移出跟踪 |
| 功能完整度 | 主链路可用 | Must/Should 范围已实现；剧组面板、草案门禁、过期重拆均已落地 |
| 数据迁移 | 未执行 | 存量 `character_ids` / `*_hash` 全空，需跑 `planCharacterRebind` |

### 14.2 待办清单（按优先级）

| 编号 | 事项 | 类型 | 说明 |
|------|------|------|------|
| A1 | 存量数据回填 | 数据 | 跑 `planCharacterRebind` 与哈希重算；无法匹配的镜头给出人工指认入口 |
| A2 | 功能收敛（10 工作区 → 4 动作） | 产品 | 按功能审计结论合并/砍掉重复入口，`shoot` 要么并入 `storyboard` 要么给正式入口 |
| A3 | 完成任务取消 | 技术 | `task_cancel` 增加取消令牌（`CancellationToken`），真正中断在途请求 |
| A4 | 事件桥治理 | 技术 | `detachJobEventBridge` 在视图卸载时调用，避免监听泄漏 |
| A5 | 锁包与依赖 | 工程 | `pnpm-lock.yaml` 缺 `@tauri-apps/plugin-dialog`（声明 ^2.9.0 但 lock 中 0 次），需重建锁或统一 npm |
| A6 | 磁盘与 git 历史 | 工程 | 本地约 1.85GB 可回收产物（`target` 13.15GB / `target_ck` 1.45GB / `.nm_old`）；git 历史仍有两个 110MB blob，根治需 `git filter-repo` 或 `lfs migrate`（不可逆，需明确授权） |
| A7 | 角色卡结构化 | 功能 | 性别/上装/下装/鞋拆分为结构化字段；`anchor` 强制写全上下装与鞋；三视图加「服装修完整」约束 |
| A8 | `media.rs` 拆分 | 维护 | 按 image / video / tts / compose 拆为 4 个模块 |
| A9 | 指标与埋点 | 数据 | 建 `app_metric` 表 + 前端统一埋点函数，先补 `job.duration_ms` |
| A10 | 文档回归版本库 | 治理 | 将 `docs/` 重新纳入 git（或独立仓库），恢复演进可追溯 |

### 14.3 建议路线（三个迭代）

| 迭代 | 目标 | 包含事项 |
|------|------|----------|
| 迭代 1（可用性收口） | 让老项目与新用户都能跑通一致性链路 | A1 存量回填、A7 角色卡结构化、A3 取消令牌、A5 锁包 |
| 迭代 2（体验收敛） | 减少入口迷失，回归四动作模型 | A2 功能收敛、术语与向导优化、A4 事件桥治理 |
| 迭代 3（可运营化） | 具备持续迭代与判断依据 | A9 指标埋点、A8 模块拆分、A10 文档治理、A6 磁盘与历史清理（需授权） |

---

## 15. 附录

### 15.1 术语表

| 术语 | 含义 |
|------|------|
| 铁律 | 三条不可绕过的生产约束（风格未定不出资产 / 资产未就绪只出草案 / 草案不进合成） |
| 草案（draft） | `image_draft=1` 的图，因参考图未绑定而产生，不可进合成 |
| 定妆照（casting_ref / adopted=1） | 角色形象锁定依据，出图出视频时作为参考图来源 |
| 就绪（readiness） | 提示词就绪 且 定妆已采用，两者同时满足 |
| 过期（staleness） | `shot.source_script_hash ≠ episode.script_hash`，表示剧本已改但镜头未重拆 |
| 契约（contract） | LLM 输出必须满足的 JSON schema，八类场景各自一套 |
| 剧组（crew） | 后台自动执行的编排队列，遇确认节点转 `paused` |
| 甲方 | 用户在产品中的角色定位，只在确认节点介入 |
| 七段式提示词 | `prompt_build.rs` 的提示词组装结构，纯函数实现 |
| 骨架（skeleton） | 本文档对「项目 → 集 → 镜头」三层数据结构的通称 |

### 15.2 现行文档索引（应作为后续依据）

| 文档 | 行数 | 状态 | 用途 |
|------|------|------|------|
| `docs/f2studio_pc_prd.md` | 135 | 现行 PRD v2.0 | 产品定位、目标用户、5 步流程 |
| `docs/PRODUCTION_FLOW.md` | 98 | 现行流程铁律 | 9 阶段、三条铁律、判据速查表 |
| `docs/DATA_MODEL.md` | 167 | 现行数据模型 | 表结构与字段约定 |
| `docs/superpowers/specs/2026-12-24-feature-audit-and-verdict.md` | 282 | 最新 | 6 页/41 入口/5 链路逐条留合砍补 |
| `docs/superpowers/F2Studio-handoff-20261224.md` | 77 | 最新 | P0/P1 闭环、安全面、工程卫生、质量门禁 |
| `docs/superpowers/specs/2026-12-21-feature-map.md` | 432 | 设计依据 | 导航三层与重复入口盘点 |
| `docs/STORYBOARD_REDESIGN.md` | 517 | 设计长文 | 分镜页重设计 |
| `docs/PENDING_DELETIONS.md` | 52 | 治理台账 | 待删除清单（先隔离后删） |
| `docs/OUTBOUND_REQUESTS.md` | 28 | 治理台账 | 外网调用授权与敏感信息红线 |
| `docs/agents_md.md` | 76 | 规则 | Agent 作业规则 |

### 15.3 本文档与既有文档的关系

| 关系 | 说明 |
|------|------|
| 向上承接 | `docs/f2studio_pc_prd.md`（产品口径）与 `docs/PRODUCTION_FLOW.md`（工序口径） |
| 横向整合 | 将 PRD、流程铁律、数据模型、代码事实整合为单一可读文档，解决「口径分散在多份 md」的问题 |
| 向下指导 | 作为研发交接、需求评审、迭代排期的基线；代码变动后需同步更新本文档 |
| 差异说明 | 本文档对 PRD 声明一律标注 📄，不与代码事实混写；凡与代码冲突处以代码为准 |

### 15.4 事实边界声明

本文档中所有标 ✅ 的内容均来自对 `F:\MarvisAI\F2Studio` 的只读核查（源码、配置、`docs/`、真实 SQLite 库），核查日期 2026-12-24。凡标 📄 的内容为项目内既有文档的声明，未经独立验证。凡标 ⚠️ 的内容为事实缺口，不得作为决策依据。代码随迭代演进，本文档结论以核查日期为准。

*（内容由AI生成，仅供参考）*
*（内容由AI生成，仅供参考）*
