---
AIGC:
    Label: "1"
    ContentProducer: 001191440300708461136T1XGW3
    ProduceID: c04373de377939f328909d8ee796ca5e_f942b13dff4311f1b7a2525400f8a581
    ReservedCode1: suEXRqHXfZRcPBfALTNDsyCBiCJ5gJDqApbhCGOz15YH3kogKFGAM67d80e88NwqsPTvHy0ihIgxM9kLHZB1bnXEypEby5Dv+nbAnoCbNIEc0rsRT886cJqn5dDDRd1ZuHhleoeKaw98az0la4sT+3hJQKKK/jynjB+OJ817BGUVxCgKbJQDvV7bjbo=
    ContentPropagator: 001191440300708461136T1XGW3
    PropagateID: c04373de377939f328909d8ee796ca5e_f942b13dff4311f1b7a2525400f8a581
    ReservedCode2: suEXRqHXfZRcPBfALTNDsyCBiCJ5gJDqApbhCGOz15YH3kogKFGAM67d80e88NwqsPTvHy0ihIgxM9kLHZB1bnXEypEby5Dv+nbAnoCbNIEc0rsRT886cJqn5dDDRd1ZuHhleoeKaw98az0la4sT+3hJQKKK/jynjB+OJ817BGUVxCgKbJQDvV7bjbo=
---

# F2Studio 接力文档（2026-12-24）

> 上一份交接：`F2Studio-handoff-20261222.md`（P3 拆分收口）
> 本轮主题：**外部代码审计后的分批整改**（P0 → 安全面 → 质量 → 工程卫生）
> 分支：`fix/wip-p0-hardening`，起点 `065a728`，共 9 个提交，工作区干净
> 注意：`docs/` 已按老板要求移出 git 跟踪（文件仍在磁盘），本文档不会进版本库

## 1. 一句话现状

审计报告的 P0 与 P1 全部闭环，安全面完成三项（9222 端口、netfetch 白名单+SSRF、CSP），工程卫生完成两项。P2 还剩锁包与大文件清理两项等你拍板。当前门禁：`tsc` 0 错误、JS 单测 105 passed、`cargo test` 190 passed、release 构建通过。

## 2. 提交清单

| 提交 | 内容 |
| --- | --- |
| `798cc87` | P0 六项 + 安全面 + 前端竞态修复（合并提交） |
| `22a2d35` | 工程卫生：build.cmd / 测试脚本 / README / 文档元数据 |
| `1983e1d` | docs 与大二进制移出 git 跟踪 |
| `09058c1` | 启用 CSP 最小可用策略；修正参考图报错文案 |
| `e0ca48d` | 落盘原文按行脱敏；ffmpeg 滤镜路径补 `%` 转义 |
| `594f923` | 资产出图任务重试按 asset_id 分流；切换存储根改为「验证→落配置→切连接」 |
| `0589ad7` | Esc 让位给高层浮层 |
| `57cfc26` | 五处异步 effect 补 alive 守卫 |
| `9ba87c0` | 7 个测试脚本改用 node 直调 esbuild JS 入口 |

## 3. P0：会直接导致功能失效的问题

| 问题 | 改法 | 落点 |
| --- | --- | --- |
| `project_backup` 命令实现了但没注册，设置页备份必然 command not found | `generate_handler!` 补注册 | `main.rs` |
| `schema_for("shot")` 缺 `props`，严格 tool-calling 下会被拒或丢字段 | schema 补 props 数组声明 | `contract.rs` |
| 批量生视频仍按「必须绑角色 + 有图无视频」置灰，与新流程矛盾 | 门槛统一为「只跳已有视频的镜」，文案改为「参考来自角色/场景/道具资产」 | `SbToolbar.tsx` |
| 视频通道被静默劫持：找到参考图就抢用 Reference 通道 | 三级顺序：显式选中 > 默认通道（若本身支持参考）> 才回落 Reference | `media.rs` `pick_video_cfg_in` |
| gender/role 从未落库 | 定位到真相：前端**从未调用 `cast` 场景**，自动分析走 `setting`；给 setting 的 prompt 补 gender 与 role 枚举、schema 补声明、落库写 gender | `llm.rs` / `contract.rs` / `pipeline/setting.ts` |
| 场景/道具条目无法删除 | 软删 `deleted_at` + 引用提示 + 列表过滤；`character`/`location`/`prop` 三表加列 | `db.rs` / `useLiteDrawer.ts` / `useLiteList.ts` |

## 4. 安全面

| 项 | 改法 | 验证 |
| --- | --- | --- |
| release 带 `--remote-debugging-port=9222` | 从 `tauri.conf.json` 移除 | JSON 语法校验 + 构建通过 |
| 前端可发起任意 HTTP GET | `netfetch` 加域名白名单（百度榜单、zongyimi）+ 拒绝回环/内网（SSRF） | `cargo check` |
| `csp: null` | 最小可用策略：`default-src 'self'` + 仅允许 self 脚本、内联样式、`asset:` 图片媒体、`ipc:` 通信 | **实测截图**：界面正常、图片正常、图标字体正常、无报错 |

## 5. 质量（P1）

| 问题 | 改法 |
| --- | --- |
| `jobEvents` 并发重复监听、前一个 unlisten 泄漏 | `attached` 改为 listen 成功后才置位，并用 in-flight promise 复用同一次注册 |
| `VideoPlayer` 与弹窗抢 Shift+←/→ | 播放器遇到 `shiftKey` 直接 return，切镜键归弹窗 |
| 灯箱用原始下标打开，空路径时索引错位 | 改为按 `src` 反查索引（`RefPreview`） |
| 预览弹窗第 0 镜面包屑消失、`at===-1` 出现 `0 / N` | 改 `!= null` 判断；计数与翻页按钮在 `at < 0` 时禁用 |
| 参考类型与文案不一致 | 类型统一为 `cast / scene / prop`；报错文案从「先给本镜出静帧」改为「先给角色定妆、场景图或绑定道具」 |
| 五处异步 effect 缺 `alive` 守卫 | 统一加 `let alive` + 写前判断 + 清理函数（选角音色、合成 BGM、三处通道列表） |
| Esc 模态层叠：关灯箱会连带关底层编辑器 | 新增 `lib/overlay.ts` 的 `hasOverlayOpen()`，Modal/Lightbox 打 `data-f2-overlay` 标记，四处底层 Esc 监听让位 |
| `task_retry` 对资产出图任务传空 shot_id | 按请求快照分流：有 `asset_id` 走 `asset_image_generate` |
| `dump_raw` 注释称脱敏实为原样落盘 | 加 `redact()`，按行掩码 `Authorization: Bearer`、`api_key`、`sk-` |
| ffmpeg 滤镜路径漏 `%` 转义 | `ffmpeg_filter_path` 补 `\%` |
| `storage_set_root` 先切连接后写配置 | 改为先验证新库能打开 → 再落配置 → 最后切连接 |

## 6. 工程卫生

| 项 | 改法 |
| --- | --- |
| `build.cmd` 写死 `C:\Users\cchenging\...`，且只 cargo build | 自动探测 WinGet 目录、支持 `MINGW_BIN` 覆盖、先 `vite build` 再 `cargo build` |
| `test:unit` 只列 9 个文件，漏跑 | 改为 `scripts/tests/*.test.mjs` 通配 |
| README 说「不含 docs/」「用 MSVC」 | 更正为「docs 强跟踪」与「GNU 工具链 + mingw binutils」 |
| 22 个 md 带 AIGC 元数据会随安装包发布 | 全部清理（含 3 个运行时技能 md） |
| 7 个测试脚本用 `npx esbuild`，PowerShell 策略下必失败 | 统一为 `node node_modules/esbuild/bin/esbuild` |
| docs 与两个 110MB 二进制在仓库里 | `git rm --cached` 移出跟踪（磁盘保留），删掉未生效的 LFS 声明 |

## 7. 我做主的决定（都需要知情）

1. **CSP 与 `assetProtocol.scope` 的处理**：CSP 已按最小可用策略启用并实测；`assetProtocol.scope` 仍为 `["**"]` 未收窄——存储根可由用户指向任意目录，收窄会导致换根后所有图片打不开。代价：本地文件读取范围仍宽。
2. **LFS 迁移不执行**：重写 git 历史不可逆且需推送配合。代价：历史里仍有两个 110MB blob，推 GitHub 会失败；需 `git filter-repo` 或 `git lfs migrate import` 才能根治。
3. **本地 1.85GB 可回收产物未清理**：`target` 13.15GB / `target_ck` 1.45GB / `.nm_old` 131MB / 旧日志。删了下次构建要重编十几分钟。
4. **`pnpm-lock` 未重新生成**：本机无 pnpm，改锁文件必须实跑一次 `pnpm install` 验证，不凭猜。

## 8. 尚未完成

| 项 | 说明 |
| --- | --- |
| `pnpm-lock` 缺 `@tauri-apps/plugin-dialog` | 需装 pnpm 后 `pnpm install` 重建，或干脆统一用 npm 并删掉 pnpm 锁 |
| 本地磁盘约 1.85GB 可回收产物 | 等你确认删 |
| git 历史里的两个 110MB 二进制 | 需历史重写，不可逆，等你确认 |
| 角色卡结构化（性别/上装/下装/鞋） | 上一轮已确认方案但未实施：`appearance` 拆分结构化字段、anchor 强制写全上下装与鞋、三视图加「服装完整」约束 |
| `detachJobEventBridge` 无人调用、`task_cancel` 无取消令牌 | 审计残留小项，影响面小 |

## 9. 接手时先看什么

- 本轮改动的核心文件：`src-tauri/src/media.rs`（通道选择与取材）、`task.rs`（重试与脱敏）、`storage.rs`（存储根切换顺序）、`src/lib/jobEvents.ts`（事件桥）、`src/lib/overlay.ts`（浮层层级）。
- 门禁四件套：`npx tsc --noEmit`、`node --test scripts/tests/*.test.mjs`（或 `npm run test:unit`）、`cargo test --bin f2studio`、`cargo build --release --bins`。
- 打 release 前记得：`vite build` 必须先跑（Tauri 会把 dist 内嵌进二进制），`build.cmd` 已替你做了这件事。
- 新的存储根切换逻辑：配置写失败会整体中止，不会留下「内存指向新库、磁盘记着旧根」的半切换状态。
*（内容由AI生成，仅供参考）*
