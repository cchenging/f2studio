//! 素材库：bgm / sfx / opening / ending / transition / video。
//!
//! `video` 是参考视频（角色动态神态 / 运镜 / 动作三类，分类靠 `tags` 承载），
//! 与音频共用一张 `media_asset` 表，不额外建表。
//!
//! 只做三件事：把本地文件复制进 `data/assets/media/<kind>/` 并登记、列出来、软删。
//! 文件本身不删（软删只改 deleted_at），避免用户素材被误删。
use crate::db::{self, Db};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use tauri::State;

pub const KINDS: [&str; 6] = ["bgm", "sfx", "opening", "ending", "transition", "video"];

fn safe(name: &str) -> String {
    name.chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.' { c } else { '_' })
        .collect()
}

/// 导入一个本地音频文件：复制到 data/assets/media/<kind>/ 并登记。
#[tauri::command(rename_all = "snake_case")]
pub async fn media_import(
    app: tauri::AppHandle,
    state: State<'_, Db>,
    kind: String,
    source_path: String,
    name: Option<String>,
) -> Result<Value, String> {
    let k = kind.trim().to_lowercase();
    if !KINDS.contains(&k.as_str()) {
        return Err(format!("不支持的素材类型：{kind}（可选 {}）", KINDS.join(" / ")));
    }
    let src = PathBuf::from(source_path.trim());
    if !src.exists() {
        return Err(format!("文件不存在：{}", src.display()));
    }
    let root = crate::media::data_dir_pub(&app)?;
    let dir = root.join("assets").join("media").join(&k);
    std::fs::create_dir_all(&dir).map_err(|e| format!("创建素材目录失败: {e}"))?;
    let stem = src.file_stem().and_then(|s| s.to_str()).unwrap_or("audio");
    let ext = src.extension().and_then(|s| s.to_str()).unwrap_or("mp3");
    let stamp = chrono::Local::now().format("%Y%m%d_%H%M%S");
    let file = dir.join(format!("{}_{}.{}", safe(stem), stamp, safe(ext)));
    std::fs::copy(&src, &file).map_err(|e| format!("复制素材失败: {e}"))?;
    let path_str = file.to_string_lossy().to_string();
    // 时长：交给 ffprobe（拿不到就留空，不阻塞导入）
    let dur = crate::media::probe_duration_pub(&path_str).unwrap_or(0.0);
    let display = name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .unwrap_or_else(|| stem.to_string());

    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let row = db::upsert(
        &conn,
        "media_asset",
        &json!({
            "kind": k,
            "name": display,
            "path": path_str,
            "duration_sec": dur,
            "tags": "",
            "note": "",
        }),
    )?;
    Ok(row)
}

/// 列出素材（可按 kind 过滤；默认不含软删）。
#[tauri::command(rename_all = "snake_case")]
pub async fn media_list(state: State<'_, Db>, kind: Option<String>) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let mut rows = db::list(&conn, "media_asset", None, None)?;
    rows.retain(|r| {
        r.get("deleted_at")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().is_empty())
            .unwrap_or(true)
    });
    if let Some(k) = kind.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        rows.retain(|r| r.get("kind").and_then(|v| v.as_str()).unwrap_or("") == k);
    }
    // 同 kind 内按名称排，方便下拉里找
    rows.sort_by(|a, b| {
        let ka = a.get("name").and_then(|v| v.as_str()).unwrap_or("");
        let kb = b.get("name").and_then(|v| v.as_str()).unwrap_or("");
        ka.cmp(kb)
    });
    Ok(Value::Array(rows))
}

/// 改名 / 备注（不动文件）。
#[tauri::command(rename_all = "snake_case")]
pub async fn media_update(
    state: State<'_, Db>,
    id: String,
    name: Option<String>,
    note: Option<String>,
    tags: Option<String>,
) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let mut patch = json!({ "id": id.trim() });
    if let Some(n) = name {
        patch["name"] = json!(n.trim());
    }
    if let Some(n) = note {
        patch["note"] = json!(n);
    }
    if let Some(t) = tags {
        patch["tags"] = json!(t);
    }
    Ok(db::upsert(&conn, "media_asset", &patch)?)
}

/// 软删：只置 deleted_at，文件保留。
#[tauri::command(rename_all = "snake_case")]
pub async fn media_delete(state: State<'_, Db>, id: String) -> Result<bool, String> {
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let ts = chrono::Local::now().format("%Y-%m-%dT%H:%M:%S%.3f").to_string();
    db::upsert(&conn, "media_asset", &json!({ "id": id.trim(), "deleted_at": ts }))?;
    Ok(true)
}

/// 按 id 取素材（合成时把素材名回显用）。
pub fn get_asset(conn: &rusqlite::Connection, id: &str) -> Option<Value> {
    let row = db::get_by_id(conn, "media_asset", id).ok()?;
    if row.is_null() {
        None
    } else {
        Some(row)
    }
}

/// 把「素材 id 或直接路径」统一解析成路径。
pub fn resolve_bgm_path(conn: &rusqlite::Connection, value: &str) -> (String, String) {
    let v = value.trim();
    if v.is_empty() {
        return (String::new(), String::new());
    }
    if let Some(a) = get_asset(conn, v) {
        let p = a.get("path").and_then(|x| x.as_str()).unwrap_or("").to_string();
        let n = a.get("name").and_then(|x| x.as_str()).unwrap_or("").to_string();
        if !p.is_empty() && Path::new(&p).exists() {
            return (p, n);
        }
    }
    (v.to_string(), String::new())
}