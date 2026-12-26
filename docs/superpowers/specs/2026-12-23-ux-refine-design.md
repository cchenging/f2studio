# F2Studio UI/UX 精修设计（2026-12-23）

> 上游依据：`docs/superpowers/specs/2026-12-21-feature-map.md` §3.10.1（右上角控件显示条件）、
> `src/index.css` @theme（v3 色板与五档字号）。
> 本文只记录**在既有布局与令牌上**的四处精修，不新造视觉语言、不替换组件体系。

## 1. 问题与目标

| # | 现场问题 | 目标 |
| --- | --- | --- |
| 1 | 顶栏右侧有集数下拉，与左侧 185px 剧集栏职责重复，且两者在不同页面各自出现/消失 | 宽屏只留剧集栏；窄屏（剧集栏隐藏）才出下拉，同一断点控制 |
| 2 | 镜头卡「生视频参考」行只有驱动方式下拉 + 参考视频文件名，看不出实际喂了什么 | 在该行下方给出**实际取材**的参考缩略图条，并标出「已送入 / 未采用 / 纯文字」 |
| 3 | 视频预览是一个 Modal + 原生播放器 + 一行绝对路径，换镜要关掉重开 | 同一个 Modal 内部重排：16:9 播放区 + 右侧参考事实栏 + 底部胶片条 + ←→ 切镜 |
| 4 | 原生 `<select>` 弹层在 Windows 上白底，文字继承近白 → 白底白字 | `option` 落深底浅字；主按钮文字锁 `ink-950`，禁止 `text-white` 覆盖 |

目标不是「更好看」，而是**把参考这件事从文字承诺变成可核对的事实**：凡是影响生成结果的输入，界面上必须能看见、能追溯。

## 2. 设计计划（令牌不变）

**Color**（全部取自 `index.css` @theme，不新增色值）

| 语义 | 令牌 | 值 |
| --- | --- | --- |
| 画布 / 卡面 / 表层 | ink-950 / ink-900 / ink-850 | `#131313` / `#1b1b1b` / `#202020` |
| 边框 | ink-700 | `#2a2a2a` |
| 主文 / 次文 / 弱文 | ink-100 / ink-400 / ink-500 | `#d8d8d8` / `#9a9a9a` / `#6b6b6b` |
| 强调（主按钮底） | ember-500 | `#d8d8d8`（配 ink-950 文字＝白底黑字反相） |
| 状态（唯一彩色） | emerald-500 | `#679a67` |
| 参考未采用 | ink-600 | `#454545` + 50% 不透明度 + 虚线描边 |

**Type**（沿用五档，禁止字面值）
- 参考张数与状态：`text-micro` 11px + `tabular-nums`
- 截图角标：**不放文字**。44px 方块内塞 11px 字会逼近可读下限，改用图标语义（图片＝静帧、人物＝定妆）＋ `title` 全文；文字信息放在方块右侧的计数徽章里。

**Layout**
- 参考条嵌在 `RefVideoRow` 之下，左标签列宽与 `Row` 的 `w-14`(56px) 对齐，保持控件列垂直基线一致。
- 缩略图 44×44、`gap-1`(4px)；已送入在前，未采用在后；最多展示 3 张，其余折进 `+N` 计数块，避免撑宽右栏。
- 视频预览：Modal 内容区两列 `1fr / 292px`；播放器为 16:9，胶片条固定在播放器底部；右侧栏常驻通道/模型/参考模式/参考张数/降级。

**Principles**
- 一处用力：参考条是本次唯一新增的视觉元素，其余（侧栏、流程条、剧集栏、卡片、控件行）一律不动。
- 只用两种确定性表达：**绿描边＝已送入模型**、**虚灰＝有图但未采用**。不引入新颜色、不加投影、不加渐变。
- 去彩体系下「危险/风险」不用红色：无参考时用中性灰 + 明确动词（"本次没有参考 → 去补定妆"），把判断交给用户。

**对照 brief 的自我复核**：不做渐变卡、不做统一圆角阴影卡套、不加 eyebrow 标签、不加装饰性大数字。现有界面已在用「·」分隔 meta，这是既有风格，本次不新增这类串接。

## 3. 单一事实源：参考取材

界面上显示的参考，必须与真正送进模型的完全一致。做法：把 `video_generate_core` 里的取材逻辑抽成共享函数，新增只读命令供 UI 调用。

```rust
// media.rs
pub(crate) struct RefPick { pub path: String, pub kind: RefKind, pub label: String, pub order: usize }
pub(crate) fn collect_video_refs(conn: &rusqlite::Connection, shot: &Value) -> Vec<RefPick>
```
取材顺序（与生成时一致）：本镜静帧 → 出场角色已采用的定妆正面照，最多 6 张（1 + 5）。

新增命令 `shot_video_refs(shot_id)`：

```json
{
  "ok": true,
  "mode": "reference_images",        // text_only 表示本次没有可用参考
  "channel": "电信 Xing-Video-Reference",
  "model": "Xing-Video2.0-Reference",
  "limit": 6,
  "refs": [
    { "path": "…_001815.jpg", "kind": "frame", "label": "本镜静帧", "order": 1, "used": true },
    { "path": "…_周野_front.jpg", "kind": "cast", "label": "周野 · 定妆正面", "order": 2, "used": true },
    { "path": "…_周野_side.jpg", "kind": "cast", "label": "周野 · 侧面", "order": 3, "used": false }
  ]
}
```

`used=false` 的含义：该图存在但不参与生成（超出 6 张上限，或视角未采用）。UI 以 50% 透明 + 虚线呈现。

## 4. 四处改动的落点

| 文件 | 改动 |
| --- | --- |
| `src/app/sections/HeaderControls.tsx` | 剧集下拉容器加 `md:hidden`（剧集栏为 `hidden md:flex`，两者互斥） |
| `src/components/storyboard/shotControls/sections/RefVideoRow.tsx` | 行末追加「实际生效」标记；下方挂 `RefStrip` 参考条 |
| `src/components/storyboard/RefStrip.tsx`（新增） | 44px 缩略图条：已送入/未采用/无参考三态；点图开溯源（复用 Lightbox） |
| `src/components/storyboard/VideoPreviewModal.tsx` | 内部重排：播放区 + 右侧参考事实栏 + 胶片条 + ←→ 切镜 |
| `src/index.css` | `option { background:#1b1b1b; color:#d8d8d8 }`；`.btn-primary` 等价约束（组件内禁 `text-white`） |
| `src-tauri/src/media.rs` + `main.rs` | 抽 `collect_video_refs`；新增 `shot_video_refs` 命令并注册 |

## 5. 验收

1. `npx tsc --noEmit`、`npx vite build --minify false`、`node --test scripts/tests/*.test.mjs` 全绿。
2. `cargo build --bins`、`cargo test --bin f2studio` 全绿，新增参考取材单测（空镜 → 0 张；有静帧 → 1 张；有定妆 → 累加且不重复）。
3. 宽屏下顶栏无集数下拉；窗口收窄到剧集栏隐藏时下拉出现。
4. 镜头卡的参考条张数与 `shot_video_refs` 返回一致；无参考时显示「纯文字」并给出下一步动作。
5. 视频预览可 ←→ 切镜、点胶片条切换，右侧显示本次通道与参考张数。
6. 原生下拉展开后文字可读（不再白底白字）。

## 6. 明确不做

- 不做「驱动方式」四个选项的界面改造（后端只有文生视频与 Reference 两条链路，选项与实际能力不一致的问题在接力文档中记录，另行处理）。
- 不改动 ShotCard 双栏尺寸、ShotControls 分区顺序、剧集栏宽度。
- 不引入新色板、新字体、新圆角档位。

## 7. 素材链路整改（同日追加）

### 7.1 问题复盘

用户反馈「资产筹备生成的图本来就是生视频要用的参考，为什么还要到分镜摄制重新生成并引用」。核对代码后，真实情况是**三套口径**，而不是链路缺失：

| 阶段 | 原取材 | 上限 |
| --- | --- | --- |
| 资产筹备出定妆 | 角色三视图 → `asset_photos`（adopted） | — |
| 分镜出静帧 | `refimage::build_reference_set`：角色三视图**拼成 1 张**（`build_refsheet`）+ 场景 1 张 | 3 张 |
| 生视频（改前） | 另行手写的 `collect_video_refs`：本镜静帧 + 角色定妆**正面单张** | 6 张 |

即：三视图拼图本来就存在，但视频那条链路没用它，导致同一批资产在出图与生视频上取法不同，界面上也看不出「参考来自哪儿」。

### 7.2 改法

1. **统一取材**：`collect_video_refs(store, root, shot_id)` 改为复用 `refimage::build_reference_set`——角色三视图拼图（1 张）+ 场景（1 张），再加本镜静帧作为画面锚，去重后上限 6 张。
2. **锁顺序**：`build_reference_set` 内部自行加锁，因此 `video_generate_core` 的取材移到"读镜头那把锁释放之后"，避免同锁重入。
3. **命令加 app 参数**：`shot_video_refs` 需要 `AppHandle` 取 data root（拼图要落盘），签名改为 `(app, state, shot_id)`。
4. **界面讲清来源**：参考条按 `kind` 分组提示（本镜画面 / 资产·角色 / 资产·场景），并在徽章后标明「来自资产筹备」。
5. **手动补加保留**：`RefVideoRow` 的「＋ 添加参考视频」不动，作为显式覆盖入口。

### 7.3 播放器

`VideoPreviewModal` 里的原生 `<video controls>` 换成自绘控件 `VideoPlayer`：

- 点击画面播放/暂停；暂停时中央大按钮；
- 进度条可点击跳转，显示 `当前 / 总时长`；
- 音量、倍速（1× / 1.25× / 1.5× / 2×）、全屏；
- 键位：空格播放暂停、← → 快退/快进 5 秒；**切镜改 Shift + ← →**（或点胶片条），避免与快进冲突。

### 7.4 验收

- `cargo test --bin f2studio`：190 passed（含取材契约测试 2 条）。
- `npx tsc --noEmit`、`npx vite build`、`node --test`：全绿。
- 参考条数量与 `shot_video_refs` 一致；有资产参考时显示「来自资产筹备」。
- 视频预览无原生控件，进度/倍速/全屏可用。
