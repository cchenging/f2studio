//! P6-1 资产照片（asset_photos）与就绪状态——纯数据层。
//!
//! 职责只有两条事实：
//! 1. 一个资产到底有哪些照片（统一表 asset_photos，角色 / 道具 / 场景共表）；
//! 2. 一个资产算不算「就绪」（外观提示词 + 已采用的参考图）。
//!
//! 不含任何界面判断。旧字段 `ref_images` / `character.casting_ref` 仍然保留：
//! 表里查不到这个资产的照片时回退按旧字段统计，保证迁移前后界面读数不跳变。

use rusqlite::Connection;
use serde_json::{json, Map, Value};
use std::path::Path;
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
        .map_err(|e| format!("统计参考图失败: {e}"))?;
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
/// - `anchor_ready`：画面锚点 `sheet_prompt` 非空（**自动分析的唯一依据**，与能否出图解耦）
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
    // 锚点就绪只看 sheet_prompt：缺锚点时要补锚点，和「能不能出图」（prompt_ready）是两件事
    let anchor_ready = !text(row, "sheet_prompt").is_empty();
    let prompt_ready = !text(row, "sheet_prompt").is_empty() || !text(row, "appearance").is_empty();
    let ready = prompt_ready && adopted;

    // 当前参考图路径：表里有 adopted 就用它（正面基准优先）；只有兼容回退时才是旧 casting_ref。
    // 道具 / 场景没有 casting_ref 列，所以它们的「定妆」从此只认照片表。
    let adopted_path: String = if adopted {
        base_adopted_path(conn, asset_type, &id).unwrap_or_else(|| text(row, "casting_ref"))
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
    m.insert("anchor_ready".into(), json!(anchor_ready));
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
    /// 该资产**本视角**还没有 adopted 时，是否把这张自动设为该视角的采用照。
    /// 三视图一次出齐时会各视角各采用一张；视角已有采用则一律不顶替（留给人工挑）。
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

/// 该资产在**某个视角**上有没有已采用的照片。
///
/// 视角桶口径与 `base_adopted_path` 完全一致：空视角与 `front` 同属「正面基准」这一桶，
/// 所以正面已有 adopted 时，另一张标了 front 或没标视角的图都不会被自动顶上去。
fn has_adopted_view(conn: &Connection, asset_type: &str, asset_id: &str, view_key: &str) -> Result<bool, String> {
    let n: i64 = conn
        .query_row(
            "SELECT count(*) FROM asset_photos
              WHERE asset_type = ?1 AND asset_id = ?2 AND adopted = 1 AND deleted_at IS NULL
                AND (CASE WHEN ?3 IN ('', 'front') THEN COALESCE(view_key,'') IN ('', 'front')
                          ELSE COALESCE(view_key,'') = ?3 END)",
            rusqlite::params![asset_type, asset_id, view_key.trim()],
            |r| r.get(0),
        )
        .map_err(|e| format!("统计参考图失败: {e}"))?;
    Ok(n > 0)
}

fn find_photo_by_path(
    conn: &Connection,
    asset_type: &str,
    asset_id: &str,
    path: &str,
) -> Result<Option<Value>, String> {
    // 判重按「折叠连续反斜杠后的路径」比：`F:\a\b.jpg` 与 `F:\\a\\b.jpg` 是同一张图，
    // 早期双重 JSON 转义把后者写进库，精确比较会让同一张图重复入表。
    let mut stmt = conn
        .prepare(
            "SELECT id FROM asset_photos
              WHERE asset_type = ?1 AND asset_id = ?2
                AND replace(path, char(92)||char(92), char(92))
                    = replace(?3, char(92)||char(92), char(92))
                AND deleted_at IS NULL
              ORDER BY created_at ASC LIMIT 1",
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

/// 照片所属视角（空 = 未标视角的老行）
fn view_key_of(row: &Value) -> String {
    row_text(row, "view_key")
}

/// 是不是「正面 / 未标视角」：跨镜一致性基准只认这一类，侧面背面采用不动基准。
fn is_base_view(view_key: &str) -> bool {
    let vk = view_key.trim();
    vk.is_empty() || vk == "front"
}

/// 取「跨镜一致性基准」那张已采用照片：优先正面 / 未标视角的 adopted，没有才退到任意 adopted。
///
/// 允许按视角分别采用后，同一资产可能同时有多张 adopted；出图送参考图、就绪状态展示
/// 都必须锁在正面这一张上，否则侧面采用会把长相基准顶成侧面，跨镜一致性就断了。
pub fn base_adopted_path(conn: &Connection, asset_type: &str, asset_id: &str) -> Option<String> {
    conn.prepare(
        "SELECT path FROM asset_photos
          WHERE asset_type = ?1 AND asset_id = ?2 AND adopted = 1 AND deleted_at IS NULL
            AND COALESCE(path,'') <> ''
          ORDER BY CASE WHEN COALESCE(view_key,'') IN ('','front') THEN 0 ELSE 1 END,
                   COALESCE(updated_at,'') DESC, id ASC
          LIMIT 1",
    )
    .ok()
    .and_then(|mut stmt| {
        stmt.query_row(rusqlite::params![asset_type, asset_id.trim()], |r| {
            r.get::<_, String>(0)
        })
        .ok()
    })
}

/// 把某张照片设为该资产「本视角」的 adopted。
///
/// 采用口径按视角分：同资产同视角只留一张 adopted，不同视角可以各自有一张
/// （正面 / 侧面 / 背面各定一张，重出时对比不会被互相顶掉）。
/// `character.casting_ref` 只在被采用的是「正面或未标视角」时回写——
/// 它是镜头出图与旧代码的唯一基准，不能被侧面照顶掉。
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
    let vk = view_key_of(&photo);
    let ts = db::now_iso();
    // 同资产**同视角**其它 adopted 先清掉：库里按 (资产, 视角) 建了部分唯一索引，
    // 这里必须先清再置，否则撞索引；不同视角的 adopted 保持不动。
    // 「正面基准」把空视角与 front 当一个桶清（对齐 base_adopted_path / has_adopted_view 口径），
    // 免得老数据里 '' 与 'front' 各留一张 adopted，出图基准忽左忽右。
    conn.execute(
        "UPDATE asset_photos SET adopted = 0, updated_at = ?1
          WHERE asset_type = ?2 AND asset_id = ?3 AND adopted = 1 AND deleted_at IS NULL
            AND id <> ?4
            AND (CASE WHEN ?5 IN ('', 'front') THEN COALESCE(view_key,'') IN ('', 'front')
                      ELSE COALESCE(view_key,'') = ?5 END)",
        rusqlite::params![ts, t, asset_id.trim(), photo_id, vk],
    )
    .map_err(|e| format!("取消同视角旧采用失败: {e}"))?;
    conn.execute(
        "UPDATE asset_photos SET adopted = 1, updated_at = ?1 WHERE id = ?2",
        rusqlite::params![ts, photo_id],
    )
    .map_err(|e| format!("设置采用失败: {e}"))?;
    // 兼容：只有正面基准才回写 casting_ref，老代码（refimage 旧分支 / 外部脚本）读到的仍是正面
    if t == "character" && is_base_view(&vk) {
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
        if p.adopt_if_none && !adopted_now && !has_adopted_view(conn, t, asset_id, p.view_key)? {
            set_adopted(conn, t, asset_id, &pid)?;
            adopted_now = true;
            let fresh = db::get_by_id(conn, "asset_photos", &pid)?;
            return Ok(PhotoWrite { row: fresh, created: false, adopted_now });
        }
        return Ok(PhotoWrite { row, created: false, adopted_now });
    }

    let adopt = p.adopt_if_none && !has_adopted_view(conn, t, asset_id, p.view_key)?;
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

/// 按路径设为参考图：路径不在表里就先入表（生成图 / 手工参考图都能走这条路）。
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

/// 按 photo_id 设为参考图。
pub fn adopt_photo_by_id(conn: &Connection, asset_type: &str, asset_id: &str, photo_id: &str) -> Result<Value, String> {
    let adopted_path = set_adopted(conn, check_type(asset_type)?, asset_id, photo_id)?;
    let row = db::get_by_id(conn, "asset_photos", photo_id)?;
    Ok(json!({ "ok": true, "photo": row, "adopted_path": adopted_path, "created": false }))
}

/// P6-3「采用即回流」：分镜采用的图追加进该镜关联角色的照片表。
/// **必须在调用方已经开启的事务里执行**（与 shot_assets.adopted / shot.image_path 同生共死）。
///
/// D1 修复：`draft = true` 表示这次采用的画面是「草案（参考待绑定）」。
/// 草案图只进照片墙留档，**不得**自动立为参考图——它没走定妆流程，一旦顶上去，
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
            // 正式图：该角色还没有参考图时直接顶上；草案图：只留档，不定妆（D1）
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

    if let Some(p) = base_adopted_path(conn, asset_type, asset_id) {
        return (vec![p], None);
    }

    let first = rows[0].get("name").map(|v| v.as_str().unwrap_or("").to_string()).unwrap_or_default();
    let list: Vec<String> = rows.iter().take(max.max(1)).map(|r| row_text(r, "path")).collect();
    (
        list,
        Some(format!(
            "还没有采用参考图，回退第一张照片{}",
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
            "anchor_ready": st.get("anchor_ready").cloned().unwrap_or(json!(false)),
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

// ---------------- 构图自检（纯像素，不依赖模型） ----------------

/// 构图自检：这张图里的人物有没有整身入画。
///
/// 做法：缩到小尺寸 → 用四角平均色当背景色 → 找出「和背景明显不同」的像素行范围。
/// 最下一行贴到画面底边 = 脚被裁掉；最上一行贴到顶边 = 头顶被裁。
/// 纯色背景的参考图 / 三视图就是靠这个判出来的，不烧一次多模态调用。
#[tauri::command(rename_all = "snake_case")]
pub fn asset_frame_fit(path: String) -> Result<Value, String> {
    let p = path.trim();
    if p.is_empty() {
        return Err("照片路径为空".into());
    }
    frame_fit_of(p).ok_or_else(|| format!("读不出这张图的像素：{p}"))
}

fn frame_fit_of(path: &str) -> Option<Value> {
    let file = Path::new(path);
    if !file.exists() {
        return None;
    }
    let img = image::ImageReader::open(file).ok()?.decode().ok()?;
    let (w, h) = (img.width(), img.height());
    if w < 8 || h < 8 {
        return None;
    }
    let small = image::imageops::thumbnail(&img, 180, 270);
    let (sw, sh) = (small.width(), small.height());

    // 背景色 = 四角各 5×5 块的平均（纯色背景时四块一致；渐变背景取平均也不至于把人物当背景）
    // 极窄缩略图时块边长自动收小，避免越界
    let side = (sw.min(sh) / 4).clamp(1, 5);
    let (mut br, mut bg, mut bb, mut bn) = (0u32, 0u32, 0u32, 0u32);
    let corners = [(0, 0), (sw - side, 0), (0, sh - side), (sw - side, sh - side)];
    for (cx, cy) in corners {
        for x in cx..cx + side {
            for y in cy..cy + side {
                let p = small.get_pixel(x, y);
                br += u32::from(p[0]);
                bg += u32::from(p[1]);
                bb += u32::from(p[2]);
                bn += 1;
            }
        }
    }
    let (br, bg, bb) = ((br / bn) as i32, (bg / bn) as i32, (bb / bn) as i32);

    // 逐行统计「明显不是背景」的像素；一行的前景太少说明只是噪点
    let min_px = std::cmp::max(2u32, sw / 200);
    let mut first_row: Option<u32> = None;
    let mut last_row: Option<u32> = None;
    for y in 0..sh {
        let mut cnt = 0u32;
        for x in 0..sw {
            let p = small.get_pixel(x, y);
            let d = (i32::from(p[0]) - br).abs() + (i32::from(p[1]) - bg).abs() + (i32::from(p[2]) - bb).abs();
            if d > 60 {
                cnt += 1;
            }
        }
        if cnt >= min_px {
            if first_row.is_none() {
                first_row = Some(y);
            }
            last_row = Some(y);
        }
    }
    let (first, last) = (first_row?, last_row?);
    let denom = f64::from(sh.saturating_sub(1)).max(1.0);
    let top_ratio = f64::from(first) / denom;
    let bottom_ratio = f64::from(last) / denom;
    let top_cut = top_ratio <= 0.005;
    let bottom_cut = bottom_ratio >= 0.995;

    Some(json!({
        "width": w,
        "height": h,
        "top_ratio": (top_ratio * 1000.0).round() / 1000.0,
        "bottom_ratio": (bottom_ratio * 1000.0).round() / 1000.0,
        "top_cut": top_cut,
        "bottom_cut": bottom_cut,
        "full_body": !top_cut && !bottom_cut,
    }))
}

// ---------------- 删除候选图 ----------------

/// 删除候选图：表行软删（留审计，不抹历史），图片文件可选真删。
///
/// 安全边界：
/// - 只处理属于该资产的未删行，传别的资产的 photo_id 一律当没找到；
/// - 真删文件只允许删本项目数据目录（data）里的图，目录外的图只从表里摘掉、不动磁盘；
/// - 删掉的是当前参考图基准时，顺手清掉 `casting_ref`，避免基准指向一张不存在的图。
#[tauri::command(rename_all = "snake_case")]
pub fn asset_photo_delete(
    state: State<'_, Db>,
    asset_type: String,
    asset_id: String,
    photo_ids: Vec<String>,
    delete_file: Option<bool>,
) -> Result<Value, String> {
    let t = check_type(&asset_type)?;
    let root = crate::storage::current_root();
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    delete_photos(&conn, &root, t, asset_id.trim(), &photo_ids, delete_file.unwrap_or(true))
}

/// `asset_photo_delete` 的实体：抽出来方便单测（不依赖 Tauri State）。
fn delete_photos(
    conn: &Connection,
    data_root: &Path,
    t: &str,
    asset_id: &str,
    photo_ids: &[String],
    want_file: bool,
) -> Result<Value, String> {
    if asset_id.is_empty() {
        return Err("资产 id 为空".into());
    }
    let ids: Vec<&str> = photo_ids
        .iter()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .collect();
    if ids.is_empty() {
        return Err("要删哪几张？需要至少一个 photo_id".into());
    }
    let mut current_base = String::new();
    if t == "character" {
        current_base = db::get_by_id(conn, "character", asset_id)?
            .get("casting_ref")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
    }
    let now = db::now_iso();
    let mut deleted = 0i64;
    let mut files_removed = 0i64;
    let mut kept_files: Vec<String> = Vec::new();
    let mut base_cleared = false;

    for id in ids {
        let row = db::get_by_id(conn, "asset_photos", id)?;
        if row.is_null() {
            continue;
        }
        // 归属校验：不是这个资产的图、或已经删过的，直接跳过
        if row.get("asset_type").and_then(|v| v.as_str()) != Some(t)
            || row.get("asset_id").and_then(|v| v.as_str()) != Some(asset_id)
            || !row.get("deleted_at").map(|v| v.is_null()).unwrap_or(true)
        {
            continue;
        }
        let path = row.get("path").and_then(|v| v.as_str()).unwrap_or("").to_string();

        conn.execute(
            "UPDATE asset_photos SET deleted_at = ?1, updated_at = ?1, adopted = 0 WHERE id = ?2",
            rusqlite::params![now, id],
        )
        .map_err(|e| format!("软删照片失败: {e}"))?;
        deleted += 1;

        // 当前基准被删掉 → 清基准，别留一个指向空图的路径
        if !current_base.is_empty() && current_base == path {
            db::upsert(conn, "character", &json!({ "id": asset_id, "casting_ref": "" }))?;
            base_cleared = true;
        }

        if want_file && !path.is_empty() {
            let p = Path::new(&path);
            if p.exists() {
                let inside_data = !data_root.as_os_str().is_empty() && p.starts_with(data_root);
                if !inside_data {
                    kept_files.push(path);
                } else {
                    match std::fs::remove_file(p) {
                        Ok(()) => files_removed += 1,
                        Err(e) => kept_files.push(format!("{path}（删除失败：{e}）")),
                    }
                }
            }
        }
    }

    Ok(json!({
        "ok": true,
        "deleted": deleted,
        "files_removed": files_removed,
        "kept_files": kept_files,
        "base_cleared": base_cleared,
    }))
}

/// 把某张照片设为该资产的参考图（同资产只留一张；角色同时回写 casting_ref 兼容旧读取）。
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

/// 「有图就默认一张」：资产每个视角若还没有 adopted，自动把该视角最新一张置为 adopted。
///
/// 口径与 `set_adopted` / `has_adopted_view` 完全一致：`front` 与空视角同属正面基准桶。
/// **已有 adopted 的视角一律不动**——人工挑过的选择优先，这里只补空位。
/// 幂等：没有空位时什么都不写，返回值 adopted = 0。
#[tauri::command(rename_all = "snake_case")]
pub fn asset_photo_ensure_adopted(
    state: State<'_, Db>,
    asset_type: String,
    asset_id: String,
) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    ensure_view_adopted(&conn, &asset_type, &asset_id)
}

/// `asset_photo_ensure_adopted` 的实体：抽出来方便单测。
fn ensure_view_adopted(conn: &Connection, asset_type: &str, asset_id: &str) -> Result<Value, String> {
    let t = check_type(asset_type)?;
    let aid = asset_id.trim();
    if aid.is_empty() {
        return Err("资产 id 为空".into());
    }
    // 每个视角桶的第一张（最新入表的那张）：正面桶排最前，其余按视角名稳定排序
    let mut stmt = conn
        .prepare(
            "SELECT id, COALESCE(view_key,'') FROM asset_photos
              WHERE asset_type = ?1 AND asset_id = ?2 AND deleted_at IS NULL
                AND COALESCE(path,'') <> ''
              ORDER BY COALESCE(created_at,'') DESC, id ASC",
        )
        .map_err(|e| format!("查询照片失败: {e}"))?;
    let rows = stmt
        .query_map(rusqlite::params![t, aid], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
        })
        .map_err(|e| format!("查询照片失败: {e}"))?;
    let mut buckets: Vec<(String, String)> = Vec::new(); // (桶 key, 候选 photo_id)
    for it in rows {
        let (id, vk) = it.map_err(|e| format!("读取照片失败: {e}"))?;
        let key = if is_base_view(&vk) { "front".to_string() } else { vk.trim().to_string() };
        if key.is_empty() || buckets.iter().any(|(k, _)| *k == key) {
            continue;
        }
        buckets.push((key, id));
    }
    // 正面基准优先落位，避免先写侧面时基准短暂为空
    buckets.sort_by_key(|(k, _)| if k == "front" { 0 } else { 1 });

    let mut filled: Vec<Value> = Vec::new();
    for (key, photo_id) in buckets {
        if has_adopted_view(conn, t, aid, &key)? {
            continue;
        }
        let path = set_adopted(conn, t, aid, &photo_id)?;
        filled.push(json!({ "view_key": key, "photo_id": photo_id, "path": path }));
    }
    Ok(json!({
        "ok": true,
        "adopted": filled.len(),
        "filled": filled,
        "adopted_path": base_adopted_path(conn, t, aid).unwrap_or_default(),
    }))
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

    /// 锚点空 + 设定有值 → 需要补锚点（anchor_ready=false），但仍可出图（prompt_ready=true）
    #[test]
    fn anchor_ready_false_when_only_appearance() {
        let conn = mem();
        let row = json!({ "id": "p1", "sheet_prompt": "", "appearance": "旧铁皮保温箱，边角磕碰" });
        let s = readiness(&conn, "prop", &row).unwrap();
        assert_eq!(s["anchor_ready"], json!(false));
        assert_eq!(s["prompt_ready"], json!(true));
        // 语义未动：能出图与「就绪」仍是原来的口径
        assert_eq!(s["ready"], json!(false));
        assert_eq!(s["missing"], json!(["casting"]));
    }

    /// 锚点有值 → anchor_ready 与 prompt_ready 同为 true
    #[test]
    fn anchor_ready_true_with_sheet_prompt() {
        let conn = mem();
        let row = json!({ "id": "p1", "sheet_prompt": "暗红铁皮保温箱，掉漆", "appearance": "旧箱" });
        let s = readiness(&conn, "prop", &row).unwrap();
        assert_eq!(s["anchor_ready"], json!(true));
        assert_eq!(s["prompt_ready"], json!(true));
    }

    /// 两者都空 → 都 false（缺锚点且无可出图内容）
    #[test]
    fn anchor_ready_false_when_both_empty() {
        let conn = mem();
        let row = json!({ "id": "p1", "sheet_prompt": "", "appearance": "" });
        let s = readiness(&conn, "prop", &row).unwrap();
        assert_eq!(s["anchor_ready"], json!(false));
        assert_eq!(s["prompt_ready"], json!(false));
        assert_eq!(s["ready"], json!(false));
        assert_eq!(s["missing"], json!(["prompt", "casting"]));
    }

    /// 表里没照片时回退旧字段：ref_images 算张数、casting_ref 算已采用参考图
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

    /// 删候选图：表行软删（列表里查不到），删掉的是当前基准时 casting_ref 一并清空
    #[test]
    fn delete_photo_soft_deletes_and_clears_base() {
        let conn = mem();
        let (cid, _) = setup_asset(&conn);
        add_photo(&conn, "character", &cid, "D:/x/front.jpg", true, "front");
        add_photo(&conn, "character", &cid, "D:/x/side.jpg", false, "side");
        db::upsert(&conn, "character", &json!({ "id": cid, "casting_ref": "D:/x/front.jpg" })).unwrap();

        let r = delete_photos(
            &conn,
            Path::new("D:/nowhere"),
            "character",
            &cid,
            &["ap_D:/x/front.jpg".to_string()],
            true,
        )
        .unwrap();
        assert_eq!(r["deleted"], json!(1));
        assert_eq!(r["base_cleared"], json!(true));
        // 磁盘上没有这个文件（也不在 data 目录内）→ 不报错、不清文件
        assert_eq!(r["files_removed"], json!(0));
        // 列表里只剩侧面图，基准清空
        let left = photos(&conn, "character", &cid).unwrap();
        assert_eq!(left.len(), 1);
        assert_eq!(left[0]["view_key"], json!("side"));
        let ch = db::get_by_id(&conn, "character", &cid).unwrap();
        assert_eq!(ch["casting_ref"], json!(""));
    }

    /// 删候选图：传别的资产的 photo_id 一律不动（防前端串 id 误删）
    #[test]
    fn delete_photo_rejects_foreign_photo_id() {
        let conn = mem();
        let (cid, _) = setup_asset(&conn);
        add_photo(&conn, "character", "c_other", "D:/x/other.jpg", false, "front");
        let r = delete_photos(
            &conn,
            Path::new("D:/nowhere"),
            "character",
            &cid,
            &["ap_D:/x/other.jpg".to_string()],
            true,
        )
        .unwrap();
        assert_eq!(r["deleted"], json!(0));
        let still = photos(&conn, "character", "c_other").unwrap();
        assert_eq!(still.len(), 1, "别的资产的图不能被删");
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

    /// 按视角分别采用：front / side / back 各自能留一张 adopted，
    /// 但「跨镜基准」（casting_ref / adopted_path / 出图参考图）必须永远锁在正面。
    #[test]
    fn adopt_is_per_view_and_front_stays_base() {
        let conn = mem();
        setup_asset(&conn);
        add_photo(&conn, "character", "c1", "D:/x/front.jpg", false, "front");
        add_photo(&conn, "character", "c1", "D:/x/side.jpg", false, "side");
        add_photo(&conn, "character", "c1", "D:/x/back.jpg", false, "back");

        let adopted_paths = |c: &Connection| -> Vec<String> {
            let mut v: Vec<String> = photos(c, "character", "c1")
                .unwrap()
                .iter()
                .filter(|r| r["adopted"] == json!(1))
                .map(|r| row_text(r, "path"))
                .collect();
            v.sort();
            v
        };

        // ① 先采用正面 → 只有它
        adopt_photo_by_id(&conn, "character", "c1", "ap_D:/x/front.jpg").unwrap();
        assert_eq!(adopted_paths(&conn), vec!["D:/x/front.jpg".to_string()]);

        // ② 再采用侧面 → 正面不能被顶掉（这是本轮放开的核心）
        adopt_photo_by_id(&conn, "character", "c1", "ap_D:/x/side.jpg").unwrap();
        assert_eq!(
            adopted_paths(&conn),
            vec!["D:/x/front.jpg".to_string(), "D:/x/side.jpg".to_string()],
            "侧面采用后正面应保持 adopted"
        );

        // ③ 再采用背面 → 三张并存，且同视角内仍唯一
        adopt_photo_by_id(&conn, "character", "c1", "ap_D:/x/back.jpg").unwrap();
        assert_eq!(adopted_paths(&conn).len(), 3);

        // ④ 同视角换一张：旧的侧面被顶掉，正背面不动
        add_photo(&conn, "character", "c1", "D:/x/side2.jpg", false, "side");
        adopt_photo_by_id(&conn, "character", "c1", "ap_D:/x/side2.jpg").unwrap();
        assert_eq!(
            adopted_paths(&conn),
            vec![
                "D:/x/back.jpg".to_string(),
                "D:/x/front.jpg".to_string(),
                "D:/x/side2.jpg".to_string()
            ],
            "同视角只能留一张"
        );

        // ⑤ 基准没有被侧面背面改写：casting_ref / adopted_path / 出图参考图都还是正面
        let ch = db::get_by_id(&conn, "character", "c1").unwrap();
        assert_eq!(ch["casting_ref"], json!("D:/x/front.jpg"), "casting_ref 只能是正面");
        let s = list_with_status(&conn, "character", Some("p1")).unwrap();
        assert_eq!(s[0]["adopted_path"], json!("D:/x/front.jpg"), "adopted_path 只能是正面");
        let (refs, reason) = reference_photos(&conn, "character", "c1", &s[0], 3);
        assert_eq!(refs, vec!["D:/x/front.jpg".to_string()], "出图参考图只能是正面");
        assert!(reason.is_none());
    }

    /// 出图写回自动采用：同一资产的**每个视角**各自动采用第一张，
    /// 视角已有采用时不再顶替（重出的候选必须留给人工挑）。
    #[test]
    fn add_photo_autoadopts_first_of_each_view() {
        let conn = mem();
        setup_asset(&conn);
        let put = |path: &str, view: &str| -> bool {
            // 注意：测试模块里有同名 6 参 helper，这里必须显式走 super::add_photo
            super::add_photo(
                &conn,
                &NewPhoto {
                    asset_type: "character",
                    asset_id: "c1",
                    project_id: "p1",
                    path,
                    view_key: view,
                    name: "",
                    source: "gen",
                    source_shot_id: None,
                    adopt_if_none: true,
                },
            )
            .unwrap()
            .adopted_now
        };

        // 三视图一次出齐 → 三张各自成为所在视角的采用照
        assert!(put("D:/x/front.jpg", "front"), "正面首张应自动采用");
        assert!(put("D:/x/side.jpg", "side"), "侧面首张应自动采用");
        assert!(put("D:/x/back.jpg", "back"), "背面首张应自动采用");

        // 重出同一视角的候选：该视角已有采用 → 只入表，不顶替
        assert!(!put("D:/x/side2.jpg", "side"), "视角已有采用时不得自动顶替");

        // 未标视角（空串）与 front 同属正面基准桶：已有正面采用就不动
        assert!(!put("D:/x/free.jpg", ""), "空视角与正面同桶，不得自动采用第二张");

        // 出图基准仍锁正面，三张并存互不干扰
        assert_eq!(base_adopted_path(&conn, "character", "c1").unwrap(), "D:/x/front.jpg");
        let adopted: Vec<String> = photos(&conn, "character", "c1")
            .unwrap()
            .iter()
            .filter(|r| r["adopted"] == json!(1))
            .map(|r| row_text(r, "path"))
            .collect();
        assert_eq!(adopted.len(), 3, "三视角各留一张 adopted：{adopted:?}");
    }

    /// 「有图就默认一张」：空位视角自动补最新一张，人工挑过的视角原样不动，重复调用是空操作
    #[test]
    fn ensure_adopts_one_per_view_and_keeps_picked() {
        let conn = mem();
        setup_asset(&conn);
        add_photo(&conn, "character", "c1", "D:/x/front1.jpg", false, "front");
        add_photo(&conn, "character", "c1", "D:/x/front2.jpg", false, "front");
        add_photo(&conn, "character", "c1", "D:/x/side1.jpg", false, "side");
        add_photo(&conn, "character", "c1", "D:/x/side2.jpg", true, "side"); // 人工挑过
        add_photo(&conn, "character", "c1", "D:/x/back1.jpg", false, "back");

        let r = ensure_view_adopted(&conn, "character", "c1").unwrap();
        assert_eq!(r["adopted"], json!(2), "只有正面与背面缺默认：{r}");

        let adopted: Vec<String> = conn
            .prepare("SELECT path FROM asset_photos WHERE adopted = 1 AND deleted_at IS NULL ORDER BY path")
            .unwrap()
            .query_map([], |r| r.get::<_, String>(0))
            .unwrap()
            .map(|x| x.unwrap())
            .collect();
        assert_eq!(
            adopted,
            vec![
                "D:/x/back1.jpg".to_string(),
                "D:/x/front1.jpg".to_string(),
                "D:/x/side2.jpg".to_string()
            ],
            "空位视角补第一张、人工挑的侧面不能被顶掉"
        );

        // 幂等：再调一次没有空位，不产生写入
        let again = ensure_view_adopted(&conn, "character", "c1").unwrap();
        assert_eq!(again["adopted"], json!(0), "没有空位时应是空操作：{again}");
        // 基准仍锁正面
        assert_eq!(base_adopted_path(&conn, "character", "c1").as_deref(), Some("D:/x/front1.jpg"));
    }

    /// 同一张图换了反斜杠写法再次入表，不得变成两行
    #[test]
    fn add_photo_dedupes_escaped_backslash_path() {
        let conn = mem();
        setup_asset(&conn);
        let put = |path: &str| {
            super::add_photo(
                &conn,
                &NewPhoto {
                    asset_type: "character",
                    asset_id: "c1",
                    project_id: "p1",
                    path,
                    view_key: "front",
                    name: "",
                    source: "gen",
                    source_shot_id: None,
                    adopt_if_none: true,
                },
            )
            .unwrap()
        };

        let first = put("F:\\refs\\a.jpg");
        assert!(first.created, "首次入表必须是新行");
        let again = put("F:\\\\refs\\\\a.jpg");
        assert!(!again.created, "双重转义写法是同一张图，不得再入表");
        assert_eq!(
            super::row_text(&again.row, "id"),
            super::row_text(&first.row, "id"),
            "命中的必须是同一行"
        );
        let n: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM asset_photos WHERE asset_id = 'c1' AND deleted_at IS NULL",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(n, 1, "物理上只应有一行");
    }

    /// 构图自检：脚被裁 / 完整入画，两种合成图必须判对
    #[test]
    fn frame_fit_flags_bottom_cut_and_passes_full_body() {
        let dir = std::env::temp_dir();
        let make = |name: &str, top: u32, bottom: u32| -> String {
            let (w, h) = (300u32, 400u32);
            let mut img = image::RgbImage::from_pixel(w, h, image::Rgb([255, 255, 255]));
            for y in top..bottom {
                for x in 100..200 {
                    img.put_pixel(x, y, image::Rgb([20, 20, 20]));
                }
            }
            let p = dir.join(format!("fit_{name}_{}.png", std::process::id()));
            img.save(&p).unwrap();
            p.to_string_lossy().to_string()
        };

        // 人物一直画到画面底边：脚被裁
        let cut = make("cut", 40, 400);
        let v = super::frame_fit_of(&cut).expect("读得到像素");
        assert_eq!(v["bottom_cut"], json!(true), "贴底必须判成裁切：{v}");
        assert_eq!(v["full_body"], json!(false));

        // 人物上下都留白：整身入画
        let ok = make("ok", 40, 360);
        let v = super::frame_fit_of(&ok).expect("读得到像素");
        assert_eq!(v["bottom_cut"], json!(false), "留白不应判成裁切：{v}");
        assert_eq!(v["top_cut"], json!(false));
        assert_eq!(v["full_body"], json!(true));

        let _ = std::fs::remove_file(cut);
        let _ = std::fs::remove_file(ok);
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

    /// 回流：写入 source=from_shot + source_shot_id，角色无 adopted 时第一张自动采用参考图
    #[test]
    fn backflow_appends_from_shot_photo_and_auto_adopts() {
        let conn = mem();
        let (_ch, shot) = setup_asset(&conn);
        let out = backflow_from_shot(&conn, &shot, "D:/data/images/s1_a.jpg", false).unwrap();
        let arr = out.as_array().unwrap();
        assert_eq!(arr.len(), 1, "一个角色应回流一条");
        assert_eq!(arr[0]["created"], json!(true));
        assert_eq!(arr[0]["adopted"], json!(true), "角色没有 adopted → 第一张自动采用参考图");

        let rows = photos(&conn, "character", "c1").unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0]["source"], json!("from_shot"));
        assert_eq!(rows[0]["source_shot_id"], json!(shot));
        assert_eq!(rows[0]["adopted"], json!(1));
        assert_eq!(rows[0]["name"], json!("分镜采用·镜3"));

        // 第二张回流：数量 +1，但参考图仍是被第一张占着（不抢）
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

    /// D1 回归：草案图（draft=true）回流只留档，**不得**被自动立为参考图；
    /// 同角色随后回流一张正式图时，参考图才交给正式图。
    #[test]
    fn backflow_draft_never_auto_adopts() {
        let conn = mem();
        let (_ch, shot) = setup_asset(&conn);

        let out = backflow_from_shot(&conn, &shot, "D:/data/images/draft.jpg", true).unwrap();
        assert_eq!(out[0]["created"], json!(true));
        assert_eq!(out[0]["adopted"], json!(false), "草案图不许自动采用参考图");
        let rows = photos(&conn, "character", "c1").unwrap();
        assert_eq!(rows.len(), 1, "草案图仍要进照片墙留档");
        assert_eq!(rows[0]["adopted"], json!(0));
        let ch = db::get_by_id(&conn, "character", "c1").unwrap();
        assert!(ch["casting_ref"].is_null() || ch["casting_ref"] == json!(""), "casting_ref 不许被草案图占掉");

        // 再来一张正式图：这是该角色第一张「正式」图，自动采用参考图
        let out2 = backflow_from_shot(&conn, &shot, "D:/data/images/real.jpg", false).unwrap();
        assert_eq!(out2[0]["adopted"], json!(true), "正式图应补上参考图");
        let rows2 = photos(&conn, "character", "c1").unwrap();
        let adopted: Vec<&Value> = rows2.iter().filter(|r| r["adopted"] == json!(1)).collect();
        assert_eq!(adopted.len(), 1);
        assert_eq!(adopted[0]["path"], json!("D:/data/images/real.jpg"), "参考图必须是正式图");
    }

    /// 设为参考图：同资产只留一张，并回写 casting_ref 兼容旧读取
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

        // 2) 有照片但无 adopted → 回退第一张（取前 3 张拼图），原因写明未采用参考图
        backflow_from_shot(&conn, "s1", "D:/data/images/a.jpg", false).unwrap();
        backflow_from_shot(&conn, "s1", "D:/data/images/b.jpg", false).unwrap();
        // 先把 adopted 清掉，模拟「还没采用参考图」
        conn.execute("UPDATE asset_photos SET adopted = 0", []).unwrap();
        let (imgs, why) = reference_photos(&conn, "character", "c1", &ch, 3);
        assert_eq!(imgs.len(), 2);
        assert_eq!(imgs[0], "D:/data/images/a.jpg");
        assert!(why.unwrap().contains("还没有采用参考图"));

        // 3) 有 adopted → 只用 adopted，且不再报回退
        let rows = photos(&conn, "character", "c1").unwrap();
        let bid = rows.iter().find(|r| r["path"] == json!("D:/data/images/b.jpg")).unwrap()["id"]
            .as_str()
            .unwrap()
            .to_string();
        adopt_photo_by_id(&conn, "character", "c1", &bid).unwrap();
        let (imgs, why) = reference_photos(&conn, "character", "c1", &ch, 3);
        assert_eq!(imgs, vec!["D:/data/images/b.jpg".to_string()]);
        assert!(why.is_none(), "有参考图时不应有回退原因");
    }

    /// 分镜门禁：本集关联角色列名 + 未绑角色的镜头单独列出
    #[test]
    fn episode_readiness_lists_unready_characters() {
        let conn = mem();
        let _ = db::upsert(&conn, "project", &json!({ "id": "p1", "title": "测试项目" }));
        let _ = db::upsert(&conn, "episode", &json!({ "id": "e1", "project_id": "p1", "index_no": 1, "title": "第1集" }));
        // c1 就绪（提示词 + 参考图都齐）
        let _ = db::upsert(&conn, "character", &json!({
            "id": "c1", "project_id": "p1", "name": "林渡", "sheet_prompt": "林渡，二十七八岁，深灰冲锋衣"
        }));
        add_photo(&conn, "character", "c1", "D:/x/front.jpg", true, "front");
        // c2 未就绪（没提示词、没参考图）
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