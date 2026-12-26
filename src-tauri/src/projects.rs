//! 项目回收站（B2-04 / G-04、C-10）
//!
//! 口径只有一份，前端与命令层都必须走这里：
//! - 删项目 = 软删除（`project.deleted_at` 落时间戳），行还在，集/镜头/资产一个不删；
//! - 回收站 = `deleted_at` 非空的那些行，恢复 = 把 `deleted_at` 清空；
//! - 永久删除 = 真删行 + 连带子表，只在回收站里对已删除的项目开放，界面上必须二次确认。
//!
//! `db::list("project")` 默认只给活着的项目（过滤 `deleted_at IS NULL`），
//! `db::delete("project")` 被重定向到 `soft_delete`——所以任何界面都不可能「顺手」硬删项目。

use rusqlite::Connection;
use serde_json::Value;

use crate::db;

/// 硬删时要连带清掉的子表（顺序：叶子在前，父表在后）。
/// 第二项是谓词片段：每个片段只有在它引用的列真的存在时才会拼进 SQL
/// （老库的 job 表可能还没有 scope_* 列，缺列时不能把整条删除弄崩）。
const CASCADE: &[(&str, &[&str])] = &[
    // shot_assets 挂在 shot 上，shot 挂在 episode 上，先删叶子再删父表
    (
        "shot_assets",
        &["shot_id IN (SELECT id FROM shot WHERE episode_id IN (SELECT id FROM episode WHERE project_id = ?1))"],
    ),
    ("shot", &["episode_id IN (SELECT id FROM episode WHERE project_id = ?1)"]),
    (
        "job",
        &[
            "scope_project_id = ?1",
            "episode_id IN (SELECT id FROM episode WHERE project_id = ?1)",
            "scope_episode_id IN (SELECT id FROM episode WHERE project_id = ?1)",
        ],
    ),
    ("script_version", &["project_id = ?1"]),
    ("episode", &["project_id = ?1"]),
    ("character", &["project_id = ?1"]),
    ("prop", &["project_id = ?1"]),
    ("location", &["project_id = ?1"]),
    ("voice_profile", &["project_id = ?1"]),
    ("media_asset", &["project_id = ?1"]),
    ("media_versions", &["project_id = ?1"]),
    ("asset_photos", &["project_id = ?1"]),
    ("project_assets", &["project_id = ?1"]),
    ("crew_messages", &["project_id = ?1"]),
    ("crew_run", &["project_id = ?1"]),
];

/// 表里有没有这一列（老库缺列时用它兜住，避免 DELETE 直接报 no such column）
fn has_col(conn: &Connection, table: &str, col: &str) -> bool {
    let sql = format!("PRAGMA table_info({table})");
    let mut stmt = match conn.prepare(&sql) {
        Ok(s) => s,
        Err(_) => return false,
    };
    let names: Vec<String> = stmt
        .query_map([], |r| r.get::<_, String>(1))
        .map(|it| it.filter_map(|x| x.ok()).collect())
        .unwrap_or_default();
    names.iter().any(|n| n == col)
}

/// 谓词里引用的列是否都在（片段形式固定：首词是列名，或含 "列名 IN (SELECT..."）
fn fragment_ready(conn: &Connection, table: &str, frag: &str) -> bool {
    let head = frag.split_whitespace().next().unwrap_or("");
    if head.is_empty() || !has_col(conn, table, head) {
        return false;
    }
    // 子查询里的列也要有：episode.project_id / shot.episode_id
    for (t, c) in [("shot", "episode_id"), ("episode", "project_id")] {
        if frag.contains(&format!("{t} WHERE {c}")) || frag.contains(&format!("FROM {t} WHERE {c}")) {
            if !has_col(conn, t, c) {
                return false;
            }
        }
    }
    if frag.contains("FROM shot ") && !has_col(conn, "shot", "episode_id") {
        return false;
    }
    true
}

fn rows(conn: &Connection, sql: &str) -> Result<Vec<Value>, String> {
    let mut stmt = conn.prepare(sql).map_err(|e| format!("查询失败: {e}"))?;
    let cols: Vec<String> = stmt.column_names().iter().map(|s| s.to_string()).collect();
    let mut out = Vec::new();
    let mut q = stmt.query([]).map_err(|e| format!("查询失败: {e}"))?;
    while let Some(r) = q.next().map_err(|e| format!("读取失败: {e}"))? {
        let mut obj = serde_json::Map::new();
        for (i, name) in cols.iter().enumerate() {
            let (k, v) = db::sql_to_json(r, i, name);
            obj.insert(k, v);
        }
        out.push(Value::Object(obj));
    }
    Ok(out)
}

/// 活着的项目（与 `db::list("project")` 同口径，给界面直接调）
pub fn list_alive(conn: &Connection) -> Result<Vec<Value>, String> {
    db::list(conn, "project", None, None)
}

/// 回收站里的项目：按「进回收站时间」倒序，最近删的在前面
pub fn trash_list(conn: &Connection) -> Result<Vec<Value>, String> {
    rows(
        conn,
        "SELECT * FROM project WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC, updated_at DESC",
    )
}

/// 移入回收站（软删除）。已在回收站里就原样返回，不刷新时间戳。
pub fn soft_delete(conn: &Connection, id: &str) -> Result<bool, String> {
    let alive: bool = conn
        .query_row(
            "SELECT count(*) FROM project WHERE id = ?1 AND deleted_at IS NULL",
            [id],
            |r| r.get::<_, i64>(0),
        )
        .map(|n| n > 0)
        .map_err(|e| format!("查询失败: {e}"))?;
    if !alive {
        // 不存在，或已经在回收站：都不算「这一次删成功」，交给界面提示
        return Ok(false);
    }
    let now = db::now_iso();
    conn.execute(
        "UPDATE project SET deleted_at = ?2, updated_at = ?2 WHERE id = ?1",
        rusqlite::params![id, now],
    )
    .map_err(|e| format!("移入回收站失败: {e}"))?;
    Ok(true)
}

/// 从回收站恢复。活着的项目调用会被拒绝（说明状态已经不对了）。
pub fn restore(conn: &Connection, id: &str) -> Result<bool, String> {
    let exists: bool = conn
        .query_row("SELECT count(*) FROM project WHERE id = ?1", [id], |r| {
            r.get::<_, i64>(0)
        })
        .map(|n| n > 0)
        .map_err(|e| format!("查询失败: {e}"))?;
    if !exists {
        return Err("项目不存在，可能已被永久删除".into());
    }
    let now = db::now_iso();
    let n = conn
        .execute(
            "UPDATE project SET deleted_at = NULL, updated_at = ?2 WHERE id = ?1",
            rusqlite::params![id, now],
        )
        .map_err(|e| format!("恢复失败: {e}"))?;
    Ok(n > 0)
}

/// 永久删除：只对「已在回收站里」的项目开放，连带清掉它的集/镜/角色/资产等子表。
pub fn purge(conn: &Connection, id: &str) -> Result<Value, String> {
    let row: Option<Option<String>> = match conn.query_row(
        "SELECT deleted_at FROM project WHERE id = ?1",
        [id],
        |r| r.get::<_, Option<String>>(0),
    ) {
        Ok(v) => Some(v),
        Err(rusqlite::Error::QueryReturnedNoRows) => None,
        Err(e) => return Err(format!("查询失败: {e}")),
    };
    match row {
        None => return Err("项目不存在，可能已被永久删除".into()),
        Some(None) => {
            return Err("这个项目还在用（不在回收站里）：先移入回收站，再永久删除".into())
        }
        Some(Some(_)) => {}
    }
    let mut deleted: Vec<(String, usize)> = Vec::new();
    db::exec(conn, "BEGIN IMMEDIATE").map_err(|e| format!("事务开始失败: {e}"))?;
    let run = |deleted: &mut Vec<(String, usize)>| -> Result<(), String> {
        for (table, frags) in CASCADE {
            if !has_col(conn, table, "id") {
                continue; // 这个库里没有这张表，跳过即可
            }
            let parts: Vec<&str> = frags
                .iter()
                .copied()
                .filter(|f| fragment_ready(conn, table, f))
                .collect();
            if parts.is_empty() {
                continue;
            }
            let sql = format!("DELETE FROM {table} WHERE {}", parts.join(" OR "));
            let n = conn.execute(&sql, [id]).map_err(|e| format!("清理 {table} 失败: {e}"))?;
            if n > 0 {
                deleted.push((table.to_string(), n));
            }
        }
        let n = conn
            .execute("DELETE FROM project WHERE id = ?1", [id])
            .map_err(|e| format!("删除项目失败: {e}"))?;
        if n == 0 {
            return Err("删除项目失败：行已不存在".into());
        }
        deleted.push(("project".to_string(), n));
        Ok(())
    };
    match run(&mut deleted) {
        Ok(()) => {
            db::exec(conn, "COMMIT").map_err(|e| format!("事务提交失败: {e}"))?;
        }
        Err(e) => {
            let _ = db::exec(conn, "ROLLBACK");
            return Err(e);
        }
    }
    Ok(serde_json::json!({ "ok": true, "id": id, "deleted": deleted }))
}

// ---------------------------------------------------------------------------
// Tauri 命令：前端只认这四个入口，不再自己拼 SQL / 自己判状态
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn project_trash_list(state: tauri::State<'_, db::Db>) -> Result<Vec<Value>, String> {
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    trash_list(&conn)
}

#[tauri::command]
pub fn project_soft_delete(state: tauri::State<'_, db::Db>, id: String) -> Result<bool, String> {
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    soft_delete(&conn, &id)
}

#[tauri::command]
pub fn project_restore(state: tauri::State<'_, db::Db>, id: String) -> Result<bool, String> {
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    restore(&conn, &id)
}

#[tauri::command]
pub fn project_purge(state: tauri::State<'_, db::Db>, id: String) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    purge(&conn, &id)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_conn() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        db::exec(&conn, db::SCHEMA).unwrap();
        conn
    }

    fn add_project(conn: &Connection, id: &str) {
        let now = db::now_iso();
        conn.execute(
            "INSERT INTO project (id, title, created_at, updated_at) VALUES (?1, ?2, ?3, ?3)",
            rusqlite::params![id, format!("剧 {id}"), now],
        )
        .unwrap();
    }

    #[test]
    fn soft_delete_hides_from_list_and_restores() {
        let conn = test_conn();
        add_project(&conn, "p1");
        add_project(&conn, "p2");

        assert!(soft_delete(&conn, "p1").unwrap());
        let alive = list_alive(&conn).unwrap();
        assert_eq!(alive.len(), 1, "删掉的项目不该出现在默认列表里");
        assert_eq!(alive[0]["id"], Value::String("p2".into()));

        let trash = trash_list(&conn).unwrap();
        assert_eq!(trash.len(), 1);
        assert_eq!(trash[0]["id"], Value::String("p1".into()));

        // 重复删：已经在回收站，返回 false，不刷时间
        assert!(!soft_delete(&conn, "p1").unwrap());

        assert!(restore(&conn, "p1").unwrap());
        assert_eq!(list_alive(&conn).unwrap().len(), 2);
        assert!(trash_list(&conn).unwrap().is_empty());
    }

    #[test]
    fn purge_refuses_alive_project() {
        let conn = test_conn();
        add_project(&conn, "p1");
        let err = purge(&conn, "p1").unwrap_err();
        assert!(err.contains("先移入回收站"), "活着的项目不能直接永久删除: {err}");
        assert_eq!(list_alive(&conn).unwrap().len(), 1);
    }

    #[test]
    fn purge_removes_project_and_children() {
        let conn = test_conn();
        add_project(&conn, "p1");
        let now = db::now_iso();
        conn.execute(
            "INSERT INTO episode (id, project_id, index_no, title, created_at, updated_at)
             VALUES ('e1', 'p1', 1, '第1集', ?1, ?1)",
            [&now],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO shot (id, episode_id, index_no, created_at, updated_at)
             VALUES ('s1', 'e1', 1, ?1, ?1)",
            [&now],
        )
        .unwrap();

        assert!(soft_delete(&conn, "p1").unwrap());
        let out = purge(&conn, "p1").unwrap();
        assert_eq!(out["ok"], Value::Bool(true));
        assert!(trash_list(&conn).unwrap().is_empty());
        let eps: i64 = conn
            .query_row("SELECT count(*) FROM episode WHERE project_id = 'p1'", [], |r| r.get(0))
            .unwrap();
        let shots: i64 = conn
            .query_row("SELECT count(*) FROM shot WHERE episode_id = 'e1'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(eps, 0, "永久删除必须连带清掉集");
        assert_eq!(shots, 0, "永久删除必须连带清掉镜头");
        assert!(purge(&conn, "p1").is_err(), "第二次删除应当报不存在");
    }

    #[test]
    fn generic_db_delete_never_hard_deletes_project() {
        let conn = test_conn();
        add_project(&conn, "p1");
        assert!(db::delete(&conn, "project", "p1").unwrap());
        let alive: i64 = conn
            .query_row("SELECT count(*) FROM project WHERE id = 'p1'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(alive, 1, "db_delete 只能把项目挪进回收站，不能真删");
    }
}