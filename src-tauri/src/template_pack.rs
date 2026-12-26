//! G-23 模板与预设包（最小可用版，PRD 6.4）。
//!
//! 把「项目模板」封装成一份可外发的 JSON（`<工程根>/exports/template-<时间戳>.json`）：
//! - 风格：project.style_prompt + config_json（风格 key / 比例 / 类型等）
//! - 设定骨架：角色 / 场景 / 道具的可复用文字设定（不导出参考图路径与产物）
//! - 分镜模板：首集镜头的可复用文字骨架（描述 / 台词 / 景别 / 运镜 / 时长等）
//! - 技能偏好：前端 localStorage 的角色技能覆盖值，由调用方传入、导入时原样回传
//!
//! 导入只新建项目与模板集/镜头，**不覆盖任何既有数据**；技能偏好由前端写回 localStorage。

use serde_json::{json, Map, Value};
use std::path::{Path, PathBuf};
use tauri::State;

use crate::db::{self, Db};
use crate::storage;

pub const PACK_FORMAT: &str = "f2studio.project_template";
pub const PACK_VERSION: u32 = 1;
const MAX_PACK_BYTES: u64 = 2 * 1024 * 1024;

fn text(v: &Value, key: &str) -> String {
    v.get(key)
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .trim()
        .to_string()
}

fn alive(v: &Value) -> bool {
    text(v, "deleted_at").is_empty()
}

fn compact(v: &Value, keys: &[&str]) -> Value {
    let mut out = Map::new();
    for k in keys {
        if let Some(val) = v.get(*k) {
            if !val.is_null() {
                let s = val.as_str().map(|x| x.trim());
                if !s.map(|x| x.is_empty()).unwrap_or(false) {
                    out.insert((*k).to_string(), val.clone());
                }
            }
        }
    }
    Value::Object(out)
}

fn stamp() -> String {
    chrono::Local::now().format("%Y%m%d-%H%M%S").to_string()
}

fn unique_dir() -> PathBuf {
    let root = storage::current_root();
    if root.as_os_str().is_empty() {
        return PathBuf::from("exports");
    }
    root.join("exports")
}

/// 纯函数：从库里抽出项目模板对象（不写盘、不依赖 Tauri）。
pub fn build_pack(conn: &rusqlite::Connection, project_id: String, skill_prefs: Option<Value>) -> Result<Value, String> {
    let pid = project_id.trim();
    if pid.is_empty() {
        return Err("请先选择一个项目再导出模板".into());
    }
    let p = db::get_by_id(conn, "project", pid)?;
    if p.is_null() || !alive(&p) {
        return Err("项目不存在或已在回收站，无法导出模板".into());
    }

    let style = json!({
        "style_prompt": text(&p, "style_prompt"),
        "config_json": text(&p, "config_json"),
        "genre": text(&p, "genre"),
        "platform": text(&p, "platform"),
        "glossary": text(&p, "glossary"),
    });

    let skeleton_keys: &[&str] = &["name", "role", "appearance", "atmosphere", "func_desc", "personality", "goal", "sheet_prompt", "views_json"];
    let mut characters = Vec::new();
    let mut locations = Vec::new();
    let mut props = Vec::new();
    for (table, bucket) in [("character", &mut characters), ("location", &mut locations), ("prop", &mut props)] {
        for row in db::list(conn, table, Some("project_id"), Some(pid))? {
            if !alive(&row) { continue; }
            let item = compact(&row, skeleton_keys);
            if item.as_object().map(|o| !o.is_empty()).unwrap_or(false) {
                bucket.push(item);
            }
        }
    }

    // 分镜模板：取首集镜头骨架；无镜头时仍导出空模板（风格+设定骨架可用）
    let mut episodes = db::list(conn, "episode", Some("project_id"), Some(pid))?;
    episodes.sort_by(|a, b| {
        a.get("index_no").and_then(|v| v.as_i64()).unwrap_or(0)
            .cmp(&b.get("index_no").and_then(|v| v.as_i64()).unwrap_or(0))
    });
    let mut shots = Vec::new();
    if let Some(first) = episodes.first() {
        let shot_keys: &[&str] = &[
            "index_no", "description", "dialogue", "shot_size", "camera", "camera_position",
            "action", "emotion", "lighting", "scene_note", "duration_sec",
            "transition", "transition_sec", "subtitle_mode", "chain_prev", "video_drive",
        ];
        let mut rows = db::list(conn, "shot", Some("episode_id"), Some(text(first, "id").as_str()))?;
        rows.sort_by(|a, b| {
            a.get("index_no").and_then(|v| v.as_i64()).unwrap_or(0)
                .cmp(&b.get("index_no").and_then(|v| v.as_i64()).unwrap_or(0))
        });
        for row in rows {
            if !alive(&row) { continue; }
            let item = compact(&row, shot_keys);
            if item.as_object().map(|o| !o.is_empty()).unwrap_or(false) {
                shots.push(item);
            }
        }
    }

    let prefs = skill_prefs.unwrap_or_else(|| json!({}));
    if !prefs.is_object() {
        return Err("技能偏好必须是对象".into());
    }

    Ok(json!({
        "format": PACK_FORMAT,
        "version": PACK_VERSION,
        "exported_at": db::now_iso(),
        "source": { "project_id": pid, "title": text(&p, "title") },
        "style": style,
        "setting_skeleton": { "characters": characters, "locations": locations, "props": props },
        "shot_template": { "title": text(episodes.first().unwrap_or(&json!({})), "title"), "shots": shots },
        "skill_prefs": prefs,
    }))
}

/// 纯函数：校验模板包结构，坏包给中文原因，不静默吞掉。
pub fn validate_pack(v: &Value) -> Result<(), String> {
    let fmt = v.get("format").and_then(|x| x.as_str()).unwrap_or("");
    if fmt != PACK_FORMAT {
        return Err(format!("不是 F2Studio 项目模板文件（format={fmt:?}）"));
    }
    let ver = v.get("version").and_then(|x| x.as_u64()).unwrap_or(0);
    if ver != PACK_VERSION as u64 {
        return Err(format!("模板版本 {ver} 不受支持（当前支持 v{PACK_VERSION}）"));
    }
    for key in ["style", "setting_skeleton", "shot_template"] {
        if !v.get(key).map(|x| x.is_object()).unwrap_or(false) {
            return Err(format!("模板缺少 {key} 段，文件可能已损坏"));
        }
    }
    let sk = &v["setting_skeleton"];
    for key in ["characters", "locations", "props"] {
        if !sk.get(key).map(|x| x.is_array()).unwrap_or(false) {
            return Err(format!("设定骨架 {key} 必须是数组"));
        }
    }
    if !v["shot_template"].get("shots").map(|x| x.is_array()).unwrap_or(false) {
        return Err("分镜模板 shots 必须是数组".into());
    }
    if !v.get("skill_prefs").map(|x| x.is_object()).unwrap_or(true) {
        return Err("技能偏好 skill_prefs 必须是对象".into());
    }
    Ok(())
}

/// 纯函数：把模板落成新项目（新 id），返回前端需要的统计与技能偏好。
/// 不触碰任何既有项目；调用方负责事务与 reload。
pub fn apply_pack(conn: &rusqlite::Connection, pack: &Value) -> Result<Value, String> {
    validate_pack(pack)?;
    let src_title = pack["source"].get("title").and_then(|x| x.as_str()).unwrap_or("").trim();
    let base_title = if src_title.is_empty() { "模板项目" } else { src_title };
    let title = format!("{base_title}·模板").chars().take(48).collect::<String>();
    let pid = db::gen_id("p");
    let now = db::now_iso();

    let style = &pack["style"];
    db::upsert(conn, "project", &json!({
        "id": pid,
        "title": title,
        "style_prompt": text(style, "style_prompt"),
        "config_json": text(style, "config_json"),
        "genre": text(style, "genre"),
        "platform": text(style, "platform"),
        "glossary": text(style, "glossary"),
        "status": "draft",
        "created_at": now,
        "updated_at": now,
    }))?;

    let sk = &pack["setting_skeleton"];
    let mut counts = Map::new();
    for (table, key) in [("character", "characters"), ("location", "locations"), ("prop", "props")] {
        let mut n = 0usize;
        for item in sk[key].as_array().unwrap_or(&Vec::new()) {
            let mut rec = item.as_object().cloned().ok_or("设定骨架里有非对象条目")?;
            rec.insert("id".into(), Value::String(db::gen_id(table.chars().next().unwrap_or('x').to_string().as_str())));
            rec.insert("project_id".into(), Value::String(pid.clone()));
            rec.insert("created_at".into(), Value::String(now.clone()));
            rec.insert("updated_at".into(), Value::String(now.clone()));
            db::upsert(conn, table, &Value::Object(rec))?;
            n += 1;
        }
        counts.insert(key.to_string(), json!(n));
    }

    let empty: Vec<Value> = Vec::new();
    let shots = pack["shot_template"].get("shots").and_then(|x| x.as_array()).unwrap_or(&empty);
    let eid = db::gen_id("e");
    if !shots.is_empty() {
        db::upsert(conn, "episode", &json!({
            "id": eid, "project_id": pid, "index_no": 1,
            "title": text(&pack["shot_template"], "title"),
            "status": "draft", "created_at": now, "updated_at": now,
        }))?;
        for (i, item) in shots.iter().enumerate() {
            let mut rec = item.as_object().cloned().ok_or("分镜模板里有非对象条目")?;
            rec.insert("id".into(), Value::String(db::gen_id("s")));
            rec.insert("episode_id".into(), Value::String(eid.clone()));
            rec.insert("index_no".into(), json!(i + 1));
            rec.insert("created_at".into(), Value::String(now.clone()));
            rec.insert("updated_at".into(), Value::String(now.clone()));
            db::upsert(conn, "shot", &Value::Object(rec))?;
        }
    }
    counts.insert("shots".to_string(), json!(shots.len()));

    Ok(json!({
        "ok": true,
        "project_id": pid,
        "title": title,
        "episode_id": if shots.is_empty() { Value::Null } else { Value::String(eid) },
        "counts": counts,
        "skill_prefs": pack["skill_prefs"].clone(),
    }))
}

fn read_pack_file(path: &str) -> Result<Value, String> {
    let p = Path::new(path.trim());
    if !p.is_file() {
        return Err(format!("模板文件不存在：{path}"));
    }
    let meta = std::fs::metadata(p).map_err(|e| format!("读取模板文件失败：{e}"))?;
    if meta.len() > MAX_PACK_BYTES {
        return Err("模板文件超过 2MB，已拒绝导入".into());
    }
    let raw = std::fs::read_to_string(p).map_err(|e| format!("读取模板文件失败：{e}"))?;
    let v: Value = serde_json::from_str(&raw).map_err(|e| format!("模板 JSON 解析失败：{e}"))?;
    validate_pack(&v)?;
    Ok(v)
}

/// 导出项目模板到 `<工程根>/exports/template-<时间戳>.json`。
#[tauri::command(rename_all = "snake_case")]
pub fn template_pack_export(
    db: State<'_, Db>,
    project_id: String,
    skill_prefs: Option<Value>,
) -> Result<Value, String> {
    let conn = db.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let pack = build_pack(&conn, project_id, skill_prefs)?;
    let dir = unique_dir();
    std::fs::create_dir_all(&dir).map_err(|e| format!("创建导出目录失败: {e}"))?;
    let out = dir.join(format!("template-{}.json", stamp()));
    let body = serde_json::to_string_pretty(&pack).map_err(|e| format!("序列化模板失败: {e}"))?;
    std::fs::write(&out, body).map_err(|e| format!("写入模板失败: {e}"))?;
    let counts = json!({
        "characters": pack["setting_skeleton"]["characters"].as_array().map(|x| x.len()).unwrap_or(0),
        "locations": pack["setting_skeleton"]["locations"].as_array().map(|x| x.len()).unwrap_or(0),
        "props": pack["setting_skeleton"]["props"].as_array().map(|x| x.len()).unwrap_or(0),
        "shots": pack["shot_template"]["shots"].as_array().map(|x| x.len()).unwrap_or(0),
    });
    storage::log_line(&format!("项目模板已导出：{}（{counts}）", out.display()));
    Ok(json!({
        "ok": true,
        "path": out.to_string_lossy(),
        "format": PACK_FORMAT,
        "version": PACK_VERSION,
        "counts": counts,
        "message": format!(
            "已导出项目模板：角色 {} / 场景 {} / 道具 {} / 分镜 {}，技能偏好 {} 项；不含参考图与成片。",
            counts["characters"], counts["locations"], counts["props"], counts["shots"],
            pack["skill_prefs"].as_object().map(|o| o.len()).unwrap_or(0)
        ),
    }))
}

/// 导入项目模板：新建项目与模板骨架，不改既有数据；技能偏好回传前端落地。
#[tauri::command(rename_all = "snake_case")]
pub fn template_pack_import(db: State<'_, Db>, lock: State<'_, crate::db_lock::InstanceLock>, path: String) -> Result<Value, String> {
    if lock.is_readonly() {
        return Err(lock.hint());
    }
    let pack = read_pack_file(&path)?;
    let mut conn = db.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let tx = conn.transaction().map_err(|e| format!("开启导入事务失败: {e}"))?;
    let mut result = apply_pack(&tx, &pack)?;
    tx.commit().map_err(|e| format!("提交导入失败: {e}"))?;
    result["path"] = json!(path);
    result["message"] = json!(format!(
        "已导入项目模板「{}」：角色 {} / 场景 {} / 道具 {} / 分镜 {}；未覆盖任何既有项目。",
        result["title"], result["counts"]["characters"], result["counts"]["locations"],
        result["counts"]["props"], result["counts"]["shots"]
    ));
    storage::log_line(&format!("项目模板已导入：{} -> {}", path, result["title"]));
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::Connection;

    fn mem() -> Connection {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch(db::SCHEMA).unwrap();
        c
    }

    fn seed(conn: &Connection) {
        db::upsert(conn, "project", &json!({
            "id": "p1", "title": "测试剧", "style_prompt": "写实电影质感",
            "config_json": "{\"style_key\":\"cine-real\"}", "genre": "悬疑反转"
        })).unwrap();
        db::upsert(conn, "character", &json!({
            "id": "c1", "project_id": "p1", "name": "林渡", "appearance": "黑风衣",
            "ref_images": "C:\\secret\\ref.png"
        })).unwrap();
        db::upsert(conn, "episode", &json!({"id": "e1", "project_id": "p1", "index_no": 1, "title": "第1集"})).unwrap();
        db::upsert(conn, "shot", &json!({
            "id": "s1", "episode_id": "e1", "index_no": 1,
            "description": "雨夜街头", "dialogue": "谁在那里？", "shot_size": "中景",
            "image_path": "C:\\secret\\a.png", "prompt": "旧提示词"
        })).unwrap();
    }

    #[test]
    fn export_import_roundtrip_creates_new_project_without_copying_media_paths() {
        let conn = mem();
        seed(&conn);
        let prefs = json!({"writer": ["topic", "script"]});
        let pack = build_pack(&conn, "p1".into(), Some(prefs.clone())).unwrap();
        validate_pack(&pack).unwrap();
        let raw = pack.to_string();
        assert!(!raw.contains("secret"), "模板不得带出参考图/产物路径");
        assert!(!raw.contains("旧提示词"), "模板只收骨架字段");

        let res = apply_pack(&conn, &pack).unwrap();
        assert_eq!(res["skill_prefs"], prefs);
        assert_eq!(res["counts"]["characters"], 1);
        assert_eq!(res["counts"]["shots"], 1);
        let pid = res["project_id"].as_str().unwrap();
        assert_ne!(pid, "p1");
        let created = db::get_by_id(&conn, "project", pid).unwrap();
        assert_eq!(created["style_prompt"], "写实电影质感");
        let rows = db::list(&conn, "character", Some("project_id"), Some(pid)).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0]["name"], "林渡");
        assert!(rows[0]["ref_images"].is_null() || text(&rows[0], "ref_images").is_empty());
        assert_eq!(db::list(&conn, "project", None, None).unwrap().len(), 2, "既有项目未被覆盖");
    }

    #[test]
    fn validate_pack_rejects_bad_format_version_and_sections() {
        assert!(validate_pack(&json!({"format": "other", "version": 1})).unwrap_err().contains("不是 F2Studio"));
        let mut p = build_pack(&mem(), "p1".into(), None);
        assert!(p.is_err(), "不存在的项目应拒绝");
        let conn = mem();
        seed(&conn);
        p = Ok(build_pack(&conn, "p1".into(), None).unwrap());
        let mut bad = p.clone().unwrap();
        bad["version"] = json!(99);
        assert!(validate_pack(&bad).unwrap_err().contains("不受支持"));
        let mut bad2 = p.unwrap();
        bad2.as_object_mut().unwrap().remove("shot_template");
        assert!(validate_pack(&bad2).unwrap_err().contains("shot_template"));
    }

    #[test]
    fn read_pack_file_checks_existence_size_and_json() {
        assert!(read_pack_file("F:/MarvisAI/F2Studio/不存在的模板.json").is_err());
        let p = std::env::temp_dir().join(format!("f2studio_badpack_{}.json", std::process::id()));
        std::fs::write(&p, b"not json").unwrap();
        assert!(read_pack_file(p.to_str().unwrap()).unwrap_err().contains("解析失败"));
        let _ = std::fs::remove_file(&p);
    }
}
