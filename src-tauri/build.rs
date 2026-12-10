//! 构建脚本：定位 GNU 资源编译器（windres）并编译 exe 资源（图标 / 版本信息 / 应用清单）。
//!
//! 背景：本工程使用 x86_64-pc-windows-gnu 工具链。tauri-build 经 tauri-winres ->
//! embed-resource 调用 windres 生成 resource.a，其中包含 RT_MANIFEST 应用清单。
//! exe 静态导入 comctl32!TaskDialogIndirect，该导出只在 Common-Controls v6 中存在；
//! Windows 仅在进程带「依赖 Common-Controls 6.0.0.0」的应用清单时才激活 v6，
//! 一旦清单缺失，加载器绑定到 System32 的 v5.82，进程在入口点之前就以
//! 0xC0000139 (STATUS_ENTRYPOINT_NOT_FOUND) 退出。所以资源编译失败必须让构建失败，
//! 不能吞掉——那正是「编译成功、双击即崩」的成因。

use std::env;
use std::path::{Path, PathBuf};
use std::process::Command;

const WINDRES_NAMES: [&str; 3] = ["windres", "x86_64-w64-mingw32-windres", "llvm-windres"];

fn main() {
    let target_os = env::var("CARGO_CFG_TARGET_OS").unwrap_or_default();
    let target_env = env::var("CARGO_CFG_TARGET_ENV").unwrap_or_default();

    println!("cargo:rerun-if-changed=build.rs");
    println!("cargo:rerun-if-env-changed=WINDRES");
    println!("cargo:rerun-if-env-changed=RC");
    println!("cargo:rerun-if-env-changed=PATH");

    if target_os == "windows" && target_env == "gnu" {
        match resolve_windres() {
            Some(exe) => expose_toolchain(&exe),
            None => panic!("{}", missing_windres_help()),
        }
    }

    // 资源编译（图标 / 版本信息 / RT_MANIFEST）失败时 tauri-build 会 panic，
    // 这里不做任何 catch：构建必须硬失败，避免产出缺少清单的不可启动 exe。
    tauri_build::build();
}

/// 能被正常执行的资源编译器才算可用（防止命中同名但损坏/不兼容的 exe）。
fn is_usable(exe: &Path) -> bool {
    if !exe.is_file() {
        return false;
    }
    Command::new(exe)
        .arg("--version")
        .output()
        .map(|out| out.status.success())
        .unwrap_or(false)
}

fn path_dirs() -> Vec<PathBuf> {
    env::var_os("PATH")
        .map(|v| env::split_paths(&v).collect())
        .unwrap_or_default()
}

/// 逐个目录按候选名查找 windres。
fn search_dirs(dirs: &[PathBuf]) -> Option<PathBuf> {
    for dir in dirs {
        for name in WINDRES_NAMES {
            let cand = dir.join(format!("{name}.exe"));
            if is_usable(&cand) {
                return Some(cand);
            }
        }
    }
    None
}

/// 项目内自带工具链与常见安装位置（不依赖 PATH 配置）。
fn known_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    if let Ok(manifest_dir) = env::var("CARGO_MANIFEST_DIR") {
        let mut cur: &Path = Path::new(&manifest_dir);
        for _ in 0..3 {
            match cur.parent() {
                Some(parent) => {
                    cur = parent;
                    dirs.push(parent.join("tools").join("mingw64").join("bin"));
                }
                None => break,
            }
        }
    }
    for base in [
        r"C:\msys64\mingw64\bin",
        r"C:\msys64\clang64\bin",
        r"C:\msys64\ucrt64\bin",
        r"C:\mingw64\bin",
        r"C:\mingw-w64\bin",
        r"C:\Program Files\LLVM\bin",
    ] {
        dirs.push(PathBuf::from(base));
    }
    dirs
}

fn resolve_windres() -> Option<PathBuf> {
    // 1) 显式指定优先（WINDRES 环境变量）
    if let Some(custom) = env::var_os("WINDRES") {
        let p = PathBuf::from(custom);
        if is_usable(&p) {
            return Some(p);
        }
        println!(
            "cargo:warning=WINDRES 指向的路径不可用（{}），回退到自动探测",
            p.display()
        );
    }
    // 2) PATH 中已有的 windres
    if let Some(found) = search_dirs(&path_dirs()) {
        return Some(found);
    }
    // 3) 项目自带工具链 / 常见安装目录
    if let Some(found) = search_dirs(&known_dirs()) {
        return Some(found);
    }
    // 4) 直接按命令名探测（依赖 PATHEXT 解析）
    for name in WINDRES_NAMES {
        let p = PathBuf::from(name);
        if is_usable(&p) {
            return Some(p);
        }
    }
    None
}

/// 让 tauri-winres / embed-resource 找到刚探测到的编译器：
/// 把其所在目录前置到本 build script 进程的 PATH（子进程继承，可找到 gcc/cpp/as），
/// 同时写入 embed-resource 支持的 RC_<target> / RC 变量。
fn expose_toolchain(exe: &Path) {
    if let Some(dir) = exe.parent() {
        let mut dirs = vec![dir.to_path_buf()];
        dirs.extend(path_dirs().into_iter().filter(|d| d != dir));
        match env::join_paths(dirs) {
            Ok(joined) => env::set_var("PATH", joined),
            Err(err) => println!("cargo:warning=合并 PATH 失败（{err}），仅依赖 RC 变量"),
        }
    }

    let target = env::var("TARGET").unwrap_or_else(|_| "x86_64-pc-windows-gnu".to_string());
    env::set_var(format!("RC_{target}"), exe);
    env::set_var(format!("RC_{}", target.replace('-', "_")), exe);
    env::set_var("RC", exe);

    println!(
        "cargo:warning=资源编译器（含应用清单 RT_MANIFEST）：{}",
        exe.display()
    );
}

fn missing_windres_help() -> String {
    format!(
        "未找到可用的资源编译器 windres，构建已中止。\n\
         \n\
         缺少 windres 会导致 exe 没有 RT_MANIFEST 应用清单；而 exe 静态导入了\n\
         comctl32!TaskDialogIndirect（仅 Common-Controls v6 提供），无清单时加载器\n\
         绑定 v5.82，程序会在入口点之前直接以 0xC0000139 退出，双击表现为闪退。\n\
         因此这里不再像过去那样只打印一行 warning 就继续构建。\n\
         \n\
         解决办法（任选其一，无需安装新软件的前提是复用已有 mingw-w64 工具链）：\n\
         1) 本机若已有 mingw-w64，把它的 bin 目录加入 PATH，或设置环境变量\n\
            WINDRES=<windres.exe 绝对路径>，然后重新构建；\n\
         2) 已探测但未命中时，可直接指定：\n\
            set WINDRES=F:\\MarvisAI\\tools\\mingw64\\bin\\windres.exe\n\
            cargo build --bins\n\
         3) 改用 msvc 工具链（stable-x86_64-pc-windows-msvc + VS Build Tools 的 rc.exe）。"
    )
}