//! G-27 真·全自动档：事后集中「待返工清单」（PRD 6.4）。
//!
//! 「我只要成片」模式下中途不弹确认；分镜/出图/生视频的失败与未判定项
//! 统一汇总为「镜头号 + 原因 + 建议动作」，跑完一次性交给用户处理。

use std::collections::HashMap;

use rusqlite::Connection;
use serde_json::{json, Value};
use tauri::State;

use crate::db::{self, Db};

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

fn shot_no(v: &Value) -> String {
    format!("S{:02}", num(v, "index_no") as u64)
}

/// 纯函数：整理待返工项（去重：同镜头 + 同原因只留一条）。
pub fn dedupe_items(items: &[Value]) -> Vec<Value> {
    let mut seen = std::collections::HashSet::new();
    let mut out = Vec::new();
    for x in items {
        let key = format!("{}｜{}", text(x, "shot_no"), text(x, "reason"));
        if key == "｜" || seen.insert(key) {
            out.push(json!({
                "shot_no": text(x, "shot_no"),
                "reason": text(x, "reason"),
                "advice": text(x, "advice"),
            }));
        }
    }
    out
}

/// 纯函数：渲染可分享的「待返工清单」文本。
pub fn render_rework_text(items: &[Value]) -> String {
    let mut lines = vec![format!("待返工清单（{} 项）", items.len())];
    for x in items {
        lines.push(format!(
            "{} | {} | {}",
            text(x, "shot_no"),
            text(x, "reason"),
            text(x, "advice")
        ));
    }
    if items.is_empty() {
        lines.push("无：本次串跑全部通过，可直接进入审片。".into());
    } else {
        lines.push("以上镜头已尽量继续跑完；修好后可单独重生成对应镜头，不必整集重来。".into());
    }
    lines.join("\n")
}

/// 纯函数：按镜头数据 + 审片反馈生成待返工清单。
/// `notes` 为 shot_id → 审片备注（仅 status=rejected 的条目进入）。
pub fn rework_items_of(shots: &[Value], notes: &HashMap<String, String>) -> Vec<Value> {
    let mut sorted: Vec<&Value> = shots.iter().collect();
    sorted.sort_by(|a, b| {
        num(a, "index_no")
            .partial_cmp(&num(b, "index_no"))
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| text(a, "id").cmp(&text(b, "id")))
    });
    let mut raw = Vec::new();
    for s in sorted {
        let no = shot_no(s);
        let sid = text(s, "id");
        let chars = text(s, "character_ids");
        let chars = chars.trim();
        let unbound = chars.is_empty() || chars == "[]" || chars == "null";
        let image = text(s, "image_path");
        let video = text(s, "video_path");
        if unbound {
            raw.push(json!({
                "shot_no": no,
                "reason": "角色未判定",
                "advice": "到资产页补角色关联，或对该镜单独回填",
            }));
        }
        if image.is_empty() {
            raw.push(json!({
                "shot_no": no,
                "reason": "缺镜头图",
                "advice": "补出图后再重生成该镜视频",
            }));
        } else if video.is_empty() {
            raw.push(json!({
                "shot_no": no,
                "reason": "缺视频",
                "advice": "单独重生成该镜视频",
            }));
        }
        if let Some(note) = notes.get(&sid).filter(|n| !n.is_empty()) {
            raw.push(json!({
                "shot_no": no,
                "reason": "审片反馈需修改",
                "advice": note,
            }));
        }
    }
    dedupe_items(&raw)
}

fn episode_shots(conn: &Connection, eid: &str) -> Result<Vec<Value>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT s.* FROM shot s JOIN episode e ON e.id = s.episode_id \
             WHERE e.id = ?1 AND COALESCE(s.deleted_at, '') = ''",
        )
        .map_err(|e| format!("读取本集镜头失败: {e}"))?;
    let names: Vec<String> = stmt.column_names().iter().map(|s| s.to_string()).collect();
    let mut rows = stmt
        .query([eid])
        .map_err(|e| format!("读取本集镜头失败: {e}"))?;
    let mut out = Vec::new();
    while let Some(r) = rows.next().map_err(|e| format!("读行失败: {e}"))? {
        let mut m = serde_json::Map::new();
        for (i, name) in names.iter().enumerate() {
            let (k, v) = db::sql_to_json(r, i, name);
            m.insert(k, v);
        }
        out.push(Value::Object(m));
    }
    Ok(out)
}

fn rejected_notes(conn: &Connection, eid: &str) -> HashMap<String, String> {
    let mut out = HashMap::new();
    let has_table: i64 = conn
        .query_row(
            "SELECT count(*) FROM sqlite_master WHERE type='table' AND name='review_feedback'",
            [],
            |r| r.get(0),
        )
        .unwrap_or(0);
    if has_table == 0 {
        return out;
    }
    let mut stmt = match conn.prepare(
        "SELECT shot_id, note FROM review_feedback \
         WHERE episode_id = ?1 AND status = 'rejected' AND COALESCE(deleted_at, '') = ''",
    ) {
        Ok(s) => s,
        Err(_) => return out,
    };
    if let Ok(rows) = stmt.query_map([eid], |r| {
        Ok((
            r.get::<_, Option<String>>(0).unwrap_or_default(),
            r.get::<_, Option<String>>(1).unwrap_or_default(),
        ))
    }) {
        for row in rows.flatten() {
            let (sid, note) = row;
            if let (Some(sid), Some(note)) = (sid, note) {
                if !sid.is_empty() {
                    out.insert(sid, note);
                }
            }
        }
    }
    out
}

/// 底层纯查询：生成某集的事后集中返工清单，便于单测与复用。
pub fn rework_report_value(conn: &Connection, episode_id: &str) -> Result<Value, String> {
    let eid = episode_id.trim();
    if eid.is_empty() {
        return Err("episode_id 不能为空".into());
    }
    let shots = episode_shots(conn, eid)?;
    let notes = rejected_notes(conn, eid);
    let items = rework_items_of(&shots, &notes);
    Ok(json!({
        "ok": true,
        "episode_id": eid,
        "count": items.len(),
        "items": items,
        "text": render_rework_text(&items),
        "note": "「我只要成片」模式不中途弹确认；所有未判定与失败项集中列在这里，逐镜修即可。",
    }))
}

/// G-27：跑完串跑后取该集待返工清单（镜头号 + 原因 + 建议动作）。
#[tauri::command(rename_all = "snake_case")]
pub fn auto_take_rework_report(state: State<'_, Db>, episode_id: String) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    rework_report_value(&conn, &episode_id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::types::Value as SqlValue;

    fn mem() -> Connection {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch(db::SCHEMA).unwrap();
        db::ensure_columns(&c).unwrap();
        c
    }

    fn seed(c: &Connection) {
        db::upsert(c, "project", &json!({"id": "p1", "title": "全自动测试"})).unwrap();
        db::upsert(c, "episode", &json!({"id": "e1", "project_id": "p1", "index_no": 1})).unwrap();
        db::upsert(c, "shot", &json!({"id": "s1", "episode_id": "e1", "index_no": 1, "character_ids": "[]"})).unwrap();
        db::upsert(c, "shot", &json!({"id": "s2", "episode_id": "e1", "index_no": 2, "character_ids": "[\"c1\"]", "image_path": "a.png"})).unwrap();
        db::upsert(c, "shot", &json!({"id": "s3", "episode_id": "e1", "index_no": 3, "character_ids": "[\"c1\"]", "image_path": "b.png", "video_path": "b.mp4"})).unwrap();
        db::upsert(c, "review_feedback", &json!({"id": "fb_s2", "project_id": "p1", "episode_id": "e1", "shot_id": "s2", "status": "rejected", "note": "画面偏暗"})).unwrap();
    }

    #[test]
    fn dedupe_and_render_rework_list() {
        let raw = vec![
            json!({"shot_no": "S01", "reason": "缺视频", "advice": "重生成"}),
            json!({"shot_no": "S01", "reason": "缺视频", "advice": "重生成"}),
            json!({"shot_no": "S02", "reason": "角色未判定", "advice": "补关联"}),
        ];
        let items = dedupe_items(&raw);
        assert_eq!(items.len(), 2);
        let txt = render_rework_text(&items);
        assert!(txt.contains("待返工清单（2 项）"));
        assert!(txt.contains("S01 | 缺视频 | 重生成"));
        assert!(render_rework_text(&[]).contains("无"));
    }

    #[test]
    fn rework_items_cover_unbound_missing_image_video_and_feedback() {
        let mut notes = HashMap::new();
        notes.insert("s2".into(), "画面偏暗".into());
        let shots = vec![
            json!({"id": "s1", "index_no": 1, "character_ids": "[]"}),
            json!({"id": "s2", "index_no": 2, "character_ids": "[\"c1\"]", "image_path": "a.png"}),
            json!({"id": "s3", "index_no": 3, "character_ids": "[\"c1\"]", "image_path": "b.png", "video_path": "b.mp4"}),
        ];
        let items = rework_items_of(&shots, &notes);
        assert_eq!(items.len(), 4);
        assert_eq!(items[0]["shot_no"], "S01");
        assert_eq!(items[0]["reason"], "角色未判定");
        assert_eq!(items[1]["reason"], "缺镜头图");
        assert_eq!(items[2]["reason"], "缺视频");
        assert_eq!(items[3]["reason"], "审片反馈需修改");
        assert_eq!(items[3]["advice"], "画面偏暗");
    }

    #[test]
    fn report_reads_db_and_rejected_feedback() {
        let c = mem();
        seed(&c);
        let r = rework_report_value(&c, "e1").unwrap();
        assert_eq!(r["count"].as_u64(), Some(4));
        let txt = r["text"].as_str().unwrap();
        assert!(txt.contains("S01 | 角色未判定"));
        assert!(txt.contains("S02 | 缺视频"));
        assert!(txt.contains("S02 | 审片反馈需修改 | 画面偏暗"));
        assert!(rework_report_value(&c, "missing").unwrap()["count"].as_u64() == Some(0));
        assert!(rework_report_value(&c, "  ").is_err());
    }

    #[test]
    fn report_works_when_feedback_table_absent() {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch(
            "CREATE TABLE episode (id TEXT PRIMARY KEY, project_id TEXT); \
             CREATE TABLE shot (id TEXT PRIMARY KEY, episode_id TEXT, index_no INTEGER, character_ids TEXT, image_path TEXT, video_path TEXT, deleted_at TEXT);",
        )
        .unwrap();
        c.execute("INSERT INTO episode VALUES ('e1','p1')", []).unwrap();
        c.execute(
            "INSERT INTO shot VALUES ('s1','e1',1,'[]','','',NULL)",
            [],
        )
        .unwrap();
        let r = rework_report_value(&c, "e1").unwrap();
        assert_eq!(r["count"].as_u64(), Some(2));
        let _ = SqlValue::Null;
    }
}
