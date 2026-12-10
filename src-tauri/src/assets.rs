//! P6-1 资产照片（asset_photos）与就绪状态——纯数据层。
//!
//! 职责只有两条事实：
//! 1. 一个资产到底有哪些照片（统一表 asset_photos，角色 / 道具 / 场景共表）；
//! 2. 一个资产算不算「就绪」（外观提示词 + 已采用的定妆照）。
//!
//! 不含任何界面判断。旧字段 `ref_images` / `character.casting_ref` 仍然保留：
//! 表里查不到这个资产的照片时回退按旧字段统计，保证迁移前后界面读数不跳变。

use rusqlite::Connection;
use serde_json::{json, Map, Value};
use tauri::State;

use crate::db::{self, Db};

/// 允许的资产类型，与前端 TabKey、asset_photos.asset_type 一致
pub const ASSET_TYPES: [&str; 3] = ["character", "prop", "location"];

fn check_type(t: &str) -> Result<&'static str, String> {
    let t = t.trim();
    ASSET_TYPES
        .iter()
        .copied()
        .find(|x| *x == t)
        .ok_or_else(|| format!("不支持的资产类型：{t}"))
}

fn text(row: &Value, key: &str) -> String {
    row.get(key)
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string()
}

/// 旧字段里的照片数（ref_images 是换行 / 分号分隔的路径串）
fn legacy_ref_count(row: &Value) -> i64 {
    text(row, "ref_images")
        .split(['\n', ';'])
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .count() as i64
}

/// (未软删照片数, 是否存在 adopted 照片)
pub fn photo_stats(conn: &Connection, asset_type: &str, asset_id: &str) -> Result<(i64, bool), String> {
    let t = check_type(asset_type)?;
    let count: i64 = conn
        .query_row(
            "SELECT count(*) FROM asset_photos
              WHERE asset_type = ?1 AND asset_id = ?2 AND deleted_at IS NULL",
            rusqlite::params![t, asset_id],
            |r| r.get(0),
        )
        .map_err(|e| format!("统计照片数失败: {e}"))?;
    let adopted: i64 = conn
        .query_row(
            "SELECT count(*) FROM asset_photos
              WHERE asset_type = ?1 AND asset_id = ?2 AND adopted = 1 AND deleted_at IS NULL",
            rusqlite::params![t, asset_id],
            |r| r.get(0),
        )
        .map_err(|e| format!("统计定妆照失败: {e}"))?;
    Ok((count, adopted > 0))
}

/// 某资产的全部照片（adopted 在前，其余按创建时间升序）
pub fn photos(conn: &Connection, asset_type: &str, asset_id: &str) -> Result<Vec<Value>, String> {
    let t = check_type(asset_type)?;
    let mut stmt = conn
        .prepare(
            "SELECT * FROM asset_photos
              WHERE asset_type = ?1 AND asset_id = ?2 AND deleted_at IS NULL
              ORDER BY adopted DESC, COALESCE(created_at,'') ASC, id ASC",
        )
        .map_err(|e| format!("查询照片失败: {e}"))?;
    let cols: Vec<String> = stmt.column_names().iter().map(|s| s.to_string()).collect();
    let mut rows = stmt
        .query(rusqlite::params![t, asset_id])
        .map_err(|e| format!("查询照片失败: {e}"))?;
    let mut out = Vec::new();
    while let Some(row) = rows.next().map_err(|e| format!("读取照片失败: {e}"))? {
        let mut map = Map::new();
        for (i, name) in cols.iter().enumerate() {
            let (k, v) = db::sql_to_json(row, i, name);
            map.insert(k, v);
        }
        out.push(Value::Object(map));
    }
    Ok(out)
}

/// 就绪状态四个字段 + 缺失项说明（供资产页右栏直接展示「缺什么」）。
///
/// - `prompt_ready`：外观提示词非空（优先一致性锚点 `sheet_prompt`，未生成锚点时退 `appearance`）
/// - `casting_adopted`：有 adopted 照片（表里没有时回退 `casting_ref` 兼容读取）
/// - `photo_count`：未软删照片数（表里没有时回退 `ref_images` 兼容读取）
/// - `ready` = `prompt_ready && casting_adopted`
pub fn readiness(conn: &Connection, asset_type: &str, row: &Value) -> Result<Map<String, Value>, String> {
    let id = text(row, "id");
    let (mut photo_count, mut adopted) = photo_stats(conn, asset_type, &id)?;
    // 兼容读取只在「表里这个资产一张照片都没有」时生效（尚未迁移 / 老代码刚写进旧字段）：
    // 一旦表里有行，表就是唯一真源，旧字段的过期张数与过期 casting_ref 不再参与判断。
    if photo_count == 0 {
        photo_count = legacy_ref_count(row);
        adopted = !text(row, "casting_ref").is_empty();
    }
    let prompt_ready = !text(row, "sheet_prompt").is_empty() || !text(row, "appearance").is_empty();
    let ready = prompt_ready && adopted;

    // 当前定妆照路径：表里有 adopted 就用它；只有兼容回退时才是旧 casting_ref。
    // 道具 / 场景没有 casting_ref 列，所以它们的「定妆」从此只认照片表。
    let adopted_path: String = if adopted {
        conn.query_row(
            "SELECT path FROM asset_photos
              WHERE asset_type = ?1 AND asset_id = ?2 AND adopted = 1 AND deleted_at IS NULL
              LIMIT 1",
            rusqlite::params![asset_type, id],
            |r| r.get::<_, String>(0),
        )
        .unwrap_or_else(|_| text(row, "casting_ref"))
    } else {
        String::new()
    };

    let mut missing: Vec<&str> = Vec::new();
    if !prompt_ready {
        missing.push("prompt");
    }
    if !adopted {
        missing.push("casting");
    }

    let mut m = Map::new();
    m.insert("prompt_ready".into(), json!(prompt_ready));
    m.insert("casting_adopted".into(), json!(adopted));
    m.insert("photo_count".into(), json!(photo_count));
    m.insert("ready".into(), json!(ready));
    m.insert("adopted_path".into(), json!(adopted_path));
    m.insert("missing".into(), json!(missing));
    Ok(m)
}

/// 资产列表 + 就绪状态：返回行结构与 `db_list` 完全一致，只多做四件事——
/// 把 `prompt_ready / casting_adopted / photo_count / ready` 挂在每行上。
pub fn list_with_status(
    conn: &Connection,
    table: &str,
    project_id: Option<&str>,
) -> Result<Vec<Value>, String> {
    let t = check_type(table)?;
    let rows = db::list(conn, t, Some("project_id"), project_id)?;
    let mut out = Vec::with_capacity(rows.len());
    for row in rows {
        let status = readiness(conn, t, &row)?;
        let mut obj = match row {
            Value::Object(m) => m,
            other => return Err(format!("资产行不是对象: {other}")),
        };
        for (k, v) in status {
            obj.insert(k, v);
        }
        out.push(Value::Object(obj));
    }
    Ok(out)
}

/* ------------------------------------------------------------------ *
 * 照片写入（P6-3 回流 / 定妆采用共用）
 * ------------------------------------------------------------------ */

/// 待写入的一张照片
pub struct NewPhoto<'a> {
    pub asset_type: &'a str,
    pub asset_id: &'a str,
    pub project_id: &'a str,
    pub path: &'a str,
    pub view_key: &'a str,
    /// 空串则按视角自动取名（正面 / 45° 侧面 …）
    pub name: &'a str,
    /// gen / upload / from_shot
    pub source: &'a str,
    pub source_shot_id: Option<&'a str>,
    /// 该资产还没有 adopted 时，是否把这张自动设为定妆照
    pub adopt_if_none: bool,
}

/// 写入结果：行、是否新建、写入后是否为 adopted
pub struct PhotoWrite {
    pub row: Value,
    pub created: bool,
    pub adopted_now: bool,
}

fn row_text(row: &Value, key: &str) -> String {
    row.get(key).and_then(|v| v.as_str()).unwrap_or("").trim().to_string()
}

fn has_adopted(conn: &Connection, asset_type: &str, asset_id: &str) -> Result<bool, String> {
    let n: i64 = conn
        .query_row(
            "SELECT count(*) FROM asset_photos
              WHERE asset_type = ?1 AND asset_id = ?2 AND adopted = 1 AND deleted_at IS NULL",
            rusqlite::params![asset_type, asset_id],
            |r| r.get(0),
        )
        .map_err(|e| format!("统计定妆照失败: {e}"))?;
    Ok(n > 0)
}

fn find_photo_by_path(
    conn: &Connection,
    asset_type: &str,
    asset_id: &str,
    path: &str,
) -> Result<Option<Value>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id FROM asset_photos
              WHERE asset_type = ?1 AND asset_id = ?2 AND path = ?3 AND deleted_at IS NULL
              LIMIT 1",
        )
        .map_err(|e| format!("查询照片失败: {e}"))?;
    let id: Option<String> = stmt
        .query_row(rusqlite::params![asset_type, asset_id, path], |r| r.get(0))
        .ok();
    match id {
        Some(id) => {
            let row = db::get_by_id(conn, "asset_photos", &id)?;
            Ok(if row.is_null() { None } else { Some(row) })
        }
        None => Ok(None),
    }
}

/// 把某张照片设为该资产唯一的 adopted，并回写 `character.casting_ref`（兼容旧读取路径）。
fn set_adopted(conn: &Connection, asset_type: &str, asset_id: &str, photo_id: &str) -> Result<String, String> {
    let t = check_type(asset_type)?;
    let photo = db::get_by_id(conn, "asset_photos", photo_id)?;
    if photo.is_null() {
        return Err("照片不存在，可能已删除".into());
    }
    if row_text(&photo, "asset_type") != t || row_text(&photo, "asset_id") != asset_id.trim() {
        return Err("照片不属于该资产".into());
    }
    let path = row_text(&photo, "path");
    if path.is_empty() {
        return Err("照片路径为空".into());
    }
    let ts = db::now_iso();
    // 同资产其它 adopted 先清掉：库里还有部分唯一索引兜底，这里必须先清再置
    conn.execute(
        "UPDATE asset_photos SET adopted = 0, updated_at = ?1
          WHERE asset_type = ?2 AND asset_id = ?3 AND adopted = 1 AND deleted_at IS NULL AND id <> ?4",
        rusqlite::params![ts, t, asset_id.trim(), photo_id],
    )
    .map_err(|e| format!("取消旧定妆照失败: {e}"))?;
    conn.execute(
        "UPDATE asset_photos SET adopted = 1, updated_at = ?1 WHERE id = ?2",
        rusqlite::params![ts, photo_id],
    )
    .map_err(|e| format!("设置定妆照失败: {e}"))?;
    // 兼容：角色仍要写 casting_ref，老代码（refimage 旧分支 / 外部脚本）才读得到
    if t == "character" {
        db::upsert(conn, "character", &json!({ "id": asset_id.trim(), "casting_ref": path }))?;
    }
    Ok(path)
}

/// 写入一张照片（幂等：同资产同路径已存在则直接复用那一行）。
pub fn add_photo(conn: &Connection, p: &NewPhoto) -> Result<PhotoWrite, String> {
    let t = check_type(p.asset_type)?;
    let path = p.path.trim();
    if path.is_empty() {
        return Err("照片路径为空".into());
    }
    let asset_id = p.asset_id.trim();
    if asset_id.is_empty() {
        return Err("照片缺少资产 id".into());
    }

    if let Some(row) = find_photo_by_path(conn, t, asset_id, path)? {
        let pid = row_text(&row, "id");
        let mut adopted_now = row.get("adopted").and_then(|v| v.as_i64()).unwrap_or(0) == 1;
        if p.adopt_if_none && !adopted_now && !has_adopted(conn, t, asset_id)? {
            set_adopted(conn, t, asset_id, &pid)?;
            adopted_now = true;
            let fresh = db::get_by_id(conn, "asset_photos", &pid)?;
            return Ok(PhotoWrite { row: fresh, created: false, adopted_now });
        }
        return Ok(PhotoWrite { row, created: false, adopted_now });
    }

    let adopt = p.adopt_if_none && !has_adopted(conn, t, asset_id)?;
    let (w, h) = db::photo_dims(path);
    let name = if !p.name.trim().is_empty() {
        p.name.trim().to_string()
    } else {
        let label = db::view_label(p.view_key);
        if label.is_empty() {
            "参考图".to_string()
        } else {
            label.to_string()
        }
    };
    let id = db::gen_id("ap");
    let ts = db::now_iso();
    conn.execute(
        "INSERT INTO asset_photos
           (id, project_id, asset_type, asset_id, name, path, view_key, adopted,
            source, source_shot_id, width, height, deleted_at, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, NULL, ?13, ?13)",
        rusqlite::params![
            id,
            p.project_id.trim(),
            t,
            asset_id,
            name,
            path,
            p.view_key.trim(),
            i64::from(adopt),
            p.source.trim(),
            p.source_shot_id.map(|s| s.trim().to_string()),
            w,
            h,
            ts,
        ],
    )
    .map_err(|e| format!("写入照片失败: {e}"))?;
    let row = db::get_by_id(conn, "asset_photos", &id)?;
    Ok(PhotoWrite { row, created: true, adopted_now: adopt })
}

/// 按路径设为定妆照：路径不在表里就先入表（生成图 / 手工参考图都能走这条路）。
pub fn adopt_photo_by_path(
    conn: &Connection,
    asset_type: &str,
    asset_id: &str,
    path: &str,
    project_id: &str,
) -> Result<Value, String> {
    let t = check_type(asset_type)?;
    let view_key = db::view_key_of(path);
    let p = NewPhoto {
        asset_type: t,
        asset_id,
        project_id,
        path,
        view_key: &view_key,
        name: "",
        source: db::photo_source(t, path),
        source_shot_id: None,
        adopt_if_none: false,
    };
    let w = add_photo(conn, &p)?;
    let pid = row_text(&w.row, "id");
    let adopted_path = set_adopted(conn, t, asset_id, &pid)?;
    let row = db::get_by_id(conn, "asset_photos", &pid)?;
    Ok(json!({ "ok": true, "photo": row, "adopted_path": adopted_path, "created": w.created }))
}

/// 按 photo_id 设为定妆照。
pub fn adopt_photo_by_id(conn: &Connection, asset_type: &str, asset_id: &str, photo_id: &str) -> Result<Value, String> {
    let adopted_path = set_adopted(conn, check_type(asset_type)?, asset_id, photo_id)?;
    let row = db::get_by_id(conn, "asset_photos", photo_id)?;
    Ok(json!({ "ok": true, "photo": row, "adopted_path": adopted_path, "created": false }))
}

/// P6-3「采用即回流」：分镜采用的图追加进该镜关联角色的照片表。
/// **必须在调用方已经开启的事务里执行**（与 shot_assets.adopted / shot.image_path 同生共死）。
///
/// D1 修复：`draft = true` 表示这次采用的画面是「草案（参考待绑定）」。
/// 草案图只进照片墙留档，**不得**自动立为定妆照——它没走定妆流程，一旦顶上去，
/// 后续所有镜头都会拿这张没锁长相的图当参考，错误会被复制到全片。
pub fn backflow_from_shot(conn: &Connection, shot_id: &str, path: &str, draft: bool) -> Result<Value, String> {
    let shot = db::get_by_id(conn, "shot", shot_id.trim())?;
    if shot.is_null() || path.trim().is_empty() {
        return Ok(json!([]));
    }
    let ids = character_ids(&shot);
    if ids.is_empty() {
        return Ok(json!([]));
    }
    let index_no = shot.get("index_no").and_then(|v| v.as_i64()).unwrap_or(0);
    let name = if index_no > 0 {
        format!("分镜采用·镜{index_no}")
    } else {
        "分镜采用".to_string()
    };

    let mut out: Vec<Value> = Vec::new();
    for id in ids {
        let ch = db::get_by_id(conn, "character", &id)?;
        if ch.is_null() {
            out.push(json!({ "asset_id": id, "skipped": "角色已不存在" }));
            continue;
        }
        let project_id = row_text(&ch, "project_id");
        let p = NewPhoto {
            asset_type: "character",
            asset_id: &id,
            project_id: &project_id,
            path,
            view_key: "",
            name: &name,
            source: "from_shot",
            source_shot_id: Some(shot_id.trim()),
            // 正式图：该角色还没有定妆照时直接顶上；草案图：只留档，不定妆（D1）
            adopt_if_none: !draft,
        };
        let w = add_photo(conn, &p)?;
        out.push(json!({
            "asset_id": id,
            "asset_name": row_text(&ch, "name"),
            "photo_id": w.row.get("id").cloned().unwrap_or(Value::Null),
            "photo_name": w.row.get("name").cloned().unwrap_or(Value::Null),
            "created": w.created,
            "adopted": w.adopted_now,
        }));
    }
    Ok(Value::Array(out))
}

/// 解析 shot.character_ids（JSON 数组字符串）
pub fn character_ids(shot: &Value) -> Vec<String> {
    serde_json::from_str::<Value>(shot.get("character_ids").and_then(|v| v.as_str()).unwrap_or(""))
        .ok()
        .and_then(|v| v.as_array().cloned())
        .map(|a| {
            a.iter()
                .filter_map(|x| x.as_str().map(|s| s.trim().to_string()))
                .filter(|s| !s.is_empty())
                .collect()
        })
        .unwrap_or_default()
}

/// 出图参考图的取图口径（P6-3）：**以 asset_photos 为准**
/// - 有 adopted → 只用 adopted（跨镜一致性就锁在这一张上）
/// - 没有 adopted → 回退前 `max` 张（第一张即「回退的那一张」），并返回原因
/// - 表里这个资产一张都没有（迁移前老库 / 资产出图还没入表）→ 回退旧字段，同样返回原因
pub fn reference_photos(
    conn: &Connection,
    asset_type: &str,
    asset_id: &str,
    legacy_row: &Value,
    max: usize,
) -> (Vec<String>, Option<String>) {
    let mut rows = photos(conn, asset_type, asset_id).unwrap_or_default();
    rows.retain(|r| !row_text(r, "path").is_empty());

    if rows.is_empty() {
        let casting = row_text(legacy_row, "casting_ref");
        if !casting.is_empty() {
            return (vec![casting], Some("照片表里还没有照片，回退旧字段 casting_ref".to_string()));
        }
        let refs: Vec<String> = text(legacy_row, "ref_images")
            .split(['\n', ';'])
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .take(max.max(1))
            .collect();
        let reason = if refs.is_empty() {
            Some("照片表与旧字段里都没有照片".to_string())
        } else {
            Some("照片表里还没有照片，回退旧字段 ref_images".to_string())
        };
        return (refs, reason);
    }

    if let Some(adopted) = rows.iter().find(|r| r.get("adopted").and_then(|v| v.as_i64()).unwrap_or(0) == 1) {
        return (vec![row_text(adopted, "path")], None);
    }

    let first = rows[0].get("name").map(|v| v.as_str().unwrap_or("").to_string()).unwrap_or_default();
    let list: Vec<String> = rows.iter().take(max.max(1)).map(|r| row_text(r, "path")).collect();
    (
        list,
        Some(format!(
            "还没有 adopted 定妆照，回退第一张照片{}",
            if first.is_empty() { String::new() } else { format!("（{first}）") }
        )),
    )
}

/* ------------------------------------------------------------------ *
 * 分镜门禁：本集关联角色的就绪状态
 * ------------------------------------------------------------------ */

/// 一集的资产门禁快照：
/// - `characters`：本集分镜实际用到的角色及各自就绪状态
/// - `not_ready`：未就绪角色名（界面直接列名）
/// - `unbound_shots`：没有绑定任何角色的镜头号（历史数据常是这样，说明「门禁无从判定」）
/// - `blocked`：存在未就绪角色就为 true（批量出图前要确认）
pub fn episode_readiness(conn: &Connection, episode_id: &str) -> Result<Value, String> {
    let eid = episode_id.trim();
    let ep = db::get_by_id(conn, "episode", eid)?;
    if ep.is_null() {
        return Err("剧集不存在".into());
    }
    let project_id = row_text(&ep, "project_id");
    let shots: Vec<Value> = db::list(conn, "shot", Some("episode_id"), Some(eid))?
        .into_iter()
        .filter(|s| row_text(s, "deleted_at").is_empty())
        .collect();

    let mut used: Vec<String> = Vec::new();
    let mut unbound: Vec<Value> = Vec::new();
    for s in &shots {
        let idx = s.get("index_no").and_then(|v| v.as_i64()).unwrap_or(0);
        let ids = character_ids(s);
        if ids.is_empty() {
            unbound.push(json!(idx));
            continue;
        }
        for id in ids {
            if !used.iter().any(|x| x == &id) {
                used.push(id);
            }
        }
    }

    let mut characters: Vec<Value> = Vec::new();
    let mut not_ready: Vec<String> = Vec::new();
    for id in &used {
        let ch = db::get_by_id(conn, "character", id)?;
        if ch.is_null() {
            not_ready.push(format!("{id}（角色已删除）"));
            characters.push(json!({ "id": id, "name": "", "ready": false, "missing": ["deleted"] }));
            continue;
        }
        let st = readiness(conn, "character", &ch)?;
        let name = row_text(&ch, "name");
        if st.get("ready") != Some(&json!(true)) {
            not_ready.push(name.clone());
        }
        characters.push(json!({
            "id": id,
            "name": name,
            "ready": st.get("ready").cloned().unwrap_or(json!(false)),
            "prompt_ready": st.get("prompt_ready").cloned().unwrap_or(json!(false)),
            "casting_adopted": st.get("casting_adopted").cloned().unwrap_or(json!(false)),
            "photo_count": st.get("photo_count").cloned().unwrap_or(json!(0)),
            "missing": st.get("missing").cloned().unwrap_or(json!([])),
        }));
    }

    Ok(json!({
        "ok": true,
        "episode_id": eid,
        "project_id": project_id,
        "shot_count": shots.len(),
        "characters": characters,
        "not_ready": not_ready,
        "unbound_shots": unbound,
        "blocked": !not_ready.is_empty(),
    }))
}

/// 分镜页门禁查询：本集关联角色是否都定稿了。
#[tauri::command(rename_all = "snake_case")]
pub fn episode_asset_readiness(state: State<'_, Db>, episode_id: String) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    episode_readiness(&conn, &episode_id)
}

/* ------------------------------------------------------------------ *
 * Tauri 命令
 * ------------------------------------------------------------------ */

/// 资产列表（含就绪状态字段）。table: character | prop | location
#[tauri::command(rename_all = "snake_case")]
pub fn asset_list(
    state: State<'_, Db>,
    table: String,
    project_id: Option<String>,
) -> Result<Vec<Value>, String> {
    let pid = project_id.filter(|s| !s.trim().is_empty());
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    list_with_status(&conn, &table, pid.as_deref())
}

/// 某资产的全部照片（adopted 在前）
#[tauri::command(rename_all = "snake_case")]
pub fn asset_photos(
    state: State<'_, Db>,
    asset_type: String,
    asset_id: String,
) -> Result<Vec<Value>, String> {
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    photos(&conn, &asset_type, &asset_id)
}

/// 把某张照片设为该资产的定妆照（同资产只留一张；角色同时回写 casting_ref 兼容旧读取）。
/// 二选一：传 photo_id，或传 path（路径不在表里会先入表，生成图 / 手工图都能走）。
#[tauri::command(rename_all = "snake_case")]
pub fn asset_photo_adopt(
    state: State<'_, Db>,
    asset_type: String,
    asset_id: String,
    photo_id: Option<String>,
    path: Option<String>,
    project_id: Option<String>,
) -> Result<Value, String> {
    let pid = photo_id.unwrap_or_default();
    let pth = path.unwrap_or_default();
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    if !pid.trim().is_empty() {
        return adopt_photo_by_id(&conn, &asset_type, &asset_id, pid.trim());
    }
    if pth.trim().is_empty() {
        return Err("需要 photo_id 或 path 其中之一".into());
    }
    let proj = project_id.unwrap_or_default();
    let proj = if proj.trim().is_empty() {
        // 没传就按资产自己所属项目补，保证新入表的照片挂在正确的项目下
        db::get_by_id(&conn, check_type(&asset_type)?, asset_id.trim())?
            .get("project_id")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string()
    } else {
        proj
    };
    adopt_photo_by_path(&conn, &asset_type, &asset_id, pth.trim(), &proj)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mem() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(db::SCHEMA).unwrap();
        conn
    }

    fn add_photo(conn: &Connection, ty: &str, aid: &str, path: &str, adopted: bool, view: &str) {
        conn.execute(
            "INSERT INTO asset_photos (id, project_id, asset_type, asset_id, name, path, view_key,
                adopted, source, created_at, updated_at)
             VALUES (?1, 'p1', ?2, ?3, ?4, ?5, ?6, ?7, 'gen', '2026-12-08T00:00:00.000', '2026-12-08T00:00:00.000')",
            rusqlite::params![format!("ap_{path}"), ty, aid, view, path, view, i64::from(adopted)],
        )
        .unwrap();
    }

    /// 没有照片 / 没有提示词 → 什么都不就绪，且缺项说清楚
    #[test]
    fn readiness_reports_missing_pieces() {
        let conn = mem();
        let row = json!({ "id": "c1", "sheet_prompt": "", "appearance": "", "ref_images": "", "casting_ref": null });
        let s = readiness(&conn, "character", &row).unwrap();
        assert_eq!(s["prompt_ready"], json!(false));
        assert_eq!(s["casting_adopted"], json!(false));
        assert_eq!(s["photo_count"], json!(0));
        assert_eq!(s["ready"], json!(false));
        assert_eq!(s["missing"], json!(["prompt", "casting"]));
    }

    /// 有提示词 + 有 adopted 照片 = 就绪
    #[test]
    fn readiness_true_with_prompt_and_adopted_photo() {
        let conn = mem();
        add_photo(&conn, "character", "c1", "D:/x/front.jpg", true, "front");
        add_photo(&conn, "character", "c1", "D:/x/side.jpg", false, "side");
        let row = json!({ "id": "c1", "sheet_prompt": "林渡，二十七八岁", "ref_images": "" });
        let s = readiness(&conn, "character", &row).unwrap();
        assert_eq!(s["prompt_ready"], json!(true));
        assert_eq!(s["casting_adopted"], json!(true));
        assert_eq!(s["photo_count"], json!(2));
        assert_eq!(s["ready"], json!(true));
        assert_eq!(s["missing"], json!([]));
    }

    /// 表里没照片时回退旧字段：ref_images 算张数、casting_ref 算已定妆
    #[test]
    fn readiness_falls_back_to_legacy_fields() {
        let conn = mem();
        let row = json!({
            "id": "c2",
            "appearance": "深灰冲锋衣",
            "ref_images": "D:/a.jpg\nD:/b.jpg",
            "casting_ref": "D:/a.jpg"
        });
        let s = readiness(&conn, "character", &row).unwrap();
        assert_eq!(s["photo_count"], json!(2));
        assert_eq!(s["casting_adopted"], json!(true));
        assert_eq!(s["ready"], json!(true));
    }

    /// 表里有照片就以表为准（不再把旧字段的过期张数叠加进来）
    #[test]
    fn readiness_prefers_table_over_legacy() {
        let conn = mem();
        add_photo(&conn, "prop", "p1", "D:/x/prop_front.jpg", false, "front");
        let row = json!({
            "id": "p1",
            "appearance": "保温箱",
            "ref_images": "D:/old1.jpg\nD:/old2.jpg\nD:/old3.jpg",
            "casting_ref": "D:/old1.jpg"
        });
        let s = readiness(&conn, "prop", &row).unwrap();
        assert_eq!(s["photo_count"], json!(1));
        // 表里有照片但都不是 adopted → 不再拿 casting_ref 顶替（表是唯一真源）
        assert_eq!(s["casting_adopted"], json!(false));
        assert_eq!(s["ready"], json!(false));
    }

    /// 同一资产不能有两张 adopted（库级唯一索引兜底，软删的行不占位）
    #[test]
    fn only_one_adopted_photo_per_asset() {
        let conn = mem();
        add_photo(&conn, "character", "c3", "D:/x/a.jpg", true, "front");
        let dup = conn.execute(
            "INSERT INTO asset_photos (id, project_id, asset_type, asset_id, name, path, view_key, adopted, source)
             VALUES ('ap_dup','p1','character','c3','正面','D:/x/b.jpg','front',1,'gen')",
            [],
        );
        assert!(dup.is_err(), "同一资产第二张 adopted 必须被拒绝");
        // 软删后可以再采用
        conn.execute("UPDATE asset_photos SET deleted_at = '2026-12-08T00:00:00.000' WHERE id = 'ap_D:/x/a.jpg'", [])
            .unwrap();
        let dup_after_soft_delete = conn.execute(
            "INSERT INTO asset_photos (id, project_id, asset_type, asset_id, name, path, view_key, adopted, source)
             VALUES ('ap_dup','p1','character','c3','正面','D:/x/b.jpg','front',1,'gen')",
            [],
        );
        assert!(dup_after_soft_delete.is_ok(), "软删旧的 adopted 后应能采用新图");
    }

    /// 列表接口：行结构不变，只多出四个状态字段
    #[test]
    fn list_with_status_adds_fields() {
        let conn = mem();
        db::upsert(&conn, "project", &json!({ "id": "p1", "title": "测试" })).unwrap();
        db::upsert(&conn, "character", &json!({ "id": "c4", "project_id": "p1", "name": "林渡", "sheet_prompt": "锚点" }))
            .unwrap();
        add_photo(&conn, "character", "c4", "D:/x/front.jpg", true, "front");
        let rows = list_with_status(&conn, "character", Some("p1")).unwrap();
        assert_eq!(rows.len(), 1);
        let r = &rows[0];
        assert_eq!(r["name"], json!("林渡"));
        assert_eq!(r["photo_count"], json!(1));
        assert_eq!(r["ready"], json!(true));
        assert!(r.get("ref_images").is_some(), "旧字段仍要返回，保持兼容");
    }

    /// 真实库冒烟（只读）：P6-1 迁移后，资产接口返回的就绪字段必须与库里照片对得上
    #[test]
    #[ignore = "读真实库做冒烟（P6-1 迁移后验证）"]
    fn smoke_asset_list_real_db() {
        let p = std::path::PathBuf::from("target/debug/data/project.db");
        let conn = db::open(&p).expect("打开真实库失败");
        for table in ASSET_TYPES {
            let rows = list_with_status(&conn, table, None).unwrap();
            let ready = rows.iter().filter(|r| r["ready"] == json!(true)).count();
            eprintln!("[smoke-assets] {table}: {} 个，其中就绪 {ready} 个", rows.len());
            for r in rows.iter().take(3) {
                eprintln!(
                    "    {} → photo_count={} prompt_ready={} casting_adopted={} ready={} missing={}",
                    r.get("name").and_then(|v| v.as_str()).unwrap_or(""),
                    r["photo_count"],
                    r["prompt_ready"],
                    r["casting_adopted"],
                    r["ready"],
                    r["missing"]
                );
            }
        }
        let photos = photos(&conn, "character", "char_demo_1").unwrap();
        eprintln!("[smoke-assets] 林渡照片 {} 张，首张={:?}", photos.len(), photos.first().map(|p| p["name"].clone()));
        assert!(!photos.is_empty(), "迁移后林渡应有照片");
        assert_eq!(photos[0]["adopted"], json!(0), "旧库 casting_ref 为空 → 迁移后不应有 adopted");
    }

    /* ---------------- P6-3 采用即回流 ---------------- */

    fn setup_asset(conn: &Connection) -> (String, String) {
        db::upsert(conn, "project", &json!({ "id": "p1", "title": "测试" })).unwrap();
        let ch = db::upsert(
            conn,
            "character",
            &json!({ "id": "c1", "project_id": "p1", "name": "林渡", "sheet_prompt": "锚点" }),
        )
        .unwrap();
        let ep = db::upsert(
            conn,
            "episode",
            &json!({ "id": "e1", "project_id": "p1", "index_no": 1, "title": "第一集" }),
        )
        .unwrap();
        let shot = db::upsert(
            conn,
            "shot",
            &json!({
                "id": "s1",
                "episode_id": "e1",
                "index_no": 3,
                "character_ids": "[\"c1\"]",
                "description": "巷口"
            }),
        )
        .unwrap();
        assert_eq!(ep["id"], json!("e1"));
        (ch["id"].as_str().unwrap().to_string(), shot["id"].as_str().unwrap().to_string())
    }

    /// 回流：写入 source=from_shot + source_shot_id，角色无 adopted 时第一张自动定妆
    #[test]
    fn backflow_appends_from_shot_photo_and_auto_adopts() {
        let conn = mem();
        let (_ch, shot) = setup_asset(&conn);
        let out = backflow_from_shot(&conn, &shot, "D:/data/images/s1_a.jpg", false).unwrap();
        let arr = out.as_array().unwrap();
        assert_eq!(arr.len(), 1, "一个角色应回流一条");
        assert_eq!(arr[0]["created"], json!(true));
        assert_eq!(arr[0]["adopted"], json!(true), "角色没有 adopted → 第一张自动定妆");

        let rows = photos(&conn, "character", "c1").unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0]["source"], json!("from_shot"));
        assert_eq!(rows[0]["source_shot_id"], json!(shot));
        assert_eq!(rows[0]["adopted"], json!(1));
        assert_eq!(rows[0]["name"], json!("分镜采用·镜3"));

        // 第二张回流：数量 +1，但定妆照仍是被第一张占着（不抢）
        let out2 = backflow_from_shot(&conn, &shot, "D:/data/images/s1_b.jpg", false).unwrap();
        assert_eq!(out2[0]["adopted"], json!(false));
        let rows2 = photos(&conn, "character", "c1").unwrap();
        assert_eq!(rows2.len(), 2);
        let adopted: Vec<&Value> = rows2.iter().filter(|r| r["adopted"] == json!(1)).collect();
        assert_eq!(adopted.len(), 1, "同资产只能一张 adopted");
        assert_eq!(adopted[0]["path"], json!("D:/data/images/s1_a.jpg"));

        // 同一张图重复回流 → 幂等，不新增行
        let out3 = backflow_from_shot(&conn, &shot, "D:/data/images/s1_a.jpg", false).unwrap();
        assert_eq!(out3[0]["created"], json!(false));
        assert_eq!(photos(&conn, "character", "c1").unwrap().len(), 2);
    }

    /// 镜头没绑角色（真实历史数据全是 NULL）时回流不产生任何照片
    #[test]
    fn backflow_noop_without_character_ids() {
        let conn = mem();
        let (_ch, shot) = setup_asset(&conn);
        db::upsert(&conn, "shot", &json!({ "id": shot, "character_ids": Value::Null })).unwrap();
        let out = backflow_from_shot(&conn, &shot, "D:/data/images/s1_a.jpg", false).unwrap();
        assert_eq!(out, json!([]));
        assert!(photos(&conn, "character", "c1").unwrap().is_empty());
    }

    /// D1 回归：草案图（draft=true）回流只留档，**不得**被自动立为定妆照；
    /// 同角色随后回流一张正式图时，定妆照才交给正式图。
    #[test]
    fn backflow_draft_never_auto_adopts() {
        let conn = mem();
        let (_ch, shot) = setup_asset(&conn);

        let out = backflow_from_shot(&conn, &shot, "D:/data/images/draft.jpg", true).unwrap();
        assert_eq!(out[0]["created"], json!(true));
        assert_eq!(out[0]["adopted"], json!(false), "草案图不许自动定妆");
        let rows = photos(&conn, "character", "c1").unwrap();
        assert_eq!(rows.len(), 1, "草案图仍要进照片墙留档");
        assert_eq!(rows[0]["adopted"], json!(0));
        let ch = db::get_by_id(&conn, "character", "c1").unwrap();
        assert!(ch["casting_ref"].is_null() || ch["casting_ref"] == json!(""), "casting_ref 不许被草案图占掉");

        // 再来一张正式图：这是该角色第一张「正式」图，自动定妆
        let out2 = backflow_from_shot(&conn, &shot, "D:/data/images/real.jpg", false).unwrap();
        assert_eq!(out2[0]["adopted"], json!(true), "正式图应补上定妆");
        let rows2 = photos(&conn, "character", "c1").unwrap();
        let adopted: Vec<&Value> = rows2.iter().filter(|r| r["adopted"] == json!(1)).collect();
        assert_eq!(adopted.len(), 1);
        assert_eq!(adopted[0]["path"], json!("D:/data/images/real.jpg"), "定妆照必须是正式图");
    }

    /// 设为定妆照：同资产只留一张，并回写 casting_ref 兼容旧读取
    #[test]
    fn adopt_photo_is_exclusive_and_syncs_casting_ref() {
        let conn = mem();
        setup_asset(&conn);
        backflow_from_shot(&conn, "s1", "D:/data/images/a.jpg", false).unwrap();
        backflow_from_shot(&conn, "s1", "D:/data/images/b.jpg", false).unwrap();
        let rows = photos(&conn, "character", "c1").unwrap();
        let b = rows.iter().find(|r| r["path"] == json!("D:/data/images/b.jpg")).unwrap();
        let bid = b["id"].as_str().unwrap().to_string();

        adopt_photo_by_id(&conn, "character", "c1", &bid).unwrap();
        let after = photos(&conn, "character", "c1").unwrap();
        let adopted: Vec<&Value> = after.iter().filter(|r| r["adopted"] == json!(1)).collect();
        assert_eq!(adopted.len(), 1);
        assert_eq!(adopted[0]["path"], json!("D:/data/images/b.jpg"));
        let ch = db::get_by_id(&conn, "character", "c1").unwrap();
        assert_eq!(ch["casting_ref"], json!("D:/data/images/b.jpg"), "casting_ref 要跟着同步");

        // 就绪状态随之变化：adopted_path 指向新图
        let s = list_with_status(&conn, "character", Some("p1")).unwrap();
        assert_eq!(s[0]["adopted_path"], json!("D:/data/images/b.jpg"));
        assert_eq!(s[0]["ready"], json!(true));
    }

    /// 按路径设定妆：路径不在表里时先入表（生成图 / 手工图都能走）
    #[test]
    fn adopt_by_path_inserts_when_missing() {
        let conn = mem();
        setup_asset(&conn);
        let r = adopt_photo_by_path(&conn, "character", "c1", r"D:\data\assets\refs\character_林渡_front_1.jpg", "p1").unwrap();
        assert_eq!(r["created"], json!(true));
        assert_eq!(r["photo"]["view_key"], json!("front"), "文件名里的视角要认出来");
        assert_eq!(r["photo"]["source"], json!("gen"));
        assert_eq!(r["photo"]["adopted"], json!(1));
    }

    /// 参考图取图口径：adopted 优先
    #[test]
    fn reference_prefers_adopted_then_first_then_legacy() {
        let conn = mem();
        setup_asset(&conn);
        let ch = db::get_by_id(&conn, "character", "c1").unwrap();

        // 1) 表为空 → 回退旧字段并给原因
        db::upsert(&conn, "character", &json!({ "id": "c1", "ref_images": "D:/r/1.jpg\nD:/r/2.jpg" })).unwrap();
        let ch2 = db::get_by_id(&conn, "character", "c1").unwrap();
        let (imgs, why) = reference_photos(&conn, "character", "c1", &ch2, 3);
        assert_eq!(imgs, vec!["D:/r/1.jpg".to_string(), "D:/r/2.jpg".to_string()]);
        assert!(why.unwrap().contains("回退旧字段 ref_images"));

        // 2) 有照片但无 adopted → 回退第一张（取前 3 张拼图），原因写明未定妆
        backflow_from_shot(&conn, "s1", "D:/data/images/a.jpg", false).unwrap();
        backflow_from_shot(&conn, "s1", "D:/data/images/b.jpg", false).unwrap();
        // 先把 adopted 清掉，模拟「还没定妆」
        conn.execute("UPDATE asset_photos SET adopted = 0", []).unwrap();
        let (imgs, why) = reference_photos(&conn, "character", "c1", &ch, 3);
        assert_eq!(imgs.len(), 2);
        assert_eq!(imgs[0], "D:/data/images/a.jpg");
        assert!(why.unwrap().contains("还没有 adopted 定妆照"));

        // 3) 有 adopted → 只用 adopted，且不再报回退
        let rows = photos(&conn, "character", "c1").unwrap();
        let bid = rows.iter().find(|r| r["path"] == json!("D:/data/images/b.jpg")).unwrap()["id"]
            .as_str()
            .unwrap()
            .to_string();
        adopt_photo_by_id(&conn, "character", "c1", &bid).unwrap();
        let (imgs, why) = reference_photos(&conn, "character", "c1", &ch, 3);
        assert_eq!(imgs, vec!["D:/data/images/b.jpg".to_string()]);
        assert!(why.is_none(), "有定妆照时不应有回退原因");
    }

    /// 分镜门禁：本集关联角色列名 + 未绑角色的镜头单独列出
    #[test]
    fn episode_readiness_lists_unready_characters() {
        let conn = mem();
        let _ = db::upsert(&conn, "project", &json!({ "id": "p1", "title": "测试项目" }));
        let _ = db::upsert(&conn, "episode", &json!({ "id": "e1", "project_id": "p1", "index_no": 1, "title": "第1集" }));
        // c1 就绪（提示词 + 定妆照都齐）
        let _ = db::upsert(&conn, "character", &json!({
            "id": "c1", "project_id": "p1", "name": "林渡", "sheet_prompt": "林渡，二十七八岁，深灰冲锋衣"
        }));
        add_photo(&conn, "character", "c1", "D:/x/front.jpg", true, "front");
        // c2 未就绪（没提示词、没定妆照）
        let _ = db::upsert(&conn, "character", &json!({
            "id": "c2", "project_id": "p1", "name": "苏晚", "sheet_prompt": "", "appearance": ""
        }));
        let _ = db::upsert(&conn, "shot", &json!({ "id": "s1", "episode_id": "e1", "index_no": 1, "character_ids": "[\"c1\"]" }));
        let _ = db::upsert(&conn, "shot", &json!({ "id": "s2", "episode_id": "e1", "index_no": 2, "character_ids": "[\"c1\",\"c2\"]" }));
        let _ = db::upsert(&conn, "shot", &json!({ "id": "s3", "episode_id": "e1", "index_no": 3, "character_ids": serde_json::Value::Null }));

        let v = episode_readiness(&conn, "e1").unwrap();
        assert_eq!(v["shot_count"], json!(3));
        assert_eq!(v["blocked"], json!(true));
        assert_eq!(v["not_ready"], json!(["苏晚"]));
        // 第 3 镜没绑角色 → 门禁无从判定，单独点名
        assert_eq!(v["unbound_shots"], json!([3]));
        let chars = v["characters"].as_array().unwrap();
        assert_eq!(chars.len(), 2);
        assert_eq!(chars[0]["name"], json!("林渡"));
        assert_eq!(chars[0]["ready"], json!(true));
        assert_eq!(chars[1]["name"], json!("苏晚"));
        assert_eq!(chars[1]["missing"], json!(["prompt", "casting"]));
    }

    /// 分镜门禁：全部就绪时不阻断
    #[test]
    fn episode_readiness_not_blocked_when_all_ready() {
        let conn = mem();
        let _ = db::upsert(&conn, "project", &json!({ "id": "p1", "title": "测试项目" }));
        let _ = db::upsert(&conn, "episode", &json!({ "id": "e1", "project_id": "p1", "index_no": 1 }));
        let _ = db::upsert(&conn, "character", &json!({
            "id": "c1", "project_id": "p1", "name": "林渡", "sheet_prompt": "深灰冲锋衣"
        }));
        add_photo(&conn, "character", "c1", "D:/x/front.jpg", true, "front");
        let _ = db::upsert(&conn, "shot", &json!({ "id": "s1", "episode_id": "e1", "index_no": 1, "character_ids": "[\"c1\"]" }));

        let v = episode_readiness(&conn, "e1").unwrap();
        assert_eq!(v["blocked"], json!(false));
        assert_eq!(v["not_ready"], json!([]));
    }

}