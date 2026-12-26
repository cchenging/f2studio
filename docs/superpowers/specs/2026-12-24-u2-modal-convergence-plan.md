---
AIGC:
    Label: "1"
    ContentProducer: 001191440300708461136T1XGW3
    ProduceID: c04373de377939f328909d8ee796ca5e_65be5e11ff7411f1b7a2525400f8a581
    ReservedCode1: arqjjr9dMULB9OJXzBEyfrcUsj3J3s6l7xl3KdVFeijKHMWkrTGLvdym5vvdLeyzlhYz73psfi0BxPLsD/cSWAYmJR0f9YRPvzA1N78hVWxokGfzSD6bv10E7cn/ze0nnsE4OvPQ7eDlPy/g/XnTy36ocS5u8g8z31Eg86xu9sDuImY6IYFIHr35OY0=
    ContentPropagator: 001191440300708461136T1XGW3
    PropagateID: c04373de377939f328909d8ee796ca5e_65be5e11ff7411f1b7a2525400f8a581
    ReservedCode2: arqjjr9dMULB9OJXzBEyfrcUsj3J3s6l7xl3KdVFeijKHMWkrTGLvdym5vvdLeyzlhYz73psfi0BxPLsD/cSWAYmJR0f9YRPvzA1N78hVWxokGfzSD6bv10E7cn/ze0nnsE4OvPQ7eDlPy/g/XnTy36ocS5u8g8z31Eg86xu9sDuImY6IYFIHr35OY0=
---

# F2Studio U2 施工单：分镜页弹窗 10 → 3

> 用途：把「分镜页弹窗收敛」拆成可独立执行、可独立回滚的步骤。
> 现状基准：2026-12-24，分支 `fix/wip-p0-hardening`，健康检查见 §6。
> 为什么单独成文：这项改造要穿 6 条 props 链、动两个挂载壳，边想边改容易出「能编译但交互坏」的半截状态。

## 1. 现状：10 个弹窗与它们的挂载点

全部集中在两个挂载壳里，**这是本次改造唯一要动的结构位置**：

| 弹窗 | 挂载文件 | 职责 | 处置 |
| --- | --- | --- | --- |
| `ShotEditModal` | `SbEditModals.tsx` | 单镜详情：描述/技术字段/提示词/转场字幕 | **留**（合并其他内容进来） |
| `VideoPreviewModal` | `SbCastModals.tsx` | 视频播放 + 参考事实 | **留** |
| `TaskPanelModal` | `SbCastModals.tsx` + `ShootView.tsx` | 任务队列 | **留**（跨页共用，本页入口已改为跳任务页） |
| `PromptAuditModal` | `SbEditModals.tsx` | 提示词体检（只读） | **并入** ShotEditModal 的一个 tab |
| `PromptBuildPreviewModal` | `SbEditModals.tsx` | 提示词组装预览（七段） | **删**（开发者视图，见审计 §2 E19） |
| `AssetCandidatesModal` | `SbEditModals.tsx` | 本集候选产物、设为采用 | **并入** 角色与参考抽屉 |
| `CastDrawerModal` | `SbCastModals.tsx` | 角色定妆抽屉 | **并入** 角色与参考抽屉 |
| `RebindByCharacterNameModal` | `SbCastModals.tsx` | 按角色名回填 | **并入** AI 自动分镜的确认步骤 |
| `EpisodeProductionPlanModal` | `SbCastModals.tsx` | 本集检查清单 | **留**（低频、独立语义） |
| `ScriptSplitPreviewModal` | `SbEditModals.tsx` | 拆镜预览（重建前对比） | **留**（破坏性操作必须独立确认） |

目标：**3 个**（ShotEditModal / VideoPreviewModal / TaskPanelModal）+ 2 个低频独立确认（生产计划、拆镜预览）= 严格意义上 5 个，其中高频只剩 3 个。

> Ruling 记一笔：审计文档写「10 → 3」，实际做不到 3——生产计划与拆镜预览是破坏性/低频操作，合并会降低安全性。**5 个是这项改动的真实终点**，其中 3 个高频。

## 2. 施工顺序（每步独立提交、独立门禁）

### 步骤 1（低风险）：删 `PromptBuildPreviewModal`

- 文件：`SbEditModals.tsx` 去掉挂载；`SbMoreActions.tsx` 去掉触发入口；删除组件文件
- 理由：七段结构的组装预览是开发者视图（审计 §2 E19 判定「砍」）
- 验收：`tsc` 0；分镜页「更多工具 → 本集重组提示词」仍可执行（执行不需要预览弹窗，只少了「先看后跑」）
- 回滚：`git revert` 单个提交即可

### 步骤 2（中风险）：`PromptAuditModal` 并入 `ShotEditModal`

- 新增：`ShotEditModal` 内容区顶部加 tab：`镜头设定` / `提示词体检`
- 需传入的新 props（从 `SbEditModals` 现有 props 里取，不需要新状态）：
  `audits` / `auditBad` / `auditNote` / `fixBusy` / `fixNote` / `charWarn` / `fillMissingAnchors` / `regenShotPrompt`
- 改动点：`ShotEditModal.tsx`（加 tab + 渲染体检列表）、`SbEditModals.tsx`（去掉 PromptAuditModal 挂载，把 props 转给 ShotEditModal）、`SbMoreActions.tsx`（体检按钮改为打开镜头详情并切到体检 tab）
- 验收：打开任一镜头 → 切「提示词体检」→ 能看到不合格项、能「补齐缺的提示词」；`tsc` 0
- 风险：体检列表在详情弹窗里可能过高 → 加 `max-h` 与内部滚动

### 步骤 3（中风险）：`RebindByCharacterNameModal` 并入自动分镜确认

- `buildPreview()`（`shotAssetsSplit.ts`）在拆镜成功后、写库前，若存在「老镜头且 character_ids 为空」，直接在原有确认里追加一段「另发现 N 镜缺角色绑定，是否一并回填」
- 改动点：`shotAssetsSplit.ts`（确认文案 + 条件回填）、删除 `RebindByCharacterNameModal` 挂载与文件
- 验收：拆镜一次走完「拆 → 绑定 → 写库」，不再需要第二个弹窗；缺绑定的老镜头在确认框里被点名
- 风险：`applyPreview` 已经会写 `character_ids`，回填逻辑要复用 `bindShotCharacterIds`，不要新写一套匹配

### 步骤 4（高风险）：`CastDrawerModal` + `AssetCandidatesModal` → 一个「角色与参考」抽屉

- 合并后抽屉结构：`角色信息 | 定妆照片墙 | 本集候选产物 | 参考集预览`
- 两个组件的数据源不同（前者按角色 id 拉 photos，后者按镜头拉 shot_assets），合并后需要一个「当前聚焦角色 + 当前镜头」双上下文
- 改动点：新建 `CastAssetDrawer.tsx`，`SbCastModals.tsx` 与 `SbEditModals.tsx` 各去掉一个挂载，`useAssetCandidates` 与 `useCastDrawer` 的状态合并
- 验收：从分镜卡「角色」和「参考」两个入口打开同一个抽屉，落在对应 tab；`tsc` 0 + 手工点一遍四个 tab
- 风险：**这是唯一可能引入交互回归的一步**，建议单独一整轮，改完立刻手工验证再提交

## 3. 依赖关系

```
步骤 1（删预览）        —— 独立，可先做
步骤 2（体检并详情）    —— 依赖步骤 1（体检 tab 里不再需要「看组装预览」入口）
步骤 3（回填并确认）    —— 独立于 1/2
步骤 4（抽屉合并）      —— 独立，但风险最高，建议最后做
```

## 4. 每步的固定动作

1. 改完跑三件套：`npx tsc --noEmit`、`node --test scripts/tests/*.test.mjs`、`npx vite build`
2. 动 Rust 的话再加 `cargo build --bins` 与 `cargo test --bin f2studio`
3. 单步单提交，提交信息写清「合并了哪两个弹窗」
4. 在 `.superpowers/sdd/f2studio-closure/progress.md` 记一行 `Task <N>: complete (...)`

## 5. 验收口径（U2 完成时）

- 分镜页高频弹窗 ≤ 3 个（详情 / 预览 / 任务），低频独立确认 2 个（生产计划 / 拆镜预览）
- 「更多工具」里的按钮数从 8 个降到 5 个以内
- 任一动作只有一个入口，不存在「同一件事两扇门」

## 6. 现状健康检查（改造前基线）

| 项 | 值 |
| --- | --- |
| 分支 | `fix/wip-p0-hardening` |
| `tsc --noEmit` | 0 错误 |
| `node --test scripts/tests/*.test.mjs` | 118 passed / 0 failed |
| `cargo test --bin f2studio` | 190 passed / 20 ignored |
| `vite build` | RC=0 |
| 工作区 | 干净 |

任一步骤完成后若上述基线下降，先回滚该步再排查。
*（内容由AI生成，仅供参考）*
