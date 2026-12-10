//! 脏标记指纹链（施工计划 T0-2）。
//!
//! 三条铁律（改这里之前先读一遍）：
//! 1. **口径必须与前端 `src/lib/hash.ts::contentHash` 完全一致**：LF 归一 + `trim()`
//!    + 双 32 位滚动哈希拼成 16 位十六进制。前端算出来的指纹直接写进 `shot.source_script_hash`
//!    与 `episode.script_hash`，后端必须能算出同一个值，否则「过期」判断就是假的。
//! 2. **上游改动只标脏，绝不自动重算、绝不覆盖已有产物**：这里只写派生列（指纹），
//!    不碰任何用户内容。
//! 3. **指纹为 NULL 一律按 `unknown`（未知 / 需确认）处理**：老库补列后所有指纹都是 NULL，
//!    若按「一致」兜底，脏标记形同虚设。`?? 1` 那套只适用于计数类字段。

use crate::db;
use rusqlite::Connection;
use serde_json::{json, Value};
use std::path::Path;

/// 正文指纹：与前端 `contentHash()` **逐字节等价**。
///
/// - `\r\n` / `\r` 统一成 `\n`，再 `trim()`（Windows 换行不能造成假过期）；
/// - 按 UTF-16 code unit 迭代（JS `charCodeAt` 口径，含代理对，emoji 也一致）；
/// - h1 = FNV 变体，h2 = 另一组乘法滚动 + 下标扰动，各取 8 位十六进制拼接。
pub fn content_hash(text: &str) -> String {
    let normalized = text.replace("\r\n", "\n").replace('\r', "\n");
    let s = normalized.trim();
    let mut h1: u32 = 0x811c_9dc5;
    let mut h2: u32 = 0x0100_0193;
    for (i, unit) in s.encode_utf16().enumerate() {
        let c = unit as u32;
        h1 = (h1 ^ c).wrapping_mul(0x0100_0193);
        h2 = (h2 ^ c).wrapping_mul(0x85eb_ca6b).wrapping_add(i as u32);
    }
    format!("{h1:08x}{h2:08x}")
}

fn text(row: &Value, key: &str) -> String {
    row.get(key).and_then(|v| v.as_str()).unwrap_or("").trim().to_string()
}

/// 资产「外观」口径：锚点原句优先（`sheet_prompt` 空则用 `appearance`），
/// 再把类型专属描述一起纳入（道具的功能、场景的氛围也会进提示词，改了同样要让下游过期）。
pub fn asset_appearance_hash(row: &Value) -> String {
    let name = text(row, "name");
    let appearance = text(row, "appearance");
    let sheet = text(row, "sheet_prompt");
    let extra = if !text(row, "func_desc").is_empty() {
        text(row, "func_desc")
    } else {
        text(row, "atmosphere")
    };
    content_hash(&format!("{name}\n{appearance}\n{sheet}\n{extra}"))
}

/// 角色「出场锚点」口径：与出图/组装器一致（`sheet_prompt` 空则回退 `appearance`）。
pub fn character_anchor(row: &Value) -> String {
    let sheet = text(row, "sheet_prompt");
    if sheet.is_empty() {
        text(row, "appearance")
    } else {
        sheet
    }
}

const ASSET_TABLES: [&str; 3] = ["character", "prop", "location"];

/// 项目设定版本：项目级文本字段 + 全部资产的外观指纹（按 id 排序，保证稳定）。
/// 设定改了（含人物/道具/场景外观）→ 版本变 → 以此为上游的节点（大纲）判过期。
pub fn project_setting_hash(conn: &Connection, project_id: &str) -> Result<String, String> {
    let pid = project_id.trim();
    let p = db::get_by_id(conn, "project", pid)?;
    if p.is_null() {
        return Ok(String::new());
    }
    let mut parts: Vec<String> = vec![
        text(&p, "title"),
        text(&p, "genre"),
        text(&p, "platform"),
        text(&p, "topic"),
        text(&p, "world"),
        text(&p, "style_prompt"),
        text(&p, "logline"),
    ];
    let mut assets: Vec<(String, String)> = Vec::new();
    for t in ASSET_TABLES {
        for row in db::list(conn, t, Some("project_id"), Some(pid))? {
            if !text(&row, "deleted_at").is_empty() {
                continue;
            }
            assets.push((text(&row, "id"), format!("{}:{}", t, asset_appearance_hash(&row))));
        }
    }
    assets.sort();
    for (_, line) in assets {
        parts.push(line);
    }
    Ok(content_hash(&parts.join("\n")))
}

/// 镜头出图的三段指纹（写进 `shot_assets.params_snapshot`，用于判断这张图是否还「新鲜」）：
/// - `anchor_hash`：出场角色锚点原句按 `character_ids` 顺序拼接（谁换了脸 → 变）
/// - `appearance_hash`：同样顺序的资产外观指纹（造型描述改了 → 变）
/// - `prompt_hash`：本次真正送去生成的最终提示词
pub fn shot_param_hashes(conn: &Connection, shot: &Value, final_prompt: &str) -> (String, String, String) {
    let ids = crate::assets::character_ids(shot);
    let mut anchors: Vec<String> = Vec::new();
    let mut appearances: Vec<String> = Vec::new();
    for id in &ids {
        let ch = db::get_by_id(conn, "character", id).ok().unwrap_or(Value::Null);
        if ch.is_null() {
            anchors.push(format!("{id}:<deleted>"));
            appearances.push(format!("{id}:<deleted>"));
            continue;
        }
        anchors.push(format!("{id}:{}", character_anchor(&ch)));
        appearances.push(format!("{id}:{}", asset_appearance_hash(&ch)));
    }
    (
        content_hash(&anchors.join("\n")),
        content_hash(&appearances.join("\n")),
        content_hash(final_prompt),
    )
}

/// 文件指纹（大小 + 修改时间秒）：视频记录「生成它时用的那张源静帧是哪一版」。
pub fn file_stamp_hash(path: &str) -> Option<String> {
    let p = Path::new(path.trim());
    if path.trim().is_empty() {
        return None;
    }
    let md = std::fs::metadata(p).ok()?;
    let len = md.len();
    let mtime = md
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0);
    Some(content_hash(&format!("{len}:{mtime}")))
}

/// 合成指纹：参与合成的镜头（按镜号）＋ 各自当前素材指纹 的合并摘要。
pub fn episode_compose_hash(conn: &Connection, episode_id: &str) -> Result<String, String> {
    let eid = episode_id.trim();
    let mut shots: Vec<Value> = db::list(conn, "shot", Some("episode_id"), Some(eid))?
        .into_iter()
        .filter(|s| text(s, "deleted_at").is_empty())
        .collect();
    shots.sort_by_key(|s| s.get("index_no").and_then(|v| v.as_i64()).unwrap_or(0));
    let mut lines: Vec<String> = Vec::new();
    for s in shots {
        let ip = text(&s, "image_path");
        let vp = text(&s, "video_path");
        let ap = text(&s, "audio_path");
        let src = file_stamp_hash(&vp).or_else(|| file_stamp_hash(&ip)).unwrap_or_default();
        let aud = file_stamp_hash(&ap).unwrap_or_default();
        lines.push(format!(
            "{}|{}|{}|{}|{}|{}",
            text(&s, "id"),
            s.get("index_no").and_then(|v| v.as_i64()).unwrap_or(0),
            if vp.is_empty() { "-" } else { &src },
            if ip.is_empty() { "-" } else { &src },
            if ap.is_empty() { "-" } else { &aud },
            s.get("duration_sec").and_then(|v| v.as_f64()).unwrap_or(0.0)
        ));
    }
    Ok(content_hash(&lines.join("\n")))
}

/* ------------------------------------------------------------------ *
 * 派生列维护（写入口统一在这里，别在业务代码里散着写）
 * ------------------------------------------------------------------ */

fn update_col(conn: &Connection, table: &str, id: &str, col: &str, val: &str) -> Result<(), String> {
    if val.is_empty() {
        return Ok(());
    }
    conn.execute(
        &format!("UPDATE {table} SET {col} = ?1 WHERE id = ?2"),
        rusqlite::params![val, id],
    )
    .map_err(|e| format!("写指纹失败 {table}.{col}: {e}"))?;
    Ok(())
}

/// `db::upsert` 写成功后调用：按表维护派生指纹列。
///
/// - 只写指纹列，不改用户内容，也不动 `updated_at`（否则列表排序会乱）；
/// - 一律走直接 UPDATE（不回到 `upsert`），因此不会递归；
/// - 资产外观变了要连带刷新它所属项目的 `setting_hash`（设定版本＝项目文本＋全部资产外观）。
pub fn refresh_after_write(conn: &Connection, table: &str, id: &str, is_new: bool) -> Result<(), String> {
    match table {
        "project" => {
            let h = project_setting_hash(conn, id)?;
            update_col(conn, "project", id, "setting_hash", &h)?;
        }
        "episode" => {
            let ep = db::get_by_id(conn, "episode", id)?;
            if ep.is_null() {
                return Ok(());
            }
            // 正文自指纹：与前端保存时写的 script_hash 同口径（改一个字符就变）
            let script = text(&ep, "script");
            if !script.is_empty() {
                let sh = content_hash(&script);
                update_col(conn, "episode", id, "script_hash", &sh)?;
            }
            // 大纲指纹 = **生成大纲时的设定版本快照**（上游），据此判断「设定改了大纲该重做」
            let outline = text(&ep, "outline");
            if !outline.is_empty() {
                let pid = text(&ep, "project_id");
                if let Ok(setting) = project_setting_hash(conn, &pid) {
                    update_col(conn, "episode", id, "outline_hash", &setting)?;
                }
            }
        }
        "character" | "prop" | "location" => {
            let row = db::get_by_id(conn, table, id)?;
            if row.is_null() {
                return Ok(());
            }
            let ah = asset_appearance_hash(&row);
            update_col(conn, table, id, "appearance_hash", &ah)?;
            let pid = text(&row, "project_id");
            if !pid.is_empty() {
                let h = project_setting_hash(conn, &pid)?;
                update_col(conn, "project", &pid, "setting_hash", &h)?;
            }
            let _ = is_new;
        }
        "shot" => {
            // 分镜记录「拆出它时的角色外观版本」：只在还没有记录时写一次。
            // 之后角色外观改了 → 与这里记录的不一致 → 分镜判过期（符合「只标脏、不自动重算」）。
            let shot = db::get_by_id(conn, "shot", id)?;
            if shot.is_null() {
                return Ok(());
            }
            let raw = text(&shot, "prompt_meta");
            let mut root: serde_json::Map<String, Value> = if raw.is_empty() {
                serde_json::Map::new()
            } else {
                serde_json::from_str::<Value>(&raw)
                    .ok()
                    .and_then(|v| v.as_object().cloned())
                    .unwrap_or_default()
            };
            if root.contains_key("appearance_hash") {
                return Ok(());
            }
            // 空镜（没绑定角色）没有「角色外观」这一层上游，不写快照：
            // 既避免给 prompt_meta 塞无意义的值（prompt_meta 为空 = 从没组装过的既有语义要保住），
            // 也让过期报告能如实说「无外观可判定」。
            if crate::assets::character_ids(&shot).is_empty() {
                return Ok(());
            }
            let (_, appearance_hash, _) = shot_param_hashes(conn, &shot, "");
            root.insert("appearance_hash".into(), json!(appearance_hash));
            root.insert(
                "appearance_hash_at".into(),
                json!(chrono::Local::now().format("%Y-%m-%dT%H:%M:%S").to_string()),
            );
            let merged = Value::Object(root).to_string();
            conn.execute(
                "UPDATE shot SET prompt_meta = ?1 WHERE id = ?2",
                rusqlite::params![merged, id],
            )
            .map_err(|e| format!("写分镜外观快照失败: {e}"))?;
        }
        _ => {}
    }
    Ok(())
}

/* ------------------------------------------------------------------ *
 * 单测
 * ------------------------------------------------------------------ */

#[cfg(test)]
mod tests {
    use super::*;

    /// 与前端 `src/lib/hash.ts` 逐字节对齐：这些期望值是用 node 跑同一段 JS 得到的。
    #[test]
    fn content_hash_matches_frontend() {
        assert_eq!(content_hash(""), "811c9dc501000193");
        assert_eq!(content_hash("abc"), "1a47e90b1d4ea1dc");
        // LF 归一：Windows 换行与 Unix 换行必须同值
        assert_eq!(content_hash("line1\r\nline2\r\n"), "42270570f9e079c7");
        assert_eq!(content_hash("line1\nline2\n"), content_hash("line1\r\nline2\r\n"));
        // 首尾空白 trim
        assert_eq!(content_hash("  雨夜山门  "), "316fbf5887072322");
        // 非 BMP（代理对）也一致
        assert_eq!(content_hash("镜1🎬"), "23bb3f5e46ccc6ae");
        // 长度固定 16
        assert_eq!(content_hash("任意文本").len(), 16);
        // 改一个字符必须变
        assert_ne!(content_hash("abc"), content_hash("abd"));
    }

    #[test]
    fn asset_appearance_hash_tracks_anchor_and_extras() {
        let a = json!({ "name": "林渡", "appearance": "窄长脸", "sheet_prompt": "" });
        let b = json!({ "name": "林渡", "appearance": "圆脸", "sheet_prompt": "" });
        assert_ne!(asset_appearance_hash(&a), asset_appearance_hash(&b));
        // sheet_prompt 非空时锚点优先
        assert_eq!(character_anchor(&json!({"sheet_prompt":"锚点","appearance":"外观"})), "锚点");
        assert_eq!(character_anchor(&json!({"sheet_prompt":"","appearance":"外观"})), "外观");
        // 场景氛围、道具功能也算外观的一部分
        let l1 = json!({ "name": "山门", "appearance": "", "atmosphere": "夜雨" });
        let l2 = json!({ "name": "山门", "appearance": "", "atmosphere": "日晒" });
        assert_ne!(asset_appearance_hash(&l1), asset_appearance_hash(&l2));
    }

    #[test]
    fn file_stamp_hash_missing_file_is_none() {
        assert!(file_stamp_hash("").is_none());
        assert!(file_stamp_hash("Z:\\definitely-not-here\\x.png").is_none());
    }
}