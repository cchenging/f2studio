# F2Studio 分镜页 / 资产页 信息架构重构方案

> 状态：**设计稿（只出方案，不改代码、不动真实库）**
> 适用范围：`src/views/StoryboardView.tsx`、`src/views/AssetsView.tsx`、`src/lib/*`、`src-tauri/src/{db,assets,media,refimage,llm}.rs`、`docs/DATA_MODEL.md`、`src-tauri/resources/skills/{06-shot,07-image,10-asset}.md`
> 目标：**分镜页成为「剧本 → 分镜脚本 → 全部生图操作」的单一生产线；资产页退化为「展示已生成图 + 分类浏览」的素材库。**

---

## 0. 一句话结论

现在的问题不是 UI 不好看，而是**职责放错了层**：

- 分镜页只把镜头当「一张图 + 一段提示词」，缺少让它成为**分镜脚本**的结构化字段（机位、动作、情绪、光位、造型状态全都没有落库，全靠一段自然语言 `description`），提示词靠模型一次性直出，**不可编辑组装、不可解释、不可局部优化**。
- 出图这件事的**前置条件**（角色定妆照、参考集、锚点）住在资产页，**执行结果**（草案/正式、候选、回流）住在分镜页。用户被要求在两个页面之间来回跳，且跳过去之后看不见"为什么参考集是空的"。

重构方案一句话：**把镜头行变成可组装的数据结构，把定妆与出图收进镜头行内，把资产页变成只读素材墙。**

---

## 1. 现状诊断

### 1.1 分镜页现状（`StoryboardView.tsx`，1851 行）

| 维度 | 现状 |
|---|---|
| 承担的职责 | 拆镜（`splitScriptToShots` 本地规则 / `generate(scene="shot")` 模型）、重建（`shotRebuild`）、门禁横幅（P6-1）、单镜返工（`shot_fix`）、出图、配音、候选采用、草案徽章、变更台账（`wc_*`）、历史角色回填 |
| 镜头编辑 | 弹窗 `editing` 表单：序号 / 景别 / 运镜 / 时长 / 画面描述 / 台词 / 出图提示词 / 生视频提示词（**8 个字段，全部平铺在 description 一句话里**） |
| 提示词来源 | 模型直出 `image_prompt` / `video_prompt`；人工可改；体检只报 issue（`auditMap`），**没有"按要素重新组装"的路径** |
| 视觉 | `card` 视图 + 表格视图两种，缩略图 108×192 |
| 门禁 | 读 `episodeAssetReadiness`，未就绪角色只给名字列表 + 「去填 / 去定妆」按钮**跳资产页** |

**结构性缺口**：`shot` 表有 25 列，但没有一列能表达"这一镜的机位是过肩、动作是从蹲起到扑出、情绪是从警觉到崩溃、光是侧逆光"。这些信息要么写进 `description` 的散文里（模型和人都难二次利用），要么根本没写。

### 1.2 资产页现状（`AssetsView.tsx`，1768 行）

| 维度 | 现状 |
|---|---|
| 三栏 | 左：角色/道具/场景/音频分类；中：资产卡片 + 视角卡 + 照片墙；右：属性草稿 + 就绪关口 + 音色 |
| 生产操作（**越权**） | 一次出齐（`assetSheetGenerate`）、逐视角出图（`assetImageGenerate`）、重出选中、设为定妆（`assetPhotoAdopt`）、批量补锚点、AI 生成锚点与视角提示词（`generate(scene="asset")`）、一键补锚点 |
| 展示职责（**正解**） | 照片墙（含 `source=from_shot` 的「来自分镜」回流图）、就绪概况条、大图查看、属性文字编辑 |
| 已有认知 | 界面已写明"资产库随生产越做越厚"，即**回流方向已被承认是分镜 → 资产**，但生产入口仍留在资产侧 |

### 1.3 三处职责错位

| # | 错位 | 后果 |
|---|---|---|
| 1 | **定妆照属于"生产前置"，却只能在资产页做** | 做某一镜时发现角色没定妆，必须离开分镜页 → 找角色 → 出三视图 → 选图 → 回分镜页 → 重出。中断点最多 5 次跳转 |
| 2 | **参考集的失败原因只有日志可见** | `build_reference_set` 的 `fallback` / `dropped` 只在出图返回 `reference_fallback` 里出现一次，用户点完就忘，下一镜继续踩同一个坑 |
| 3 | **资产页承担了"按镜头需要"的操作** | 资产页的"一次出齐三视图"是按**资产**维度组织的，但用户真实决策场景是"这一镜要拍林渡，他得先有脸"——决策粒度是**镜头**，不是资产 |

### 1.4 顺带发现的现存缺陷（重构时应一并修，均可独立验证）

| # | 缺陷 | 证据 | 影响 |
|---|---|---|---|
| D1 | **草案图会被自动立为定妆照** | `media.rs::shot_asset_adopt`（约 4200 行）同事务调 `assets::backflow_from_shot`，后者写死 `adopt_if_none: true`，且没有把 `draft` 传进去 | 一镜"参考待绑定"的草案图，只要该角色还没有定妆照，就会被当成定妆照 → 之后所有镜头都拿它当参考，脸越走越偏 |
| D2 | **重建丢草案标记** | `shotRebuild.ts::planShotRebuild` 的 `carry` 只搬 `image_path / video_path / audio_path / audio_duration / duration_sec`，不含 `image_draft` / `adopted_from_task_id`；`status` 强制写 `"draft"` | 重建后原本的草案图变成"正式图"，`compose_skips_draft` 判不出来 → **草案图混进成片** |
| D3 | **重建覆盖人工改写过的提示词** | `inserts` 直接写 `prompt: r.prompt`（模型输出） | 用户手改的提示词在重拆时静默丢失，无法追回 |
| D4 | **`shot.scene_id` 从未写入** | 拆镜归一化（`llmShotsToRows`）不写 `scene_id`；`refimage` 匹配场景靠"场景名出现在描述里 / atmosphere 片段命中"猜 | 场景参考图经常取不到（`dropped`），且无法人工纠正 |

> D1 与 D2 是**正确性问题**，优先级高于本次 IA 重构，建议在 P7-1 / P7-4 阶段顺手修掉并单独验证。

---

## 2. 目标信息架构

### 2.1 职责切分

```
剧本 (episode.script)
   │
   ├─【分镜页 = 生产线】────────────────────────────────────────────┐
   │   ① 拆镜 → 镜头字段化（景别/机位/运镜/动作/情绪/光位/造型/台词/时长）
   │   ② 提示词按镜头要素组装（可重装、可手改、可体检、可 AI 局部优化）
   │   ③ 本镜角色定妆（行内：看就绪灯 → 出三视图/选已有图 → 设为定妆）
   │   ④ 参考集预览（明确这一镜会拿哪几张图去出图，取不到就说原因）
   │   ⑤ 出图 → 候选条 → 采用（采用即回流角色照片表）
   │   ⑥ 配音 / 生视频
   │   ⑦ 门禁与草案态内联显示（缺什么，就地补什么）
   └───────────────────────────────────────────────────────────────┘
   │
   └─【资产页 = 素材库】──────────────────────────────────────────┐
       ① 分类浏览：角色 / 道具 / 场景 / 音频
       ② 展示已生成图（含「来自分镜」回流图），大图查看
       ③ 属性文字编辑（名称 / 定位 / 外观 / 功能 / 氛围 / 音色）
       ④ 就绪概览（**只读**，未就绪项给"去分镜页镜 N 处理"的跳转）
       ⑤ 不发起任何生成请求
   └───────────────────────────────────────────────────────────────┘
```

### 2.2 边界裁决表（每个动作只允许有一个家）

| 动作 | 归谁 | 理由 |
|---|---|---|
| 拆镜 / 重建 / 回填 `character_ids` | 分镜页 | 与剧集正文、镜头序列强耦合 |
| 镜头字段编辑（景别/机位/动作/情绪/光位/时长/台词） | 分镜页 | 属于分镜脚本本身 |
| 提示词组装 / 重装 / 体检 / 单镜返工 | 分镜页 | 依赖镜头字段 + 角色锚点，只在分镜上下文里成立 |
| 角色定妆照（出三视图 / 从候选里选 / 上传参考图） | **分镜页（行内）** | 决策场景是"这一镜要拍他"；资产页只展示结果 |
| 出图 / 重出 / 候选采用 | 分镜页 | 产物属于镜头 |
| 配音 / 生视频 | 分镜页 | 现状即如此，不变 |
| 角色/道具/场景的**文字设定**（`appearance` / `sheet_prompt` / `func_desc` / `atmosphere` / 音色） | 资产页（编辑）+ 分镜页（只读、可就地补锚点） | 设定是跨镜共用的资产属性；但"补锚点"是门禁前置，允许在分镜页就地补 |
| 已生成图的浏览 / 分类 / 大图 | 资产页 | 素材库职责 |
| 就绪统计 | 两边都显示，资产页**只读**、分镜页**可操作** | 同口径两视图，避免两套标准 |

> 关键约束：**分镜页可以写资产属性（补锚点、设定妆），资产页不可以发起生成。** 单向依赖，避免两页互相调用形成回路。

### 2.3 分镜页四层结构（取代现在的"卡片 + 弹窗"）

| 层 | 名称 | 内容 | 承担 |
|---|---|---|---|
| L1 | **镜头序列栏**（左，240px） | 紧凑行：镜号 / 缩略图 56×100 / 景别 / 时长 / 四色状态灯（内容·定妆·图·音） | 导航 + 一眼看谁没就绪 |
| L2 | **镜头工作区**（中，自适应） | 镜头卡（可折叠）+ **行内字段表单** + 提示词区 + 图像区（缩略图 + 候选条） | 编辑与执行 |
| L3 | **镜头上下文面板**（右，320px，可收起） | 本镜角色定妆抽屉 + 参考集预览 + 就绪清单 + 体检明细 | 解释「为什么」 |
| L4 | **画布视图**（可选切换，P7-6） | 故事板墙面：网格排布镜头静帧，看节奏与连贯性 | 审片 |

---

## 3. 镜头字段化（数据层）

### 3.1 现有字段盘点（`db.rs` shot 表，25 列）

| 已有 | 说明 | 重构后定位 |
|---|---|---|
| `shot_size` | 景别，7 种白名单（大远景→大特写） | 保留，作为组装第 5 段要素 |
| `camera` | **注意：这一列是「运镜」**（固定/推/拉/摇/移/跟/升降），不是机位 | 保留，仅用于生视频提示词；**不用于静帧** |
| `duration_sec` | 时长，1.5–8 秒 | 保留 |
| `description` | 画面描述（散文） | 保留为主叙述，但**新增字段承担结构化要素** |
| `dialogue` | 台词，同时是字幕与配音来源 | 保留，不引入双轨 |
| `prompt` / `video_prompt` | 出图 / 生视频提示词 | 保留为**组装产物**，新增来源标记 |
| `scene_id` | 场景 id（**当前从未写入**） | 激活，P7-6 精确绑定 `location` |
| `character_ids` | 出场角色 id JSON 数组 | 保留，作为定妆与参考集的唯一依据 |
| `image_draft` / `adopted_from_task_id` | 草案标记 / 采用来源 | 保留，语义不变 |

### 3.2 新增字段（一律走 `db.rs::ensure_columns` 幂等补列，不手写 ALTER）

| 字段 | 类型 | 语义 | 取值与约束 | 用途 |
|---|---|---|---|---|
| `camera_position` | TEXT | **机位/视角**（与 `camera` 运镜区分） | 枚举白名单：`平视正面 / 平视侧面 / 过肩 / 主观视角 / 背面 / 俯拍 / 仰拍 / 低角度 / 高角度` | 静帧构图第 5 段；解决"机位无处可写" |
| `action` | TEXT | 本镜**连续动作**，写法「起手姿态 → 终态」 | 一句话，≤40 字，不含跨镜指代 | 06-shot 要求"起点=起手姿态、终点=终态"；静帧取起始帧，视频取全程 |
| `emotion` | TEXT | 情绪走向 | 写法「起始 → 结束」，≤20 字 | 静帧表情 + 视频表演幅度 |
| `lighting` | TEXT | 光位与光线质感 | ≤30 字，如「侧逆光，暖色窗光自右后方打入」 | 静帧第 6 段；空则体检软告警 |
| `scene_note` | TEXT | 本镜特有陈设（`location` 里没有的临时物件） | ≤40 字，可空 | 场景段补充，不污染资产设定 |
| `cast_state` | TEXT | 造型/状态，JSON 数组 `[{"id":"ch_x","state":"工装湿透，左袖撕裂"}]` | 与 `character_ids` 同源；空=用角色默认造型 | 组装第 2 段"造型状态" |
| `prompt_auto` | INTEGER | `prompt` 是否由组装器产出 | 1=组装器最后一次写入；0=人工改写或模型直出 | **重建保护**（D3 修复依据）+ 界面区分"自动/手改" |
| `video_prompt_auto` | INTEGER | 同上，对 `video_prompt` | 同上 | 同上 |
| `prompt_meta` | TEXT | 组装快照 JSON：`{built_at, target, parts:{主体,造型,动作情绪,场景,构图,光位,画风}, lens:{...}, trimmed:[...], checks:{ok,issues}}` | 由 `shot_prompt_build` 写入 | 支撑"哪一段变了要重装"、差异对比、体检留痕 |

**不新增的字段（明确取舍）**

| 候选 | 决定 | 理由 |
|---|---|---|
| `speaker_ids`（台词归属角色） | **暂不加** | 台词归属目前靠 `dialogue` 文本里的「角色：」前缀解析，字幕与配音共用一套；加 id 会形成双轨。等 P9 做多角色对白配音时再一并设计 |
| `setting`（场景陈设自由文本） | **不加**，用 `scene_id` + `scene_note` | 陈设是场景级资产属性，重复落库会造成资产页与分镜页不一致 |
| `mood` / `style` | **不加** | 风格是项目级 `project.style_prompt`，不逐镜落库 |

### 3.3 字段 → 技能包口径对齐（避免"字段有了但规则对不上"）

| 技能包要求（现状） | 对应字段 | 缺口 |
|---|---|---|
| 06-shot：逐句落镜、单镜 ≤8 秒 | `duration_sec` | 已满足 |
| 06-shot：出场设定写全、锚点原句逐字进提示词 | `character_ids` + 组装器 | 靠组装器强制，不再靠模型自觉 |
| 06-shot：起点=起手姿态、终点=终态 | `action`（**新增**） | 原来这要求只能写进 `description` 散文 |
| 06-shot：景别节奏 | `shot_size` | 已满足 |
| 06-shot：打戏拆回合 | `action` + 拆镜数量约束 | 新增校验：`action` 含 2 个以上转折词（又/接着/随后）→ 提示拆镜 |
| 07-image：七段结构 | `camera_position / lighting / scene_id / cast_state / shot_size / project.style_prompt` | **原来缺 4 段的数据来源**，只能靠模型一次编完 |
| 10-asset：设定板单张单视角、锚点 40–70 字 | `character.sheet_prompt` / `views_json` | 不变，仍在资产页编辑 |

### 3.4 `scene_id` 激活（P7-6）

- 拆镜时：模型输出 `scene`（场景名），归一化层用「场景名 → `location.name` 精确匹配 → `atmosphere` 关键词匹配」解析出 `location.id` 写进 `scene_id`；解析不出则留空并进「待绑定场景」清单。
- 出图时：`refimage::build_reference_set` **优先按 `scene_id` 取场景参考图**，只有 `scene_id` 为空时才回退到现在的"文案猜测"口径。
- 收益：场景参考图 `dropped` 大幅减少，且失败原因从"猜不到"变成"这一镜没绑场景"。

### 3.5 拆镜产出的新契约

三条拆镜路径必须产出**同一形状**，否则页面会出现"模型拆的镜头有机位、本地兜底拆的没有"的诡异状态：

| 路径 | 文件 | 改动 |
|---|---|---|
| 模型拆镜 | `src-tauri/src/llm.rs`（`shot` scene 的 JSON Schema + 提示词模板）、`src/lib/shots.ts::llmShotsToRows` | Schema 增加 `camera_position / action / emotion / lighting / scene_note / cast_state`；归一化层加白名单与默认值；`index_no` 连续编号、`duration_sec` clamp 1.5–8 的既有逻辑不变 |
| 单镜返工 | `llm.rs`（`shot_fix`）、`StoryboardView` 的返工调用 | 仍只改 `prompt / video_prompt`（现状约束保留）；但若 `prompt_auto=1`，返工结果要同步回写 `prompt_meta`，避免快照与实际不一致 |
| 本地兜底拆镜 | `src/lib/shots.ts::splitScriptToShots` | 补默认值：`camera_position="平视正面"`、`action=description` 截断、`emotion=""`、`lighting=""`；**不编造**，宁可留空由体检提示 |

---

## 4. 提示词组装器（本次重构的核心增量）

### 4.1 七段结构 ⇄ 字段映射

**出图提示词 `prompt`（目标 110–190 字，`promptcheck.LEN_LIMIT.shotImage`）**

| 段 | 内容 | 数据来源 | 字数预算 |
|---|---|---|---|
| 1 主体 + 锁定词 | `姓名，锚点原句`（逐字，紧跟姓名） | `character_ids` → `character.name` + `sheet_prompt`（空则 `appearance`）；主角优先 | 40–70 |
| 2 造型状态 | 本镜造型差异 | `cast_state` | 10–20 |
| 3 动作与表情 | 起手姿态 + 情绪起始 | `action` 前半 + `emotion` 前半 | 15–25 |
| 4 场景陈设 | 场景外观 + 氛围 + 本镜补充 | `location.appearance` + `location.atmosphere` + `scene_note` | 20–35 |
| 5 景别构图 | 景别 + 机位 | `shot_size` + `camera_position`（**不含运镜**） | 8–15 |
| 6 光位 | 光线方向与质感 | `lighting` | 8–15 |
| 7 画风画质 | 项目风格 | `project.style_prompt` | 15–30 |

**生视频提示词 `video_prompt`（目标 60–120 字，`LEN_LIMIT.shotVideo`）**

`主体姓名 + 造型短语（锚点截断版）+ action 全程 + emotion 走向 + 机位运动（camera）+ 时长节奏 + 排除项（不要分屏、不要字幕）`

> 视频提示词**不做**锚点逐字校验（`checkShotVideo` 现状即如此），因为视频模型对长锚点不敏感；但必须带姓名与关键外形短语，保证可脱离上下文使用。

### 4.2 组装算法（`shot_prompt_build` 内部）

```
输入: shot_id, target(image|video), mode(dry_run|write), overrides?(字段临时覆盖，用于"改完先预览")

1. 取 shot / 本集 episode / 项目 style_prompt
2. 取角色: character_ids → character 行
   - 每个角色必须有锚点; 缺锚点的角色记入 parts.missing_anchor[] 并继续(不阻断)
3. 逐段渲染，每段产出 {key, text, len, sources[]}
4. 装配:
   - 角色段: 每个角色 "姓名，锚点"; 多人以 "；" 连接; 主角排序(role=主角优先, 其次出场顺序)
   - 空段跳过(不写"未提供场景"这类空话)
5. 字数控制:
   - 超上限 → 按裁剪优先级 场景陈设 > 光位 > 造型状态 逐段截断至上限的 95%，记入 trimmed[]
   - 低于下限 → 不自动灌水，返回 checks 提示"偏短 N 字"，交用户补字段
6. 体检: promptcheck.checkShotImage(prompt, anchors) / checkShotVideo(prompt)
   - 追加软告警: 多角色>2(参考集只拼 2 人) / 缺光位 / 缺机位 / action 含多个转折
7. mode=write 时落库: prompt, prompt_auto=1, prompt_meta=快照
返回: {prompt, parts, len, checks, trimmed, anchors, style_applied}
```

### 4.3 与后端既有补全逻辑的关系（**必须遵守，否则会重复叠加**）

`media.rs::image_generate_core` 已经做了两件事：拼接角色锚点（**已含则跳过**）、补 `project.style_prompt`（**`contains` 判断**）。

因此组装器有两条硬规则：

1. **组装器写进提示词的锚点与风格，必须在文本里原样出现**（不要改写、不要加括号说明），后端才能识别为"已含"而跳过；
2. **组装器不得再加后端的包装前缀**（如"请生成一张图片："），保持纯描述，避免双重前缀。

验证方式（P7-2 必做）：同一镜分别走"组装器 → 出图"与"手写提示词 → 出图"，抓 `applog` 里的最终 `final_prompt`，确认锚点只出现一次、风格只出现一次。

### 4.4 体检与优化

| 能力 | 实现 | 是否新增后端 |
|---|---|---|
| 体检 | 直接复用 `src/lib/promptcheck.ts`（`checkShotImage` / `checkShotVideo` / `prependAnchors`） | 否 |
| 一键重装 | `shot_prompt_build(mode="write")` | 是 |
| 全量重装（本集） | `shot_prompt_build_episode(episode_id, target, mode, only="missing\|all\|stale")` | 是 |
| AI 局部优化 | 现有 `generate(scene="shot_fix")`，入参带当前字段 + 当前 prompt，只回 `prompt`/`video_prompt` | 否 |
| 锚点补齐 | 现有 `prependAnchors`（前端），或组装器直接内建 | 否 |

**"stale" 判定**：`prompt_meta.lens` 存的字段哈希与当前镜头字段不一致 → 提示"字段已改，提示词未重装"，给一键重装入口。这是让"提示词可优化"闭环的关键：**改字段必须能感知到提示词过期**。

### 4.5 自动 / 手动来源标记

| 状态 | `prompt_auto` | 界面表现 | 重建时（D3 修复后） |
|---|---|---|---|
| 组装器产出 | 1 | 灰标「自动组装 · 可重装」 | 跟随字段重装 |
| 模型直出 / 人工改写 | 0 | 蓝标「手改 · 不会被重建覆盖」 | **保留原文**，仅在用户勾选「同时重装提示词」时覆盖 |

---

## 5. 生产链路收敛进分镜页

### 5.1 行内定妆（CastingStrip）

位置：L3 右栏顶部 + L2 镜头卡的"角色条"。展开后：

```
[角色条] 林渡 ●就绪   陈默 ◐缺定妆   阿May ○缺锚点
         ↓ 点击任一角色
[定妆抽屉]
  ├ 锚点：<sheet_prompt 全文，可就地编辑>    [AI 生成锚点] [保存]
  ├ 参考集：这张脸现在用的是 → <已定妆图缩略图>（来源：定妆照 / 回退第一张 / 无）
  ├ 照片墙：<该角色 asset_photos 全部候选，含「来自分镜·镜N」>
  │        每张 hover → [设为定妆] [用作本次参考]
  └ 操作：[出三视图]（asset_sheet_generate） [上传参考图] [设为定妆]
```

| 元素 | 依赖命令 | 状态 |
|---|---|---|
| 本镜角色就绪灯 | 新增 `shot_cast_panel(shot_id)`（一次聚合，避免 N 角色 × N 请求） | 新增 |
| 锚点编辑 / AI 生成 | `generate(scene="asset")` + `db_upsert("character")` | 现有 |
| 出三视图 | `asset_sheet_generate(table, id, views?, size?)` | 现有 |
| 设为定妆 | `asset_photo_adopt("character", character_id, {photoId|path, projectId})` | 现有 |
| 照片墙 | `asset_photos("character", character_id)` | 现有 |

**设计原则：不新增任何"写入型"命令**——定妆写入全部复用 `asset_photo_adopt`，只是把入口从资产页搬到分镜页。这是本次重构最重要的成本控制：**新命令只做"聚合读"和"计算"，不做新的写语义。**

### 5.2 参考集预览（`shot_reference_preview`）

现状：`build_reference_set` 只在出图内部被调用，`fallback` / `dropped` 只随 `ImageResult` 回来一次。

新增只读命令：

```rust
#[tauri::command]
pub fn shot_reference_preview(state: State<Db>, shot_id: String) -> Result<Value, String>
// → { ok, mode:"preview"(不生成拼图文件),
//     characters:[{id,name,role,ready,used:"adopted"|"first"|"legacy"|"none", path, note}],
//     location:{id,name,matched:"scene_id"|"name"|"atmosphere"|"none", path, note},
//     dropped:[{kind:"character", name, reason:"超过 2 人拼图上限"}],
//     can_go:bool, block_reason:"参考集为空（无定妆照）"|null }
```

界面在 L3 中段常驻一行：

> 参考集：林渡（定妆照）· 场景「麻辣烫店」（`scene_id` 命中） — 可出正式图
> 参考集：林渡（**回退第一张照片**）— 出的图将标「草案 · 参考待绑定」

这一步把"为什么是草案"从**事后解释**变成**事前预告**，用户可以在点出图之前就把定妆补上。

### 5.3 出图与候选（全部沿用现有）

| 动作 | 命令 | 说明 |
|---|---|---|
| 单镜出图（采用） | `image_generate(shot_id, provider_id?, prompt?, size?, adopt=true)` | 现状：adopt=true 覆盖当前画面 |
| 本集批量出图 | 前端循环 + 有限并发 | 现状即如此，保留 |
| 候选列表 | `shot_assets_list(shot_id)` | 按镜懒加载（现状是整集一次性取，改为展开才取） |
| 采用候选 | `shot_asset_adopt(asset_id)` | 同事务回流（见 5.6） |

界面：镜头卡缩略图下方一条横向候选条（最多 6 张 + 「查看全部」），每张角标：草案 / 采用中 / 来自任务 `task_id` 前 6 位。

### 5.4 草案 / 正式门禁内联

| 现状 | 重构后 |
|---|---|
| 门禁横幅列出未就绪角色名 + 跳资产页 | 横幅可展开为**角色就绪清单**，每行附「补锚点 / 定妆」按钮，**就地打开 5.1 抽屉**，不跳页 |
| 未绑定 `character_ids` 只给"按角色名回填" | 保留回填，并在每条镜头卡的角色条上显示「未绑定」+ 就地选角色（`db_upsert("shot", {character_ids})`） |
| 草案徽章只有文字解释 | 徽章 hover 直接给出**成因**（来自 `shot_reference_preview.block_reason`）+ 「补定妆后重出」按钮 |
| 「去填 / 去定妆」跳资产页 | 全部改为就地操作；资产页对应位置改成「去分镜页第 N 镜处理」的反向链接 |

### 5.5 本集批量向导（`episode_production_plan`）

替代资产页的"一次出齐"。三段式，每段前置条件由后端算好：

```rust
pub fn episode_production_plan(state: State<Db>, episode_id: String) -> Result<Value, String>
// → { steps:[
//     {kind:"rebind",  label:"补齐镜头角色关联", count:3,  blocked:false, items:[镜号...]},
//     {kind:"anchor",  label:"补齐角色外观锚点", count:2,  blocked:false, items:[角色名...]},
//     {kind:"casting", label:"生成并采用定妆照", count:2,  blocked:false, items:[角色名...]},
//     {kind:"image",   label:"按镜出图",         count:11, blocked:true,  reason:"有 2 个角色未定妆，出的图将标草案"}
//   ], blocked:bool, can_compose:bool }
```

执行仍由前端按 steps 顺序调用现有命令，**不新增"一键跑完全部"的后端事务**——保持每一步可见可中断，避免长事务卡死与失败不可回滚。

### 5.6 回流机制修正（D1）

```rust
// assets.rs
pub fn backflow_from_shot(conn, shot_id, path, draft: bool) -> Result<Value, String>
// adopt_if_none: !draft   ← 草案图不再自动立为定妆照
```

```rust
// media.rs::shot_asset_adopt 调用处（约 4200 行）
crate::assets::backflow_from_shot(&conn, &shot_id, &path, !draft.is_empty())?
```

界面配合：草案图在照片墙上显示「草案图 · 未参与定妆」，可手动「设为定妆」（那是用户的明确决定，允许）。

---

## 6. 新分镜页布局与交互

### 6.1 页面骨架

```
┌─ 顶栏：项目 / 剧集 / 正文指纹 / [卡片|表格|画布] / [本集生产向导] ─────────────┐
├──────────┬──────────────────────────────────────────┬──────────────────────────┤
│ L1 序列栏 │ L2 镜头工作区                              │ L3 上下文面板（可收起）    │
│ 240px    │                                           │ 320px                    │
│          │ ┌ 镜头 #7 ─────────────────────────────┐ │ ┌ 角色定妆 ────────────┐ │
│ #5 ▣ 中景 │ │ [缩略图 216×384] [候选条 →]           │ │ │ 林渡 ● 就绪  [展开]  │ │
│ 3.0s ●●●○ │ │ 大远景 中景 近景 特写  ← 景别快捷条    │ │ │ 陈默 ◐ 缺定妆 [展开] │ │
│ #6 ▣ 近景 │ │ 机位[平视正面▾] 运镜[固定▾] 时长[3.0]  │ │ └──────────────────────┘ │
│ 2.5s ●●○○ │ │ 动作[从蹲起到扑出        ]             │ │ ┌ 参考集预览 ─────────┐ │
│ #7 ▣ 中景 │ │ 情绪[警觉 → 崩溃        ] 光位[侧逆光 ]│ │ │ 林渡(定妆照)          │ │
│ 3.0s ●○○○ │ │ 场景[麻辣烫店 ▾] 补充陈设[            ]│ │ │ 场景(未绑定)  ⚠      │ │
│ #8 ▣ 特写 │ │ 造型[林渡:工装湿透      ]             │ │ └──────────────────────┘ │
│ 1.5s ○○○○ │ │ ─────────────────────────────────────  │ │ ┌ 提示词体检 ─────────┐ │
│          │ │ 画面描述 [........................ 展开]│ │ │ 142 字 ✓锚点 ✓字数  │ │
│ [重拆]    │ │ 台词    [........................ 展开]│ │ │ ⚠ 缺光位             │ │
│ [回填]    │ │ ─────────────────────────────────────  │ │ └──────────────────────┘ │
│          │ │ 出图提示词 142字 [自动][重装][AI优化]  │ │ ┌ 门禁 ───────────────┐ │
│          │ │ ▸ 分段展开：主体/造型/动作/场景/构图/光│ │ │ 2 角色未就绪         │ │
│          │ │ 生视频提示词 88字 [自动][重装][AI优化] │ │ │ → 就地补 [展开]      │ │
│          │ │ ─────────────────────────────────────  │ │ └──────────────────────┘ │
│          │ │ [出图][配音][生视频][编辑][删镜]        │ │                          │
│          │ └───────────────────────────────────────┘ │                          │
└──────────┴──────────────────────────────────────────┴──────────────────────────┘
```

### 6.2 行内字段化编辑（替代现在的弹窗）

| 改动 | 说明 |
|---|---|
| **默认行内编辑** | 关键字段（景别/机位/运镜/时长/动作/情绪）直接内联控件，改完失焦即 `db_upsert`（带 800ms 防抖），不再强制开弹窗 |
| **长文本仍用展开区** | 画面描述 / 台词 / 提示词用 `Expandable` 就地展开编辑，不弹窗 |
| **弹窗降级为"高级编辑"** | 保留 `editing` 弹窗，但只用于：新增镜头、批量改多镜、查看原始 JSON |
| **字段分组** | 「镜头语言」（景别/机位/运镜/时长）/「表演」（动作/情绪/造型）/「环境」（场景/陈设/光位）/「文本」（描述/台词）/「提示词」五组，替代现在 8 个字段平铺 |
| **景别快捷条** | 7 个景别做成一行 chip，点一下即改（分镜是高频小操作，下拉框太重） |
| **字段变更即标脏** | 关键字段变化 → `prompt_meta.lens` 不匹配 → 提示词区显示「字段已改，提示词未重装」+ 一键重装 |

### 6.3 提示词区（新增区块）

```
出图提示词  142 字  [自动组装 v]  [重装]  [AI 优化]  [复制]  [体检: ✓]
▸ 分段视图（点击展开，每段右侧可单独"重装本段"—— 仅重建该段文本）
   ① 主体+锁定  林渡，二十八岁男性，方脸窄颌，左眉骨有疤，短发被雨水打湿（58 字）
   ② 造型      工装湿透，左袖撕裂（10 字）
   ③ 动作表情  从蹲踞姿态起身前扑，瞳孔骤缩（16 字）
   ④ 场景      老旧麻辣烫店门口，蒸汽弥漫，塑料凳东倒西歪（22 字）
   ⑤ 景别构图  中景，过肩机位（9 字）
   ⑥ 光位      侧逆光，暖色路灯自右后方打入（16 字）
   ⑦ 画风      写实电影感，35mm，浅景深（16 字）
```

| 交互 | 行为 |
|---|---|
| 点「重装」 | `shot_prompt_build(shot_id,"image","write")`，覆盖 `prompt`，`prompt_auto=1` |
| 手改任一字符 | `prompt_auto=0`，徽章变「手改」，重建时受保护 |
| 「AI 优化」 | 走 `shot_fix`，把当前字段 + 当前 prompt 一起给模型，只回提示词 |
| 「重装本段」 | 只重算该段并整体重新拼装，其他段保持（实现上等于整体重装 + 未改段原文复用 `prompt_meta.parts`） |
| 分段视图 | 直接读 `prompt_meta.parts`，不额外请求 |

### 6.4 画布视图（P7-6，可选）

- 网格排列镜头静帧（按镜号顺序，每行 4–6 格），缩略图下方一行：镜号 / 时长 / 草案标记。
- 用途：看整集节奏、镜头衔接、景别有没重复。
- 拖拽排序：**不做**（会牵动 `index_no` 全量重排与产物迁移，风险大于收益）；只做只读浏览 + 点击跳回 L2。

### 6.5 关键交互流程（端到端）

```
[1] 选剧集 → 分镜页加载镜头（store.reloadEpisodes）
[2] 无镜头 → 拆镜：模型(generate scene=shot) → llmShotsToRows → 预览 → 确认写库
    有镜头但正文变了 → 横幅「分镜可能已过期」→ 重建预览（保留产物）→ 确认
[3] L1 逐镜巡检：状态灯暴露「缺字段 / 缺定妆 / 无图 / 无配音」
[4] L2 补字段（行内）→ 提示词区点「重装」→ 体检转绿
[5] L3 参考集预览：若「无定妆」→ 展开定妆抽屉 → 出三视图 / 选已有图 / 设为定妆
    → 参考集预览自动刷新为「林渡（定妆照）」
[6] L2 点「出图」→ 出图返回 reference_used=true / draft=null → 徽章为正式
[7] 不满意 → 候选条切回 / 重出 → 采用（同事务回流角色照片表）
[8] 配音 / 生视频 → 齐活
[9] 本集生产向导确认 can_compose=true → 去合成页
```

---

## 7. 状态机

### 7.1 七个正交维度（一镜同时拥有，不是一个 status 枚举）

| 维度 | 取值 | 数据来源 | 状态灯颜色（L1） |
|---|---|---|---|
| **内容态** | `empty` / `partial` / `scripted` / `stale` | 字段完整性 + `prompt_meta.lens` + `source_script_hash` vs `episode.script_hash` | 灰 / 黄 / 绿 / 琥珀 |
| **绑定态** | `unbound` / `bound` | `character_ids` 是否为空 | 并入内容态 |
| **定妆态** | `cast_missing` / `cast_ready` / `n/a` | 每个关联角色 `readiness().ready`；无角色 → `n/a` | 定妆灯 |
| **出图态** | `no_image` / `image_draft` / `image_ok` | `image_path` 空 / `image_draft=1` / `image_draft=0` | 图灯（黄=草案） |
| **采用态** | `auto` / `manual` | `adopted_from_task_id` + `shot_assets.adopted` | 缩略图角标 |
| **配音态** | `no_audio` / `audio_ok` / `n/a` | `audio_path`；`dialogue` 为空 → `n/a` | 音灯 |
| **视频态** | `no_video` / `video_ok` | `video_path` | 视灯 |

> 现状把 `status`（draft/imaged/video/done）当唯一状态用，语义混乱（`status` 与 `image_draft` 各自表达一部分）。**新方案：`status` 保留写入以兼容旧代码，但界面一律由七维度派生**，不再直接读 `status` 展示。

### 7.2 状态迁移表

| # | 迁移 | 触发 | 命令 | 条件 / 副作用 |
|---|---|---|---|---|
| T1 | `empty → partial` | 手填任一字段 | `db_upsert("shot")` | `prompt_meta.lens` 失效 |
| T2 | `partial → scripted` | 必填齐全且体检无 error | 无（派生） | 必填：`description` / `shot_size` / `camera_position` / `duration_sec` / `action` / `prompt` |
| T3 | `scripted → stale` | 剧集正文保存 | `db_upsert("episode")` | `source_script_hash != script_hash`；全镜集体回退 |
| T4 | `unbound → bound` | 行内选角色 / 按名回填 / 重拆 | `db_upsert("shot", character_ids)`、`shotRebuild` | 定妆态、参考集预览立即重算 |
| T5 | `cast_missing → cast_ready` | 设为定妆 / 补锚点 | `asset_photo_adopt`、`db_upsert("character")` | 需同时满足 `prompt_ready && adopted`（`assets::readiness` 口径不变） |
| T6 | `cast_ready → cast_missing` | 取消定妆 / 删除照片 / 清空锚点 | 同上 | 已出的正式图**不回退**（历史产物不追溯），但新出图将变草案 |
| T7 | `no_image → image_draft` | 出图且 `draft_reason_of` 非空 | `image_generate` | `image_draft=1`；候选 `shot_assets.draft="参考待绑定"` |
| T8 | `no_image → image_ok` | 出图且参考集完整 | `image_generate` | `image_draft=0` |
| T9 | `image_draft → image_ok` | 补定妆后重出 | `image_generate` | 旧草案图留在候选（不删） |
| T10 | `image_* → image_*`（换候选） | 采用候选 | `shot_asset_adopt` | 同事务：写 `image_path` / `image_draft` / `adopted_from_task_id` + 回流照片表（**草案图不自动定妆**） |
| T11 | `no_audio → audio_ok` | 配音 | `tts_generate` | `audio_duration` 回写（含 0.15s 容差） |
| T12 | `no_video → video_ok` | 生视频 | `video_generate` | `audio_source=video_native`（有音轨时） |
| T13 | 任意 → 软删 | 重建 / 删镜 | `shotRebuild`、`db_upsert(deleted_at)` | 旧行软删不物理删；产物按镜号迁移 |

### 7.3 门禁与合成判定映射（口径不变，只改呈现）

| 判定 | 现状表达式 | 重构后 |
|---|---|---|
| 单镜可出正式图 | 关联角色全部 `ready` 且参考集非空 | 同（`episode_asset_readiness` + `shot_reference_preview`） |
| 本集门禁 `blocked` | `not_ready` 非空 | 同，仅把「去资产页」改为「就地补」 |
| 镜头可进合成 | `compose_skips_draft(video_ok, image_ok, is_draft)` | **完全不变** |
| 本集可合成 | 所有镜 `can_compose` | 同，用 `episode_production_plan.can_compose` 汇总展示 |

---

## 8. 命令与字段映射表

### 8.1 现有命令复用清单（不重复造）

| 命令 | 用途 | 位置变化 |
|---|---|---|
| `episode_asset_readiness` / `episodeAssetReadiness` | 本集门禁 | 分镜页保留；资产页**只读**引用同接口 |
| `asset_list` / `assetList` | 资产列表 + 就绪字段 | 资产页保留；分镜页定妆抽屉读单个角色 |
| `asset_photos` / `assetPhotos` | 照片墙 | 资产页 + 分镜页定妆抽屉共用 |
| `asset_photo_adopt` / `assetPhotoAdopt` | 设为定妆 | **入口迁到分镜页**，资产页移除按钮（改为跳转） |
| `asset_sheet_generate` / `assetSheetGenerate` | 出三视图 | **入口迁到分镜页**定妆抽屉 |
| `asset_image_generate` / `assetImageGenerate` | 资产单视角出图 | 资产页**移除此入口**（由三视图与回流覆盖） |
| `image_generate` / `imageGenerate` | 镜头出图 | 分镜页（不变） |
| `shot_assets_list` / `shotAssetsList` | 候选列表 | 分镜页，改为按镜懒加载 |
| `shot_asset_adopt` / `shotAssetAdopt` | 采用候选 | 分镜页（不变，但修 D1） |
| `tts_generate` / `video_generate` | 配音 / 生视频 | 分镜页（不变） |
| `generate(scene="shot"\|"shot_fix"\|"asset")` | 拆镜 / 返工 / 资产提示词 | 不变，`shot` 的输出契约扩展（3.5） |
| `db_upsert` / `db_delete` | 通用写 | 不变 |
| `wc_*` | 变更台账 | 不变 |

### 8.2 新增命令（4 个读 + 1 个计算 + 1 个写；尽量不做新写语义）

| 命令 | 类型 | 签名 | 作用 | 阶段 |
|---|---|---|---|---|
| `shot_prompt_build` | **写** | `(shot_id, target: "image"\|"video", mode: "dry_run"\|"write", overrides?: object)` → `{prompt, parts, len, checks, trimmed, anchors, style_applied}` | 按要素组装提示词 | P7-2 |
| `shot_prompt_build_episode` | 写（批量） | `(episode_id, target, mode, only: "missing"\|"all"\|"stale")` → `{rows:[{shot_id,index_no,ok,issues,len}], stats}` | 本集批量重装 | P7-2 |
| `shot_reference_preview` | 只读 | `(shot_id)` → `{characters[], location, dropped[], can_go, block_reason}` | 参考集预览（不生成拼图文件） | P7-3 |
| `shot_cast_panel` | 只读 | `(shot_id)` → `{characters:[{id,name,role,ready,missing,anchor,photos[],adopted_path}]}` | 定妆抽屉一次聚合 | P7-3 |
| `episode_production_plan` | 只读 | `(episode_id)` → `{steps[], blocked, can_compose}` | 本集生产向导 | P7-5 |
| `shot_scene_bind` | 写（批量） | `(episode_id, dry_run: bool)` → `{rows:[{shot_id,index_no,scene_name,location_id,matched_by}]}` | 场景名→`location.id` 批量绑定 | P7-6 |

> 刻意**不新增**的：`shot_casting_adopt`（复用 `asset_photo_adopt`）、`episode_run_all`（前端顺序调用现有命令，保持可中断）、`shot_move`（画布拖拽不做）。

### 8.3 字段映射总表（界面元素 ↔ 数据 ↔ 命令）

| 界面元素 | 读自 | 写到 | 命令 |
|---|---|---|---|
| 景别 chip | `shot.shot_size` | 同 | `db_upsert` |
| 机位下拉 | `shot.camera_position`（新） | 同 | `db_upsert` |
| 运镜下拉 | `shot.camera` | 同 | `db_upsert` |
| 时长 | `shot.duration_sec` | 同 | `db_upsert` |
| 动作 | `shot.action`（新） | 同 | `db_upsert` |
| 情绪 | `shot.emotion`（新） | 同 | `db_upsert` |
| 光位 | `shot.lighting`（新） | 同 | `db_upsert` |
| 场景 | `shot.scene_id` → `location.name` | 同 | `db_upsert` / `shot_scene_bind` |
| 补充陈设 | `shot.scene_note`（新） | 同 | `db_upsert` |
| 造型状态 | `shot.cast_state`（新） | 同 | `db_upsert` |
| 角色条 / 定妆灯 | `readiness()`（经 `shot_cast_panel`） | — | `shot_cast_panel` |
| 参考集预览 | `build_reference_set`（经 `shot_reference_preview`） | — | `shot_reference_preview` |
| 提示词分段视图 | `shot.prompt_meta.parts` | — | 随 `shot` 读取 |
| 提示词体检 | `promptcheck`（前端） | — | 无 |
| 候选条 | `shot_assets` | `shot.image_path` | `shot_assets_list` / `shot_asset_adopt` |
| 状态灯 | 七维度派生 | — | 无（前端计算） |

---

## 9. 分阶段实施计划

> 原则：**每阶段独立可验证、可单独回退；字段只增不删（`ensure_columns`），前端改动可按页面回退；全程先在副本库 `temp\p7_x_copy.db` 验证，再动本体。**

### P7-1 字段化地基（不改任何生产行为）

| 项 | 内容 |
|---|---|
| 后端 | `db.rs::ensure_columns` 补 9 列（`camera_position / action / emotion / lighting / scene_note / cast_state / prompt_auto / video_prompt_auto / prompt_meta`）+ 常量注释；**顺手修 D2**（`shotRebuild.ts` carry 增加 `image_draft` / `adopted_from_task_id`） |
| 模型契约 | `llm.rs` shot schema + 提示词模板增加新字段；`shots.ts::llmShotsToRows` 白名单归一化；`splitScriptToShots` 补默认值 |
| 前端 | 编辑面板按五组重排，新字段可见可编辑；表格视图加「机位」列（可隐藏） |
| 验证 | ①`VACUUM INTO` 打副本库 → 升级不报错、新列为空不崩；②重拆第 1 集，15 镜新字段非空率 ≥ 90%（`action`/`camera_position` 应 100%）；③不触发任何出图请求；④重建一次，确认 `image_draft` 被保留（D2 修复） |
| 回退 | 前端回退即可；新增列留空无副作用 |
| 风险 | 模型不稳导致新字段空 → 归一化层必须给默认值（`camera_position="平视正面"`），不能让空值进 UI 控件 |

### P7-2 提示词组装器 + 体检 + 过期感知

| 项 | 内容 |
|---|---|
| 后端 | 新增 `shot_prompt_build` / `shot_prompt_build_episode`；抽出 `prompt_build` 纯函数模块（便于单测：给定 shot+characters+location+style，输出稳定文本） |
| 前端 | 提示词区重做（分段视图 / 重装 / AI 优化 / 手改标记 / 过期提示） |
| 验证 | ①对 15 镜 `dry_run`，统计字数落 110–190 比例（目标 ≥ 80%）、锚点命中率（目标 100%）、多视图词 0；②实际出 1 镜，抓 `applog` 最终 `final_prompt`，确认锚点与风格各只出现一次（4.3）；③手改一镜 → 重建 → 确认提示词未被覆盖（D3 修复） |
| 回退 | 组装器命令不影响现有出图链（出图仍可用手写 `prompt`），可单独下线 |
| 风险 | 组装文本与后端补全重复叠加 → 必须先做 4.3 的验证再放开「重装」按钮 |

### P7-3 行内定妆 + 参考集预览

| 项 | 内容 |
|---|---|
| 后端 | 新增 `shot_cast_panel` / `shot_reference_preview`（`refimage` 抽出 `preview` 方法，`build` 复用同一逻辑但生成拼图） |
| 前端 | L3 右栏：角色定妆抽屉 + 参考集预览行；角色条就绪灯；「出三视图 / 选图 / 设为定妆 / 补锚点」全部就地 |
| 验证 | ①选本库 6 个未定妆角色之一，全程在分镜页完成定妆（不出分镜页）；②同一镜出图前后对比 `ImageResult.reference_used`：`false → true`；③参考集预览与出图实际使用的参考图一致（路径逐张比对） |
| 回退 | 资产页此时**保留**原按钮（两页并存），确认无回归后再在 P7-5 移除 |
| 风险 | `asset_photo_adopt` 传 `projectId` 缺失 → 必须先由 `shot_cast_panel` 返回 `project_id`，前端不得猜 |

### P7-4 草案 / 门禁内联 + 候选条 + 回流修正（D1）

| 项 | 内容 |
|---|---|
| 后端 | `backflow_from_shot(..., draft: bool)`，`adopt_if_none = !draft`；`shot_asset_adopt` 传入 `draft` |
| 前端 | 候选条按镜懒加载；草案徽章带成因与「补定妆重出」；门禁横幅展开为可操作清单 |
| 验证 | ①取消某角色定妆 → 出图（得草案）→ 采用 → 查 `asset_photos`：该角色 `adopted` **未被草案图抢占**（D1 修复）；②补齐定妆重出 → `image_draft=0` → 合成包含该镜；③草案镜在合成结果 `draft_excluded` 中正确列出 |
| 回退 | D1 修复是行为变更（影响"首次回流即定妆"），需在变更说明里明确告知 |
| 风险 | 老库中已存在的"草案图被立为定妆"的历史数据不会自动纠正 → 资产页给「定妆来源可疑（草案图）」标记，由用户决定是否更换 |

### P7-5 批量向导 + 资产页瘦身

| 项 | 内容 |
|---|---|
| 后端 | 新增 `episode_production_plan` |
| 前端 | 分镜页顶栏「本集生产向导」（三段式）；资产页**移除**：一次出齐、逐视角出图、重出选中、设为定妆、批量补锚点、AI 生成锚点与视角提示词；**保留**：分类浏览、照片墙、大图、属性文字编辑、只读就绪概览 + 「去分镜页第 N 镜处理」跳转 |
| 验证 | ①资产页操作全程 `applog` 无 `image_generate` / `asset_sheet_generate` 调用；②每个被移除的按钮旁有对应替代入口说明（走查清单 6 项）；③向导 `can_compose` 与合成实际结果一致 |
| 回退 | 前端单页回退（资产页按钮恢复即可），后端只多了只读命令 |
| 风险 | 用户肌肉记忆迁移 → 首次进入资产页时给一次性提示"生图已迁至分镜页" |

### P7-6（可选）场景精确绑定 + 画布视图

| 项 | 内容 |
|---|---|
| 后端 | `shot_scene_bind`；`refimage` 优先 `scene_id` 取场景参考，回退现状口径 |
| 前端 | 画布视图（只读网格 + 点击跳转）；镜头卡「场景」下拉可手改并即时落 `scene_id` |
| 验证 | ①15 镜 `scene_id` 命中率（目标 ≥ 80%）；②出图日志中场景参考 `dropped` 数下降；③画布网格与列表镜号顺序一致 |
| 回退 | 独立开关，关掉即回表格/卡片 |

---

## 10. 兼容影响评估

### 10.1 P6 门禁

| 项 | 影响 |
|---|---|
| 判定口径 | **不变**：`readiness()` = `prompt_ready && adopted`；`episode_readiness()` 的 `blocked = not_ready 非空` 一行不改 |
| `unbound_shots` | 语义从"门禁无从判定"升级为"可在行内补绑定"，仍是同一个字段 |
| 呈现 | 从"跳资产页"改为"就地补"；资产页的同名关口块降为只读 |
| 风险 | 无（口径未动，只是入口换位置）。但需回归：门禁为 `blocked` 时单镜出图的 confirm 文案（"这些角色还没定妆，出的图只能标草案"）必须保留，**不得因入口合并而弱化提示** |

### 10.2 草案标记

| 项 | 影响 |
|---|---|
| `draft_reason_of(has_characters, ref_empty)` | **一行不改**（仅 `has_characters && ref_empty` 时为「参考待绑定」；纯环境镜不判草案） |
| `compose_skips_draft(video_ok, image_ok, is_draft)` | **一行不改** |
| 新增 | 草案的**成因前置可见**（`shot_reference_preview.block_reason`），并给一键修复路径 |
| 修复 | D1：草案图不再自动成为定妆照（这会减少"草案自我强化"的坏循环） |
| 风险 | D1 修复后，"首次回流即定妆"的老行为消失 → 首次出图的角色可能仍无定妆 → 但这是**正确行为**，需在向导里显式提示「该角色还没有定妆照，建议先出三视图」 |

### 10.3 回流机制

| 项 | 影响 |
|---|---|
| 触发点 | 不变：仅 `shot_asset_adopt` 且 `kind="image"`，同事务内 `backflow_from_shot` |
| 写入内容 | 不变：`source="from_shot"`、`source_shot_id`、`name="分镜采用·镜N"`、`view_key=""` |
| 去重 | 不变：`add_photo` 先按 `(asset_type, asset_id, path)` 查重，命中不新建、只可能补 adopted |
| 唯一变更 | `adopt_if_none = !draft` |
| 风险 | 历史数据里"草案图当定妆"的存量需要人工复核（见 P7-4 风险） |

### 10.4 拆镜重建（`shotRebuild`）

| 项 | 影响 |
|---|---|
| 产物迁移 | 不变：按镜号迁 `image_path / video_path / audio_path / audio_duration / duration_sec`；对不齐进「未挂载产物」只展示不删 |
| 新增迁移 | `image_draft` / `adopted_from_task_id`（D2 修复）；`prompt_auto=0` 的提示词（D3 修复，仅在用户未勾选「同时重装提示词」时） |
| 会被覆盖 | `description / dialogue / shot_size / camera / camera_position / action / emotion / lighting / scene_note / cast_state`（模型重出）+ `prompt_auto=1` 的提示词 |
| 风险 | 新增字段一旦重建就丢人工修改 → 镜头卡在「字段被手改过」时给重建确认弹窗逐条列出"将被覆盖的手改字段"，**不允许静默覆盖** |

### 10.5 技能包文本（`06-shot` / `07-image` / `10-asset`）

| 文件 | 需要同步的内容 | 阶段 |
|---|---|---|
| `06-shot.md` | 产出契约新增字段（机位/动作/情绪/光位/造型）；说明"提示词由组装器拼装，模型只需给字段 + 可选直出提示词" | P7-1 |
| `07-image.md` | 七段结构改为"字段 → 段"的映射表；说明锚点与风格由组装器写入、后端不重复 | P7-2 |
| `10-asset.md` | 明确"定妆照在生产时于分镜页完成，资产页只展示"，但设定板规则（单张单视角、锚点 40–70 字）不变 | P7-3 |
| 生效 | **改完必须重启桌面版**（阶段文本进内存缓存），并在「技能包」页确认段落已更新 | 各阶段 |

### 10.6 文档债

`docs/DATA_MODEL.md` 现状已滞后（缺 `asset_photos` 全表、`uq_asset_photos_adopted`、`shot.image_draft`、`shot_assets.draft`、`prop.func_desc`、`location.atmosphere`）。本方案再增 9 列，**必须随 P7-1 一次性补齐**，否则下一个接手的 AI 会拿错字段。

---

## 11. 不做的事（明确边界）

| 不做 | 理由 |
|---|---|
| 画布拖拽排序 | 牵动 `index_no` 全量重排 + 产物迁移 + `source_script_hash`，风险远大于收益 |
| 资产页保留"少量"生成入口 | 会出现"某个图不知道从哪出的"追溯困难；单向依赖必须彻底 |
| 把 `dialogue` 拆成结构化台词数组 | 台词同时是字幕源与配音源，双轨化会波及合成链与 `compose_subtitle` |
| 自动给空字段"灌水补全" | 组装器只组装，不编造；宁可体检报"偏短/缺光位"，也不生成模型无法成像的填充词 |
| 一次事务跑完"本集全量生产" | 长事务 + 外部 API 必然中途失败，不可回滚；保持"每步可见可中断" |

---

## 12. 验收清单（整轮重构完成时逐条打勾）

- [ ] 新建一集 → 拆镜 → 15 镜的 `camera_position / action / emotion / lighting` 非空率 ≥ 90%
- [ ] 任选一镜点「重装提示词」，字数落 110–190、锚点逐字命中、无多视图词
- [ ] 手改提示词后重建本集，手改文本仍在（D3）
- [ ] 重建后原本的草案图仍为草案（D2），合成时被正确排除
- [ ] 未定妆角色可在分镜页内完成：出三视图 → 设为定妆 → 参考集预览变「定妆照」→ 出图 `reference_used=true`
- [ ] 草案图采用后**不会**成为定妆照（D1）
- [ ] 资产页全程不发起任何生成请求，只保留浏览与文字编辑
- [ ] 门禁 `blocked` 与合成 `draft_excluded` 与重构前口径完全一致
- [ ] 全程只在副本库验证过，本体 `project.db` 除正常使用外无异常写入；备份一律 `VACUUM INTO`

---

## 附录 A：字段增删一览（供 `DATA_MODEL.md` 直接抄）

```sql
-- 全部通过 db.rs::ensure_columns 幂等添加，禁止手写 ALTER
ALTER TABLE shot ADD COLUMN camera_position  TEXT NOT NULL DEFAULT '';  -- 机位/视角（与 camera 运镜区分）
ALTER TABLE shot ADD COLUMN action           TEXT NOT NULL DEFAULT '';  -- 连续动作：起手 → 终态
ALTER TABLE shot ADD COLUMN emotion          TEXT NOT NULL DEFAULT '';  -- 情绪：起始 → 结束
ALTER TABLE shot ADD COLUMN lighting         TEXT NOT NULL DEFAULT '';  -- 光位与光线质感
ALTER TABLE shot ADD COLUMN scene_note       TEXT NOT NULL DEFAULT '';  -- 本镜补充陈设
ALTER TABLE shot ADD COLUMN cast_state       TEXT NOT NULL DEFAULT '';  -- 造型状态 JSON: [{"id","state"}]
ALTER TABLE shot ADD COLUMN prompt_auto      INTEGER NOT NULL DEFAULT 0; -- 1=组装器产出 0=人工/模型直出
ALTER TABLE shot ADD COLUMN video_prompt_auto INTEGER NOT NULL DEFAULT 0;
ALTER TABLE shot ADD COLUMN prompt_meta      TEXT NOT NULL DEFAULT '';  -- 组装快照 JSON
```

## 附录 B：新增命令签名（Rust 侧，`main.rs` 的 `generate_handler!` 需登记）

```rust
#[tauri::command] pub fn shot_prompt_build(
    state: State<Db>, shot_id: String, target: String, mode: String,
    overrides: Option<serde_json::Value>) -> Result<serde_json::Value, String>;

#[tauri::command] pub fn shot_prompt_build_episode(
    state: State<Db>, episode_id: String, target: String, mode: String,
    only: String) -> Result<serde_json::Value, String>;

#[tauri::command] pub fn shot_reference_preview(
    state: State<Db>, shot_id: String) -> Result<serde_json::Value, String>;

#[tauri::command] pub fn shot_cast_panel(
    state: State<Db>, shot_id: String) -> Result<serde_json::Value, String>;

#[tauri::command] pub fn episode_production_plan(
    state: State<Db>, episode_id: String) -> Result<serde_json::Value, String>;

#[tauri::command] pub fn shot_scene_bind(
    state: State<Db>, episode_id: String, dry_run: bool) -> Result<serde_json::Value, String>;
```

前端 `src/lib/api.ts` 对应的 camelCase 封装：`shotPromptBuild` / `shotPromptBuildEpisode` / `shotReferencePreview` / `shotCastPanel` / `episodeProductionPlan` / `shotSceneBind`，并同步 mock 实现（`api.ts` 现有 mock 约定必须保持一致，否则浏览器预览模式会报未实现）。

## 附录 C：构建与验证纪律（沿用既有血泪经验）

1. **禁止强杀 f2studio**（会留 0 字节 `-wal` + 32KB `-shm`，旧版启动永久卡死）。
2. 备份一律 `VACUUM INTO`，禁止直接拷 `project.db`。
3. 构建顺序：先 `npx vite build`，再 `cargo build --bins`（否则 exe 里嵌旧前端）。
4. 所有实测先在副本库（`temp\p7_x_copy.db`）跑通再动本体。
5. 后端路径不能直接当 `<img src>`，必须 `assetUrl()` → `http://asset.localhost/<encodeURIComponent>`。
6. 技能包改完必须重启桌面版。
7. `cargo test --bins` 目前有 `0xc0000139` 启动异常（技术债），组装器纯函数单测先跑 `--lib` 或独立 harness，别被这个卡住。
*（内容由AI生成，仅供参考）*
