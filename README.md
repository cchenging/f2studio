# F2Studio

本地漫剧（AI 漫剧）生产流水线桌面应用：Tauri 2 + React 19 + TypeScript。
流程：风格 → 资产（锚点 + 定妆照）→ 分镜 → 出图 → 配音 → 生视频 → 合成。

> 本仓库不含 `docs/`（项目文档按约定不上传），也不含被 `.gitignore` 忽略的运行时数据（output/、temp/、*.db、日志）。
> 大体积二进制未上传；`src-tauri/resources/bin/ffmpeg.exe` 与 `ffprobe.exe` 为 release 打包依赖，见下方“二进制依赖”。

## 环境要求

- Node.js + pnpm（或 npm）
- Rust 工具链（MSVC，`rustup` 默认 windows-msvc target）
- Git for Windows（自带 mingw64）
- WebView2（Windows 11 自带）

## 本地启动

```powershell
# 1) 前端依赖
pnpm install

# 2) 前端构建（Tauri 会读取 dist/）
pnpm run build

# 3) 开发模式（PowerShell）
$env:PATH = "C:\Program Files\Git\mingw64\bin;$env:PATH"
cargo tauri dev
```

构建脚本 `build.cmd` 已内置把 `mingw64\bin` 加到 PATH 的步骤；不要用普通 `cargo build`，否则会因缺少gcc运行时报 `0xC0000139`。

## 二进制依赖（ffmpeg / ffprobe）

应用运行时需要 `ffmpeg.exe` 与 `ffprobe.exe`：

- 开发模式：放到 `src-tauri/resources/bin/`（程序会优先用这里）；
- release 打包：`tauri.conf.json` 会把 `resources/bin/ffmpeg.exe`、`ffprobe.exe` 打包进安装包；
- 也可依赖系统 PATH 或 `C:\ffmpeg\bin\`（见 `src-tauri/src/media.rs` 的查找顺序）。

下载：https://www.gyan.dev/ffmpeg/builds/ （essential 版约 100 MB）。下载后把 `bin/ffmpeg.exe`、`bin/ffprobe.exe` 放到 `src-tauri/resources/bin/`。

## 测试

```powershell
node --test scripts/tests/*.test.mjs
# Rust 测试：cargo test -- --test-threads=1
```

## 重要约定

- 不要用超过 `100 MB` 的单个文件走普通 git blob（会触发 GitHub 仓库规则），用 Git LFS 或外链。
- `ensure_columns` 做数据库增量迁移，不要手写 DROP/重建表。
- 强约束：风格未定不出资产；资产未就绪只出草案；草案不进合成；先分镜后补资产会换脸。