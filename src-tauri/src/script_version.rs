//! 剧本历史版本（对齐 aid-studio 剧本页「历史版本」抽屉）。
//!
//! 产品语义：
//! - 快照只在「手动保存 / 定稿 / AI 覆盖正文 / 恢复版本前」这几处落，不做逐键 autosave，
//!   否则每个字符都会变成一条记录，抽屉直接沦为流水账。
//! - 同一集相邻两次内容完全一致时不新建行，只刷新 updated_at：
//!   抽屉里每一条都必须对应一次真实的内容变化。
//! - 恢复 = 先备份当前正文（source = restore_backup），再写回目标版本，两个方向都可逆。
use crate::db::{self, Db};
use serde_json::{json, Value};
use tauri::State;

fn text(row: &Value, key: &str) -> String {
    row.get(key).and_then(|v| v.as_str()).unwrap_or("").to_string()
}

/// 正文净字数（不含空白），与前端字数条同口径
fn char_count(s: &str) -> i64 {
    s.chars().filter(|c| !c.is_whitespace()).count() as i64
}

/// ISO 时间转抽屉里好读的「MM-DD HH:MM:SS」，非 ISO 原样返回
fn short_time(iso: &str) -> String {
    let s = iso.trim();
    let b = s.as_bytes();
    if s.len() >= 19 && b[4] == b'-' && b[7] == b'-' && (b[10] == b'T' || b[10] == b' ') {
        format!("{} {}", &s[5..10], &s[11..19])
    } else {
        s.to_string()
    }
}

/// 某集的全部版本，最新的在前
fn versions_of(conn: &rusqlite::Connection, episode_id: &str) -> Result<Vec<Value>, String> {
    let mut rows = db::list(conn, "script_version", Some("episode_id"), Some(episode_id))?;
    rows.sort_by(|a, b| text(b, "created_at").cmp(&text(a, "created_at")));
    Ok(rows)
}

/// 落一条版本快照。正文为空时直接返回已有最新版本（不建空版本）。
///
/// `kind`：working（当前工作副本）/ draft（草稿）/ history（历史版本，默认）
/// `source`：manual_save / autosave / lock / ai_generate / import / restore_backup
#[tauri::command(rename_all = "snake_case")]
pub async fn script_version_save(
    state: State<'_, Db>,
    project_id: String,
    episode_id: String,
    outline: Option<String>,
    script: Option<String>,
    kind: Option<String>,
    source: Option<String>,
    title: Option<String>,
    note: Option<String>,
    episode_no: Option<i64>,
) -> Result<Value, String> {
    if episode_id.trim().is_empty() {
        return Err("episode_id 不能为空".into());
    }
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;

    // 前端有时只传一半（只生成大纲 / 只生成正文），缺的那半用剧集当前值补齐：
    // 每条版本都必须是「当时完整的大纲 + 正文」，否则恢复时会把另一半抹成空。
    let ep = db::get_by_id(&conn, "episode", episode_id.trim()).ok();
    let ep_outline = ep.as_ref().map(|e| text(e, "outline")).unwrap_or_default();
    let ep_script = ep.as_ref().map(|e| text(e, "script")).unwrap_or_default();

    let outline = outline.unwrap_or_default();
    let script = script.unwrap_or_default();
    let outline = if outline.trim().is_empty() { ep_outline } else { outline };
    let script = if script.trim().is_empty() { ep_script } else { script };
    if script.trim().is_empty() && outline.trim().is_empty() {
        return Err("大纲与正文都为空，不记版本".into());
    }

    // 内容没变就不新建行，只把时间刷新到最新，避免同一版被反复记录
    let existing = versions_of(&conn, episode_id.trim())?;
    if let Some(top) = existing.first() {
        let same = text(top, "script") == script && text(top, "outline") == outline;
        if same {
            let id = text(top, "id");
            if !id.is_empty() {
                let _ = db::upsert(
                    &conn,
                    "script_version",
                    &json!({ "id": id, "source": source.clone().unwrap_or_else(|| text(top, "source")) }),
                );
                return db::get_by_id(&conn, "script_version", &id);
            }
        }
    }

    // base_hash：落快照时剧集正文指纹，用来判断「这一版之后正文有没有再被动过」
    let base_hash = ep.as_ref().map(|e| text(e, "script_hash")).unwrap_or_default();

    let kind = kind.unwrap_or_else(|| "history".to_string());
    let row = db::upsert(
        &conn,
        "script_version",
        &json!({
            "project_id": project_id,
            "episode_id": episode_id.trim(),
            "episode_no": episode_no.unwrap_or(1),
            "title": title.unwrap_or_default(),
            "kind": kind,
            "outline": outline,
            "script": script,
            "char_count": char_count(&script),
            "source": source.unwrap_or_else(|| "manual_save".to_string()),
            "note": note.unwrap_or_default(),
            "base_hash": base_hash,
        }),
    )?;
    Ok(row)
}

/// 列某集的版本：返回 { total, items }，items 按时间倒序，供抽屉分页「加载更多」。
#[tauri::command(rename_all = "snake_case")]
pub async fn script_version_list(
    state: State<'_, Db>,
    episode_id: String,
    limit: Option<i64>,
    offset: Option<i64>,
) -> Result<Value, String> {
    if episode_id.trim().is_empty() {
        return Ok(json!({ "total": 0, "items": [] }));
    }
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let rows = versions_of(&conn, episode_id.trim())?;
    let total = rows.len() as i64;
    let offset = offset.unwrap_or(0).max(0) as usize;
    let limit = limit.unwrap_or(30).clamp(1, 200) as usize;
    let items: Vec<Value> = rows.into_iter().skip(offset).take(limit).collect();
    Ok(json!({ "total": total, "items": items }))
}

/// 恢复某版本：先把当前正文备份成一条 restore_backup，再把内容写回剧集。
/// 返回 { episode, backup_id }，前端据此刷新编辑器与抽屉。
#[tauri::command(rename_all = "snake_case")]
pub async fn script_version_restore(
    state: State<'_, Db>,
    version_id: String,
) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let ver = db::get_by_id(&conn, "script_version", version_id.trim())?;
    if ver.is_null() {
        return Err("版本不存在或已删除".into());
    }
    let episode_id = text(&ver, "episode_id");
    if episode_id.is_empty() {
        return Err("该版本没有关联剧集".into());
    }
    let ep = db::get_by_id(&conn, "episode", &episode_id)?;
    if ep.is_null() {
        return Err("剧集不存在（可能已删除）".into());
    }

    let cur_outline = text(&ep, "outline");
    let cur_script = text(&ep, "script");

    // 版本里缺的那半（老记录只存了正文）保留剧集当前值：
    // 恢复的语义是「回到那一版的内容」，不是「把没存的部分清空」。
    let ver_outline = text(&ver, "outline");
    let ver_script = text(&ver, "script");
    let target_outline = if ver_outline.trim().is_empty() { cur_outline.clone() } else { ver_outline };
    let target_script = if ver_script.trim().is_empty() { cur_script.clone() } else { ver_script };

    // 恢复前备份：只有当前内容确实与目标不同才留，避免制造重复条目
    let mut backup_id = String::new();
    if cur_outline != target_outline || cur_script != target_script {
        let backup = db::upsert(
            &conn,
            "script_version",
            &json!({
                "project_id": text(&ep, "project_id"),
                "episode_id": episode_id,
                "episode_no": ep.get("index_no").and_then(|v| v.as_i64()).unwrap_or(1),
                "title": text(&ep, "title"),
                "kind": "working",
                "outline": cur_outline,
                "script": cur_script,
                "char_count": char_count(&cur_script),
                "source": "restore_backup",
                "note": format!("恢复「{}」前的自动备份", short_time(&text(&ver, "created_at"))),
                "base_hash": text(&ep, "script_hash"),
            }),
        )?;
        backup_id = text(&backup, "id");
    }

    // 写回剧集：只动大纲与正文，状态 / 标题等由用户自己掌控
    let prev_outline_hash = text(&ep, "outline_hash");
    db::upsert(
        &conn,
        "episode",
        &json!({
            "id": episode_id.clone(),
            "outline": target_outline,
            "script": target_script,
        }),
    )?;
    // 恢复的是旧内容，但 db::upsert 的派生钩子会把 outline_hash 刷成「当前设定版本」。
    // 这一集大纲当初基于哪个设定版本生成必须保持原样，否则「设定改了大纲该重做」的告警会被悄悄抹掉。
    if !prev_outline_hash.is_empty() && !target_outline.trim().is_empty() {
        conn.execute(
            "UPDATE episode SET outline_hash = ?1 WHERE id = ?2",
            rusqlite::params![prev_outline_hash, episode_id],
        )
        .map_err(|e| format!("还原大纲设定指纹失败: {e}"))?;
    }
    crate::storage::log_line(&format!(
        "剧本版本恢复：episode={episode_id} version={} backup={backup_id}",
        version_id.trim()
    ));
    let episode = db::get_by_id(&conn, "episode", &episode_id)?;
    Ok(json!({ "episode": episode, "backup_id": backup_id }))
}

/// 删除某条版本（物理删除，抽屉里点「删除」）。
#[tauri::command(rename_all = "snake_case")]
pub async fn script_version_delete(
    state: State<'_, Db>,
    version_id: String,
) -> Result<bool, String> {
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    db::delete(&conn, "script_version", version_id.trim())
}

/// 清空某集的全部版本（「清空历史」用；不影响剧集正文本身）。
#[tauri::command(rename_all = "snake_case")]
pub async fn script_version_clear(
    state: State<'_, Db>,
    episode_id: String,
) -> Result<i64, String> {
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let rows = versions_of(&conn, episode_id.trim())?;
    let mut n = 0i64;
    for r in rows {
        let id = text(&r, "id");
        if !id.is_empty() && db::delete(&conn, "script_version", &id).unwrap_or(false) {
            n += 1;
        }
    }
    Ok(n)
}