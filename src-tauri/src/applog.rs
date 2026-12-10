//! 崩溃与前端错误可观测：统一写 <root>/logs/f2studio.log。
//!
//! 之前应用"点一下就没了"，事后没有任何痕迹可查：
//! 既没有 panic hook，前端报错也只在 DevTools 里一闪而过。
//! 这里把两边的错误汇到同一份日志，方便定位「关预览导致退出」这类问题。
use serde_json::Value;

/// 日志根目录：由 main 在 setup 里用 media::data_dir 显式设置（与数据同根，即 data/logs），
/// 没设置时退「当前工作目录/data」。
static LOG_BASE: std::sync::OnceLock<std::path::PathBuf> = std::sync::OnceLock::new();

pub fn init(data_root: std::path::PathBuf) {
    let _ = LOG_BASE.set(data_root);
}

fn base_dir() -> std::path::PathBuf {
    if let Some(p) = LOG_BASE.get() {
        return p.clone();
    }
    let root = crate::storage::current_root();
    let base = if root.as_os_str().is_empty() {
        std::env::current_dir().unwrap_or_else(|_| std::path::PathBuf::from("."))
    } else {
        root
    };
    // 没初始化时也优先落在 data/logs（与数据同根），避免写到 exe 同级目录
    if base.file_name().and_then(|x| x.to_str()) == Some("data") {
        base
    } else {
        base.join("data")
    }
}

/// 日志文件路径：<数据根>/logs/f2studio.log
pub fn log_file() -> std::path::PathBuf {
    base_dir().join("logs").join("f2studio.log")
}

/// 业务事件日志：出图/配音/合成的开始、成功、失败都记一行，便于事后追溯。
/// ctx 传 JSON 字符串即可（任务 id、产物路径、错误摘要等）。
pub fn event(kind: &str, msg: &str, ctx: &str) {
    let line = if ctx.trim().is_empty() {
        format!("{} [EVENT][{kind}] {msg}", ts())
    } else {
        format!("{} [EVENT][{kind}] {msg} | {ctx}", ts())
    };
    append(&line);
}

/// 追加一行。用独立文件句柄直写，避免 panic 时去抢可能已中毒的全局锁。
pub fn append(line: &str) {
    let path = log_file();
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(&path) {
        use std::io::Write;
        let _ = writeln!(f, "{line}");
    }
}

fn ts() -> String {
    chrono::Local::now().format("%Y-%m-%dT%H:%M:%S%.3f").to_string()
}

/// 装 panic hook：把 payload / 位置 / 线程名 / backtrace 全部落盘。
pub fn install_panic_hook() {
    std::panic::set_hook(Box::new(|info| {
        let payload = info
            .payload()
            .downcast_ref::<&str>()
            .map(|s| (*s).to_string())
            .or_else(|| info.payload().downcast_ref::<String>().cloned())
            .unwrap_or_else(|| "unknown panic payload".to_string());
        let loc = info
            .location()
            .map(|l| format!("{}:{}:{}", l.file(), l.line(), l.column()))
            .unwrap_or_else(|| "unknown".to_string());
        let thread = std::thread::current().name().unwrap_or("unnamed").to_string();
        let bt = std::backtrace::Backtrace::force_capture();
        append(&format!(
            "{} [PANIC] thread={thread} at {loc} payload={payload}\nbacktrace:\n{bt}",
            ts()
        ));
        eprintln!("[PANIC] thread={thread} at {loc} payload={payload}");
    }));
}

/// 前端把 window.onerror / unhandledrejection 写进同一份日志。
#[tauri::command(rename_all = "snake_case")]
pub async fn app_log_append(level: String, message: String) -> Result<String, String> {
    let lv = level.trim().to_uppercase();
    append(&format!("{} [{}] {}", ts(), if lv.is_empty() { "ERROR".into() } else { lv }, message));
    Ok(log_file().to_string_lossy().to_string())
}

/// 日志文件路径（给前端提示「去这里看」）。
#[tauri::command(rename_all = "snake_case")]
pub async fn app_log_path() -> Result<String, String> {
    Ok(log_file().to_string_lossy().to_string())
}

/// 读取最后 N 行（设置页/排错用）。
#[tauri::command(rename_all = "snake_case")]
pub async fn app_log_tail(lines: Option<usize>) -> Result<Value, String> {
    let path = log_file();
    let n = lines.unwrap_or(120).clamp(10, 1000);
    let text = std::fs::read_to_string(&path).unwrap_or_default();
    let all: Vec<&str> = text.lines().collect();
    let start = all.len().saturating_sub(n);
    Ok(serde_json::json!({
        "path": path.to_string_lossy().to_string(),
        "lines": all[start..].join("\n"),
        "total_lines": all.len(),
    }))
}