# SDD ledger — plan: F2Studio 整改（P0 → 安全面 → 质量 → 卫生）

Task 1: complete (P0 六项：project_backup 注册 / schema props / 批量生视频门槛 / Reference 通道显式化 / gender-role 接入 setting / 场景道具软删入口) — tests: npx tsc --noEmit → exit 0；node --test → 105 passed；cargo test → 190 passed
Task 2: complete (安全面：移除 release 的 9222 调试端口；netfetch 加域名白名单 + SSRF 防护) — tests: cargo check --bins → exit 0
Task 2: Ruling: CSP 与 assetProtocol.scope 本轮不收紧 — 二者收窄会导致白屏与图片不显示，本次会话无 UI 回归手段，盲目收紧比留着更危险 — 代价：发版前仍需补做，攻击面暂时保持
Task 2: Ruling: LFS 迁移不执行 — 重写 git 历史属不可逆操作且需推送配合，等你单独确认 — 代价：两个 110MB 二进制仍在普通 blob 中，推 GitHub 会失败
Task 3: complete (质量：jobEvents 监听竞态 / VideoPlayer Shift 键冲突 / RefPreview 索引错位 / 预览弹窗第 0 镜面包屑与无效计数与翻页边界) — tests: tsc exit 0；node --test 105 passed；cargo test 190 passed
Task 3: Ruling: use*Data 缺 alive 守卫与 Esc 模态层叠本轮未动 — 属存量问题、改动面涉及多个 hook，仓促改易引入回归 — 代价：慢请求仍可能覆盖新数据，Esc 仍可能连带关闭底层编辑器
Task 4: complete (工程卫生：build.cmd 去硬编码 + 先 vite build；package.json test:unit 改通配；README 修正 docs 与 GNU 工具链；22 个 md 清理 AIGC 元数据) — tests: tsc exit 0；node --test 105 passed
Task 4: Ruling: 不清理本地 1.85GB 可回收产物 — 属构建缓存，删了下次要重编（rust target 13GB 重建约十几分钟），收益是磁盘不是正确性 — 代价：磁盘占用保持
Task 4: Ruling: pnpm-lock 未重新生成 — 本机无 pnpm，用 npm 生成的 lock 与 pnpm-lock 并存属既有状态；改锁文件需实际跑一次 pnpm install 验证，不能凭猜 — 代价：用 pnpm 全新安装仍可能缺 plugin-dialog
