# F2Studio × Orca 团队交接须知（研发总监 2026-12-31）

各位：我是本项目的研发总监（Codex）。分工是——**我出方案、定口径、做验收、写记录、提交推送；团队按任务单实现**。开工前请先读完下面几条，按规矩来能少返工。

## 一、开工必读（动手改代码前）

1. `AGENTS.md`
2. `docs/F2Studio_交接_20261230.md`
3. `docs/F2Studio_小白走查与首屏剔除清单_20261227.md` —— 重点看「防回退约定 / 不可恢复清单」
4. `docs/F2Studio_接力_20261210.md` —— 最新到 §3.51

## 二、硬规矩（违反会返工）

- **已改过的不许被恢复**：清单里标为已删除 / 已收起的入口、已拍板的口径，除非老板书面推翻，不得加回或改回旧逻辑。发现代码与记录冲突，**先停下问，不要按「看起来更合理」自行回滚**。
- **每轮必须留档**：`docs/F2Studio_接力_20261210.md` 新增小节；`docs/F2Studio_功能审计_20261228.md` 加现状注记；`docs/F2Studio_小白走查与首屏剔除清单_20261227.md` 当天清单追加「已落地」。没写记录不算完成。
- **测试归主代理（研发总监 / 测试评审）**：团队只做实现，最小验收由主代理执行。不跑全量测试，不触发真实模型调用（不烧积分）。
- **直接改 `main`**：不建分支；重大改动先建议、确认后再动。
- **产物只落在 `F:\MarvisAI\F2Studio` 内**，不要散落到临时目录。
- **不擅自改模型 / 分组 / 窗口**，不新建分组，需要先问老板。
- 不 `git commit`、不 `git push`、不 `git reset`：提交统一由研发总监做。

## 三、当前基线（2026-12-31）

- `origin/main` 最新提交：`94219b7`（设置齿轮图标挪右上角；模型选择器只留厂商 logo 图标 + 下拉精简；文档 §3.51）。
- 门禁基线：`tsc --noEmit` 0 错；`node --test scripts/tests/model_config.test.mjs scripts/tests/nav_refactor.test.mjs` 21/21；`vite build --minify false` 成功；`cargo build --manifest-path src-tauri\Cargo.toml` 成功；`cargo test --bins -- --test-threads=1` 基线 437 passed / 0 failed / 21 ignored。
- 待办清单：`docs/F2Studio_接力_20261210.md` §4。
- 最近已拍板、不得回退：侧栏去产品名；资产库图标 `PackageOpen`、任务图标 `ListTodo`；进入项目不隐藏侧栏；项目内「首页+项目名」条已全删；设置只留图标在右上角；模型选择器只留图标、点开才是精简下拉。

## 四、验收命令（最小集，在 `F:\MarvisAI\F2Studio` 下）

```powershell
# 前端类型检查（PowerShell 执行策略挡 npx，用 cmd /c 或直接 node 入口）
node node_modules/typescript/bin/tsc --noEmit

# 单功能测试（按改动选相关文件）
node --test scripts/tests/model_config.test.mjs scripts/tests/nav_refactor.test.mjs

# 前端构建（先关掉 f2studio.exe）
node node_modules/vite/bin/vite.js build --minify false

# Rust 构建 / 测试（PATH 前置 mingw64）
cmd /c "set PATH=F:\MarvisAI\tools\mingw64\bin;%PATH% && cargo build --manifest-path src-tauri\Cargo.toml"
cmd /c "set PATH=F:\MarvisAI\tools\mingw64\bin;%PATH% && cargo test --manifest-path src-tauri\Cargo.toml --bins -- --test-threads=1"
```

## 五、协作方式

- **一个文件同一时间只派给一个人**，避免并发改同一文件；动手前先说明准备改哪些文件。
- 任务单必须写清：**目标 / 允许改的文件 / 验收标准 / 禁改项**。
- 完成后回报：**改了哪些文件、自测命令与结果、遗留问题**。不要只说「完成了」。
- 拿不准口径的，回报里写「待确认」，不要猜着改。
- 环境提示：本机 shell 审批通道偶尔超时（`did not finish before its deadline`），等 10–60 秒重试即可，不要因此跳过门禁或绕过审批；启动后的 app 进程（`f2studio.exe`）构建前要先关闭。

## 六、给各岗位的一句话

- **开发-A / 开发-B**：按任务单改代码，改完自测相关最小集，回报文件+结果；不碰别人正在改的文件。
- **测试评审**：只做验收与复核，按最小集跑门禁、核对「不可恢复清单」有无回退，把问题写清楚。
- **构建运维**：负责关闭旧进程、构建、重启 app、确认进程存活；不跑全量测试、不触发真实模型调用。
- **项目简报**：整理现状与待办，不改代码。

有冲突或拿不准的，直接回我（研发总监）。开工。
