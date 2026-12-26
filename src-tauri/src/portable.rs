//! 可移植工程导出 / 路径还原（PRD §5.3「数据库仅存相对路径」的落地方式）。
//!
//! **为什么不直接迁移线上库**：把运行中的库批量改成相对路径，必须同时让前端 `assetUrl()` 全链路支持相对路径，
//! 任何一处漏掉都会让老项目打不开、缩略图全破。用户库里有真实数据，这个赌注不值当。
//!
//! 所以改成「导出时转换」：
//!   1. `project_export_movable`：用 `VACUUM INTO` 复制一份**副本**，只在这个副本里把绝对路径抹成相对路径。
//!      原库一个字节都不改，导出的是一份可以搬到别的机器/目录的工程。
//!   2. `project_paths_absolutize`：在新机器上把相对路径按**当前工程根**拼回绝对。
//!      这是显式动作，由用户在设置页主动点，不会偷偷改数据。
//!
//! 两个方向都只处理「确定是单一路径」的列；JSON 数组类字段（ref_images 等）不碰，避免把 JSON 结构改坏。

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

use rusqlite::types::Value as SqlValue;
use rusqlite::Connection;
use serde_json::{json, Value};
use tauri::State;

use crate::db::{self, Db};
use crate::storage;
use crate::DbPath;

/// 需要转换的表与列（只收确定为「单个文件路径」的字段）
const PATH_COLUMNS: &[(&str, &[&str])] = &[
    ("shot", &["image_path", "video_path", "audio_path", "sfx_path", "reference_video"]),
    ("episode", &["compose_path"]),
    ("media_asset", &["path"]),
    ("shot_assets", &["path"]),
    ("asset_photos", &["path"]),
];

fn root_prefix() -> String {
    let root = storage::current_root();
    let mut s = root.to_string_lossy().to_string();
    // 统一成 / 结尾，配合两种斜杠写法各替换一次
    if !s.ends_with('/') && !s.ends_with('\\') {
        s.push('/');
    }
    s
}

fn stamp() -> String {
    chrono::Local::now().format("%Y%m%d-%H%M%S").to_string()
}

/// 递归复制目录，返回 (文件数, 字节数)。源不存在时返回 (0,0) 而不报错——
/// 没有素材目录的工程照样能导出，只是没东西可搬。
fn copy_dir_all(src: &Path, dst: &Path) -> Result<(u64, u64), String> {
    if !src.exists() {
        return Ok((0, 0));
    }
    std::fs::create_dir_all(dst).map_err(|e| format!("创建目录失败 {}: {e}", dst.display()))?;
    let mut files = 0u64;
    let mut bytes = 0u64;
    let entries = std::fs::read_dir(src).map_err(|e| format!("读取目录失败 {}: {e}", src.display()))?;
    for entry in entries {
        let entry = entry.map_err(|e| format!("遍历目录失败: {e}"))?;
        let from = entry.path();
        let to = dst.join(entry.file_name());
        let meta = entry.metadata().map_err(|e| format!("读文件信息失败: {e}"))?;
        if meta.is_dir() {
            let (f, b) = copy_dir_all(&from, &to)?;
            files += f;
            bytes += b;
        } else {
            std::fs::copy(&from, &to).map_err(|e| format!("复制失败 {}: {e}", from.display()))?;
            files += 1;
            bytes += meta.len();
        }
    }
    Ok((files, bytes))
}

/// 导出一份可移植工程：绝对路径 → 相对路径（只改副本），并把素材目录一起打包
#[tauri::command(rename_all = "snake_case")]
pub fn project_export_movable(dbpath: State<'_, DbPath>) -> Result<Value, String> {
    let src = PathBuf::from(dbpath.0.lock().map_err(|e| format!("路径锁失败: {e}"))?.clone());
    if !src.exists() {
        return Err(format!("当前库不存在：{}", src.display()));
    }
    let dir = src
        .parent()
        .map(|p| p.to_path_buf())
        .ok_or("取不到库所在目录")?;

    // 导出一个自包含目录：portable-<stamp>/{project.db, assets/, exports/}
    let out_dir = loop {
        let cand = dir.join(format!("portable-{}", stamp()));
        if !cand.exists() {
            break cand;
        }
        std::thread::sleep(std::time::Duration::from_millis(1100));
    };
    std::fs::create_dir_all(&out_dir).map_err(|e| format!("创建导出目录失败: {e}"))?;
    let target = out_dir.join("project.db");

    // 1) VACUUM INTO 拿一个干净副本（自带 WAL 合并，不用手动拷 -wal/-shm）
    {
        let conn = rusqlite::Connection::open(&src).map_err(|e| format!("打开源库失败: {e}"))?;
        let sql = format!("VACUUM INTO '{}'", target.to_string_lossy().replace('\'', "''"));
        conn.execute_batch(&sql)
            .map_err(|e| format!("复制库失败: {e}"))?;
    }

    // 2) 只在副本里把根目录前缀抹掉
    let root = root_prefix();
    let root_win = root.replace('/', "\\");
    let mut touched = 0usize;
    {
        let conn = rusqlite::Connection::open(&target).map_err(|e| format!("打开副本失败: {e}"))?;
        for (table, cols) in PATH_COLUMNS {
            for col in *cols {
                // 一张表可能没有这一列（老库差异），失败就跳过，不阻断其它列
                for prefix in [root.as_str(), root_win.as_str()] {
                    let sql = format!(
                        "UPDATE {table} SET {col} = replace({col}, '{}', '') WHERE {col} LIKE '{}%'",
                        prefix.replace('\'', "''"),
                        prefix.replace('\'', "''")
                    );
                    if let Ok(n) = conn.execute(&sql, []) {
                        touched += n;
                    }
                }
            }
        }
    }

    // 2.5) 安全设计：导出副本里清空 API Key（只动副本，运行库一个字节都不改）。
    //      Key 属于「换机器必须重填」的凭据，跟着工程文件搬走等于把凭据写到 U 盘上。
    let keys_excluded = {
        let conn = rusqlite::Connection::open(&target).map_err(|e| format!("打开副本失败: {e}"))?;
        conn.execute(
            "UPDATE provider_config SET api_key_enc = '' WHERE api_key_enc IS NOT NULL AND api_key_enc <> ''",
            [],
        )
        .unwrap_or(0)
    };

    let bytes = std::fs::metadata(&target).map(|m| m.len()).unwrap_or(0);
    // 3) 素材与成片一起打包：导出的目录要能整体搬走，不能只有一份没有媒体的库
    let (asset_files, asset_bytes) = copy_dir_all(&dir.join("assets"), &out_dir.join("assets"))?;
    let (export_files, export_bytes) = copy_dir_all(&dir.join("exports"), &out_dir.join("exports"))?;
    let total_bytes = bytes + asset_bytes + export_bytes;

    storage::log_line(&format!(
        "可移植工程已导出：{}（db 改写 {touched} 个路径，素材 {asset_files} 个文件 / 成片 {export_files} 个文件）",
        out_dir.display()
    ));
    Ok(json!({
        "path": target.to_string_lossy(),
        "dir": out_dir.to_string_lossy(),
        "media_dir": out_dir.join("assets").to_string_lossy(),
        "bytes": total_bytes,
        "db_bytes": bytes,
        "asset_files": asset_files,
        "export_files": export_files,
        "converted": touched,
        "root": root,
        // 安全口径（spec 2026-12-21 §4）：导出副本已排除 API Key
        "keys_excluded": keys_excluded,
        "keys_note": "导出副本已排除 API Key",
        "message": format!(
            "已导出可移植工程：整个目录可整体搬走（db {touched} 个路径已转相对，素材 {asset_files} 个文件、成片 {export_files} 个文件，合计 {:.1} MB）。导出副本已排除 API Key（{keys_excluded} 条通道），到新机器后需重新填 Key，再点「还原绝对路径」即可继续用。",
            total_bytes as f64 / 1024.0 / 1024.0
        ),
    }))
}

/// 把当前库里以相对形式存在的路径，按当前工程根拼回绝对（换机器后的显式动作）
#[tauri::command(rename_all = "snake_case")]
pub fn project_paths_absolutize(db: State<'_, Db>) -> Result<Value, String> {
    // 导出时存的是反斜杠相对路径（Windows），还原也用同一种分隔符，避免拼出 \data/assets 这种混合写法
    let root = root_prefix().replace('/', "\\");
    let conn = db.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let mut touched = 0usize;
    let mut errors: Vec<String> = Vec::new();

    for (table, cols) in PATH_COLUMNS {
        for col in *cols {
            // 判定「相对」：非空、且不是盘符开头、也不是 http/asset 这类协议头
            let cond = format!(
                "{col} IS NOT NULL AND {col} <> '' AND {col} NOT LIKE '_:%' AND {col} NOT LIKE '/%' AND {col} NOT LIKE 'http%' AND {col} NOT LIKE 'asset:%'"
            );
            // SQLite 里 '前缀' || 列 = 前缀拼原值
            let sql = format!(
                "UPDATE {table} SET {col} = '{}' || {col} WHERE {cond}",
                root.replace('\'', "''")
            );
            match conn.execute(&sql, []) {
                Ok(n) => touched += n,
                Err(e) => errors.push(format!("{table}.{col}: {e}")),
            }
        }
    }

    storage::log_line(&format!("绝对路径还原：{touched} 个字段，根目录 {}", root));
    Ok(json!({
        "ok": true,
        "converted": touched,
        "root": root,
        "errors": errors,
        "message": format!("已把 {touched} 个相对路径按当前工程根还原成绝对路径。"),
    }))
}

/// 只读预检：统计当前库里有多少绝对路径 / 相对路径，供设置页显示
#[tauri::command(rename_all = "snake_case")]
pub fn project_paths_report(db: State<'_, Db>) -> Result<Value, String> {
    let conn = db.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let mut abs = 0i64;
    let mut rel = 0i64;
    for (table, cols) in PATH_COLUMNS {
        for col in *cols {
            let a: i64 = conn
                .query_row(
                    &format!("SELECT count(*) FROM {table} WHERE {col} LIKE '_:%'"),
                    [],
                    |r| r.get(0),
                )
                .unwrap_or(0);
            let r: i64 = conn
                .query_row(
                    &format!(
                        "SELECT count(*) FROM {table} WHERE {col} IS NOT NULL AND {col} <> '' AND {col} NOT LIKE '_:%'"
                    ),
                    [],
                    |r| r.get(0),
                )
                .unwrap_or(0);
            abs += a;
            rel += r;
        }
    }
    Ok(json!({ "absolute": abs, "relative": rel }))
}

/* ------------------------------------------------------------------ *
 * 工程包导入（C-06 / O-08）
 *
 * 口径：「打开工程包」= 把导出的 portable-xxx 目录读回当前库。
 *   - 素材整体拷进当前工程根，库里相对路径在这一步直接拼成绝对，导入完就能看能播；
 *   - 项目 / 集 / 镜头撞 id 时换新 id，并连带改子表的 project_id / episode_id / shot_id，
 *     所以同一个包导两次不会互相覆盖，只会多出一份副本；
 *   - 只认包里实际存在的表与列（老包缺列也不炸），逐表统计搬了多少行；
 *   - 导入前不动当前库的既有数据，全程在事务里，中途失败整批回滚。
 * ------------------------------------------------------------------ */

/// 表拷贝顺序：父表先于子表，剩下的按名字排，保证引用关系先落地
const IMPORT_ORDER: &[&str] = &["project", "episode", "shot"];

/// 路径列判定：非空、非绝对、非协议头 → 需要按当前工程根补全
fn looks_relative_path(s: &str) -> bool {
    if s.is_empty() || s.starts_with('/') || s.starts_with("http") || s.starts_with("asset:") {
        return false;
    }
    // 盘符开头（C:\ 或 C:/）算绝对
    let head: Vec<char> = s.chars().take(2).collect();
    !(head.len() == 2 && head[0].is_ascii_alphabetic() && head[1] == ':')
}

fn table_exists(conn: &Connection, schema: &str, table: &str) -> bool {
    conn.query_row(
        &format!("SELECT count(*) FROM {schema}.sqlite_master WHERE type='table' AND name=?1"),
        [table],
        |r| r.get::<_, i64>(0),
    )
    .map(|n| n > 0)
    .unwrap_or(false)
}

fn columns_of(conn: &Connection, schema: &str, table: &str) -> Vec<String> {
    let mut out = Vec::new();
    let sql = format!("PRAGMA {schema}.table_info('{}')", table.replace('\'', "''"));
    if let Ok(mut st) = conn.prepare(&sql) {
        if let Ok(rows) = st.query_map([], |r| r.get::<_, String>(1)) {
            for c in rows.flatten() {
                out.push(c);
            }
        }
    }
    out
}

fn table_names(conn: &Connection, schema: &str) -> Vec<String> {
    let mut out = Vec::new();
    let sql = format!(
        "SELECT name FROM {schema}.sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
    );
    if let Ok(mut st) = conn.prepare(&sql) {
        if let Ok(rows) = st.query_map([], |r| r.get::<_, String>(0)) {
            for t in rows.flatten() {
                out.push(t);
            }
        }
    }
    out.sort_by_key(|t| {
        IMPORT_ORDER
            .iter()
            .position(|x| x == t)
            .unwrap_or(IMPORT_ORDER.len())
    });
    out
}

fn sqlv_to_string(v: &SqlValue) -> Option<String> {
    match v {
        SqlValue::Text(s) => Some(s.clone()),
        _ => None,
    }
}

/// 把工程包里的数据并进当前库（conn 为当前运行库）
pub fn import_from(conn: &mut Connection, pkg_dir: &Path) -> Result<Value, String> {
    let pkg_db = if pkg_dir.is_file() {
        pkg_dir.to_path_buf()
    } else {
        pkg_dir.join("project.db")
    };
    if !pkg_db.exists() {
        return Err(format!(
            "这个工程包里没有 project.db：{}",
            pkg_dir.display()
        ));
    }

    // ATTACH 不能在事务里执行，所以先挂包、再开事务
    conn.execute("ATTACH DATABASE ?1 AS imp", [pkg_db.to_string_lossy().to_string()])
        .map_err(|e| format!("挂载工程包失败: {e}"))?;

    let result = (|| -> Result<Value, String> {
        let pkg_tables = table_names(conn, "imp");
        if !pkg_tables.iter().any(|t| t == "project") {
            return Err("这个库不像工程包：里面没有 project 表".to_string());
        }

        // 包里有哪些项目（按 id 收口，子表只搬这些项目的数据）
        let mut pkg_projects: Vec<String> = Vec::new();
        {
            let mut st = conn
                .prepare("SELECT id FROM imp.project")
                .map_err(|e| format!("读工程包项目失败: {e}"))?;
            let rows = st.query_map([], |r| r.get::<_, String>(0)).map_err(|e| format!("读工程包项目失败: {e}"))?;
            for id in rows.flatten() {
                pkg_projects.push(id);
            }
        }
        if pkg_projects.is_empty() {
            return Err("这个工程包里没有项目".to_string());
        }
        let pkg_set: HashSet<String> = pkg_projects.iter().cloned().collect();

        let mut proj_map: HashMap<String, String> = HashMap::new();
        let mut ep_map: HashMap<String, String> = HashMap::new();
        let mut shot_map: HashMap<String, String> = HashMap::new();
        let root_win = root_prefix().replace('/', "\\");

        conn.execute_batch("BEGIN IMMEDIATE")
            .map_err(|e| format!("开启事务失败: {e}"))?;

        let copy_result: Result<(Vec<(String, u64, u64)>, Vec<String>), String> = (|| {
            let mut stats: Vec<(String, u64, u64)> = Vec::new();
            let mut titles: Vec<String> = Vec::new();

            for table in &pkg_tables {
                if !table_exists(conn, "main", table) {
                    continue;
                }
                let pkg_cols = columns_of(conn, "imp", table);
                let main_cols: HashSet<String> = columns_of(conn, "main", table).into_iter().collect();
                let cols: Vec<String> = pkg_cols.into_iter().filter(|c| main_cols.contains(c)).collect();
                if cols.is_empty() {
                    continue;
                }
                let idx_of = |name: &str| cols.iter().position(|c| c == name);
                let i_id = idx_of("id");
                let i_proj = idx_of("project_id");
                let i_ep = idx_of("episode_id");
                let i_shot = idx_of("shot_id");
                // 路径列：本表需要拼回绝对的列名
                let path_cols: HashSet<String> = PATH_COLUMNS
                    .iter()
                    .filter(|(t, _)| t == table)
                    .flat_map(|(_, cs)| cs.iter().map(|c| c.to_string()))
                    .collect();

                let select_sql = format!(
                    "SELECT {} FROM imp.{}",
                    cols.iter().map(|c| format!("\"{c}\"")).collect::<Vec<_>>().join(", "),
                    table
                );
                let mut rows_out: Vec<Vec<SqlValue>> = Vec::new();
                {
                    let mut st = conn.prepare(&select_sql).map_err(|e| format!("读 {table} 失败: {e}"))?;
                    let mut q = st.query([]).map_err(|e| format!("读 {table} 失败: {e}"))?;
                    while let Some(r) = q.next().map_err(|e| format!("读 {table} 失败: {e}"))? {
                        let mut vals: Vec<SqlValue> = Vec::with_capacity(cols.len());
                        for i in 0..cols.len() {
                            vals.push(r.get::<_, SqlValue>(i).unwrap_or(SqlValue::Null));
                        }
                        rows_out.push(vals);
                    }
                }

                let (mut copied, mut skipped) = (0u64, 0u64);
                for mut vals in rows_out {
                    // 子表：只搬包内项目的行
                    if table != "project" {
                        if let Some(i) = i_proj {
                            let pid = sqlv_to_string(&vals[i]).unwrap_or_default();
                            if !pkg_set.contains(&pid) {
                                skipped += 1;
                                continue;
                            }
                        }
                    } else if let Some(i) = i_id {
                        if let Some(t) = sqlv_to_string(&vals[idx_of("title").unwrap_or(i)]) {
                            titles.push(t);
                        }
                    }

                    // 1) id 撞了就换新 id（同时登记映射，子表引用跟着改）
                    if let Some(i) = i_id {
                        if let Some(id) = sqlv_to_string(&vals[i]) {
                            let taken: bool = conn
                                .query_row(
                                    &format!("SELECT count(*) FROM main.{table} WHERE id=?1"),
                                    [&id],
                                    |r| r.get::<_, i64>(0),
                                )
                                .map(|n| n > 0)
                                .unwrap_or(false);
                            let new_id = if taken { db::gen_id(table) } else { id.clone() };
                            match table.as_str() {
                                "project" => proj_map.insert(id, new_id.clone()),
                                "episode" => ep_map.insert(id, new_id.clone()),
                                "shot" => shot_map.insert(id, new_id.clone()),
                                _ => None,
                            };
                            vals[i] = SqlValue::Text(new_id);
                        }
                    }

                    // 2) 引用列改指到新 id
                    if let Some(i) = i_proj {
                        if table != "project" {
                            if let Some(v) = sqlv_to_string(&vals[i]) {
                                if let Some(nv) = proj_map.get(&v) {
                                    vals[i] = SqlValue::Text(nv.clone());
                                }
                            }
                        }
                    }
                    if let (Some(i), false) = (i_ep, ep_map.is_empty()) {
                        if let Some(v) = sqlv_to_string(&vals[i]) {
                            if let Some(nv) = ep_map.get(&v) {
                                vals[i] = SqlValue::Text(nv.clone());
                            }
                        }
                    }
                    if let (Some(i), false) = (i_shot, shot_map.is_empty()) {
                        if let Some(v) = sqlv_to_string(&vals[i]) {
                            if let Some(nv) = shot_map.get(&v) {
                                vals[i] = SqlValue::Text(nv.clone());
                            }
                        }
                    }

                    // 3) 相对路径 → 当前工程根下的绝对路径
                    for (ci, col) in cols.iter().enumerate() {
                        if !path_cols.contains(col) {
                            continue;
                        }
                        if let Some(s) = sqlv_to_string(&vals[ci]) {
                            if looks_relative_path(&s) {
                                vals[ci] = SqlValue::Text(format!("{root_win}{}", s.trim_start_matches(['\\', '/'])));
                            }
                        }
                    }

                    let sql = format!(
                        "INSERT OR IGNORE INTO main.{} ({}) VALUES ({})",
                        table,
                        cols.iter().map(|c| format!("\"{c}\"")).collect::<Vec<_>>().join(", "),
                        (1..=cols.len()).map(|i| format!("?{i}")).collect::<Vec<_>>().join(", ")
                    );
                    match conn.execute(&sql, rusqlite::params_from_iter(vals.iter())) {
                        Ok(1) => copied += 1,
                        Ok(_) => skipped += 1,
                        Err(e) => return Err(format!("写入 {table} 失败: {e}")),
                    }
                }
                stats.push((table.clone(), copied, skipped));
            }
            Ok((stats, titles))
        })();

        match copy_result {
            Ok((stats, titles)) => {
                conn.execute_batch("COMMIT").map_err(|e| format!("提交失败: {e}"))?;
                Ok(json!({
                    "ok": true,
                    "projects": titles,
                    "tables": stats.iter().map(|(t, c, s)| json!({"table": t, "copied": c, "skipped": s})).collect::<Vec<_>>(),
                    "copied": stats.iter().map(|(_, c, _)| *c).sum::<u64>(),
                    "skipped": stats.iter().map(|(_, _, s)| *s).sum::<u64>(),
                    "root": root_prefix(),
                    "dir": pkg_dir.to_string_lossy(),
                }))
            }
            Err(e) => {
                let _ = conn.execute_batch("ROLLBACK");
                Err(e)
            }
        }
    })();

    let _ = conn.execute_batch("DETACH DATABASE imp");
    result
}

/// 把工程包里的素材 / 成片并进当前工程根：同名文件已存在就跳过（不覆盖当前库在用的文件）
fn merge_dir(src: &Path, dst: &Path) -> Result<(u64, u64), String> {
    if !src.exists() {
        return Ok((0, 0));
    }
    std::fs::create_dir_all(dst).map_err(|e| format!("创建目录失败 {}: {e}", dst.display()))?;
    let (mut copied, mut skipped) = (0u64, 0u64);
    let entries = std::fs::read_dir(src).map_err(|e| format!("读取目录失败 {}: {e}", src.display()))?;
    for entry in entries {
        let entry = entry.map_err(|e| format!("遍历目录失败: {e}"))?;
        let from = entry.path();
        let to = dst.join(entry.file_name());
        let meta = entry.metadata().map_err(|e| format!("读文件信息失败: {e}"))?;
        if meta.is_dir() {
            let (c, s) = merge_dir(&from, &to)?;
            copied += c;
            skipped += s;
            continue;
        }
        if to.exists() {
            skipped += 1;
            continue;
        }
        std::fs::copy(&from, &to).map_err(|e| format!("复制失败 {}: {e}", from.display()))?;
        copied += 1;
    }
    Ok((copied, skipped))
}

/// 打开工程包：把 portable 目录（或其中的 project.db）一键还原进当前库
#[tauri::command(rename_all = "snake_case")]
pub fn project_import_movable(db: State<'_, Db>, dbpath: State<'_, DbPath>, path: String) -> Result<Value, String> {
    let picked = PathBuf::from(path.trim());
    if !picked.exists() {
        return Err(format!("找不到这个工程包：{}", picked.display()));
    }
    let pkg_dir = if picked.is_dir() {
        picked.clone()
    } else {
        picked.parent().map(|p| p.to_path_buf()).ok_or("取不到工程包所在目录")?
    };

    // 防呆：把正在用的库当工程包导入，等于自己覆盖自己
    if let Ok(cur) = dbpath.0.lock() {
        let cur_path = PathBuf::from(cur.clone());
        let pkg_db = if picked.is_dir() { picked.join("project.db") } else { picked.clone() };
        if cur_path.exists() && pkg_db.exists() && cur_path.canonicalize().ok() == pkg_db.canonicalize().ok() {
            return Err("这就是当前正在用的库，不能当作工程包导入".to_string());
        }
    }

    let mut conn = db.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let mut out = import_from(&mut conn, &pkg_dir)?;

    // 素材与成片：搬到当前工程根，路径在导入时已经拼成了这里的绝对路径
    let root = PathBuf::from(root_prefix());
    let (assets_copied, assets_skipped) = merge_dir(&pkg_dir.join("assets"), &root.join("assets"))?;
    let (exports_copied, exports_skipped) = merge_dir(&pkg_dir.join("exports"), &root.join("exports"))?;

    if let Some(obj) = out.as_object_mut() {
        obj.insert(
            "files".to_string(),
            json!({
                "copied": assets_copied + exports_copied,
                "skipped": assets_skipped + exports_skipped,
                "assets_copied": assets_copied,
                "exports_copied": exports_copied,
            }),
        );
        let names = obj
            .get("projects")
            .and_then(|v| v.as_array())
            .map(|a| a.iter().filter_map(|x| x.as_str()).collect::<Vec<_>>().join("、"))
            .unwrap_or_default();
        obj.insert(
            "message".to_string(),
            json!(format!(
                "已打开工程包：还原 {} 个项目（{}），搬入 {} 个素材/成片文件，跳过同名 {} 个。项目已出现在项目列表里。",
                obj.get("projects").and_then(|v| v.as_array()).map(|a| a.len()).unwrap_or(0),
                if names.is_empty() { "未命名".to_string() } else { names },
                assets_copied + exports_copied,
                assets_skipped + exports_skipped
            )),
        );
    }
    storage::log_line(&format!(
        "工程包已导入：{}（素材 {} 个，跳过同名 {} 个）",
        pkg_dir.display(),
        assets_copied + exports_copied,
        assets_skipped + exports_skipped
    ));
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 造一个「导出后的工程包」：库 + 一份素材
    fn make_package(tag: &str, project_id: &str, title: &str, with_shot: bool) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("f2studio_pkg_{}_{tag}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("assets")).unwrap();
        std::fs::write(dir.join("assets").join("a.png"), b"png").unwrap();

        let conn = Connection::open(dir.join("project.db")).unwrap();
        conn.execute_batch(db::SCHEMA).unwrap();
        conn.execute(
            "INSERT INTO project (id, title, created_at, updated_at) VALUES (?1, ?2, '2026-01-01T00:00:00.000', '2026-01-01T00:00:00.000')",
            rusqlite::params![project_id, title],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO episode (id, project_id, index_no, title) VALUES (?1, ?2, 1, '第 1 集')",
            rusqlite::params![format!("{project_id}_ep1"), project_id],
        )
        .unwrap();
        if with_shot {
            conn.execute(
                "INSERT INTO shot (id, episode_id, index_no, image_path) VALUES (?1, ?2, 1, ?3)",
                rusqlite::params![
                    format!("{project_id}_sh1"),
                    format!("{project_id}_ep1"),
                    "assets\\a.png"
                ],
            )
            .unwrap();
        }
        dir
    }

    fn memory_conn() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(db::SCHEMA).unwrap();
        conn
    }

    #[test]
    fn import_brings_project_and_children_and_fixes_paths() {
        let pkg = make_package("ok", "p_imp", "导入的片子", true);
        let mut conn = memory_conn();
        let out = import_from(&mut conn, &pkg).unwrap();

        let n: i64 = conn
            .query_row("SELECT count(*) FROM project WHERE id='p_imp'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(n, 1, "项目没导进来");
        let ep: i64 = conn
            .query_row("SELECT count(*) FROM episode WHERE project_id='p_imp'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(ep, 1, "集没跟着进来");

        // 相对路径已拼成当前工程根下的绝对路径
        let path: String = conn
            .query_row("SELECT image_path FROM shot WHERE episode_id='p_imp_ep1'", [], |r| r.get(0))
            .unwrap();
        assert!(path.starts_with(&root_prefix().replace('/', "\\")), "路径没拼成绝对：{path}");
        assert!(path.ends_with("a.png"));
        assert_eq!(out["copied"], json!(3));
        assert_eq!(out["projects"][0], json!("导入的片子"));
    }

    #[test]
    fn import_twice_does_not_clobber_existing() {
        let pkg = make_package("twice", "p_dup", "同名片子", false);
        let mut conn = memory_conn();
        import_from(&mut conn, &pkg).unwrap();
        import_from(&mut conn, &pkg).unwrap();

        let n: i64 = conn.query_row("SELECT count(*) FROM project", [], |r| r.get(0)).unwrap();
        assert_eq!(n, 2, "第二次导入应生成新 id 的项目，而不是覆盖");
        let ids: Vec<String> = {
            let mut st = conn.prepare("SELECT id FROM project ORDER BY id").unwrap();
            let rows = st.query_map([], |r| r.get::<_, String>(0)).unwrap();
            rows.flatten().collect()
        };
        assert_ne!(ids[0], ids[1], "第二份必须是新 id");
        // 每份项目各自带走自己那一集，没有串到别的项目上
        for id in &ids {
            let ep: i64 = conn
                .query_row("SELECT count(*) FROM episode WHERE project_id=?1", [id], |r| r.get(0))
                .unwrap();
            assert_eq!(ep, 1);
        }
    }

    #[test]
    fn import_rejects_non_package() {
        let dir = std::env::temp_dir().join(format!("f2studio_pkg_bad_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let mut conn = memory_conn();
        let err = import_from(&mut conn, &dir).unwrap_err();
        assert!(err.contains("project.db"), "错误提示要说清缺什么：{err}");
    }

    #[test]
    fn relative_path_detection_is_strict() {
        assert!(looks_relative_path("assets\\a.png"));
        assert!(looks_relative_path("assets/a.png"));
        assert!(!looks_relative_path("C:\\x\\a.png"));
        assert!(!looks_relative_path("/home/a.png"));
        assert!(!looks_relative_path("https://x/a.mp4"));
        assert!(!looks_relative_path("asset://localhost/x"));
        assert!(!looks_relative_path(""));
    }
}
