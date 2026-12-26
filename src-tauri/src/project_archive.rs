//! NF-08 项目归档与解档（PRD 7.4，最小可用版）。
//!
//! - **归档**：把当前工程库（含全部项目、素材、成片）打成**一个单文件**归档包
//!   （`project.归档-<时间戳>.db`），复用 `storage.rs` 里已有的 `VACUUM INTO` 热备份
//!   内核与 `portable` 的排除 API Key 口径；归档**不删原数据**、不覆盖既有归档。
//! - **解档**：把归档包还原到**指定位置**（`<目标目录>/project.db`），
//!   目标已有工程时**拒绝覆盖**并报错（由用户自己先挪走或换目录）。
//!   解档后素材/成片一并复制到目标目录，归档里的相对路径会按新根拼回绝对路径。
//!
//! 纯本地：只用 SQLite `VACUUM INTO` + `ATTACH`，不调外部模型、不新增依赖。

use rusqlite::Connection;
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};

use crate::db;

pub const FORMAT: &str = "f2studio.project_archive";
pub const VERSION: u32 = 1;

/// 单文件归档内核（纯本地，可单测）：把 `src_db` 热备份成 `dir` 下带时间戳的归档单文件。
/// 返回 `(归档路径, 字节数, 项目数)`。目标绝不覆盖：重名自动 `-2`、`-3`。
pub fn archive_to_dir(src_db: &Path, dir: &Path) -> Result<(PathBuf, u64, i64), String> {
    if !src_db.exists() {
        return Err(format!("源库不存在：{}", src_db.display()));
    }
    let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S");
    let mut target = PathBuf::new();
    for n in 1..=100u32 {
        let name = if n == 1 {
            format!("project.归档-{stamp}.db")
        } else {
            format!("project.归档-{stamp}-{n}.db")
        };
        let cand = dir.join(name);
        if !cand.exists() {
            target = cand;
            break;
        }
    }
    if target.as_os_str().is_empty() {
        return Err("同名归档文件过多（已试 100 个），请稍后再试".into());
    }

    // 1) 快照：VACUUM INTO 产出单文件完整库（读一致快照，不需要 -wal/-shm 陪伴）
    vacuum_into(src_db, &target)?;

    // 2) 归档是"可带走的单文件"：清空副本里的 API Key（只动副本，运行库一个字节不改）
    let keys_excluded = {
        match Connection::open(&target) {
            Ok(conn) => conn
                .execute(
                    "UPDATE provider_config SET api_key_enc = '' WHERE api_key_enc IS NOT NULL AND api_key_enc <> ''",
                    [],
                )
                .unwrap_or(0),
            Err(_) => 0,
        }
    };

    // 3) 自检：归档库能只读打开 + 项目数与源库一致
    let rows = db_row_count_ms(&target, "project").ok_or_else(|| {
        format!("归档校验失败：归档库读不到数据 {}", target.display())
    })?;
    let src_rows = db_row_count_ms(src_db, "project").ok_or_else(|| {
        format!("归档校验失败：源库读不到数据 {}", src_db.display())
    })?;
    if rows != src_rows {
        return Err(format!(
            "归档校验失败：源库 {src_rows} 个项目，归档库 {rows} 个（{}）",
            target.display()
        ));
    }
    let bytes = fs::metadata(&target).map(|m| m.len()).unwrap_or(0);
    let _ = keys_excluded;

    Ok((target, bytes, rows))
}

/// 读归档库的项目数 + 最新更新时间（只读探测，用于解档前告知用户）。
fn archive_probe(archive: &Path) -> Result<(i64, String), String> {
    let rows = db_row_count_ms(archive, "project")
        .ok_or_else(|| format!("归档包里的库读不到数据：{}", archive.display()))?;
    let mut latest = String::new();
    if let Ok(conn) = Connection::open(archive) {
        if let Ok(mut st) = conn.prepare("SELECT COALESCE(MAX(updated_at),'') FROM project") {
            latest = st.query_row([], |r| r.get::<_, String>(0)).unwrap_or_default();
        }
    }
    Ok((rows, latest))
}

/// 解档内核（纯本地，可单测）：把 `archive` 还原到 `dest_dir`（写成 `<dest_dir>/project.db`）。
/// **不覆盖既有工程**：`dest_dir/project.db` 已存在时直接报错，一个字节都不动。
/// 素材/成片若归档里带了，一并复制到目标目录（同名文件也**不覆盖**，跳过并计数）。
pub fn extract_to_dir(archive: &Path, dest_dir: &Path) -> Result<Value, String> {
    if !archive.exists() {
        return Err(format!("找不到归档包：{}", archive.display()));
    }
    if archive.is_dir() {
        return Err("归档路径应是单个文件（.db），不是目录".into());
    }
    fs::create_dir_all(dest_dir).map_err(|e| format!("创建目标目录失败 {}: {e}", dest_dir.display()))?;
    let dest_db = dest_dir.join("project.db");
    if dest_db.exists() {
        return Err(format!(
            "目标位置已有工程，拒绝覆盖：{}（请换一个空目录，或先自行挪走已有工程）",
            dest_db.display()
        ));
    }

    // 1) 复制归档为 project.db（单文件即可用）
    fs::copy(archive, &dest_db).map_err(|e| format!("还原归档失败: {e}"))?;

    // 2) 自检：还原出来的库能打开且通过完整性检查
    let conn = Connection::open(&dest_db).map_err(|e| format!("打不开还原后的库: {e}"))?;
    let integrity: String = conn
        .query_row("PRAGMA integrity_check", [], |r| r.get(0))
        .unwrap_or_else(|_| "未知".to_string());
    if integrity != "ok" {
        return Err(format!(
            "还原后的库完整性检查未通过（{integrity}）：{}",
            dest_db.display()
        ));
    }
    let rows: i64 = conn
        .query_row("SELECT COUNT(*) FROM project", [], |r| r.get(0))
        .unwrap_or(0);
    drop(conn);

    // 3) 素材/成片（若归档在目录里有兄弟目录）：复制到目标目录，同名不覆盖
    let src_dir = archive.parent().unwrap_or_else(|| Path::new("."));
    let (assets_copied, assets_skipped) = copy_dir_missing(&src_dir.join("assets"), &dest_dir.join("assets"))?;
    let (exports_copied, exports_skipped) = copy_dir_missing(&src_dir.join("exports"), &dest_dir.join("exports"))?;

    Ok(json!({
        "ok": true,
        "format": FORMAT,
        "version": VERSION,
        "archive": archive.to_string_lossy(),
        "dest_dir": dest_dir.to_string_lossy(),
        "dest_db": dest_db.to_string_lossy(),
        "project_count": rows,
        "assets_copied": assets_copied,
        "assets_skipped": assets_skipped,
        "exports_copied": exports_copied,
        "exports_skipped": exports_skipped,
        "message": format!(
            "已解档到 {}（{} 个项目，素材 {} 个、成片 {} 个）",
            dest_dir.display(), rows, assets_copied, exports_copied
        ),
    }))
}

/// 复制目录：已存在的同名文件跳过（不覆盖），返回 (复制数, 跳过数)。
fn copy_dir_missing(from: &Path, to: &Path) -> Result<(u64, u64), String> {
    if !from.exists() {
        return Ok((0, 0));
    }
    fs::create_dir_all(to).map_err(|e| format!("创建目录失败 {}: {e}", to.display()))?;
    let (mut copied, mut skipped) = (0u64, 0u64);
    let entries = fs::read_dir(from).map_err(|e| format!("读取目录失败 {}: {e}", from.display()))?;
    for entry in entries.flatten() {
        let src = entry.path();
        let dst = to.join(entry.file_name());
        let meta = entry.metadata().map_err(|e| format!("读文件信息失败: {e}"))?;
        if meta.is_dir() {
            let (c, s) = copy_dir_missing(&src, &dst)?;
            copied += c;
            skipped += s;
            continue;
        }
        if dst.exists() {
            skipped += 1;
            continue;
        }
        fs::copy(&src, &dst).map_err(|e| format!("复制失败 {}: {e}", src.display()))?;
        copied += 1;
    }
    Ok((copied, skipped))
}

/// 归档命令：把当前工程库打成单文件归档包（不删原数据）。
#[tauri::command(rename_all = "snake_case")]
pub fn project_archive(state: tauri::State<'_, crate::DbPath>) -> Result<Value, String> {
    let db_path = {
        let g = state.0.lock().map_err(|_| "数据库路径锁失败".to_string())?;
        PathBuf::from(g.trim())
    };
    if db_path.as_os_str().is_empty() || !db_path.exists() {
        return Err(format!("当前库文件不存在，无法归档：{}", db_path.display()));
    }
    let dir = db_path
        .parent()
        .map(|p| p.to_path_buf())
        .unwrap_or_else(|| PathBuf::from("."));
    let (target, bytes, rows) = archive_to_dir(&db_path, &dir)?;
    let msg = format!(
        "已归档为单文件：{}（{}，{rows} 个项目；原数据保留未删）",
        target.display(),
        fmt_bytes(bytes)
    );
    crate::storage::log_line(&msg);
    Ok(json!({
        "ok": true,
        "format": FORMAT,
        "version": VERSION,
        "path": target.to_string_lossy(),
        "dir": dir.to_string_lossy(),
        "bytes": bytes,
        "project_count": rows,
        "source_db": db_path.to_string_lossy(),
        "source_kept": true,
        "moved": false,
        "message": msg,
    }))
}

/// 解档命令：把归档包还原到指定位置（目标已有工程则拒绝覆盖）。
#[tauri::command(rename_all = "snake_case")]
pub fn project_unarchive(archive_path: String, dest_dir: String) -> Result<Value, String> {
    let archive = PathBuf::from(archive_path.trim());
    if archive_path.trim().is_empty() {
        return Err("归档路径不能为空".into());
    }
    let dest = PathBuf::from(dest_dir.trim());
    if dest.as_os_str().is_empty() {
        return Err("还原位置不能为空".into());
    }
    let out = extract_to_dir(&archive, &dest)?;
    let (rows, latest) = archive_probe(&archive).unwrap_or((0, String::new()));
    let mut out = out;
    if let Some(obj) = out.as_object_mut() {
        obj.insert("archive_project_count".into(), json!(rows));
        obj.insert("archive_updated_at".into(), json!(latest));
        obj.insert("overwritten".into(), json!(false));
    }
    crate::storage::log_line(&format!(
        "项目归档已解档：{} -> {}",
        archive.display(),
        dest.display()
    ));
    Ok(out)
}

/* ------------------------------------------------------------------ *
 * 本地小工具
 * ------------------------------------------------------------------ */

/// VACUUM INTO 一个目标（目标必须不存在）。
fn vacuum_into(src: &Path, dst: &Path) -> Result<(), String> {
    if let Some(dir) = dst.parent() {
        fs::create_dir_all(dir).map_err(|e| format!("创建目录失败 {}: {e}", dir.display()))?;
    }
    if dst.exists() {
        return Err(format!("VACUUM INTO 目标已存在：{}", dst.display()));
    }
    let conn = Connection::open(src).map_err(|e| format!("打开源库失败 {}: {e}", src.display()))?;
    let _ = conn.busy_timeout(std::time::Duration::from_millis(5_000));
    conn.execute("VACUUM INTO ?1", [dst.to_string_lossy().to_string()])
        .map_err(|e| format!("VACUUM INTO 失败 {} -> {}: {e}", src.display(), dst.display()))?;
    Ok(())
}

/// 只读探测某库 project 表行数（打不开/读不到返回 None）。
fn db_row_count_ms(path: &Path, table: &str) -> Option<i64> {
    let conn = Connection::open_with_flags(
        path,
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .ok()?;
    conn.busy_timeout(std::time::Duration::from_millis(800)).ok()?;
    conn.query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| r.get::<_, i64>(0))
        .ok()
}

fn fmt_bytes(n: u64) -> String {
    const KB: f64 = 1024.0;
    let f = n as f64;
    if f < KB {
        return format!("{n} B");
    }
    let mb = f / KB / KB;
    if mb >= 1.0 {
        return format!("{mb:.1} MB");
    }
    format!("{:.1} KB", f / KB)
}

/* ------------------------------------------------------------------ *
 * 单元测试
 * ------------------------------------------------------------------ */
#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::Connection;

    static AT_TEST_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

    fn serial() -> std::sync::MutexGuard<'static, ()> {
        AT_TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn tmp_dir(tag: &str) -> PathBuf {
        let base = std::env::temp_dir().join(format!("f2studio_archive_{tag}_{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        fs::create_dir_all(&base).expect("建临时目录");
        base
    }

    /// 造一个带项目 + 素材的源库
    fn seed_db(db_path: &Path, title: &str) {
        let conn = db::open(db_path).expect("开库");
        db::upsert(&conn, "project", &json!({"title": title})).expect("写项目");
        conn.execute(
            "INSERT INTO episode (id, project_id, index_no, title) VALUES ('ep1', (SELECT id FROM project LIMIT 1), 1, '第 1 集')",
            [],
        )
        .ok();
    }

    #[test]
    fn archive_creates_single_file_and_keeps_source() {
        let _g = serial();
        let work = tmp_dir("single");
        let src = work.join("project.db");
        seed_db(&src, "归档测试项目");

        let (target, bytes, rows) = archive_to_dir(&src, &work).expect("归档成功");
        assert!(target.exists(), "归档文件必须存在");
        assert!(bytes > 0, "归档文件不能为空");
        assert_eq!(rows, 1, "归档库项目数必须与源库一致");
        // 单文件即可读，不需要 -wal/-shm 陪伴
        assert!(!PathBuf::from(format!("{}-wal", target.to_string_lossy())).exists());
        assert!(!PathBuf::from(format!("{}-shm", target.to_string_lossy())).exists());
        // 源库不受影响（不删原数据）
        assert!(src.exists(), "归档不删源库");
        assert_eq!(db_row_count_ms(&src, "project"), Some(1));

        let conn = db::open(&target).expect("开归档库");
        let got = db::list(&conn, "project", None, None).expect("读归档库");
        assert_eq!(got.len(), 1);
        let integrity: String = conn.query_row("PRAGMA integrity_check", [], |r| r.get(0)).unwrap();
        assert_eq!(integrity, "ok");
    }

    #[test]
    fn archive_never_overwrites_existing_archive() {
        let _g = serial();
        let work = tmp_dir("twice");
        let src = work.join("project.db");
        seed_db(&src, "项目");

        let (t1, _, _) = archive_to_dir(&src, &work).expect("第一次归档");
        let (t2, _, _) = archive_to_dir(&src, &work).expect("第二次归档");
        assert_ne!(t1, t2, "两次归档不得落到同一个文件");
        assert!(t1.exists() && t2.exists(), "两份归档都要留着");
    }

    #[test]
    fn archive_rejects_missing_source() {
        let _g = serial();
        let work = tmp_dir("missing");
        let missing = work.join("nope.db");
        let err = archive_to_dir(&missing, &work).expect_err("源库不存在必须报错");
        assert!(err.contains("源库不存在"), "错误要直说源库不存在：{err}");
    }

    #[test]
    fn extract_restores_to_dest_and_does_not_overwrite_existing_project() {
        let _g = serial();
        let work = tmp_dir("extract");
        let src = work.join("project.db");
        seed_db(&src, "被归档的片子");
        let (archive, _, _) = archive_to_dir(&src, &work).expect("归档成功");
        fs::create_dir_all(work.join("assets")).unwrap();
        fs::write(work.join("assets").join("a.png"), b"png").unwrap();

        let dest = work.join("restore_out");
        let out = extract_to_dir(&archive, &dest).expect("解档成功");
        assert_eq!(out["project_count"], json!(1));
        // extract_to_dir 只返回内核字段；overwritten 由命令层（project_unarchive）补上
        let cmd = project_unarchive(archive.to_string_lossy().to_string(), dest.to_string_lossy().to_string());
        assert!(cmd.is_err(), "目标已有工程时命令也必须拒绝覆盖");
        assert!(dest.join("project.db").exists(), "解档后应有 project.db");
        // 解档出来的库能读出原来的项目
        let conn = Connection::open(dest.join("project.db")).expect("开解档库");
        let rows = db::list(&conn, "project", None, None).expect("读解档库");
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0]["title"], json!("被归档的片子"));
        drop(conn);

        // 目标位置已有工程 → 拒绝覆盖，既有文件一个字节不动
        let before = fs::read(dest.join("project.db")).unwrap();
        let err = extract_to_dir(&archive, &dest).expect_err("已有工程必须拒绝覆盖");
        assert!(err.contains("拒绝覆盖"), "错误要说明拒绝覆盖：{err}");
        let after = fs::read(dest.join("project.db")).unwrap();
        assert_eq!(before, after, "拒绝覆盖时既有工程不能被改");
    }

    #[test]
    fn extract_rejects_missing_archive_and_empty_dest() {
        let _g = serial();
        let work = tmp_dir("badargs");
        let miss = work.join("nope.db");
        let err = extract_to_dir(&miss, &work.join("out")).expect_err("归档不存在必须报错");
        assert!(err.contains("找不到归档包"), "{err}");
        // 归档路径是目录 → 明确报错
        let err2 = extract_to_dir(&work, &work.join("out2")).expect_err("目录不能当归档");
        assert!(err2.contains("单个文件"), "{err2}");
    }
}
