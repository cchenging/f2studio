//! G-15 环境体检：启动时校验合成组件、磁盘空间与工程数据库完整性。
//!
//! 本模块只负责产出**事实**（工具是否可运行、磁盘剩余字节、`PRAGMA integrity_check` 结果），
//! 中文结论与修复动作统一由前端 `src/lib/envcheck.ts` 生成（与 G-14 同口径：
//! 同一项异常在全站只有一句结论 + 一个修复动作，不在界面各处各写一套）。
//!
//! 检查范围与判定：
//! 1. ffmpeg：不可用则无法合成/转码（失败）；
//! 2. ffprobe：不可用则真实时长退回兜底估算（告警，不阻断合成）；
//! 3. 数据目录所在磁盘剩余空间：由前端按阈值给出告警/失败；
//! 4. project.db：用只读连接跑 `PRAGMA integrity_check`，不修改库；若被其他连接占用返回 busy
//!    （前端标「待确认」），不误判成损坏。
//!
//! 日志只写「哪项正常/异常 + 容量」，不写绝对路径与文件名。

use rusqlite::{Connection, ErrorCode, OpenFlags};
use serde_json::{json, Value};
use std::path::Path;
use std::process::Command;
use std::time::Duration;
use tauri::State;

/// `PRAGMA integrity_check` 最多回传的异常行数（其余只影响展示，不影响判定）
const INTEGRITY_MAX_LINES: usize = 5;

/// 完整性检查结果：区分「正常 / 发现损坏 / 被占用 / 打不开」
#[derive(Debug, Clone, PartialEq)]
pub enum IntegrityOutcome {
    Ok,
    Errors(Vec<String>),
    Busy(String),
    Failed(String),
}

fn classify_db_error(e: rusqlite::Error) -> IntegrityOutcome {
    match e {
        rusqlite::Error::SqliteFailure(f, _)
            if matches!(f.code, ErrorCode::DatabaseBusy | ErrorCode::DatabaseLocked) =>
        {
            IntegrityOutcome::Busy("数据库正被其他连接占用，未能完成完整性检查".into())
        }
        other => IntegrityOutcome::Failed(format!("打开或读取数据库失败：{other}")),
    }
}

/// 只读运行 `PRAGMA integrity_check`。绝不写库，也不触发任何迁移。
pub fn integrity_check(path: &Path) -> IntegrityOutcome {
    if !path.is_file() {
        return IntegrityOutcome::Failed("数据库文件不存在".into());
    }
    let flags = OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX;
    let conn = match Connection::open_with_flags(path, flags) {
        Ok(c) => c,
        Err(e) => return classify_db_error(e),
    };
    let _ = conn.busy_timeout(Duration::from_millis(3_000));
    let mut stmt = match conn.prepare("PRAGMA integrity_check") {
        Ok(s) => s,
        Err(e) => return classify_db_error(e),
    };
    let rows = match stmt.query_map([], |row| row.get::<_, String>(0)) {
        Ok(r) => r,
        Err(e) => return classify_db_error(e),
    };
    let mut lines: Vec<String> = Vec::new();
    for r in rows {
        match r {
            Ok(v) => lines.push(v),
            Err(e) => return classify_db_error(e),
        }
    }
    if lines.len() == 1 && lines[0].trim().eq_ignore_ascii_case("ok") {
        IntegrityOutcome::Ok
    } else if lines.is_empty() {
        IntegrityOutcome::Failed("完整性检查没有返回结果".into())
    } else {
        lines.truncate(INTEGRITY_MAX_LINES);
        IntegrityOutcome::Errors(lines)
    }
}

/// 运行一个可执行文件的 `-version`，取第一行版本信息。
fn probe_tool(exe: &str) -> Value {
    match Command::new(exe).arg("-version").output() {
        Ok(out) if out.status.success() => {
            let line = String::from_utf8_lossy(&out.stdout)
                .lines()
                .next()
                .unwrap_or("")
                .trim()
                .to_string();
            json!({ "ok": true, "version": line, "path": exe, "error": "" })
        }
        Ok(out) => json!({
            "ok": false,
            "version": "",
            "path": exe,
            "error": format!("退出码 {:?}", out.status.code()),
        }),
        Err(e) => json!({
            "ok": false,
            "version": "",
            "path": exe,
            "error": format!("无法启动：{e}"),
        }),
    }
}

/// 把路径归一成盘符标签（`F:`）；UNC 或非盘符路径返回空串，由前端用通用称呼。
fn drive_label(p: &Path) -> String {
    let s = p.to_string_lossy();
    let b = s.as_bytes();
    if b.len() >= 2 && b[1] == b':' && b[0].is_ascii_alphabetic() {
        return format!("{}:", (b[0] as char).to_ascii_uppercase());
    }
    String::new()
}

/// 读目录所在卷的 (可用字节, 总字节)。
#[cfg(windows)]
fn disk_free(dir: &Path) -> Result<(u64, u64), String> {
    use std::os::windows::ffi::OsStrExt;
    #[link(name = "kernel32")]
    extern "system" {
        #[link_name = "GetDiskFreeSpaceExW"]
        fn get_disk_free_space_ex_w(
            lp_directory_name: *const u16,
            lp_free_bytes_available_to_caller: *mut u64,
            lp_total_number_of_bytes: *mut u64,
            lp_total_number_of_free_bytes: *mut u64,
        ) -> i32;
    }
    let mut wide: Vec<u16> = dir.as_os_str().encode_wide().collect();
    wide.push(0);
    let mut avail: u64 = 0;
    let mut total: u64 = 0;
    let mut free: u64 = 0;
    let ok = unsafe {
        get_disk_free_space_ex_w(wide.as_ptr(), &mut avail, &mut total, &mut free)
    };
    if ok == 0 {
        return Err(std::io::Error::last_os_error().to_string());
    }
    Ok((avail, total))
}

#[cfg(not(windows))]
fn disk_free(_dir: &Path) -> Result<(u64, u64), String> {
    Err("当前平台不支持读取磁盘剩余空间".into())
}

fn disk_fact(root: &Path) -> Value {
    // 根目录可能尚未建立：向上找到最近存在的祖先再取卷
    let mut probe = root.to_path_buf();
    while !probe.exists() {
        match probe.parent() {
            Some(p) if p != probe => probe = p.to_path_buf(),
            _ => break,
        }
    }
    let drive = drive_label(&probe);
    match disk_free(&probe) {
        Ok((free, total)) => json!({
            "ok": true,
            "drive": drive,
            "free_bytes": free,
            "total_bytes": total,
            "error": "",
        }),
        Err(e) => json!({
            "ok": false,
            "drive": drive,
            "free_bytes": 0u64,
            "total_bytes": 0u64,
            "error": e,
        }),
    }
}

fn db_fact(path: &Path) -> Value {
    let bytes = std::fs::metadata(path).map(|m| m.len()).unwrap_or(0);
    match integrity_check(path) {
        IntegrityOutcome::Ok => json!({
            "ok": true,
            "bytes": bytes,
            "integrity": "ok",
            "error": "",
            "busy": false,
        }),
        IntegrityOutcome::Errors(lines) => json!({
            "ok": false,
            "bytes": bytes,
            "integrity": lines.join("；"),
            "error": "",
            "busy": false,
        }),
        IntegrityOutcome::Busy(msg) => json!({
            "ok": false,
            "bytes": bytes,
            "integrity": "",
            "error": msg,
            "busy": true,
        }),
        IntegrityOutcome::Failed(msg) => json!({
            "ok": false,
            "bytes": bytes,
            "integrity": "",
            "error": msg,
            "busy": false,
        }),
    }
}

/// 汇总四类事实（同步，可放进阻塞任务）。
pub fn collect_facts(db_path: &Path, data_root: &Path) -> Value {
    let ffmpeg = probe_tool(&crate::media::ffmpeg_bin());
    let ffprobe = probe_tool(&crate::media::ffprobe_bin());
    let disk = disk_fact(data_root);
    let db = db_fact(db_path);
    json!({
        "ffmpeg": ffmpeg,
        "ffprobe": ffprobe,
        "disk": disk,
        "db": db,
        "checked_at": chrono::Local::now().to_rfc3339(),
    })
}

/// 体检结果写一行日志：只记状态与容量，不记路径/文件名。
fn log_facts(f: &Value) {
    let mark = |key: &str| -> &'static str {
        if f[key]["ok"].as_bool() == Some(true) {
            "ok"
        } else if f[key]["busy"].as_bool() == Some(true) {
            "busy"
        } else {
            "检查未通过"
        }
    };
    let free_gb = f["disk"]["free_bytes"].as_u64().unwrap_or(0) as f64 / (1024.0 * 1024.0 * 1024.0);
    crate::storage::log_line(&format!(
        "环境体检：ffmpeg={} ffprobe={} 磁盘可用={:.1}GB 数据库完整性={}",
        mark("ffmpeg"),
        mark("ffprobe"),
        free_gb,
        mark("db")
    ));
}

/// G-15：环境体检（只读，不写库，只读实例也可执行）。
#[tauri::command(rename_all = "snake_case")]
pub async fn env_check(dbpath: State<'_, crate::DbPath>) -> Result<Value, String> {
    let db_path = dbpath
        .0
        .lock()
        .map(|g| g.clone())
        .map_err(|_| "读取数据库路径失败".to_string())?;
    let root = {
        let r = crate::storage::current_root();
        if r.as_os_str().is_empty() {
            Path::new(&db_path)
                .parent()
                .map(|p| p.to_path_buf())
                .unwrap_or_default()
        } else {
            r
        }
    };
    tauri::async_runtime::spawn_blocking(move || {
        let facts = collect_facts(Path::new(&db_path), &root);
        log_facts(&facts);
        facts
    })
    .await
    .map_err(|e| format!("环境体检任务失败：{e}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn tmp_dir(tag: &str) -> PathBuf {
        let p = std::env::temp_dir().join(format!(
            "f2_env_{tag}_{}_{}",
            std::process::id(),
            chrono::Local::now().timestamp_nanos_opt().unwrap_or(0)
        ));
        std::fs::create_dir_all(&p).unwrap();
        p
    }

    #[test]
    fn integrity_check_passes_on_healthy_db() {
        let dir = tmp_dir("healthy");
        let db = dir.join("project.db");
        {
            let conn = Connection::open(&db).unwrap();
            conn.execute_batch(
                "PRAGMA journal_mode=WAL; CREATE TABLE t(a TEXT); INSERT INTO t VALUES('x');",
            )
            .unwrap();
        }
        assert_eq!(integrity_check(&db), IntegrityOutcome::Ok);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn integrity_check_reports_missing_and_garbage_files() {
        let dir = tmp_dir("bad");
        let missing = dir.join("nope.db");
        match integrity_check(&missing) {
            IntegrityOutcome::Failed(msg) => assert!(msg.contains("不存在"), "缺文件应说清原因：{msg}"),
            other => panic!("缺文件不该判成正常：{other:?}"),
        }
        let junk = dir.join("junk.db");
        std::fs::write(&junk, b"this is definitely not a sqlite database file").unwrap();
        match integrity_check(&junk) {
            IntegrityOutcome::Failed(msg) => assert!(!msg.is_empty()),
            other => panic!("非数据库文件必须判定异常：{other:?}"),
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn disk_free_reads_current_volume() {
        let dir = tmp_dir("disk");
        let v = disk_fact(&dir);
        assert_eq!(v["ok"], json!(true), "本机磁盘空间应可读：{v}");
        assert!(v["free_bytes"].as_u64().unwrap_or(0) > 0);
        assert!(v["total_bytes"].as_u64().unwrap_or(0) >= v["free_bytes"].as_u64().unwrap_or(0));
        // 盘符标签：Windows 下 temp 目录必有盘符
        assert!(v["drive"].as_str().unwrap_or("").ends_with(':'));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn tool_probe_reports_missing_executable() {
        let v = probe_tool("f2studio_definitely_missing_tool_xyz");
        assert_eq!(v["ok"], json!(false));
        assert!(!v["error"].as_str().unwrap_or("").is_empty());
        // 不把异常当成功，也不 panic
        assert_eq!(v["version"], json!(""));
    }

    #[test]
    fn drive_label_normalizes_letter() {
        assert_eq!(drive_label(Path::new(r"f:\data\project")), "F:");
        assert_eq!(drive_label(Path::new("/tmp/x")), "");
    }
}
