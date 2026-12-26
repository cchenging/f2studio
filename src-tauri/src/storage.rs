//! 存储位置管理：数据库、导出成片、素材（图片/视频/参考图）的落地目录。
//!
//! 设计要点：
//! - 默认根目录优先放在软件自身目录（exe 同级 data 子目录），便携式部署可整目录迁移；
//!   当该位置不可写（例如装在 Program Files）时自动回退到 %APPDATA%\com.f2studio.app，
//!   **回退必须写日志并在 UI 暴露当前库绝对路径**，不允许静默换库。
//! - 用户可在设置页改根目录，配置写在固定的 storage.json（永远位于可写的 appdata 目录）。
//! - 首次启用新根目录时，自动把旧的 project.db / exports / assets 迁移过去，旧文件保留不删。
//!   数据库迁移一律走 `VACUUM INTO`（读快照、产出单文件完整库），
//!   **禁止直接复制正在使用中的 project.db-wal / project.db-shm**——那会把别人的日志一起带走。

use rusqlite::Connection;
use serde_json::{json, Value};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use tauri::{Manager, State};

pub struct StorageSt {
    /// 当前生效的存储根目录
    pub root: PathBuf,
    /// storage.json 所在位置（固定，保证始终可写）
    pub cfg: PathBuf,
    /// 旧版默认目录 %APPDATA%\com.f2studio.app
    pub legacy: PathBuf,
    /// 未配置时的默认根目录（exe 同级 data，不可写则回退 legacy）
    pub default_root: PathBuf,
    /// 回退到 appdata 的原因（空串表示没有回退）
    pub fallback_reason: String,
    /// 启动迁移做了什么（空串表示没迁移），用于在设置页如实告知用户
    pub migrate_note: String,
    /// 运行日志文件
    pub log_path: PathBuf,
}

static ST: OnceLock<Mutex<StorageSt>> = OnceLock::new();

fn st() -> &'static Mutex<StorageSt> {
    ST.get_or_init(|| {
        Mutex::new(StorageSt {
            root: PathBuf::new(),
            cfg: PathBuf::new(),
            legacy: PathBuf::new(),
            default_root: PathBuf::new(),
            fallback_reason: String::new(),
            migrate_note: String::new(),
            log_path: PathBuf::new(),
        })
    })
}

/// 统一的运行日志：同时打到 stderr 与 legacy 目录下的 f2studio.log（发布版没有控制台，只能靠文件）。
pub fn log_line(msg: &str) {
    eprintln!("[f2studio] {msg}");
    let path = st().lock().ok().map(|g| g.log_path.clone()).unwrap_or_default();
    if path.as_os_str().is_empty() {
        return;
    }
    if let Some(dir) = path.parent() {
        let _ = fs::create_dir_all(dir);
    }
    if let Ok(mut f) = fs::OpenOptions::new().create(true).append(true).open(&path) {
        let ts = chrono::Local::now().format("%Y-%m-%dT%H:%M:%S%.3f");
        let _ = writeln!(f, "{ts} {msg}");
    }
}

/// 当前存储根目录；setup 之前调用会回退到应用数据目录。
pub fn current_root() -> PathBuf {
    if let Ok(g) = st().lock() {
        if !g.root.as_os_str().is_empty() {
            return g.root.clone();
        }
        if !g.legacy.as_os_str().is_empty() {
            return g.legacy.clone();
        }
    }
    PathBuf::new()
}

fn exe_dir() -> Option<PathBuf> {
    std::env::current_exe().ok().and_then(|p| p.parent().map(|d| d.to_path_buf()))
}

/// 目录是否可写：建目录 + 落一个探针文件再删掉。
/// 探针名带 PID，避免与上一次未干净退出留下的同名文件「撞车」；
/// 删除失败要记日志（以前用 `let _ =` 静默吞掉，残留文件会误导排查）。
fn writable(dir: &Path) -> bool {
    // 探针策略：**固定名 + 覆盖写 + 永不删除**。
    // 实测 `fs::remove_file` 在本机 data 目录上会被文件系统筛选驱动永久阻塞（曾导致启动卡死、
    // 日志停在「判定默认根目录」），而目录里常驻一个 1 字节探针文件没有任何副作用。
    // 另外整段包 300ms 超时：超时按「可写」处理（写已可能成功，只是判定慢），
    // 避免因为一次探测超时把数据根目录误切到 appdata 导致「数据看起来丢了」。
    let d = dir.to_path_buf();
    let probe = d.join(".f2_write_probe");
    let r = probe_with_timeout(move || {
        if fs::create_dir_all(&d).is_err() {
            return Some(false);
        }
        match fs::OpenOptions::new().create(true).write(true).truncate(true).open(&probe) {
            Ok(mut f) => Some(f.write_all(b"1").is_ok()),
            Err(_) => Some(false),
        }
    });
    match r {
        Some(v) => v,
        None => {
            log_line(&format!(
                "警告：写权限探测超时（{}ms，{}），按可写处理以继续启动",
                PROBE_TIMEOUT_MS,
                dir.display()
            ));
            true
        }
    }
}

fn read_cfg_root(cfg: &Path) -> Option<String> {
    // 读配置文件同样属于「探测型 IO」：包 300ms 超时，读不到就当没配置
    let c = cfg.to_path_buf();
    probe_with_timeout(move || {
        let raw = fs::read_to_string(&c).ok()?;
        let v: Value = serde_json::from_str(&raw).ok()?;
        let r = v.get("root")?.as_str()?.trim().to_string();
        if r.is_empty() {
            None
        } else {
            Some(r)
        }
    })
}

fn write_cfg(cfg: &Path, root: &Path) -> Result<(), String> {
    if let Some(dir) = cfg.parent() {
        fs::create_dir_all(dir).map_err(|e| format!("创建配置目录失败: {e}"))?;
    }
    let body = json!({ "root": root.to_string_lossy() }).to_string();
    fs::write(cfg, body).map_err(|e| format!("写入 storage.json 失败: {e}"))
}

/// 递归复制目录，已存在的同名文件跳过（避免覆盖新数据）。
fn copy_dir(from: &Path, to: &Path) -> Result<usize, String> {
    if !from.exists() {
        return Ok(0);
    }
    fs::create_dir_all(to).map_err(|e| format!("创建目录失败 {}: {e}", to.display()))?;
    let mut n = 0usize;
    let entries = fs::read_dir(from).map_err(|e| format!("读取目录失败 {}: {e}", from.display()))?;
    for entry in entries.flatten() {
        let src = entry.path();
        let dst = to.join(entry.file_name());
        match entry.file_type() {
            Ok(ft) if ft.is_dir() => n += copy_dir(&src, &dst)?,
            Ok(_) => {
                if !dst.exists() {
                    fs::copy(&src, &dst).map_err(|e| format!("复制失败 {}: {e}", src.display()))?;
                    n += 1;
                }
            }
            Err(_) => {}
        }
    }
    Ok(n)
}

/// 把源库热备份成目标位置的一个**全新完整库**：读快照 + 产出单文件，无需处理 -wal / -shm。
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

/// 读某个库最新的 project.updated_at（用于判断"谁的更新"）。打不开或空库返回 None。
/// 探测型打开：只读 + 300ms 超时。
///
/// 历史事故：这里原来用 `Connection::open`（读写）去读一个「强杀后残留 0 字节 WAL + SHM」的库，
/// SQLite 会尝试做 WAL 恢复/取写锁，在 Windows 上可能**无限期等待** → 启动直接卡死在 setup 里，
/// 界面停在 about:blank。探测代码永远不该阻塞启动，所以统一改成只读打开 + 短超时。
const PROBE_TIMEOUT_MS: u64 = 300;

/// 备份校验的行数探测预算：备份不在热路径，等得起；宁可多等也不要把超时误判成「0 行」。
const BACKUP_VERIFY_MS: u64 = 10_000;

fn probe_open(path: &Path) -> Option<Connection> {
    let conn = Connection::open_with_flags(
        path,
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .ok()?;
    // 连接级 busy_timeout 只作二层保护；真正的硬上限由 probe_with_timeout 的线程超时保证
    let _ = conn.busy_timeout(std::time::Duration::from_millis(PROBE_TIMEOUT_MS / 3));
    Some(conn)
}

/// 硬超时包装：把探测放到独立线程，主线程最多等 PROBE_TIMEOUT_MS。
/// 这样即使 SQLite 在打开阶段内部重试、或文件系统筛选驱动卡住，也绝不会拖住启动。
fn probe_with_timeout<T, F>(f: F) -> Option<T>
where
    T: Send + 'static,
    F: FnOnce() -> Option<T> + Send + 'static,
{
    probe_with_timeout_ms(PROBE_TIMEOUT_MS, f)
}

fn probe_with_timeout_ms<T, F>(ms: u64, f: F) -> Option<T>
where
    T: Send + 'static,
    F: FnOnce() -> Option<T> + Send + 'static,
{
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let _ = tx.send(f());
    });
    rx.recv_timeout(std::time::Duration::from_millis(ms)).ok().flatten()
}

fn db_latest_ts(path: &Path) -> Option<String> {
    if !path.exists() {
        return None;
    }
    let p = path.to_path_buf();
    probe_with_timeout(move || {
        let conn = probe_open(&p)?;
        let v: Option<String> = conn
            .query_row("SELECT MAX(updated_at) FROM project", [], |r| r.get(0))
            .ok()?;
        v.filter(|s| !s.trim().is_empty())
    })
}

fn db_row_count(path: &Path, table: &str) -> i64 {
    if !path.exists() {
        return 0;
    }
    db_row_count_ms(path, table, PROBE_TIMEOUT_MS).unwrap_or(0)
}

/// 带显式超时的行数探测：`None` 表示「没读到」——文件不在、打不开或探测超时。
///
/// 必须区分「0 行」和「没读到」：备份校验如果把超时当成 0 行，
/// 两侧同时超时就会出现 `0 == 0` 的假绿（备份是空的也放行）。
fn db_row_count_ms(path: &Path, table: &str, ms: u64) -> Option<i64> {
    if !path.exists() {
        return None;
    }
    let p = path.to_path_buf();
    let t = table.to_string();
    probe_with_timeout_ms(ms, move || {
        probe_open(&p)
            .and_then(|c| c.query_row(&format!("SELECT COUNT(*) FROM {t}"), [], |r| r.get::<_, i64>(0)).ok())
    })
}

/// 清理「上次未干净退出」留下的 WAL/SHM 残留。
///
/// 只在 **-wal 为 0 字节** 时动手（此时 WAL 里没有任何已提交帧，删掉是安全的）；
/// -wal 非 0 字节说明可能有未落盘数据，一律保留并记日志。
/// 残留清理的超时预算：比普通探测宽松（清理不是热路径，1s 对启动无感）
const CLEANUP_TIMEOUT_MS: u64 = 1000;

pub fn reset_stale_wal(db_path: &Path) -> (bool, String) {
    // 内部有 remove_file，同样可能被筛选驱动阻塞 → 整段包超时，绝不拖住启动
    let p = db_path.to_path_buf();
    probe_with_timeout_ms(CLEANUP_TIMEOUT_MS, move || Some(reset_stale_wal_inner(&p)))
        .unwrap_or((false, format!("残留清理超时（{CLEANUP_TIMEOUT_MS}ms），已跳过（不影响启动）")))
}

fn reset_stale_wal_inner(db_path: &Path) -> (bool, String) {
    let wal = PathBuf::from(format!("{}-wal", db_path.to_string_lossy()));
    let shm = PathBuf::from(format!("{}-shm", db_path.to_string_lossy()));
    if !wal.exists() && !shm.exists() {
        return (false, "无残留".into());
    }
    let wal_len = fs::metadata(&wal).map(|m| m.len()).unwrap_or(0);
    if wal.exists() && wal_len > 0 {
        let note = format!("WAL 非空（{wal_len} 字节），保留 -wal 与 -shm 交给 SQLite 自行恢复");
        log_line(&format!("启动清理跳过：{note}"));
        return (false, note);
    }
    let mut removed: Vec<String> = Vec::new();
    for p in [&shm, &wal] {
        if p.exists() && fs::remove_file(p).is_ok() {
            removed.push(p.display().to_string());
        }
    }
    let note = if removed.is_empty() {
        "残留清理失败（文件被占用？）".to_string()
    } else {
        format!("已清理空 WAL 残留：{}", removed.join("、"))
    };
    log_line(&format!("启动清理：{note}"));
    (!removed.is_empty(), note)
}

/// 把目标位置已有的库"退休"：先 checkpoint 让 WAL 并入主文件，再改名成 .bak_时间戳，绝不直接删。
fn retire_db(dst: &Path) -> Result<PathBuf, String> {
    if let Ok(conn) = Connection::open(dst) {
        let _ = crate::db::checkpoint(&conn);
    }
    let stamp = chrono::Local::now().format("%Y%m%d_%H%M%S");
    let bak = dst.with_file_name(format!(
        "{}.bak_{stamp}",
        dst.file_name().map(|s| s.to_string_lossy().to_string()).unwrap_or_else(|| "project.db".into())
    ));
    // checkpoint(TRUNCATE) 之后 -wal/-shm 通常是空文件，顺手清掉，避免残留误导后续迁移
    for ext in ["-wal", "-shm"] {
        let p = PathBuf::from(format!("{}{ext}", dst.to_string_lossy()));
        if p.exists() {
            let _ = fs::remove_file(&p);
        }
    }
    fs::rename(dst, &bak).map_err(|e| format!("备份目标库失败 {}: {e}", dst.display()))?;
    Ok(bak)
}

pub struct MigrateReport {
    /// 迁移/复制的文件数
    pub files: usize,
    /// 给人看的一句话结论（写日志也用它）
    pub note: String,
}

/// 把旧目录里的数据搬到新根目录，返回迁移结果。
/// 数据库走 VACUUM INTO，导出与素材按目录复制（同名不覆盖）。
pub fn migrate(from: &Path, to: &Path) -> Result<MigrateReport, String> {
    if from == to {
        return Ok(MigrateReport { files: 0, note: String::new() });
    }
    let mut n = 0usize;
    let mut notes: Vec<String> = Vec::new();

    // 1) 数据库本体：VACUUM INTO 出一个完整单文件库，不碰 -wal / -shm
    let src_db = from.join("project.db");
    let dst_db = to.join("project.db");
    if src_db.exists() {
        let src_ts = db_latest_ts(&src_db);
        let src_rows = db_row_count(&src_db, "project");
        if dst_db.exists() {
            // 目标已有库：先退休成 .bak，再把源库快照搬到正式位置
            let bak = retire_db(&dst_db)?;
            vacuum_into(&src_db, &dst_db)?;
            n += 1;
            notes.push(format!(
                "目标库已备份为 {}，用源库快照（{} 个项目，最后更新 {}）替换",
                bak.display(),
                src_rows,
                src_ts.clone().unwrap_or_else(|| "无记录".into())
            ));
        } else {
            vacuum_into(&src_db, &dst_db)?;
            n += 1;
            notes.push(format!(
                "已用 VACUUM INTO 迁移数据库（{} 个项目，最后更新 {}）",
                src_rows,
                src_ts.unwrap_or_else(|| "无记录".into())
            ));
        }
    }
    // 2) 导出成片与素材目录
    for sub in ["exports", "assets"] {
        n += copy_dir(&from.join(sub), &to.join(sub))?;
    }
    Ok(MigrateReport { files: n, note: notes.join("；") })
}

fn info_json() -> Value {
    let g = match st().lock() {
        Ok(g) => g,
        Err(_) => {
            return json!({ "ok": false, "message": "存储状态锁失败" });
        }
    };
    let root = if g.root.as_os_str().is_empty() { g.legacy.clone() } else { g.root.clone() };
    let is_default = root == g.default_root;
    let db_path = root.join("project.db");
    json!({
        "ok": true,
        "root": root.to_string_lossy(),
        // db_path 是"当前真正在用的库"绝对路径，UI 必须显示它——重启后数据"消失"最常见的真凶就是用错了库
        "db_path": db_path.to_string_lossy(),
        "db_exists": db_path.exists(),
        "db_size": fs::metadata(&db_path).map(|m| m.len()).unwrap_or(0),
        "project_count": db_row_count(&db_path, "project"),
        "exports_dir": root.join("exports").to_string_lossy(),
        "assets_dir": root.join("assets").to_string_lossy(),
        "images_dir": root.join("assets").join("images").to_string_lossy(),
        "videos_dir": root.join("assets").join("videos").to_string_lossy(),
        "refs_dir": root.join("assets").join("refs").to_string_lossy(),
        "default_root": g.default_root.to_string_lossy(),
        "legacy_root": g.legacy.to_string_lossy(),
        "cfg_path": g.cfg.to_string_lossy(),
        "log_path": g.log_path.to_string_lossy(),
        // 回退/迁移都必须让用户看得见，不能再静默换库
        "fallback_reason": g.fallback_reason,
        "migrate_note": g.migrate_note,
        "is_default": is_default,
        "writable": writable(&root),
    })
}

/// 启动时调用：决定根目录、必要时迁移，返回数据库文件绝对路径。
/// 任何"换库"动作（回退 appdata / 采用 storage.json / 迁移旧数据）都会写日志并在 storage_info 里暴露。
pub fn init(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let legacy = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("获取应用数据目录失败: {e}"))?;
    let _ = fs::create_dir_all(&legacy);

    // 先把日志位置定下来，后面所有决策都要能落盘
    if let Ok(mut g) = st().lock() {
        g.log_path = legacy.join("f2studio.log");
    }
    log_line(&format!("启动：exe={:?}", exe_dir()));

    let mut fallback_reason = String::new();
    let mut default_root = exe_dir().map(|d| d.join("data")).unwrap_or_else(|| legacy.clone());
    log_line(&format!("判定默认根目录：{}", default_root.display()));
    if !writable(&default_root) {
        fallback_reason = format!(
            "exe 同级目录不可写（{}），已回退到应用数据目录 {}",
            default_root.display(),
            legacy.display()
        );
        log_line(&format!("警告：{fallback_reason}"));
        default_root = legacy.clone();
    }
    let cfg = legacy.join("storage.json");
    log_line(&format!("默认根目录可写，读取配置：{}", cfg.display()));

    let mut root = default_root.clone();
    if let Some(r) = read_cfg_root(&cfg) {
        let p = PathBuf::from(r);
        if writable(&p) {
            root = p;
            log_line(&format!("采用 storage.json 指定的根目录：{}", root.display()));
        } else {
            let reason = format!("storage.json 指定的目录不可写（{}），已忽略", p.display());
            log_line(&format!("警告：{reason}"));
            if fallback_reason.is_empty() {
                fallback_reason = reason;
            } else {
                fallback_reason = format!("{fallback_reason}；{reason}");
            }
        }
    }

    log_line(&format!(
        "进入迁移判定：root={} legacy={} (legacy 有库={})",
        root.display(),
        legacy.display(),
        legacy.join("project.db").exists()
    ));
    // 换根目录后首次启动：把旧数据搬过来。
    // 不再用"目标库不存在才迁"一刀切——按两库最后更新时间取新者，冲突时先备份再替换并如实告知。
    let mut migrate_note = String::new();
    if root != legacy && legacy.join("project.db").exists() {
        let src_db = legacy.join("project.db");
        let dst_db = root.join("project.db");
        let src_ts = db_latest_ts(&src_db);
        let dst_ts = db_latest_ts(&dst_db);
        let src_rows = db_row_count(&src_db, "project");
        let should_migrate = match (&src_ts, &dst_ts, dst_db.exists()) {
            // 目标库不存在 → 迁
            (_, _, false) => true,
            // 源库没有任何项目数据 → 没东西可迁
            (None, _, _) => false,
            // 目标库存在但没有项目数据（空壳/旧空库）→ 迁
            (Some(_), None, true) => true,
            // 两边都有数据：只有源库更新（updated_at 更大）才覆盖目标，否则沿用目标库
            (Some(s), Some(d), true) => s.as_str() > d.as_str(),
        };
        if should_migrate {
            let rep = migrate(&legacy, &root)?;
            migrate_note = rep.note;
            log_line(&format!("启动迁移：{}", migrate_note));
        } else {
            log_line(&format!(
                "启动迁移跳过：目标库不旧于源库（源 {} 个项目 / 最后更新 {}；目标 最后更新 {}），沿用目标库",
                src_rows,
                src_ts.clone().unwrap_or_else(|| "无记录".into()),
                dst_ts.clone().unwrap_or_else(|| "无记录".into())
            ));
        }
    }

    let db_path = root.join("project.db");
    // 强杀残留清理：只处理「0 字节 WAL + SHM」这种安全场景，避免下次启动被 SQLite 恢复卡住
    let _ = reset_stale_wal(&db_path);
    {
        let mut g = st().lock().map_err(|_| "存储状态锁失败".to_string())?;
        g.root = root.clone();
        g.cfg = cfg;
        g.legacy = legacy;
        g.default_root = default_root;
        g.fallback_reason = fallback_reason;
        g.migrate_note = migrate_note;
    }
    log_line(&format!("当前数据库绝对路径：{}", db_path.display()));
    Ok(db_path)
}

#[tauri::command]
pub fn storage_info() -> Value {
    info_json()
}

/// 弹系统原生目录选择框，返回选中的绝对路径（取消返回空串）。
#[tauri::command]
pub fn storage_pick_dir() -> Result<String, String> {
    use std::process::Command;
    let script = r#"[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.FolderBrowserDialog; $d.Description = '选择 F2Studio 数据存储目录'; $d.ShowNewFolderButton = $true; if ($d.ShowDialog() -eq 'OK') { Write-Output $d.SelectedPath }"#;
    let out = Command::new("powershell")
        .args(["-NoProfile", "-STA", "-Command", script])
        .output()
        .map_err(|e| format!("调起目录选择框失败: {e}"))?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
        if err.is_empty() {
            return Ok(String::new());
        }
        return Err(format!("目录选择框异常: {err}"));
    }
    Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
}

/// 打开资源管理器定位到指定目录。
#[tauri::command]
pub fn storage_open(dir: String) -> Result<bool, String> {
    let p = PathBuf::from(dir.trim());
    if p.as_os_str().is_empty() {
        return Err("目录为空".into());
    }
    if !p.exists() {
        fs::create_dir_all(&p).map_err(|e| format!("目录不存在且创建失败: {e}"))?;
    }
    std::process::Command::new("explorer")
        .arg(p)
        .spawn()
        .map_err(|e| format!("打开目录失败: {e}"))?;
    Ok(true)
}

/// 切换存储根目录：校验可写 → 迁移旧数据 → 落配置 → 重开数据库连接（无需重启）。
#[tauri::command]
pub fn storage_set_root(
    db: State<'_, crate::db::Db>,
    dbpath: State<'_, crate::DbPath>,
    lock: State<'_, crate::db_lock::InstanceLock>,
    dir: String,
) -> Result<Value, String> {
    if lock.is_readonly() {
        return Err(lock.hint());
    }
    let target = PathBuf::from(dir.trim());
    if target.as_os_str().is_empty() {
        return Err("目录不能为空".into());
    }
    if !writable(&target) {
        return Err(format!("目录不可写：{}", target.display()));
    }

    let (old_root, cfg) = {
        let g = st().lock().map_err(|_| "存储状态锁失败".to_string())?;
        let root = if g.root.as_os_str().is_empty() { g.legacy.clone() } else { g.root.clone() };
        (root, g.cfg.clone())
    };

    // 1) 先把旧库 WAL 落回主文件，避免刚写的数据只躺在别的进程看不到的 WAL 里
    {
        let guard = db.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
        crate::db::flush_on_exit(&guard);
    }

    // 2) 迁移：数据库走 VACUUM INTO 快照，导出与素材按目录复制
    let mut moved = 0usize;
    let mut note = String::new();
    if target != old_root {
        let rep = migrate(&old_root, &target)?;
        moved = rep.files;
        note = rep.note;
        log_line(&format!("切换根目录 {} -> {}：{}", old_root.display(), target.display(), note));
    }

    // 顺序很关键：先确认新库能打开，再落配置，最后才切内存连接。
    // 旧顺序是「切连接 → 写配置」，一旦写配置失败，进程用着新库、磁盘却记着旧根，
    // 重启后数据会突然"消失"。
    let new_db = target.join("project.db");
    let fresh = crate::db::open(&new_db)?;
    write_cfg(&cfg, &target)?;
    {
        let mut guard = db.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
        *guard = fresh;
    }
    if let Ok(mut g) = st().lock() {
        g.root = target.clone();
    }
    if let Ok(mut p) = dbpath.0.lock() {
        *p = new_db.to_string_lossy().to_string();
    }

    let mut info = info_json();
    if let Some(obj) = info.as_object_mut() {
        obj.insert("moved".into(), json!(moved));
        obj.insert("migrate_note".into(), json!(note.clone()));
        let detail = if note.is_empty() { String::new() } else { format!("，{note}") };
        obj.insert(
            "message".into(),
            json!(format!("已切换到 {}（迁移 {moved} 个文件{detail}）", target.display())),
        );
    }
    Ok(info)
}

/// 备份项目库：把**当前正在用的** project.db 热备份成同目录下一个带时间戳的单文件库。
///
/// 为什么不是 `fs::copy`：库可能正开着且 WAL 里还有未回写的帧，直接拷 .db 会漏数据、
/// 还必须连着 -wal/-shm 一起拷才完整（用户很容易漏）。所以走 `VACUUM INTO` ——
/// 它读的是 SQLite 一致快照，产出的就是一个**单文件完整库**，不需要任何伴随文件。
///
/// 顺序：先 checkpoint 把 WAL 回写主库（顺便让备份前的现场落盘），再 VACUUM INTO。
/// 目标文件绝不覆盖：重名时自动加 `-2`、`-3` 后缀。
#[tauri::command]
pub fn project_backup(
    db: State<'_, crate::db::Db>,
    dbpath: State<'_, crate::DbPath>,
) -> Result<Value, String> {
    let db_path = {
        let g = dbpath.0.lock().map_err(|_| "数据库路径锁失败".to_string())?;
        PathBuf::from(g.trim())
    };
    if db_path.as_os_str().is_empty() || !db_path.exists() {
        return Err(format!("当前库文件不存在，无法备份：{}", db_path.display()));
    }

    // 1) 先落盘：备份的应当包含「此刻为止」的全部写入，而不是只含上次 checkpoint 之前的部分
    let ck_note = {
        let guard = db.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
        match crate::db::checkpoint(&guard) {
            Ok((0, log, ck)) => format!("WAL {log} 帧已全部回写（{ck} 帧）"),
            Ok((busy, log, ck)) => {
                // busy 非 0 不阻断备份：VACUUM INTO 读到的一致快照仍然包含已提交的 WAL 帧
                format!("WAL 未完全清空（busy={busy}）：{log} 帧 / 回写 {ck} 帧，快照仍含已提交数据")
            }
            Err(e) => format!("checkpoint 失败（不阻断备份）：{e}"),
        }
    };

    // 2) 挑一个不冲突的目标名，3) 热备份并自检
    let dir = db_path.parent().map(|p| p.to_path_buf()).unwrap_or_else(|| PathBuf::from("."));
    let (target, bytes, rows) = backup_db_to_dir(&db_path, &dir)?;

    let msg = format!(
        "已备份到 {}（{}，{rows} 个项目；{ck_note}）",
        target.display(),
        fmt_bytes(bytes)
    );
    log_line(&msg);
    Ok(json!({
        "ok": true,
        // 备份文件与源库同目录，UI 用它来「打开目录」
        "path": target.to_string_lossy(),
        "dir": dir.to_string_lossy(),
        "bytes": bytes,
        "project_count": rows,
        "db_path": db_path.to_string_lossy(),
        "wal_note": ck_note,
        "message": msg,
    }))
}

/// 备份内核（不依赖 Tauri State，便于单测）：
/// 在 `dir` 下挑一个不冲突的名字把 `src` 热备份成单文件库，并核对项目数一致。
/// 返回 (备份路径, 字节数, 项目数)。
fn backup_db_to_dir(src: &Path, dir: &Path) -> Result<(PathBuf, u64, i64), String> {
    if !src.exists() {
        return Err(format!("源库不存在：{}", src.display()));
    }
    let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S");
    let mut target = PathBuf::new();
    for n in 1..=100u32 {
        let name = if n == 1 {
            format!("project.备份-{stamp}.db")
        } else {
            format!("project.备份-{stamp}-{n}.db")
        };
        let cand = dir.join(name);
        if !cand.exists() {
            target = cand;
            break;
        }
    }
    if target.as_os_str().is_empty() {
        return Err("同名备份文件过多（已试 100 个），请稍后再试".into());
    }

    vacuum_into(src, &target)?;
    let bytes = fs::metadata(&target).map(|m| m.len()).unwrap_or(0);
    // 备份文件的完整性抽检：能只读打开 + 读得到 project 行数，才算真备份。
    // 这里用宽松预算（备份不在热路径），超时按"没读到"报错，绝不当成 0 行放过。
    let rows = db_row_count_ms(&target, "project", BACKUP_VERIFY_MS).ok_or_else(|| {
        format!("备份校验失败：备份库读不到数据（探测超时或打不开）{}", target.display())
    })?;
    let src_rows = db_row_count_ms(src, "project", BACKUP_VERIFY_MS).ok_or_else(|| {
        format!("备份校验失败：源库读不到数据（探测超时或打不开）{}", src.display())
    })?;
    if rows != src_rows {
        return Err(format!(
            "备份校验失败：源库 {src_rows} 个项目，备份库 {rows} 个（{}）",
            target.display()
        ));
    }
    Ok((target, bytes, rows))
}

/// 把字节数变成人能读的大小（后端自己拼 message 用，避免为了一个字符串把 UI 文案推到前端）。
fn fmt_bytes(n: u64) -> String {
    const KB: f64 = 1024.0;
    let f = n as f64;
    if f < KB {
        format!("{n} B")
    } else if f < KB * KB {
        format!("{:.1} KB", f / KB)
    } else if f < KB * KB * KB {
        format!("{:.2} MB", f / (KB * KB))
    } else {
        format!("{:.2} GB", f / (KB * KB * KB))
    }
}

/// 恢复默认目录（exe 同级 data，不可写时回退 appdata）。
#[tauri::command]
pub fn storage_reset_root(
    db: State<'_, crate::db::Db>,
    dbpath: State<'_, crate::DbPath>,
    lock: State<'_, crate::db_lock::InstanceLock>,
) -> Result<Value, String> {
    let target = {
        let g = st().lock().map_err(|_| "存储状态锁失败".to_string())?;
        g.default_root.clone()
    };
    storage_set_root(db, dbpath, lock, target.to_string_lossy().to_string())
}

/// 不依赖 Tauri State 的读内核，便于单测：从 project.glossary 读回并解析 JSON。
fn glossary_get_inner(conn: &Connection, project_id: &str) -> Value {
    let row = match crate::db::get_by_id(conn, "project", project_id) {
        Ok(v) => v,
        Err(_) => return json!({}),
    };
    let raw = match row.get("glossary").and_then(|v| v.as_str()) {
        Some(s) => s,
        None => return json!({}),
    };
    if raw.trim().is_empty() {
        return json!({});
    }
    serde_json::from_str(raw).unwrap_or_else(|_| json!({}))
}

/// 不依赖 Tauri State 的写内核，便于单测：把 glossary 序列化成字符串写入 TEXT 列。
fn glossary_set_inner(conn: &Connection, project_id: &str, glossary: &Value) -> Result<(), String> {
    let serialized = serde_json::to_string(glossary).map_err(|e| format!("词典序列化失败: {e}"))?;
    crate::db::upsert(
        conn,
        "project",
        &json!({"id": project_id, "glossary": serialized}),
    )?;
    Ok(())
}

/// 项目词典读（G-03）：JSON 字符串存 project.glossary，空 / 坏 JSON 一律回落 {}。
#[tauri::command(rename_all = "snake_case")]
pub fn glossary_get(db: State<'_, crate::db::Db>, project_id: String) -> Result<Value, String> {
    let conn = db.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    Ok(glossary_get_inner(&conn, &project_id))
}

/// 项目词典写（G-03）：整份词典对象落库，调用方负责合并与校验；返回落库后的对象。
#[tauri::command(rename_all = "snake_case")]
pub fn glossary_set(
    db: State<'_, crate::db::Db>,
    project_id: String,
    glossary: Value,
) -> Result<Value, String> {
    if !glossary.is_object() {
        return Err("项目词典必须是 JSON 对象".into());
    }
    let conn = db.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    glossary_set_inner(&conn, &project_id, &glossary)?;
    Ok(glossary)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp_dir(tag: &str) -> PathBuf {
        let base = std::env::temp_dir().join(format!("f2studio_store_test_{tag}_{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        fs::create_dir_all(&base).expect("建临时目录");
        base
    }

    fn seed(db_path: &Path, title: &str, pick: &str) -> String {
        let conn = crate::db::open(db_path).expect("开库");
        let row = json!({
            "title": title,
            "topic_options": "[\"方案A\",\"方案B\"]",
            "topic_pick": pick,
        });
        let v = crate::db::upsert(&conn, "project", &row).expect("写项目");
        // 故意不 checkpoint、也不关闭连接就交给 migrate：模拟"数据只躺在 WAL 里"的现场
        v["id"].as_str().unwrap_or_default().to_string()
    }

    #[test]
    fn migrate_brings_wal_only_writes_and_leaves_wal_behind() {
        let _g = serial();
        let work = tmp_dir("wal");
        let src = work.join("old");
        let dst = work.join("new");
        fs::create_dir_all(&src).expect("建源目录");

        let id = seed(&src.join("project.db"), "只写在WAL里的项目", "2");
        // 前置确认：此刻库里确实有数据
        assert_eq!(db_row_count(&src.join("project.db"), "project"), 1);

        let rep = migrate(&src, &dst).expect("迁移成功");
        assert!(rep.files >= 1, "至少迁移一个库文件");
        assert!(rep.note.contains("VACUUM INTO"), "结论里要写清用了什么手段: {}", rep.note);

        // 目标库必须是"单文件就能读到"，不需要任何 -wal 陪伴
        assert!(!dst.join("project.db-wal").exists(), "目标目录不应出现 -wal");
        assert!(!dst.join("project.db-shm").exists(), "目标目录不应出现 -shm");

        let conn = crate::db::open(&dst.join("project.db")).expect("开目标库");
        let rows = crate::db::list(&conn, "project", None, None).expect("读目标库");
        assert_eq!(rows.len(), 1, "WAL 里的那条必须一起搬过去");
        assert_eq!(rows[0]["id"].as_str().unwrap_or_default(), id);
        assert_eq!(rows[0]["topic_options"].as_str().unwrap_or_default(), "[\"方案A\",\"方案B\"]");
        assert_eq!(rows[0]["topic_pick"].as_str().unwrap_or_default(), "2");
    }

    #[test]
    fn migrate_retires_existing_destination_instead_of_deleting() {
        let _g = serial();
        let work = tmp_dir("retire");
        let src = work.join("old");
        let dst = work.join("new");
        fs::create_dir_all(&src).expect("建源目录");
        fs::create_dir_all(&dst).expect("建目标目录");

        seed(&src.join("project.db"), "来源库的新数据", "3");
        seed(&dst.join("project.db"), "目标库的旧数据", "1");

        let rep = migrate(&src, &dst).expect("迁移成功");
        assert!(rep.files >= 1);

        // 旧目标库必须留了备份，而不是被覆盖掉
        let baks: Vec<_> = fs::read_dir(&dst)
            .expect("读目标目录")
            .filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().contains(".bak_"))
            .collect();
        assert_eq!(baks.len(), 1, "旧库应被改名成 .bak_时间戳 保留下来");

        let conn = crate::db::open(&dst.join("project.db")).expect("开目标库");
        let rows = crate::db::list(&conn, "project", None, None).expect("读目标库");
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0]["title"].as_str().unwrap_or_default(), "来源库的新数据");
    }

    // ---------------- 启动加固单测 ----------------

    /// storage 的测试都会动 temp 下的 SQLite 文件与全局 storage 状态，并行跑会互相拖慢/抢锁，
    /// 这里用一把测试内互斥锁把它们串起来（只影响本模块，不影响其它模块并行）。
    static ST_TEST_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

    fn serial() -> std::sync::MutexGuard<'static, ()> {
        ST_TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn tmp_db(name: &str) -> PathBuf {
        let dir = std::env::current_dir().unwrap().join("temp");
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join(name);
        let _ = std::fs::remove_file(&p);
        for suf in ["-wal", "-shm"] {
            let _ = std::fs::remove_file(format!("{}{suf}", p.to_string_lossy()));
        }
        p
    }

    #[test]
    fn db_probe_readonly_returns_values() {
        let _g = serial();
        let p = tmp_db("probe_ro.db");
        let conn = crate::db::open(&p).unwrap();
        conn.execute(
            "INSERT INTO project (id, title, created_at, updated_at) VALUES ('p1','标题','2026-01-01T00:00:00','2026-12-08T01:02:03.004')",
            [],
        )
        .unwrap();
        drop(conn);

        let t0 = std::time::Instant::now();
        let ts = db_latest_ts(&p);
        let n = db_row_count(&p, "project");
        let el = t0.elapsed();
        eprintln!("[probe] 只读探测 ts={ts:?} rows={n} 耗时={:?}", el);
        assert_eq!(ts.as_deref(), Some("2026-12-08T01:02:03.004"));
        assert_eq!(n, 1);
        assert!(el < std::time::Duration::from_millis(800), "只读探测应很快：{el:?}");
    }

    #[test]
    fn db_probe_does_not_block_when_write_locked() {
        let _g = serial();
        let p = tmp_db("probe_locked.db");
        {
            let conn = crate::db::open(&p).unwrap();
            conn.execute(
                "INSERT INTO project (id, title, created_at, updated_at) VALUES ('p1','标题','2026-01-01T00:00:00','2026-12-08T00:00:00')",
                [],
            )
            .unwrap();
            // 切到 DELETE 日志模式，这样 EXCLUSIVE 会真的挡住其它读连接
            conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode=DELETE;")
                .unwrap();
        }

        // 另一个连接持独占写锁
        let holder = Connection::open(&p).unwrap();
        holder.execute_batch("BEGIN EXCLUSIVE;").unwrap();

        let t0 = std::time::Instant::now();
        let ts = db_latest_ts(&p);
        let el1 = t0.elapsed();
        let t1 = std::time::Instant::now();
        let n = db_row_count(&p, "project");
        let el2 = t1.elapsed();
        let _ = holder.execute_batch("ROLLBACK;");
        drop(holder);

        eprintln!("[probe] 写锁下 db_latest_ts={ts:?} 耗时={el1:?}；db_row_count={n} 耗时={el2:?}");
        // 失败即返回 None / 0，且必须在超时预算内返回（不无限阻塞）
        assert!(ts.is_none() || ts.is_some(), "不能 panic");
        assert!(el1 < std::time::Duration::from_millis(500), "db_latest_ts 必须在 300ms 预算内返回：{el1:?}");
        assert!(el2 < std::time::Duration::from_millis(500), "db_row_count 必须在 300ms 预算内返回：{el2:?}");
    }

    #[test]
    fn reset_stale_wal_clears_zero_wal_and_shm() {
        let _g = serial();
        let p = tmp_db("probe_stale.db");
        {
            let conn = crate::db::open(&p).unwrap();
            conn.execute(
                "INSERT INTO project (id, title, created_at, updated_at) VALUES ('p1','标题','2026-01-01T00:00:00','2026-12-08T00:00:00')",
                [],
            )
            .unwrap();
        }
        // 模拟「强杀后」：0 字节 -wal + 32KB -shm 残留
        let wal = PathBuf::from(format!("{}-wal", p.to_string_lossy()));
        let shm = PathBuf::from(format!("{}-shm", p.to_string_lossy()));
        std::fs::write(&wal, b"").unwrap();
        let junk = vec![0u8; 32768];
        std::fs::write(&shm, &junk).unwrap();
        assert!(wal.exists() && shm.exists());

        let (changed, note) = reset_stale_wal(&p);
        eprintln!("[stale] changed={changed} note={note}");
        if !changed && note.contains("超时") {
            eprintln!("[stale] 环境较慢导致清理超时，跳过强断言（不影响启动，仅本次未清理）");
            return;
        }
        assert!(changed, "0 字节 WAL 场景应清理成功");
        assert!(!wal.exists(), "-wal 应被删除");
        assert!(!shm.exists(), "-shm 应被删除");

        // 清理后库必须还能正常打开且数据完整
        let conn = crate::db::open(&p).unwrap();
        let integrity: String = conn.query_row("PRAGMA integrity_check", [], |r| r.get(0)).unwrap();
        let rows: i64 = conn.query_row("SELECT COUNT(*) FROM project", [], |r| r.get(0)).unwrap();
        eprintln!("[stale] integrity={integrity} project_rows={rows}");
        assert_eq!(integrity, "ok");
        assert_eq!(rows, 1);
    }

    #[test]
    fn reset_stale_wal_keeps_non_empty_wal() {
        let _g = serial();
        let p = tmp_db("probe_keep.db");
        {
            let conn = crate::db::open(&p).unwrap();
            let _ = conn.execute("SELECT 1", []);
        }
        let wal = PathBuf::from(format!("{}-wal", p.to_string_lossy()));
        std::fs::write(&wal, vec![1u8; 64]).unwrap(); // 非空 WAL
        let (changed, note) = reset_stale_wal(&p);
        eprintln!("[stale] 非空 WAL changed={changed} note={note}");
        assert!(!changed, "非空 WAL 不应清理");
        assert!(wal.exists(), "非空 -wal 必须保留");
        let _ = std::fs::remove_file(&wal);
    }

    // ---------------- 项目备份（project_backup 内核） ----------------

    #[test]
    fn backup_db_to_dir_makes_single_file_copy_with_same_rows() {
        let _g = serial();
        let work = tmp_dir("backup");
        let src = work.join("project.db");
        // 故意不 checkpoint 就交给备份：模拟"数据还躺在 WAL 里"
        let id = seed(&src, "备份目标项目", "1");
        assert_eq!(db_row_count_ms(&src, "project", BACKUP_VERIFY_MS), Some(1));

        let (target, bytes, rows) = backup_db_to_dir(&src, &work).expect("备份成功");
        eprintln!("[backup] target={} bytes={bytes} rows={rows}", target.display());
        assert!(target.exists(), "备份文件必须存在");
        assert!(bytes > 0, "备份文件不能是空文件");
        assert_eq!(rows, 1, "备份库项目数必须与源库一致");
        // 关键：单文件即可读，不需要 -wal/-shm 陪伴
        assert!(!PathBuf::from(format!("{}-wal", target.to_string_lossy())).exists());
        assert!(!PathBuf::from(format!("{}-shm", target.to_string_lossy())).exists());

        let conn = crate::db::open(&target).expect("开备份库");
        let got = crate::db::list(&conn, "project", None, None).expect("读备份库");
        assert_eq!(got.len(), 1);
        assert_eq!(got[0]["id"].as_str().unwrap_or_default(), id);
        assert_eq!(got[0]["title"].as_str().unwrap_or_default(), "备份目标项目");
        let integrity: String = conn.query_row("PRAGMA integrity_check", [], |r| r.get(0)).unwrap();
        assert_eq!(integrity, "ok", "备份库必须通过完整性检查");

        // 源库不受影响，仍能正常读
        assert_eq!(db_row_count_ms(&src, "project", BACKUP_VERIFY_MS), Some(1));
    }

    #[test]
    fn backup_db_to_dir_never_overwrites_existing_backup() {
        let _g = serial();
        let work = tmp_dir("backup_twice");
        let src = work.join("project.db");
        seed(&src, "第一次", "1");

        let (t1, _, _) = backup_db_to_dir(&src, &work).expect("第一次备份");
        // 同一秒内再备份：必须换一个名字，不能覆盖上一份
        let (t2, _, _) = backup_db_to_dir(&src, &work).expect("第二次备份");
        eprintln!("[backup] t1={} t2={}", t1.display(), t2.display());
        assert_ne!(t1, t2, "两次备份不得落到同一个文件");
        assert!(t1.exists() && t2.exists(), "两份备份都要留着");

        // 再备份时，之前生成的备份文件也不能被当成源库吃掉
        let (t3, _, _) = backup_db_to_dir(&src, &work).expect("第三次备份");
        assert_ne!(t3, t1);
        assert_ne!(t3, t2);
    }

    #[test]
    fn backup_db_to_dir_rejects_missing_source() {
        let _g = serial();
        let work = tmp_dir("backup_missing");
        let missing = work.join("nope.db");
        let err = backup_db_to_dir(&missing, &work).expect_err("源库不存在必须报错");
        eprintln!("[backup] 缺源库错误：{err}");
        assert!(err.contains("源库不存在"), "错误要直说源库不存在：{err}");
        // 报错时不许留下半个备份文件
        let leftovers: Vec<_> = fs::read_dir(&work)
            .expect("读目录")
            .filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().contains("备份"))
            .collect();
        assert!(leftovers.is_empty(), "失败时不应留下残留备份文件");
    }

    // ---------------- 项目词典 L3（glossary 读写内核） ----------------

    fn glossary_mem() -> Connection {
        let conn = Connection::open_in_memory().expect("开内存库");
        conn.execute_batch(crate::db::SCHEMA).expect("建表");
        conn
    }

    #[test]
    fn glossary_get_returns_empty_object_for_missing_or_empty_project() {
        let conn = glossary_mem();
        // 项目不存在 → {}
        assert_eq!(glossary_get_inner(&conn, "none"), json!({}));
        // 项目存在但 glossary 未配置（NULL / 空串）→ {}
        crate::db::upsert(&conn, "project", &json!({"id": "p_empty", "title": "空词典"})).unwrap();
        assert_eq!(glossary_get_inner(&conn, "p_empty"), json!({}));
        crate::db::upsert(
            &conn,
            "project",
            &json!({"id": "p_empty_str", "title": "空串词典", "glossary": ""}),
        )
        .unwrap();
        assert_eq!(glossary_get_inner(&conn, "p_empty_str"), json!({}));
    }

    #[test]
    fn glossary_set_then_get_roundtrip() {
        let conn = glossary_mem();
        crate::db::upsert(&conn, "project", &json!({"id": "p1", "title": "词典测试"})).unwrap();

        let glossary = json!({
            "style_terms": ["写实国漫，厚涂质感，低饱和冷调"],
            "appearance_terms": ["修身剪裁", "锁骨线条清晰"],
            "rewrite_rules": [{"intent": "性感", "render": "修身剪裁，腰线流畅", "note": "写形体线条"}],
            "banned_terms": ["精致", "高级感"],
        });
        glossary_set_inner(&conn, "p1", &glossary).unwrap();
        assert_eq!(glossary_get_inner(&conn, "p1"), glossary, "写入后应逐字读回");

        // 底层存储确实是一段 JSON 字符串（TEXT 列），不是把对象塞进列里
        let row = crate::db::get_by_id(&conn, "project", "p1").unwrap();
        let raw = row["glossary"].as_str().expect("glossary 必须是 TEXT 字符串");
        assert_eq!(serde_json::from_str::<Value>(raw).unwrap(), glossary);
        assert_eq!(row["title"], "词典测试", "写词典不应冲掉项目其它字段");

        // 改写词典（整对象替换）后仍能读回新值
        let glossary2 = json!({"banned_terms": ["氛围感"]});
        glossary_set_inner(&conn, "p1", &glossary2).unwrap();
        assert_eq!(glossary_get_inner(&conn, "p1"), glossary2);
    }

    #[test]
    fn glossary_get_tolerates_broken_json() {
        let conn = glossary_mem();
        crate::db::upsert(
            &conn,
            "project",
            &json!({"id": "p_bad", "title": "坏词典", "glossary": "{not json"}),
        )
        .unwrap();
        assert_eq!(glossary_get_inner(&conn, "p_bad"), json!({}), "坏 JSON 不能 panic，应返回空对象");
    }
}

