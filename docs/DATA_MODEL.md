# F2Studio 数据字典

> 更新时间：2026-12-08（P6-4）　维护：每次加表/加列必须同步此文件。
>
> 作用域记号：
> - **全局**：与项目无关（通道、设置）
> - **项目级**：一部作品一份（资产、选题、设定）
> - **全季**：一次写入多集（分集规划）
> - **剧集级**：只作用于当前选中集
> - **镜头级**：镜头行或镜头候选

## 1. 核心内容表

| 表 | 作用域 | 关键字段 | 说明 |
|---|---|---|---|
| `project` | 项目级 | `title` `logline` `style_prompt` `genre` `platform` `topic` `world` `topic_options` `topic_pick` `status` | 选题与世界观都挂在项目上；`topic_options` 是 JSON 字符串 |
| `episode` | 剧集级 | `project_id` `index_no` `title` `outline` `script` `status` **`script_hash`** `compose_*` | `index_no` 为集号（同项目内唯一）；`script_hash` 是正文指纹，用于判断分镜是否过期；`compose_*` 记录最近一次成片 |
| `shot` | 镜头级 | `episode_id` `index_no` `description` `dialogue` `shot_size` `camera` `duration_sec` `prompt` `video_prompt` `image_path` **`image_draft`** `video_path` `audio_path` `audio_duration` `status` **`source_script_hash`** **`deleted_at`** **`character_ids`** **`adopted_from_task_id`** **`camera_position`** **`action`** **`emotion`** **`lighting`** **`scene_note`** **`cast_state`** **`prompt_auto`** **`video_prompt_auto`** **`prompt_meta`** | `image_path` / `video_path` 语义是**当前采用**，不是唯一产物；`deleted_at` 非空表示软删（重建拆镜时旧行保留）；`character_ids` 是角色 id 的 JSON 数组，角色改名不影响已拆镜头；`image_draft`（0/1）表示当前静帧是**草案**（见 §10）；P7-1 新增 9 列：`camera_position` 机位（与 `camera` 运镜区分）、`action` / `emotion` / `lighting` / `scene_note` 为镜内可编辑描述、`cast_state` 造型状态 JSON 数组、`prompt_auto` / `video_prompt_auto`（0=人工 / 1=组装器最后写入）、`prompt_meta` 组装快照 JSON。这 9 列由 `ensure_columns` 补出且**不带 DEFAULT**，老库迁移后历史行为 **NULL**，代码一律 `Number(x ?? 1)` 兜底，**禁止**用 `prompt_auto = 1` 在 SQL 里过滤（NULL 不参与等值匹配） |
| `shot_assets` | 镜头级 | `shot_id` `kind`(image/video/audio) `path` `task_id` `adopted` **`draft`** `prompt` `params_snapshot` `deleted_at` | **候选产物**。生成只追加行（`adopted=0`）；用户点「采用」才把 `shot.image_path` 等指过来。同 shot 同 kind 只允许一个 `adopted=1`；`draft` 是该候选的草案原因串（见 §10） |
| `working_changes` | 跨资源 | `resource_type` `resource_id` `resource_path` `field` `change_type` `source` `summary` `old_text` `new_text` `base_version` `status`(active/accepted/rejected/superseded) | **变更台账**。AI 写内容即记账；回滚用 `old_text` 且校验 `base_version`；手动保存会把 active 批量置 accepted（Superseding Manual Save） |
| `character` | 项目级 | `name` `role` `identity` `personality` `appearance` `goal` `voice` `sheet_prompt` `views_json` `ref_images`(旧) `casting_ref`(旧) | 出图一致性的锚点来源；镜头通过 `character_ids` 引用。照片以 `asset_photos` 为准，`ref_images` / `casting_ref` 仅保留兼容读取 |
| `prop` | 项目级 | `name` `appearance`(=`desc`) **`func_desc`**(=`function`) `sheet_prompt` `views_json` `ref_images` | 道具设定板。`appearance` 管「长什么样」（出图锚点），`func_desc` 管「在剧情里干什么用」（叙事约束，拼进道具设定板文本与出图提示；为空不报错，只是少一层约束） |
| `location` | 项目级 | `name` `appearance`(=`desc`) **`atmosphere`** `sheet_prompt` `views_json` `ref_images` | 场景(location)设定板；`atmosphere` 是氛围描述（光线 / 天气 / 情绪基调），既拼进设定板文本，也参与**场景参考图匹配**（场景名未命中时按 `atmosphere` 关键词 ≥2 字片段兜底，见 §7）；与已废弃的 `scene` 表无关 |

## 2. 任务与运行态

| 表 | 作用域 | 关键字段 | 说明 |
|---|---|---|---|
| `job` | 带作用域锚点 | `kind`(image/video/tts/compose) `status`(queued/running/action_required/completed/failed/cancelled) `scope_project_id` `scope_episode_id` `scope_shot_id` `request_json` `result_path` `error_code` `error_message` `error_detail` `attempt` `started_at` `finished_at` `deleted_at` | **真任务表**。`request_json` 是请求快照（重试按它重放）；三层错误：界面只显示 `error_message`，`error_detail` 是脱敏原文（并落盘 `temp\task_raw_*.txt`）；启动时把遗留 running 标成 `action_required` |
| `provider_config` | 全局 | `kind`(text/image/video/tts) `base_url` `api_key_enc` `model` `priority` `enabled` `timeout_sec` | `priority` 数字越小越优先；`api_key_enc` 是 DPAPI 密文 |

## 3. 已废弃（deprecated）

| 表 | 状态 | 原因 | 数据处理 |
|---|---|---|---|
| `scene` | **deprecated** | 产品里「场次」这一层已去掉：分镜的层级由 `shot.episode_id + shot.index_no` 表达，保留它只会与「场景(location)」概念打架 | 老库数据**保留不动**；代码不再读写。建表语句仍在（因为老库 `shot.scene_id` 带 `REFERENCES scene(id)` 外键，不建会报 `no such table`），新库建成空表 |
| `shot_version` | **deprecated** | 镜头版本历史没有 UI 入口，继续双写只会产生无人消费的数据；产物分层的职责已由 `shot_assets` 承接 | 老库数据**保留不动**；代码不再读写（`image_generate` / `video_generate` 已改为写 `shot_assets`） |

> 结论：本轮选择「停止读写 + 保留数据」而不是 DROP TABLE。
> 理由：DROP 会不可逆地删用户数据，且 SQLite 改外键需要重建表；而这两张表的读取方已经全部移除，保留成本只是磁盘上几行历史数据。

## 4. 字段语义约定

| 约定 | 说明 |
|---|---|
| `deleted_at` | 空字符串 / NULL = 活行；非空 = 软删。所有列表查询都要过滤 |
| `*_hash` | `contentHash()`（前端 `src/lib/hash.ts`）产出的 16 位十六进制字符串：LF 归一 + 双 32 位滚动哈希 |
| `character_ids` | JSON 数组字符串，如 `["character_x","character_y"]`；出图时按 id 取 `sheet_prompt`/`appearance` 拼锚点 |
| `base_version` | 变更发生前的 `*_hash`；回滚时与当前值比对，不一致即冲突 |
| `scope_*` | 任务作用域锚点，`task_list` 按 `scope_episode_id` 过滤 |
| `contract_mode`（返回体，非表） | LLM 调用实际走的契约：`tool` / `json_object` / `prompt`；`contract_errors` 是字段级校验错误 |

## 5. 主要读写路径

```
选题/设定/分集规划（项目级、全季）
  PrepView → api.generate → llm.rs generate_core（contract 三级链）
           → api.upsert project / character / prop / location / episode
           → api.wcRecord（记台账）

大纲与正文（剧集级）
  ScriptView → api.generate → 只写本地 state
             → 保存：api.upsert episode(含 script_hash) + api.wcAcceptAll(手动保存接管)

分镜（剧集级）
  拆镜：episode.script → llm(shot) → planShotRebuild（软删+产物迁移+character_ids）
  出图/配音：media::image_generate / tts_generate → task::begin/settle + shot_assets 候选
  采用：api.shotAssetAdopt → shot.image_path + adopted_from_task_id

成片（剧集级）
  ComposeView → media::compose_render → 回写 episode.compose_*
```
*（内容由AI生成，仅供参考）*

## 6. P5 新增：音色 / 音频素材 / 音频来源

| 表/列 | 作用域 | 关键字段 | 说明 |
|---|---|---|---|
| `voice_profile` | 角色级 / 项目级 | `project_id` `character_id`(空=项目默认) `provider_id` `voice` `rate` `pitch` `emotion` `language` `note` `adopted` | 同角色（或同项目默认位）只能有一个 `adopted=1`；配音解析顺序：**角色 adopted → 项目默认 adopted → 全局参数**，结果写进返回体 `voice_source`（character / project_default / global / explicit） |
| `media_asset` | 项目级 / 全局 | `kind`(bgm/sfx/opening/ending/transition) `name` `path` `duration_sec` `tags` `note` `deleted_at` | 导入时把文件复制到 `data/assets/media/<kind>/`；删除只置 `deleted_at`，文件保留。成片页 BGM 支持"素材 id"与"手填路径"双通道，合成时 `resolve_bgm_path` 解析 |
| `shot.audio_source` | 镜头级 | `tts` / `video_native` / `none`，默认 `tts` | 生视频时若 ffprobe 检测到音轨 → `video_native`；TTS 成功 → `tts`（覆盖 video_native 并记一条日志）；合成按它分流：video_native 抽原音轨参与混音、tts 丢弃视频音轨、none 静音。成片返回体给 `audio_stats` 与每镜 `audio_sources` |

**音频分流规则（唯一真源）**：`media::resolve_audio_source(declared, has_video, has_tts)`　
- `tts`：有配音 → tts，无 → none（视频音轨一律丢弃）
- `video_native`：有视频 → video_native；无视频有配音 → tts；都没有 → none
- `none`：恒为 none

## 7. P5 收尾补充

| 项 | 说明 |
|---|---|
| `shot.audio_source` 写入点 | ① `video_generate` 生成完 probe 到音轨 → `video_native`；② `shot_asset_adopt` 手动采用带音轨视频 → 同样置 `video_native`；③ TTS 成功 → `tts`（覆盖前者并写日志） |
| 音频分流单一真源 | `media::resolve_audio_source(declared, has_video, has_tts)`；`compose_render_core` 直接调用它，不再有内联分支 |
| 语速 `rate` | 电信实时合成协议没有语速字段 → 本地 `ffmpeg atempo` 后处理（>2.0 / <0.5 自动链式）；返回体 `rate / rate_applied / rate_method`；**音高 `pitch` 仍然只记录不下发** |
| 参考图字段名 | `/v1/images/edits` 先试 `image[]`，400/422 时换 `image`；进程内缓存命中字段名 |
| 拼图分栏标注 | 三视图拼片顶条按 正/侧/背 上色（绿/蓝/黄），左下角画 `F/S/B` 5×7 点阵，标签区不压人物主体 |
| 场景参考匹配 | 场景名命中 **或** `atmosphere` 关键词（≥2 字片段）命中；都没命中时写进 `reference_dropped` 说明原因 |
| 台账覆盖 | `project/world`（AI 生成设定）、`episode/outline|script`（剧本页）、`shot/description`（拆镜重建时记第一镜）——均可 accept / 按 base_version 回滚 |

## 8. P6-1 新增：统一照片表与就绪状态

| 表/字段 | 作用域 | 关键字段 | 说明 |
|---|---|---|---|
| `asset_photos` | 项目级（挂在资产上） | `id` `project_id` `asset_type`(character/prop/location) `asset_id` `name` `path` `view_key` `adopted` `source` `source_shot_id` `width` `height` `created_at` `updated_at` `deleted_at` | **一张照片一行**，角色 / 道具 / 场景共表（共 15 列）。`name` 是用户可改的显示名（正面 / 45° 侧面 / 参考图3）；`view_key` 由生成时的视角 key 决定；`source`：`gen`（本工具生成）/ `upload`（用户导入）/ `from_shot`（分镜采用后回流）；`width/height` 迁移时按文件头读出，读不出留空；`created_at` / `updated_at` 由 `db::upsert` 统一维护，`deleted_at` 非空即软删（列表查询必须过滤） |

**三条硬约束（库级兜底，不靠代码自觉）**

| 约束 | 实现 |
|---|---|
| 同一资产同时只能有一张 `adopted` | 部分唯一索引 `uq_asset_photos_adopted ON (asset_type, asset_id) WHERE adopted=1 AND deleted_at IS NULL` |
| 同一资产同一路径不重复入表（迁移幂等） | 部分唯一索引 `uq_asset_photos_path ON (asset_type, asset_id, path) WHERE deleted_at IS NULL` |
| 软删行不占位 | 两个唯一索引都带 `deleted_at IS NULL`；软删后同名路径 / 新的 adopted 都能再插入 |

**旧数据迁移（`db::migrate_asset_photos`，开库时幂等执行）**

| 项 | 规则 |
|---|---|
| 源 | `character.ref_images` + `character.casting_ref`、`prop.ref_images`、`location.ref_images`（换行 / 分号分隔） |
| 去重 | 按 `(asset_type, asset_id, path)` 去重，保持旧字段里的顺序（front 在前） |
| `adopted` | 旧 `casting_ref` 指向的那张置 `adopted=1`；`casting_ref` 不在 `ref_images` 里也补一条 |
| `view_key` | 从文件名里认 `front/side/back/face/detail/angle45/wide/reverse`，认不出留空 |
| `source` | 文件名以 `asset_type_` 开头的算 `gen`，其余算 `upload` |
| 旧字段 | **一律保留不改**；不删任何物理文件；迁移只新增行 |
| 自检 | 每条旧参考图都必须能在表里查到，且迁移前后照片数一致；不一致记日志并回滚本次插入 |

**就绪状态（`assets::readiness`，由 `asset_list` 附在每行上）**

| 字段 | 计算 | 兼容回退 |
|---|---|---|
| `prompt_ready` | `sheet_prompt`（一致性锚点）非空，或未生成锚点时 `appearance` 非空 | 无 |
| `casting_adopted` | 该资产存在 `adopted=1` 且未软删的照片 | 表里该资产一张照片都没有时，回退读 `casting_ref` |
| `photo_count` | 该资产未软删照片数 | 表里该资产一张照片都没有时，回退数 `ref_images` 行数 |
| `ready` | `prompt_ready && casting_adopted` | — |
| `missing` | 缺项数组：`prompt`（缺外观提示词）/ `casting`（缺定妆照） | — |

> 兼容语义：**表里有这个资产的行，表就是唯一真源**，旧字段的过期张数与过期 `casting_ref` 不再参与判断；只有表里查不到该资产时才回退旧字段，保证迁移过渡期界面读数不跳变。
> 现状提醒：迁移后 `asset_photos` 中 `adopted` 全为 0（旧库 `casting_ref` 本来就是空），因此当前项目会**全部显示未就绪**，这是预期行为，需要用户在资产页点一次「设为定妆图」。

## 9. P6-3 采用即回流

**写入侧：`media::adopt_asset_db`（单事务）**

| 步骤 | 说明 |
|---|---|
| 事务边界 | 候选 `adopted` 标记、`shot.image_path`、回流照片三者同一事务；任一步失败整体回滚，不产生「镜头用了新图、资产库没有」的半成品 |
| 回流条件 | 只对 `kind=image` 的候选回流（音频 / 视频不进照片表） |
| 关联角色 | 取 `shot.character_ids`（JSON 数组）；角色已删则跳过并回报 `skipped` |
| 写入内容 | `asset_type=character`、`source=from_shot`、`source_shot_id=<镜头 id>`、`name=分镜采用·镜<index_no>`、`path=<采用图路径>` |
| 自动定妆 | 该角色**还没有 adopted 照片**时，这张自动置 `adopted=1`；已有定妆照则不抢 |
| 幂等 | 同资产同路径重复回流不新增行（命中 `uq_asset_photos_path`，代码层先查后插） |
| 返回值 | `backflow` 数组：每个角色一条（`asset_id` / `asset_name` / `photo_id` / `photo_name` / `created` / `adopted`） |

**读回侧：资产页与参考图**

| 位置 | 规则 |
|---|---|
| `asset_list` | 新增 `adopted_path`：表里的 adopted 照片路径（表为空时回退旧 `casting_ref`）。道具 / 场景没有 `casting_ref` 列，定妆状态从此只认照片表 |
| 资产页「来自分镜」 | 列出 `source=from_shot` 的照片，「设为定妆图」调用 `asset_photo_adopt`（同资产只留一张 adopted；角色同时回写 `casting_ref`） |
| `asset_photo_adopt` | 支持 `photo_id` 或 `path`；路径不在表里会先入表（生成图 / 手工参考图都能走这条路） |
| `build_reference_set` | 角色与场景都改读 `asset_photos`：**adopted 优先（只用这一张）→ 无 adopted 回退前 ≤3 张并记原因 → 表里没有图回退旧字段并记原因**；原因写进 `reference_fallback` 并落 `data/logs/f2studio.log` |
| 资产出图 | `asset_sheet_generate` / `asset_image_generate` 出图后**伴生写入**照片表（`source=gen`、`view_key` 按文件名识别、同路径幂等），保证计数与参考集不会落后于 `ref_images` |

> 现状：真实库 15 个镜头的 `character_ids` 全为 NULL（历史数据），所以现在点「采用」不会回流——重新拆镜写入 `character_ids` 后即生效。真实库副本上实测：采用 2 张 → 林渡照片 5→7，第一张自动定妆并保持不被第二张抢走，`ready` 由 false 变 true。

## 10. P6-2 草案标记 / P6-4 角色绑定

### 10.1 草案标记（`shot.image_draft` / `shot_assets.draft`）

| 字段 | 类型 | 取值 | 写入点 |
|---|---|---|---|
| `shot.image_draft` | INTEGER | `0` 正式 / `1` 草案 | 出图成功时按 `media::draft_reason_of(has_characters, ref_empty)` 写入；候选采用（`adopt_shot_asset_db`）时按该候选的 `draft` 重新算一遍 |
| `shot_assets.draft` | TEXT | `NULL`/空 = 正式；否则为**原因串**（当前只有「参考待绑定」） | 候选入库时写；采用时把原因传给 `shot.image_draft` |

**判据（`media::draft_reason_of`，唯一真源）**

| 条件 | 结果 |
|---|---|
| `has_characters = true`（该镜 `character_ids` 非空）且 `ref_empty = true`（参考集为空） | `"参考待绑定"` → 草案 |
| 其余（无角色关联 / 参考集非空） | `""` → 正式 |

**合成侧（`media::compose_skips_draft`）**

| 条件 | 处理 |
|---|---|
| 无视频 + 有图 + `image_draft=1` | **排除出片**，计入 `draft_excluded` |
| 有视频（哪怕图上标了草案） | 正常入片 |
| 非草案 | 正常入片 |

> 设计意图：草案是「门禁未过也要能出图」的兜底产物，只做标注、不拦生成；但**不能悄悄进成片**，所以合成阶段按上面口径剔除并明示。角色定妆补齐后重出一次即成正式。

### 10.2 角色绑定（`shot.character_ids` 的写入与回填）

**写入链路**

| 场景 | 代码路径 | 说明 |
|---|---|---|
| 拆镜 / 重拆 | `StoryboardView.applyPreview` → `planShotRebuild` → `lib/characterBinding::bindShotCharacterIds` | 新镜头写 `character_ids` 与 `source_script_hash`（= 当时 `episode.script_hash`）；旧镜头只软删 |
| 历史镜头回填 | 分镜页「按角色名回填关联」→ `planCharacterRebind` → 确认后 `api.upsert shot` | 只补空绑定，先出清单后写库；可选同时补 `source_script_hash` |

**匹配规则（两处共用 `src/lib/characterBinding.ts`，避免两套口径）**

| 规则 | 说明 |
|---|---|
| 文本范围 | 只取 `description` + `dialogue` |
| 名字索引 | `character.name` 去空白，空名 / 空 id 跳过；同名只认第一个 |
| 长名优先 | 按名字长度降序匹配，命中后遮蔽该片段（「陈小满」吃掉后，短名不会再命中一次） |
| 命中即去重 | 同镜同角色只记一次 id |
| 空输入 | 角色表为空 / 文本为空 → `"[]"`，绝不猜 |

**过期判定**：`shot.source_script_hash !== episode.script_hash` → 分镜过期（旧数据两侧都为空时不误报）。回填时若本集还没有 `script_hash`，先用 `contentHash(episode.script)` 补写 `episode.script_hash`，再把这些镜头的 `source_script_hash` 对齐，保证两侧一致。

**已知限制**：分镜文本里若用别称 / 职业称呼（如正文写「剑仙」「执法者」，角色表叫「白鹿剑仙」「玄衣执法」），按名匹配会**零命中**——这是数据问题不是逻辑问题，回填弹窗会列出未匹配镜头号，需先统一名字或改镜头描述。

**真实库现状（2026-12-08 只读核查）**

| 项 | 值 | 结论 |
|---|---|---|
| 15 个镜头 `character_ids` | 全 `NULL` | 早于「按 id 引用」的历史数据；拆镜写入链路**存在且有效**（`applyPreview` 一直在写），缺的是历史行没走过新链路 |
| 15 个镜头 `source_script_hash` | 全 `NULL` | 同上 |
| 5 条 `episode.script_hash` | 全 `NULL` | 正文指纹是 P3 才引入的，老集从未保存过正文 |
| 结论 | 不是落库逻辑没写，而是**历史数据 + 指纹缺失** | 处理方式：重拆一次，或用「按角色名回填关联」（副本库已验证，真实库需用户手动触发）

**副本库回填实测（2026-12-08，`VACUUM INTO` 副本上执行，真实库零改动）**

| 项 | 结果 |
|---|---|
| 第 1 集「麻辣烫订单」15 镜 | 回填 12 镜 / 未匹配 3 镜（第 6、8、14 镜）/ 补写集指纹 1 条 |
| 写入后校验 | `character_ids` JSON 非法 0 条；`source_script_hash` 与 `episode.script_hash` 不一致的只剩那 3 个未匹配镜头 |
| 未匹配原因 | 正文全篇「陈小满」出现 15 次，其余 6 个角色名 0 次；第 6/8/14 镜只写了「剑仙」「执法者」这类称呼 |
| `contentHash` 复刻校验 | 前端 `src/lib/hash.ts` 与回填脚本各算 4 个样本（含 CRLF、全角空格、中文），结果逐字节一致 |
