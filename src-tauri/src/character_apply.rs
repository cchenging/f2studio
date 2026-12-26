//! G-08 跨集批量下发：把一个角色的造型 / 小传 / 音色一次同步到所有引用它的镜头。
//!
//! 背景：角色是项目级单行，但镜头提示词里逐字固化了角色外观锚点（sheet_prompt 原句），
//! 改完角色外观后已有镜头仍留着旧锚点，只能逐集逐镜改。本模块：
//! - `character_apply_preview`：只读统计影响面（N 集 M 镜、可自动改写的镜头数）；
//! - `character_apply_all`：落角色字段 + 把受影响镜头提示词里的旧锚点替换为新锚点，
//!   并记一条 `working_changes`（old/new 快照）以便整体撤销；
//! - `character_apply_undo`：按台账快照恢复角色字段与镜头提示词（造型若已被再改过则拒绝覆盖）。

use crate::db::{self, Db};
use crate::wc;
use rusqlite::Connection;
use serde_json::{json, Value};
use std::collections::HashSet;
use tauri::State;

/// 允许下发的角色字段白名单（与 character 表写入口径一致）
const CHAR_FIELDS: &[&str] = &[
    "name",
    "role",
    "gender",
    "identity",
    "personality",
    "goal",
    "appearance",
    "sheet_prompt",
    "look_json",
    "voice",
];

fn s<'a>(v: &'a Value, key: &str) -> &'a str {
    v.get(key).and_then(|x| x.as_str()).unwrap_or("")
}

/// 从 patch 里取白名单字段（字符串 / null；null 视为未提供）
fn pick_patch(patch: &Value) -> Vec<(&'static str, String)> {
    let mut out = Vec::new();
    let Some(obj) = patch.as_object() else {
        return out;
    };
    for &f in CHAR_FIELDS {
        if let Some(v) = obj.get(f) {
            if v.is_null() {
                continue;
            }
            let text = match v {
                Value::String(t) => t.clone(),
                other => other.to_string(),
            };
            out.push((f, text));
        }
    }
    out
}

/// 新外观锚点：优先 patch 的 sheet_prompt，其次 patch 的 appearance，再退回库里的现值
fn new_anchor_of(picked: &[(&str, String)], cur: &Value) -> String {
    for &f in &["sheet_prompt", "appearance"] {
        if let Some((_, v)) = picked.iter().find(|(k, _)| *k == f) {
            let t = v.trim();
            if !t.is_empty() {
                return t.to_string();
            }
        }
    }
    let a = s(cur, "sheet_prompt").trim();
    if !a.is_empty() {
        return a.to_string();
    }
    s(cur, "appearance").trim().to_string()
}

/// 旧锚点候选：库里旧 sheet_prompt 与旧 appearance（去重、非空、且与新锚点不同）
fn old_anchors_of(cur: &Value, new_anchor: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for key in ["sheet_prompt", "appearance"] {
        let t = s(cur, key).trim();
        if t.is_empty() || t == new_anchor {
            continue;
        }
        if !out.iter().any(|x| x == t) {
            out.push(t.to_string());
        }
    }
    out
}

/// 把提示词里的旧锚点替换成新锚点；返回 (新文本, 是否改写)
fn rewrite_prompt(text: &str, old_anchors: &[String], new_anchor: &str) -> (String, bool) {
    let mut out = text.to_string();
    let mut changed = false;
    if new_anchor.is_empty() {
        return (out, false);
    }
    for old in old_anchors {
        if out.contains(old) {
            out = out.replace(old, new_anchor);
            changed = true;
        }
    }
    (out, changed)
}

struct Affected {
    episode_count: usize,
    shots: Vec<Value>,
}

/// 找出该工程下引用了该角色、未软删的镜头（按 episode_id 归属工程过滤）
fn collect_affected(conn: &Connection, project_id: &str, character_id: &str) -> Result<Affected, String> {
    let eps = db::list(conn, "episode", Some("project_id"), Some(project_id))?;
    let ep_ids: HashSet<String> = eps
        .iter()
        .filter_map(|e| e.get("id").and_then(|v| v.as_str()).map(|x| x.to_string()))
        .collect();
    let mut shots: Vec<Value> = Vec::new();
    let mut ep_hit: HashSet<String> = HashSet::new();
    for shot in db::list(conn, "shot", None, None)? {
        let ep = s(&shot, "episode_id").to_string();
        if !ep_ids.contains(&ep) {
            continue;
        }
        let deleted = !s(&shot, "deleted_at").trim().is_empty();
        if deleted {
            continue;
        }
        if !crate::assets::character_ids(&shot).iter().any(|id| id == character_id) {
            continue;
        }
        ep_hit.insert(ep);
        shots.push(shot);
    }
    Ok(Affected {
        episode_count: ep_hit.len(),
        shots,
    })
}

struct Plan {
    char_row: Value,
    picked: Vec<(&'static str, String)>,
    changed_fields: Vec<&'static str>,
    new_anchor: String,
    old_anchors: Vec<String>,
    episode_count: usize,
    shot_total: usize,
    shot_changes: Vec<Value>,
}

/// 计算完整下发计划（只读）：路由给预览与执行共用，避免两边口径漂移
fn plan_apply(conn: &Connection, project_id: &str, character_id: &str, patch: &Value) -> Result<Plan, String> {
    let char_row = db::get_by_id(conn, "character", character_id)?;
    if char_row.is_null() {
        return Err("角色不存在，可能已被删除".into());
    }
    let owner = s(&char_row, "project_id");
    if !owner.is_empty() && owner != project_id {
        return Err("角色不属于当前工程".into());
    }
    let picked = pick_patch(patch);
    let changed_fields: Vec<&'static str> = picked
        .iter()
        .filter(|(k, v)| s(&char_row, k).trim() != v.trim())
        .map(|(k, _)| *k)
        .collect();
    let new_anchor = new_anchor_of(&picked, &char_row);
    let old_anchors = old_anchors_of(&char_row, &new_anchor);
    let affected = collect_affected(conn, project_id, character_id)?;

    let mut shot_changes: Vec<Value> = Vec::new();
    for shot in &affected.shots {
        let id = s(shot, "id").to_string();
        let old_p = s(shot, "prompt").to_string();
        let new_p = rewrite_prompt(&old_p, &old_anchors, &new_anchor).0;
        let old_v = s(shot, "video_prompt").to_string();
        let new_v = rewrite_prompt(&old_v, &old_anchors, &new_anchor).0;
        if new_p != old_p || new_v != old_v {
            shot_changes.push(json!({
                "id": id,
                "episode_id": s(shot, "episode_id"),
                "old_prompt": old_p,
                "new_prompt": new_p,
                "old_video_prompt": old_v,
                "new_video_prompt": new_v,
            }));
        }
    }

    Ok(Plan {
        char_row,
        picked,
        changed_fields,
        new_anchor,
        old_anchors,
        episode_count: affected.episode_count,
        shot_total: affected.shots.len(),
        shot_changes,
    })
}

fn preview_json(plan: &Plan) -> Value {
    let rewritten = plan.shot_changes.len();
    let skipped = plan.shot_total.saturating_sub(rewritten);
    let char_changed = !plan.changed_fields.is_empty();
    json!({
        "episodes": plan.episode_count,
        "shots": plan.shot_total,
        "rewritten": rewritten,
        "skipped": skipped,
        "char_changed": char_changed,
        "changed_fields": plan.changed_fields,
        "old_anchor": plan.old_anchors.first().cloned().unwrap_or_default(),
        "old_anchors": plan.old_anchors,
        "new_anchor": plan.new_anchor,
        "needs_change": char_changed || rewritten > 0,
    })
}

/// 预览影响面（不落库）
fn preview_inner(db_obj: &Db, project_id: &str, character_id: &str, patch: &Value) -> Result<Value, String> {
    let conn = db_obj.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let plan = plan_apply(&conn, project_id, character_id, patch)?;
    Ok(preview_json(&plan))
}

/// 执行下发；把台账 old/new 快照与汇总一并返回
fn apply_inner(db_obj: &Db, project_id: &str, character_id: &str, patch: &Value) -> Result<Value, String> {
    let (plan, preview) = {
        let conn = db_obj.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
        let plan = plan_apply(&conn, project_id, character_id, patch)?;
        let preview = preview_json(&plan);
        if preview["needs_change"] == json!(false) {
            return Ok(json!({
                "ok": false,
                "message": "当前内容与库里一致，且没有镜头含旧外观锚点，无需下发",
                "preview": preview,
            }));
        }

        // 角色字段：只写 patch 提供的白名单字段
        let mut char_patch = serde_json::Map::new();
        char_patch.insert("id".into(), json!(character_id));
        for (k, v) in &plan.picked {
            char_patch.insert((*k).to_string(), json!(v));
        }
        db::upsert(&conn, "character", &Value::Object(char_patch))?;

        // 镜头提示词：旧锚点 → 新锚点
        for ch in &plan.shot_changes {
            db::upsert(
                &conn,
                "shot",
                &json!({
                    "id": ch["id"],
                    "prompt": ch["new_prompt"],
                    "video_prompt": ch["new_video_prompt"],
                }),
            )?;
        }
        (plan, preview)
    };

    let rewritten = plan.shot_changes.len();
    let summary = format!(
        "跨集下发「{}」：{} 集 {} 镜，改写 {} 镜提示词（跳过 {} 镜），变更字段 {}",
        s(&plan.char_row, "name"),
        plan.episode_count,
        plan.shot_total,
        rewritten,
        plan.shot_total.saturating_sub(rewritten),
        if plan.changed_fields.is_empty() {
            "无".to_string()
        } else {
            plan.changed_fields.join("/")
        }
    );

    // 台账快照：old = 改动前、new = 改动后；撤销按 old 回写
    let mut old_char = serde_json::Map::new();
    let mut new_char = serde_json::Map::new();
    for &f in &plan.changed_fields {
        old_char.insert(f.to_string(), json!(s(&plan.char_row, f)));
        if let Some((_, v)) = plan.picked.iter().find(|(k, _)| *k == f) {
            new_char.insert(f.to_string(), json!(v));
        }
    }
    let mut old_shots = Vec::new();
    let mut new_shots = Vec::new();
    for ch in &plan.shot_changes {
        old_shots.push(json!({
            "id": ch["id"],
            "prompt": ch["old_prompt"],
            "video_prompt": ch["old_video_prompt"],
        }));
        new_shots.push(json!({
            "id": ch["id"],
            "prompt": ch["new_prompt"],
            "video_prompt": ch["new_video_prompt"],
        }));
    }
    let old_snapshot = json!({ "character": old_char, "shots": old_shots });
    let new_snapshot = json!({ "character": new_char, "shots": new_shots });
    let base_version = s(&plan.char_row, "sheet_prompt").to_string();
    let resource_path = format!("character/{character_id}/apply_all");

    // wc::record 自己会加锁，必须在上面释放连接锁之后再调
    let change_id = wc::record(
        db_obj,
        "character_apply",
        character_id,
        &resource_path,
        "all_sets",
        "character_apply_all",
        "manual",
        "",
        &summary,
        &old_snapshot.to_string(),
        &new_snapshot.to_string(),
        &base_version,
    )?;

    Ok(json!({
        "ok": true,
        "change_id": change_id,
        "episodes": plan.episode_count,
        "shots": plan.shot_total,
        "rewritten": rewritten,
        "skipped": plan.shot_total.saturating_sub(rewritten),
        "char_changed": !plan.changed_fields.is_empty(),
        "changed_fields": plan.changed_fields,
        "summary": summary,
        "preview": preview,
    }))
}

/// 整体撤销一次跨集下发：按台账 old 快照回写角色字段与镜头提示词
fn undo_inner(db_obj: &Db, change_id: &str) -> Result<Value, String> {
    let id = change_id.trim();
    if id.is_empty() {
        return Err("缺少变更 id".into());
    }
    let conn = db_obj.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let row = db::get_by_id(&conn, "working_changes", id)?;
    if row.is_null() {
        return Err("变更记录不存在".into());
    }
    let ctype = s(&row, "change_type");
    if ctype != "character_apply_all" {
        return Err(format!("这条台账不是跨集下发记录（{ctype}），不能按下发撤销"));
    }
    let status = s(&row, "status");
    if status != "active" {
        return Err(format!("这条下发记录当前状态是「{status}」，不能再撤销"));
    }
    let old_snapshot: Value = serde_json::from_str(s(&row, "old_text"))
        .map_err(|e| format!("下发快照损坏，无法撤销: {e}"))?;
    let new_snapshot: Value = serde_json::from_str(s(&row, "new_text")).unwrap_or(Value::Null);
    let character_id = s(&row, "resource_id").to_string();
    if character_id.is_empty() {
        return Err("下发记录缺少角色 id".into());
    }

    // 冲突校验：角色造型在下发之后又被改过 → 拒绝覆盖，交给用户决定
    if let Some(new_sheet) = new_snapshot
        .get("character")
        .and_then(|c| c.get("sheet_prompt"))
        .and_then(|v| v.as_str())
    {
        let cur = db::get_by_id(&conn, "character", &character_id)?;
        if !cur.is_null() {
            let cur_sheet = cur.get("sheet_prompt").and_then(|v| v.as_str()).unwrap_or("");
            if cur_sheet != new_sheet {
                return Ok(json!({
                    "ok": false,
                    "conflict": true,
                    "message": "角色造型在下发之后又被改过（与下发时的版本不一致），为避免覆盖手改，本次不自动撤销",
                }));
            }
        }
    }

    // 回写角色字段
    if let Some(obj) = old_snapshot.get("character").and_then(|v| v.as_object()) {
        let mut patch = serde_json::Map::new();
        patch.insert("id".into(), json!(character_id));
        for (k, v) in obj {
            patch.insert(k.clone(), v.clone());
        }
        if patch.len() > 1 {
            db::upsert(&conn, "character", &Value::Object(patch))?;
        }
    }
    // 回写镜头提示词
    let mut restored = 0usize;
    if let Some(arr) = old_snapshot.get("shots").and_then(|v| v.as_array()) {
        for sh in arr {
            let sid = sh.get("id").and_then(|v| v.as_str()).unwrap_or("");
            if sid.is_empty() {
                continue;
            }
            db::upsert(
                &conn,
                "shot",
                &json!({
                    "id": sid,
                    "prompt": sh.get("prompt").cloned().unwrap_or(json!("")),
                    "video_prompt": sh.get("video_prompt").cloned().unwrap_or(json!("")),
                }),
            )?;
            restored += 1;
        }
    }

    db::upsert(&conn, "working_changes", &json!({ "id": id, "status": "rejected" }))?;
    Ok(json!({
        "ok": true,
        "conflict": false,
        "character_id": character_id,
        "restored_shots": restored,
        "message": format!("已撤销跨集下发：角色恢复旧值，{} 个镜头提示词已回退", restored),
    }))
}

#[tauri::command(rename_all = "snake_case")]
pub fn character_apply_preview(
    state: State<'_, Db>,
    project_id: String,
    character_id: String,
    patch: Value,
) -> Result<Value, String> {
    preview_inner(state.inner(), &project_id, &character_id, &patch)
}

#[tauri::command(rename_all = "snake_case")]
pub fn character_apply_all(
    state: State<'_, Db>,
    lock: State<'_, crate::db_lock::InstanceLock>,
    project_id: String,
    character_id: String,
    patch: Value,
) -> Result<Value, String> {
    if lock.is_readonly() {
        return Err(lock.hint());
    }
    apply_inner(state.inner(), &project_id, &character_id, &patch)
}

#[tauri::command(rename_all = "snake_case")]
pub fn character_apply_undo(
    state: State<'_, Db>,
    lock: State<'_, crate::db_lock::InstanceLock>,
    change_id: String,
) -> Result<Value, String> {
    if lock.is_readonly() {
        return Err(lock.hint());
    }
    undo_inner(state.inner(), &change_id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::Db;
    use std::sync::Mutex;

    fn setup(tag: &str) -> (Db, std::path::PathBuf) {
        let dir = std::env::temp_dir().join(format!(
            "f2studio_apply_{}_{}_{}",
            tag,
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let conn = db::open(&dir.join("project.db")).unwrap();
        let db_obj = Db(Mutex::new(conn));
        {
            let conn = db_obj.0.lock().unwrap();
            db::upsert(&conn, "project", &json!({"id": "p1", "title": "测试项目"})).unwrap();
            db::upsert(&conn, "project", &json!({"id": "p2", "title": "另一个项目"})).unwrap();
            db::upsert(&conn, "episode", &json!({"id": "e1", "project_id": "p1", "index_no": 1})).unwrap();
            db::upsert(&conn, "episode", &json!({"id": "e2", "project_id": "p1", "index_no": 2})).unwrap();
            db::upsert(&conn, "episode", &json!({"id": "e3", "project_id": "p2", "index_no": 1})).unwrap();
            db::upsert(
                &conn,
                "character",
                &json!({
                    "id": "ch1",
                    "project_id": "p1",
                    "name": "林渡",
                    "role": "主角",
                    "appearance": "二十七八岁男性，黑色短发，深灰风衣",
                    "sheet_prompt": "二十七八岁男性，黑色短发，深灰风衣",
                    "identity": "退役刑警",
                }),
            )
            .unwrap();
            let old = "林渡，二十七八岁男性，黑色短发，深灰风衣，站在雨夜街头";
            db::upsert(&conn, "shot", &json!({"id": "s1", "episode_id": "e1", "index_no": 1, "character_ids": "[\"ch1\"]", "prompt": old, "video_prompt": old})).unwrap();
            db::upsert(&conn, "shot", &json!({"id": "s2", "episode_id": "e2", "index_no": 1, "character_ids": "[\"ch1\"]", "prompt": "林渡回头，旧锚点已改过，不含旧外观串", "video_prompt": ""})).unwrap();
            // 软删镜头 / 其他角色镜头：都不应被改动
            db::upsert(&conn, "shot", &json!({"id": "s3", "episode_id": "e2", "index_no": 2, "character_ids": "[\"ch1\"]", "prompt": old, "deleted_at": "2026-12-01T00:00:00"})).unwrap();
            db::upsert(&conn, "shot", &json!({"id": "s4", "episode_id": "e2", "index_no": 3, "character_ids": "[\"ch2\"]", "prompt": old})).unwrap();
            // 别的工程的镜头
            db::upsert(&conn, "shot", &json!({"id": "s5", "episode_id": "e3", "index_no": 1, "character_ids": "[\"ch1\"]", "prompt": old})).unwrap();
        }
        (db_obj, dir)
    }

    fn patch() -> Value {
        json!({
            "appearance": "二十七八岁男性，黑色短发，墨绿色长风衣",
            "sheet_prompt": "二十七八岁男性，黑色短发，墨绿色长风衣",
            "identity": "退役刑警，现为私家侦探",
            "voice": "低沉男声",
        })
    }

    #[test]
    fn preview_counts_episodes_shots_and_rewritable() {
        let (db_obj, dir) = setup("preview");
        let pv = preview_inner(&db_obj, "p1", "ch1", &patch()).unwrap();
        assert_eq!(pv["episodes"], json!(2), "e1/e2 共 2 集");
        assert_eq!(pv["shots"], json!(2), "只算未软删且引用 ch1 的 s1/s2");
        assert_eq!(pv["rewritten"], json!(1), "只有 s1 含旧锚点");
        assert_eq!(pv["skipped"], json!(1));
        assert_eq!(pv["char_changed"], json!(true));
        assert_eq!(pv["needs_change"], json!(true));
        assert!(pv["new_anchor"].as_str().unwrap().contains("墨绿色"));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn apply_rewrites_shots_records_working_change_and_undo_restores() {
        let (db_obj, dir) = setup("apply");
        let res = apply_inner(&db_obj, "p1", "ch1", &patch()).unwrap();
        assert_eq!(res["ok"], json!(true));
        assert_eq!(res["rewritten"], json!(1));
        let change_id = res["change_id"].as_str().unwrap().to_string();
        assert!(!change_id.is_empty());

        {
            let conn = db_obj.0.lock().unwrap();
            let ch = db::get_by_id(&conn, "character", "ch1").unwrap();
            assert!(ch["sheet_prompt"].as_str().unwrap().contains("墨绿色"));
            assert_eq!(ch["identity"], json!("退役刑警，现为私家侦探"));
            assert_eq!(ch["voice"], json!("低沉男声"));

            let s1 = db::get_by_id(&conn, "shot", "s1").unwrap();
            assert!(s1["prompt"].as_str().unwrap().contains("墨绿色长风衣"));
            assert!(!s1["prompt"].as_str().unwrap().contains("深灰风衣"));
            assert!(s1["video_prompt"].as_str().unwrap().contains("墨绿色长风衣"));

            let s2 = db::get_by_id(&conn, "shot", "s2").unwrap();
            assert_eq!(s2["prompt"], json!("林渡回头，旧锚点已改过，不含旧外观串"), "不含旧锚点的镜头不能动");
            let s3 = db::get_by_id(&conn, "shot", "s3").unwrap();
            assert!(s3["prompt"].as_str().unwrap().contains("深灰风衣"), "软删镜头不能动");
            let s4 = db::get_by_id(&conn, "shot", "s4").unwrap();
            assert!(s4["prompt"].as_str().unwrap().contains("深灰风衣"), "其他角色的镜头不能动");
            let s5 = db::get_by_id(&conn, "shot", "s5").unwrap();
            assert!(s5["prompt"].as_str().unwrap().contains("深灰风衣"), "别的工程不能动");

            let wc_row = db::get_by_id(&conn, "working_changes", &change_id).unwrap();
            assert_eq!(wc_row["change_type"], json!("character_apply_all"));
            assert_eq!(wc_row["status"], json!("active"));
            assert_eq!(wc_row["resource_id"], json!("ch1"));
        }

        let undo = undo_inner(&db_obj, &change_id).unwrap();
        assert_eq!(undo["ok"], json!(true));
        assert_eq!(undo["restored_shots"], json!(1));
        {
            let conn = db_obj.0.lock().unwrap();
            let ch = db::get_by_id(&conn, "character", "ch1").unwrap();
            assert!(ch["sheet_prompt"].as_str().unwrap().contains("深灰风衣"));
            assert_eq!(ch["identity"], json!("退役刑警"));
            let s1 = db::get_by_id(&conn, "shot", "s1").unwrap();
            assert!(s1["prompt"].as_str().unwrap().contains("深灰风衣"));
            let wc_row = db::get_by_id(&conn, "working_changes", &change_id).unwrap();
            assert_eq!(wc_row["status"], json!("rejected"));
        }
        // 已撤销的台账不能再撤
        assert!(undo_inner(&db_obj, &change_id).is_err());
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn no_change_returns_ok_false_without_ledger_row() {
        let (db_obj, dir) = setup("noop");
        let before = {
            let conn = db_obj.0.lock().unwrap();
            db::list(&conn, "working_changes", None, None).unwrap().len()
        };
        let cur = {
            let conn = db_obj.0.lock().unwrap();
            let ch = db::get_by_id(&conn, "character", "ch1").unwrap();
            json!({ "sheet_prompt": ch["sheet_prompt"], "appearance": ch["appearance"], "identity": ch["identity"] })
        };
        let res = apply_inner(&db_obj, "p1", "ch1", &cur).unwrap();
        assert_eq!(res["ok"], json!(false));
        let after = {
            let conn = db_obj.0.lock().unwrap();
            db::list(&conn, "working_changes", None, None).unwrap().len()
        };
        assert_eq!(after, before, "无改动时不应记台账");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn undo_refuses_when_character_changed_after_apply() {
        let (db_obj, dir) = setup("conflict");
        let res = apply_inner(&db_obj, "p1", "ch1", &patch()).unwrap();
        let change_id = res["change_id"].as_str().unwrap().to_string();
        {
            let conn = db_obj.0.lock().unwrap();
            db::upsert(&conn, "character", &json!({"id": "ch1", "sheet_prompt": "后来手改的新造型"})).unwrap();
        }
        let undo = undo_inner(&db_obj, &change_id).unwrap();
        assert_eq!(undo["ok"], json!(false));
        assert_eq!(undo["conflict"], json!(true));
        let _ = std::fs::remove_dir_all(dir);
    }
}
