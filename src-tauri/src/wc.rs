//! 变更台账：AI 每次写内容都记一条，可接受 / 回滚，且回滚要校验基线版本。
//!
//! 对齐 reveric 的「Applied Working Change」：AI 的改动**立即生效**，但旧值留在台账里；
//! 接受 = 确认当前值，回滚 = 用 old_text 覆盖回去（前提是 base_version 没变，否则拒绝覆盖）。
//! 「手动保存接管」（Superseding Manual Save）：用户在含 active 变更的内容上自己保存时，
//! 先把这些变更置为 accepted，之后回滚就不会把用户新写的内容删掉。
use crate::db::{self, Db};
use serde_json::{json, Value};
use tauri::State;

fn now_iso() -> String {
    chrono::Local::now().format("%Y-%m-%dT%H:%M:%S%.3f").to_string()
}

/// 记一条变更（供 llm 阶段写入内容时调用；前端也可通过命令补记）。
#[allow(clippy::too_many_arguments)]
pub fn record(
    db: &Db,
    resource_type: &str,
    resource_id: &str,
    resource_path: &str,
    field: &str,
    change_type: &str,
    source: &str,
    session_ref: &str,
    summary: &str,
    old_text: &str,
    new_text: &str,
    base_version: &str,
) -> Result<String, String> {
    let conn = db.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    // 同一资源同一字段连续多次 AI 写：把上一条 active 的同类变更收掉，只留最新的可回滚点
    let rows = db::list(&conn, "working_changes", Some("resource_id"), Some(resource_id))?;
    for r in rows {
        let same = r.get("resource_type").and_then(|v| v.as_str()).unwrap_or("") == resource_type
            && r.get("field").and_then(|v| v.as_str()).unwrap_or("") == field
            && r.get("status").and_then(|v| v.as_str()).unwrap_or("") == "active";
        if same {
            if let Some(id) = r.get("id").and_then(|v| v.as_str()) {
                let _ = db::upsert(&conn, "working_changes", &json!({ "id": id, "status": "superseded" }));
            }
        }
    }
    let row = db::upsert(
        &conn,
        "working_changes",
        &json!({
            "resource_type": resource_type,
            "resource_id": resource_id,
            "resource_path": resource_path,
            "field": field,
            "change_type": change_type,
            "source": source,
            "session_ref": session_ref,
            "summary": summary,
            "old_text": old_text,
            "new_text": new_text,
            "base_version": base_version,
            "status": "active",
        }),
    )?;
    Ok(row.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string())
}

/// 列某个资源（或某类资源）的台账。status 传 "active" 只看未处理的。
#[tauri::command(rename_all = "snake_case")]
pub async fn wc_list(
    state: State<'_, Db>,
    resource_id: Option<String>,
    resource_type: Option<String>,
    status: Option<String>,
) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let rid = resource_id.as_deref().filter(|s| !s.trim().is_empty());
    let mut rows = match rid {
        Some(id) => db::list(&conn, "working_changes", Some("resource_id"), Some(id.trim()))?,
        None => db::list(&conn, "working_changes", None, None)?,
    };
    if let Some(rt) = resource_type.as_deref().filter(|s| !s.trim().is_empty()) {
        rows.retain(|r| r.get("resource_type").and_then(|v| v.as_str()).unwrap_or("") == rt);
    }
    if let Some(st) = status.as_deref().filter(|s| !s.trim().is_empty()) {
        rows.retain(|r| r.get("status").and_then(|v| v.as_str()).unwrap_or("") == st);
    }
    rows.retain(|r| {
        r.get("deleted_at")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().is_empty())
            .unwrap_or(true)
    });
    rows.sort_by(|a, b| {
        let ka = a.get("created_at").and_then(|v| v.as_str()).unwrap_or("");
        let kb = b.get("created_at").and_then(|v| v.as_str()).unwrap_or("");
        kb.cmp(ka)
    });
    Ok(Value::Array(rows))
}

/// 接受一条变更（不依赖 tauri State，便于测试直接跑）。
pub fn accept_db(db: &Db, id: &str) -> Result<Value, String> {
    let conn = db.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let row = db::get_by_id(&conn, "working_changes", id.trim())?;
    if row.is_null() {
        return Err("变更记录不存在".into());
    }
    db::upsert(&conn, "working_changes", &json!({ "id": id.trim(), "status": "accepted" }))?;
    Ok(json!({ "ok": true, "status": "accepted" }))
}

/// 接受一条变更：确认当前值就是想要的。
#[tauri::command(rename_all = "snake_case")]
pub async fn wc_accept(state: State<'_, Db>, id: String) -> Result<Value, String> {
    accept_db(state.inner(), &id)
}

/// 回滚一条变更：校验 base_version 未变，否则拒绝覆盖（conflict=true）。
pub fn reject_db(db: &Db, id: &str, current_version: Option<&str>) -> Result<Value, String> {
    let conn = db.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let row = db::get_by_id(&conn, "working_changes", id.trim())?;
    if row.is_null() {
        return Err("变更记录不存在".into());
    }
    let status = row.get("status").and_then(|v| v.as_str()).unwrap_or("");
    if status != "active" {
        return Err(format!("这条变更当前状态是「{status}」，不能再回滚"));
    }
    let base = row.get("base_version").and_then(|v| v.as_str()).unwrap_or("");
    if let Some(cur) = current_version.filter(|s| !s.trim().is_empty()) {
        if !base.trim().is_empty() && base.trim() != cur.trim() {
            // 内容已被别人改过（多半是用户手改）：不覆盖，交给用户决定
            return Ok(json!({
                "ok": false,
                "conflict": true,
                "message": "内容已被修改过（版本号与记录不一致），为避免覆盖你的改动，本次不自动回滚",
                "base_version": base,
                "current_version": cur,
            }));
        }
    }
    db::upsert(&conn, "working_changes", &json!({ "id": id.trim(), "status": "rejected" }))?;
    Ok(json!({
        "ok": true,
        "conflict": false,
        "resource_type": row.get("resource_type").cloned().unwrap_or(Value::Null),
        "resource_id": row.get("resource_id").cloned().unwrap_or(Value::Null),
        "field": row.get("field").cloned().unwrap_or(Value::Null),
        "old_text": row.get("old_text").cloned().unwrap_or(Value::Null),
        "new_text": row.get("new_text").cloned().unwrap_or(Value::Null),
    }))
}

/// 回滚一条变更（命令壳）：校验 base_version 未变，否则拒绝覆盖。
#[tauri::command(rename_all = "snake_case")]
pub async fn wc_reject(
    state: State<'_, Db>,
    id: String,
    current_version: Option<String>,
) -> Result<Value, String> {
    reject_db(state.inner(), &id, current_version.as_deref())
}

/// 手动保存接管：把某个资源上所有 active 变更置为 accepted。
#[tauri::command(rename_all = "snake_case")]
pub async fn wc_accept_all(
    state: State<'_, Db>,
    resource_id: String,
    resource_type: Option<String>,
) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let rows = db::list(&conn, "working_changes", Some("resource_id"), Some(resource_id.trim()))?;
    let mut n = 0usize;
    for r in rows {
        let st = r.get("status").and_then(|v| v.as_str()).unwrap_or("");
        if st != "active" {
            continue;
        }
        if let Some(rt) = resource_type.as_deref().filter(|s| !s.trim().is_empty()) {
            if r.get("resource_type").and_then(|v| v.as_str()).unwrap_or("") != rt {
                continue;
            }
        }
        if let Some(id) = r.get("id").and_then(|v| v.as_str()) {
            let _ = db::upsert(&conn, "working_changes", &json!({ "id": id, "status": "accepted" }));
            n += 1;
        }
    }
    Ok(json!({ "ok": true, "accepted": n }))
}

/// 记一条变更（前端调用：AI 生成内容写库时一并记账）。
#[tauri::command(rename_all = "snake_case")]
pub async fn wc_record(
    state: State<'_, Db>,
    resource_type: String,
    resource_id: String,
    field: String,
    change_type: String,
    summary: Option<String>,
    old_text: Option<String>,
    new_text: Option<String>,
    base_version: Option<String>,
    resource_path: Option<String>,
    source: Option<String>,
) -> Result<String, String> {
    record(
        state.inner(),
        &resource_type,
        &resource_id,
        resource_path.as_deref().unwrap_or(""),
        &field,
        &change_type,
        source.as_deref().unwrap_or("ai"),
        "",
        summary.as_deref().unwrap_or(""),
        old_text.as_deref().unwrap_or(""),
        new_text.as_deref().unwrap_or(""),
        base_version.as_deref().unwrap_or(""),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db;

    fn copy_db(tag: &str) -> std::path::PathBuf {
        let src = std::path::PathBuf::from("target/debug/data/project.db");
        let dir = std::env::current_dir().unwrap().join("temp");
        std::fs::create_dir_all(&dir).unwrap();
        let dst = dir.join(format!("live_wc_{tag}.db"));
        let _ = std::fs::remove_file(&dst);
        std::fs::copy(&src, &dst).expect("复制库失败：先跑一次应用生成 project.db");
        dst
    }

    /// 台账全链路：active → 接受变 accepted；回滚能拿到 old_text；版本不一致时拒绝覆盖。
    #[test]
    fn live_working_change_ledger() {
        let path = copy_db("ledger");
        let conn = db::open(&path).unwrap();
        let store = Db(std::sync::Mutex::new(conn));

        let ep = {
            let conn = store.0.lock().unwrap();
            let rows = db::list(&conn, "episode", None, None).unwrap();
            rows.first()
                .and_then(|r| r.get("id"))
                .and_then(|v| v.as_str())
                .expect("库里没有剧集")
                .to_string()
        };

        // 1) 记一条 AI 变更
        let id = record(
            &store,
            "episode",
            &ep,
            &format!("episode/{ep}/script"),
            "script",
            "ai_generate",
            "ai",
            "",
            "AI 改写正文",
            "旧正文内容",
            "新正文内容",
            "hash-old",
        )
        .expect("记账失败");
        let row = {
            let conn = store.0.lock().unwrap();
            db::get_by_id(&conn, "working_changes", &id).unwrap()
        };
        eprintln!("[wc-live] after record: status={} base={} old={}", row["status"], row["base_version"], row["old_text"]);
        assert_eq!(row["status"], json!("active"));
        assert_eq!(row["old_text"], json!("旧正文内容"));

        // 2) 接受 → accepted
        accept_db(&store, &id).unwrap();
        let row = {
            let conn = store.0.lock().unwrap();
            db::get_by_id(&conn, "working_changes", &id).unwrap()
        };
        eprintln!("[wc-live] after accept: status={}", row["status"]);
        assert_eq!(row["status"], json!("accepted"));

        // 3) 再记一条，版本一致 → 回滚成功并返回 old_text
        let id2 = record(
            &store, "episode", &ep, "", "outline", "ai_generate", "ai", "", "AI 改大纲",
            "旧大纲", "新大纲", "hash-2",
        )
        .unwrap();
        let r = reject_db(&store, &id2, Some("hash-2")).unwrap();
        eprintln!("[wc-live] reject same version => ok={} conflict={} old={}", r["ok"], r["conflict"], r["old_text"]);
        assert_eq!(r["ok"], json!(true));
        assert_eq!(r["conflict"], json!(false));
        assert_eq!(r["old_text"], json!("旧大纲"));

        // 4) 再记一条，版本冲突 → 拒绝覆盖
        let id3 = record(
            &store, "episode", &ep, "", "script", "ai_generate", "ai", "", "AI 再改正文",
            "旧正文3", "新正文3", "hash-3",
        )
        .unwrap();
        let r2 = reject_db(&store, &id3, Some("hash-changed-by-user")).unwrap();
        eprintln!("[wc-live] reject conflict => ok={} conflict={} msg={}", r2["ok"], r2["conflict"], r2["message"]);
        assert_eq!(r2["ok"], json!(false));
        assert_eq!(r2["conflict"], json!(true));
        let row3 = {
            let conn = store.0.lock().unwrap();
            db::get_by_id(&conn, "working_changes", &id3).unwrap()
        };
        assert_eq!(row3["status"], json!("active"), "冲突时不得改状态");
    }

    /// P5 收尾：设定（project.world）与分镜（shot.description）各记一条并回滚
    #[test]
    fn live_ledger_setting_and_shots() {
        let path = copy_db("p5ledger");
        let conn = db::open(&path).unwrap();
        let store = Db(std::sync::Mutex::new(conn));
        let (pid, sid) = {
            let conn = store.0.lock().unwrap();
            let proj = db::list(&conn, "project", None, None).unwrap();
            let pid = proj.first().and_then(|r| r.get("id")).and_then(|v| v.as_str()).unwrap_or("").to_string();
            let shots = db::list(&conn, "shot", None, None).unwrap();
            let sid = shots.first().and_then(|r| r.get("id")).and_then(|v| v.as_str()).unwrap_or("").to_string();
            (pid, sid)
        };

        let id_setting = record(
            &store, "project", &pid, &format!("project/{pid}/world"), "world",
            "ai_setting", "ai", "", "AI 生成项目设定", "旧世界观", "新世界观", "hash-w0",
        )
        .expect("设定记账失败");
        let id_shots = record(
            &store, "shot", &sid, "", "description",
            "ai_shots", "ai", "", "AI 拆镜重建", "旧镜头描述", "新镜头描述", "hash-s0",
        )
        .expect("分镜记账失败");

        let rows = {
            let conn = store.0.lock().unwrap();
            let a = db::get_by_id(&conn, "working_changes", &id_setting).unwrap();
            let b = db::get_by_id(&conn, "working_changes", &id_shots).unwrap();
            (a, b)
        };
        eprintln!(
            "[ledger-p5] setting: type={} status={} old={} | shots: type={} status={} old={}",
            rows.0["resource_type"], rows.0["status"], rows.0["old_text"],
            rows.1["resource_type"], rows.1["status"], rows.1["old_text"]
        );
        assert_eq!(rows.0["status"], json!("active"));
        assert_eq!(rows.1["status"], json!("active"));

        // 设定：接受 → accepted
        accept_db(&store, &id_setting).unwrap();
        // 分镜：按同版本回滚 → 拿到 old_text
        let r = reject_db(&store, &id_shots, Some("hash-s0")).unwrap();
        eprintln!("[ledger-p5] reject shots => ok={} conflict={} old={}", r["ok"], r["conflict"], r["old_text"]);
        assert_eq!(r["ok"], json!(true));
        assert_eq!(r["old_text"], json!("旧镜头描述"));
    }
}
