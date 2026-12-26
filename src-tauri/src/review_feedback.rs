//! G-25 协作最小版：审片反馈清单导出 + 回填（PRD 6.4）。
//!
//! 零账号 / 零权限 / 零同步：沿用 `project_export_movable` 的工程包传递路径，
//! 把「镜头号 / 时间码 / 意见状态 / 备注」以 JSON 与可分享文本导出，
//! 导演 / 甲方在外部填好后，选这份文件回填到本项目（按镜头定位，不覆盖镜头本身）。

use std::collections::HashMap;
use std::path::PathBuf;

use rusqlite::Connection;
use serde_json::{json, Map, Value};
use tauri::State;

use crate::db::{self, Db};
use crate::storage;

const FORMAT: &str = "f2studio-review-feedback";
const VERSION: u64 = 1;
const MAX_BYTES: u64 = 2 * 1024 * 1024;
const STATUSES: &[&str] = &["pending", "accepted", "rejected", "done"];

fn text(v: &Value, key: &str) -> String {
    v.get(key)
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .trim()
        .to_string()
}

fn num(v: &Value, key: &str) -> f64 {
    v.get(key).and_then(|x| x.as_f64()).unwrap_or(0.0)
}

fn round2(x: f64) -> f64 {
    (x * 100.0).round() / 100.0
}

fn stamp() -> String {
    chrono::Local::now().format("%Y%m%d-%H%M%S").to_string()
}

/// 秒 → 时间码 MM:SS（超过一小时用 HH:MM:SS）
pub fn format_timecode(sec: f64) -> String {
    if !sec.is_finite() || sec < 0.0 {
        return "00:00".into();
    }
    let total = sec.floor() as u64;
    let h = total / 3600;
    let m = (total % 3600) / 60;
    let s = total % 60;
    if h > 0 {
        format!("{h:02}:{m:02}:{s:02}")
    } else {
        format!("{m:02}:{s:02}")
    }
}

/// 按镜头在集内累计时长排时间码（与合成顺序一致：index_no, id）。
pub fn timecode_map(shots: &[Value]) -> HashMap<String, String> {
    let mut sorted: Vec<&Value> = shots.iter().collect();
    sorted.sort_by(|a, b| {
        num(a, "index_no")
            .partial_cmp(&num(b, "index_no"))
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| text(a, "id").cmp(&text(b, "id")))
    });
    let mut out = HashMap::new();
    let mut acc = 0.0_f64;
    for s in sorted {
        let id = text(s, "id");
        if id.is_empty() {
            continue;
        }
        out.insert(id.clone(), format_timecode(acc));
        let d = num(s, "duration_sec");
        acc += if d.is_finite() && d > 0.0 { d } else { 0.0 };
    }
    out
}

fn query_rows(conn: &Connection, sql: &str, args: &[rusqlite::types::Value]) -> Result<Vec<Value>, String> {
    let mut stmt = conn.prepare(sql).map_err(|e| format!("读取失败: {e}"))?;
    let names: Vec<String> = stmt.column_names().iter().map(|s| s.to_string()).collect();
    let mut rows = stmt
        .query(rusqlite::params_from_iter(args.iter()))
        .map_err(|e| format!("读取失败: {e}"))?;
    let mut out = Vec::new();
    while let Some(r) = rows.next().map_err(|e| format!("读行失败: {e}"))? {
        let mut m = Map::new();
        for (i, name) in names.iter().enumerate() {
            let (k, v) = db::sql_to_json(r, i, name);
            m.insert(k, v);
        }
        out.push(Value::Object(m));
    }
    Ok(out)
}

fn shots_of(conn: &Connection, project_id: &str, episode_id: &str) -> Result<Vec<Value>, String> {
    let mut args = vec![rusqlite::types::Value::Text(project_id.to_string())];
    let mut sql = String::from(
        "SELECT s.* FROM shot s JOIN episode e ON e.id = s.episode_id \
         WHERE e.project_id = ?1 AND COALESCE(s.deleted_at, '') = ''",
    );
    if !episode_id.is_empty() {
        sql.push_str(" AND s.episode_id = ?2");
        args.push(rusqlite::types::Value::Text(episode_id.to_string()));
    }
    sql.push_str(" ORDER BY s.episode_id, s.index_no, s.id");
    query_rows(conn, &sql, &args)
}

/// 组合清单行：镜头号 / 时间码 / 意见状态 / 备注，已有回填优先。
pub fn build_rows(shots: &[Value], existing: &[Value]) -> Vec<Value> {
    let tc = timecode_map(shots);
    let by_shot: HashMap<String, &Value> = existing
        .iter()
        .filter(|r| !text(r, "shot_id").is_empty())
        .map(|r| (text(r, "shot_id"), r))
        .collect();
    shots
        .iter()
        .filter(|s| !text(s, "id").is_empty())
        .map(|s| {
            let sid = text(s, "id");
            let prev = by_shot.get(&sid).copied();
            let status = prev.map(|r| text(r, "status")).unwrap_or_default();
            let status = if STATUSES.contains(&status.as_str()) {
                status
            } else {
                "pending".into()
            };
            json!({
                "episode_id": text(s, "episode_id"),
                "shot_id": sid,
                "shot_no": format!("S{:02}", num(s, "index_no") as u64),
                "timecode": tc.get(&sid).cloned().unwrap_or_else(|| "00:00".into()),
                "status": status,
                "note": prev.map(|r| text(r, "note")).unwrap_or_default(),
            })
        })
        .collect()
}

/// 可分享文本：每行 `镜头号 | 时间码 | 状态 | 备注`，人工改完即可原样回填。
pub fn render_share_text(rows: &[Value], title: &str) -> String {
    let mut lines = vec![
        "F2Studio 审片反馈清单".to_string(),
        format!("项目：{title}"),
        "格式：镜头号 | 时间码 | 状态(pending/accepted/rejected/done) | 备注".to_string(),
    ];
    for r in rows {
        lines.push(format!(
            "{} | {} | {} | {}",
            text(r, "shot_no"),
            text(r, "timecode"),
            text(r, "status"),
            text(r, "note")
        ));
    }
    lines.push("填好后把本文件交给 F2Studio「回填审片反馈」即可；不改动原镜头，仅更新反馈状态与备注。".into());
    lines.join("\n")
}

/// 解析可分享文本：只认 `Sxx | MM:SS | 状态 | 备注` 这类数据行。
pub fn parse_share_text(body: &str) -> Vec<Value> {
    let mut out = Vec::new();
    for line in body.lines() {
        let parts: Vec<&str> = line.split('|').map(|x| x.trim()).collect();
        if parts.len() < 4 || !parts[0].starts_with('S') {
            continue;
        }
        let status = parts[2].to_ascii_lowercase();
        out.push(json!({
            "shot_no": parts[0],
            "timecode": parts[1],
            "status": if STATUSES.contains(&status.as_str()) { status } else { "pending".to_string() },
            "note": parts[3..].join(" | "),
        }));
    }
    out
}

fn normalize_status(v: &str) -> String {
    let s = v.trim().to_ascii_lowercase();
    if STATUSES.contains(&s.as_str()) {
        s
    } else {
        "pending".into()
    }
}

/// 生成清单文档（纯函数，便于单测与从工程包回填复用）。
pub fn build_doc(title: &str, episode_title: &str, rows: &[Value]) -> Value {
    json!({
        "format": FORMAT,
        "version": VERSION,
        "exported_at": db::now_iso(),
        "project": {"title": title},
        "episode": {"title": episode_title},
        "items": rows,
        "share_text": render_share_text(rows, title),
        "note": "审片反馈清单：镜头号/时间码/状态/备注；可与工程包一起传递，回填时仅更新反馈，不改动镜头内容。",
    })
}

fn doc_items(doc: &Value) -> Result<Vec<Value>, String> {
    let obj = doc
        .as_object()
        .ok_or("反馈文件必须是 JSON 对象".to_string())?;
    let fmt = text(doc, "format");
    if fmt.is_empty() {
        // 纯文本回填包装：只有 share_text，没有 format 标记
        return Ok(parse_share_text(
            obj.get("share_text")
                .and_then(|v| v.as_str())
                .unwrap_or(""),
        ));
    }
    if fmt != FORMAT {
        return Err(format!("不支持的反馈清单格式：{fmt}（应为 {FORMAT}）"));
    }
    let ver = doc.get("version").and_then(|v| v.as_u64()).unwrap_or(0);
    if ver != VERSION {
        return Err(format!("不支持的反馈清单版本：{ver}（当前支持 {VERSION}）"));
    }
    let items = doc
        .get("items")
        .and_then(|v| v.as_array())
        .ok_or("反馈清单缺少 items 数组".to_string())?;
    Ok(items
        .iter()
        .filter(|x| x.is_object())
        .map(|x| {
            json!({
                "shot_id": text(x, "shot_id"),
                "shot_no": text(x, "shot_no"),
                "timecode": text(x, "timecode"),
                "status": normalize_status(&text(x, "status")),
                "note": text(x, "note"),
            })
        })
        .collect())
}

/// 核心回填逻辑：按 shot_id / shot_no 定位镜头，确定性 id 避免重复回填叠行。
/// 返回 (写入条数, 未匹配条数)。
pub fn apply_feedback_value(
    conn: &Connection,
    project_id: &str,
    items: &[Value],
) -> Result<(u64, u64), String> {
    let pid = project_id.trim();
    if pid.is_empty() {
        return Err("project_id 不能为空".into());
    }
    let rows: HashMap<String, Value> = shots_of(conn, pid, "")?
        .into_iter()
        .filter(|s| !text(s, "id").is_empty())
        .map(|s| (text(&s, "id"), s))
        .collect();
    let mut by_no: HashMap<String, String> = HashMap::new();
    for (sid, s) in &rows {
        by_no.insert(format!("S{:02}", num(s, "index_no") as u64), sid.clone());
        by_no.insert(format!("S{}", num(s, "index_no") as u64), sid.clone());
    }

    let mut applied = 0u64;
    let mut unmatched = 0u64;
    for item in items {
        let sid = text(item, "shot_id");
        let sid = if rows.contains_key(&sid) {
            sid
        } else {
            by_no
                .get(&text(item, "shot_no").to_ascii_uppercase())
                .cloned()
                .unwrap_or_default()
        };
        if !rows.contains_key(&sid) {
            unmatched += 1;
            continue;
        }
        let shot = &rows[&sid];
        let id = format!("fb_{}", sid);
        db::upsert(
            conn,
            "review_feedback",
            &json!({
                "id": id,
                "project_id": pid,
                "episode_id": text(shot, "episode_id"),
                "shot_id": sid,
                "shot_no": text(item, "shot_no"),
                "timecode": text(item, "timecode"),
                "status": normalize_status(&text(item, "status")),
                "note": text(item, "note"),
            }),
        )?;
        applied += 1;
    }
    Ok((applied, unmatched))
}

/// 导出审片反馈清单：JSON + 可分享文本两份，落在 `<工程根>/exports/`。
#[tauri::command(rename_all = "snake_case")]
pub fn review_feedback_export(
    state: State<'_, Db>,
    project_id: String,
    episode_id: Option<String>,
) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    export_value(&conn, &project_id, episode_id.as_deref().unwrap_or(""))
}

pub fn export_value(
    conn: &Connection,
    project_id: &str,
    episode_id: &str,
) -> Result<Value, String> {
    let pid = project_id.trim();
    if pid.is_empty() {
        return Err("project_id 不能为空".into());
    }
    let project = db::get_by_id(conn, "project", pid)?;
    let title = text(&project, "title");
    let mut ep_title = String::new();
    if !episode_id.trim().is_empty() {
        let ep = db::get_by_id(conn, "episode", episode_id.trim())?;
        ep_title = text(&ep, "title");
    }
    let shots = shots_of(conn, pid, episode_id)?;
    let existing = query_rows(
        conn,
        "SELECT * FROM review_feedback WHERE COALESCE(deleted_at, '') = '' AND project_id = ?1",
        &[rusqlite::types::Value::Text(pid.to_string())],
    )?;
    let rows = build_rows(&shots, &existing);
    let doc = build_doc(&title, &ep_title, &rows);
    let share = render_share_text(&rows, &title);

    let dir = storage::current_root().join("exports");
    std::fs::create_dir_all(&dir).map_err(|e| format!("创建导出目录失败: {e}"))?;
    let tag = format!("review-feedback-{}", stamp());
    let json_path = dir.join(format!("{tag}.json"));
    let txt_path = dir.join(format!("{tag}.txt"));
    std::fs::write(&json_path, serde_json::to_string_pretty(&doc).map_err(|e| e.to_string())?)
        .map_err(|e| format!("写入反馈 JSON 失败: {e}"))?;
    std::fs::write(&txt_path, &share).map_err(|e| format!("写入反馈文本失败: {e}"))?;

    Ok(json!({
        "ok": true,
        "json_path": json_path.to_string_lossy(),
        "txt_path": txt_path.to_string_lossy(),
        "count": rows.len(),
        "items": rows,
        "share_text": share,
        "message": format!("已导出 {} 条审片反馈清单（JSON + 可分享文本），可随工程包发给导演/甲方，填好后用「回填审片反馈」导入。", rows.len()),
    }))
}

/// 回填审片反馈：支持导出的 JSON 与可分享文本（.txt）。
#[tauri::command(rename_all = "snake_case")]
pub fn review_feedback_import(
    state: State<'_, Db>,
    project_id: String,
    path: String,
) -> Result<Value, String> {
    let mut conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    import_value(&mut conn, &project_id, PathBuf::from(path.trim()))
}

pub fn import_value(
    conn: &mut Connection,
    project_id: &str,
    path: PathBuf,
) -> Result<Value, String> {
    if !path.exists() {
        return Err(format!("找不到反馈文件：{}", path.display()));
    }
    let meta = std::fs::metadata(&path).map_err(|e| format!("读取反馈文件失败: {e}"))?;
    if meta.len() > MAX_BYTES {
        return Err("反馈文件超过 2MB 上限".into());
    }
    let raw = std::fs::read_to_string(&path).map_err(|e| format!("读取反馈文件失败: {e}"))?;
    let doc: Value = if raw.trim_start().starts_with('{') {
        serde_json::from_str(&raw).map_err(|e| format!("反馈 JSON 解析失败: {e}"))?
    } else {
        json!({"share_text": raw})
    };
    let items = doc_items(&doc)?;
    let (applied, unmatched) = apply_feedback_value(conn, project_id, &items)?;
    Ok(json!({
        "ok": true,
        "applied": applied,
        "unmatched": unmatched,
        "message": format!("已回填 {applied} 条审片反馈（未匹配 {unmatched} 条），仅更新状态与备注，镜头内容未改动。"),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mem() -> Connection {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch(db::SCHEMA).unwrap();
        db::ensure_columns(&c).unwrap();
        c
    }

    fn seed(c: &Connection) {
        db::upsert(c, "project", &json!({"id": "p1", "title": "测试剧"})).unwrap();
        db::upsert(c, "episode", &json!({"id": "e1", "project_id": "p1", "index_no": 1, "title": "第1集"})).unwrap();
        db::upsert(c, "shot", &json!({"id": "s1", "episode_id": "e1", "index_no": 1, "duration_sec": 5.0})).unwrap();
        db::upsert(c, "shot", &json!({"id": "s2", "episode_id": "e1", "index_no": 2, "duration_sec": 7.5})).unwrap();
    }

    #[test]
    fn timecode_cumulative_and_format() {
        assert_eq!(format_timecode(0.0), "00:00");
        assert_eq!(format_timecode(65.9), "01:05");
        assert_eq!(format_timecode(3661.0), "01:01:01");
        let shots = vec![
            json!({"id": "s2", "index_no": 2, "duration_sec": 7.5}),
            json!({"id": "s1", "index_no": 1, "duration_sec": 5.0}),
        ];
        let tc = timecode_map(&shots);
        assert_eq!(tc["s1"], "00:00");
        assert_eq!(tc["s2"], "00:05");
    }

    #[test]
    fn row_and_share_text_roundtrip() {
        let shots = vec![json!({"id": "s1", "episode_id": "e1", "index_no": 1, "duration_sec": 5})];
        let prev = vec![json!({"shot_id": "s1", "status": "accepted", "note": "节奏不错"})];
        let rows = build_rows(&shots, &prev);
        assert_eq!(rows[0]["shot_no"], "S01");
        assert_eq!(rows[0]["timecode"], "00:00");
        assert_eq!(rows[0]["status"], "accepted");
        let txt = render_share_text(&rows, "测试剧");
        let parsed = parse_share_text(&txt);
        assert_eq!(parsed.len(), 1);
        assert_eq!(parsed[0]["shot_no"], "S01");
        assert_eq!(parsed[0]["note"], "节奏不错");
    }

    #[test]
    fn export_and_backfill_keep_shots_untouched() {
        let c = mem();
        seed(&c);
        let out = export_value(&c, "p1", "").unwrap();
        assert_eq!(out["count"].as_u64(), Some(2));
        assert!(out["json_path"].as_str().unwrap().ends_with(".json"));
        assert!(out["txt_path"].as_str().unwrap().ends_with(".txt"));

        let edited = json!({"items": [
            {"shot_id": "s1", "shot_no": "S01", "status": "accepted", "note": "保留"},
            {"shot_no": "S02", "timecode": "00:05", "status": "rejected", "note": "重做 | 偏暗"},
            {"shot_no": "S99", "status": "done", "note": "不存在"},
        ]});
        let (applied, unmatched) = apply_feedback_value(&c, "p1", edited["items"].as_array().unwrap()).unwrap();
        assert_eq!((applied, unmatched), (2, 1));

        let rows = query_rows(&c, "SELECT * FROM review_feedback ORDER BY shot_id", &[]).unwrap();
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0]["status"], "accepted");
        assert_eq!(rows[1]["status"], "rejected");
        assert_eq!(rows[1]["note"], "重做 | 偏暗");

        // 二次回填同 id 更新，不叠行；镜头自身描述未改
        let (a2, u2) = apply_feedback_value(&c, "p1", &[json!({"shot_id": "s1", "status": "done", "note": "已改"})]).unwrap();
        assert_eq!((a2, u2), (1, 0));
        let n: i64 = c.query_row("SELECT count(*) FROM review_feedback", [], |r| r.get(0)).unwrap();
        assert_eq!(n, 2);
        let shot = db::get_by_id(&c, "shot", "s1").unwrap();
        assert_eq!(shot["duration_sec"], 5.0);
    }

    #[test]
    fn import_rejects_bad_format_and_size() {
        let mut c = mem();
        seed(&c);
        let dir = std::env::temp_dir().join(format!("f2studio_rfbad_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let bad = dir.join("bad.json");
        std::fs::write(&bad, r#"{"format":"other","version":1,"items":[]}"#).unwrap();
        assert!(import_value(&mut c, "p1", bad).is_err());

        let big = dir.join("big.json");
        std::fs::write(&big, vec![b' '; MAX_BYTES as usize + 1]).unwrap();
        assert!(import_value(&mut c, "p1", big).is_err());

        let txt = dir.join("note.txt");
        std::fs::write(&txt, "S01 | 00:00 | accepted | 可以\n").unwrap();
        let ok = import_value(&mut c, "p1", txt).unwrap();
        assert_eq!(ok["applied"].as_u64(), Some(1));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
