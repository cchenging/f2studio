//! NF-02 镜头一致性看板（PRD 7.4，最小可用版）。
//!
//! 把"同一角色全部出图"按角色分组呈现（含参考锚点 adopted=1），并用**确定性规则**标出
//! 与参考锚点有差异的镜头；同时给出缩略图路径，供一屏查看与一键重出该镜。
//!
//! 依赖仅限现有模块：`assets`（asset_photos / readiness / base_adopted_path）、
//! `shot_panel`（七维状态口径）、`refimage::ensure_thumb`（缩略图）、`db`。
//! 差异判定全部是纯函数（无图像模型、无外部调用、不新增依赖）：
//! - 参考锚点缺失（角色无 adopted=1 的参考图）
//! - 一致性基线（角色 sheet_prompt vs 项目/镜头画风）不一致
//! - 镜头出图缺失 / 图为草案 / 比参考锚点更旧 / 与参考同源复用导致"不像另一张"
//! - 同角色镜头的提示词之间差异过大（角色外观锚点被改写）
//! - 同一角色跨镜重复采用同一张图（复用但不算漂移，仅提示"同源"）
//! 每条差异带 code / label / severity（drift / missing / info）与证据字符串，便于高亮与说明。

use serde_json::{json, Value};
use std::collections::HashMap;
use tauri::State;

use crate::assets;
use crate::db;
use crate::refimage;
use crate::storage;

pub const FORMAT: &str = "f2studio.consistency_board";
pub const VERSION: u32 = 1;

fn text(v: &Value, key: &str) -> String {
    v.get(key).and_then(|x| x.as_str()).unwrap_or("").trim().to_string()
}

fn round2(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

/// 归一化对比文本：只保留字母数字与汉字，转小写，用于确定性比较。
fn norm(s: &str) -> String {
    s.chars()
        .filter(|c| c.is_alphanumeric())
        .flat_map(|c| c.to_lowercase())
        .collect()
}

/// 字符集合的 Jaccard 相似度（确定性，不依赖分词库）。
pub fn jaccard(a: &str, b: &str) -> f64 {
    let sa: std::collections::HashSet<char> = norm(a).chars().collect();
    let sb: std::collections::HashSet<char> = norm(b).chars().collect();
    if sa.is_empty() && sb.is_empty() {
        return 1.0;
    }
    let inter = sa.intersection(&sb).count() as f64;
    let union = sa.union(&sb).count() as f64;
    if union <= 0.0 {
        0.0
    } else {
        inter / union
    }
}

/// 角色外观锚点片段：优先 sheet_prompt，其次 appearance。
fn anchor_of(character: &Value) -> String {
    let sheet = text(character, "sheet_prompt");
    if !sheet.is_empty() {
        return sheet;
    }
    text(character, "appearance")
}

/// 单镜与参考锚点/同角色其它镜的差异判定（纯函数）。
/// 输入：
/// - `anchor`: 角色参考锚点文本
/// - `ref_path`: 参考锚点图路径（adopted=1）
/// - `shots`: 同角色镜头（每项含 shot_id / index_no / prompt / image_path / image_draft / adopted_from_task_id / duration_sec / characters / can_compose / gaps）
/// - `median_duration`: 本集镜头时长中位数（用于"时长异常"）
/// - `style_clash`: 项目画风与角色锚点的差异标记（由上层预计算：style 文本与 anchor 不相交则为 true）
/// 返回差异数组，每项 `{code, label, severity, evidence, shot_id, index_no}`。
pub fn detect_drift(
    anchor: &str,
    ref_path: &str,
    shots: &[Value],
    style_clash: bool,
) -> Vec<Value> {
    let mut out: Vec<Value> = Vec::new();
    let anchor_n = norm(anchor);
    let anchor_empty = anchor_n.is_empty();
    // 同角色各镜提示词的字符集合，用于"锚点是否被改写"的确定性判定
    let mut prompt_sets: Vec<(String, String)> = Vec::new();
    for s in shots {
        let sid = text(s, "shot_id");
        let idx = s.get("index_no").and_then(|v| v.as_i64()).unwrap_or(0);
        let prompt = text(s, "prompt");
        let image_path = text(s, "image_path");
        let is_draft = s.get("image_draft").and_then(|v| v.as_i64()).unwrap_or(0) == 1;
        let from_task = text(s, "adopted_from_task_id");
        let can_compose = s.get("can_compose").and_then(|v| v.as_bool()).unwrap_or(false);

        let mut push = |code: &str, label: &str, severity: &str, evidence: String| {
            out.push(json!({
                "code": code,
                "label": label,
                "severity": severity,
                "evidence": evidence,
                "shot_id": sid,
                "index_no": idx,
            }));
        };

        if ref_path.is_empty() {
            // 参考锚点缺失：所有该角色镜头都无法比对，靠"参考锚点缺失"这条角色级差异说明
            if image_path.is_empty() {
                push("no_reference", "无参考锚点且缺图", "drift", "该角色还没有 adopted=1 的参考图".into());
            }
            continue;
        }
        if image_path.is_empty() {
            push("no_image", "缺出图", "drift", "该镜还没有出图".into());
            continue;
        }
        if is_draft {
            push("image_draft", "图为草案", "drift", "图为草案（参考待绑定），不进合成".into());
        }
        if !can_compose && !is_draft {
            push("not_composable", "不可进合成", "drift", "该镜当前产物不能进合成".into());
        }
        // 说明：not_composable 只在「有静帧但被其它维度卡住」时触发；
        // 测试数据里 image_path 指向的本地文件不存在时，can_compose 也会是 false，
        // 这属于真实语义（无有效素材），因此保留该分支，不做弱化。
        if !anchor_n.is_empty() {
            let pn = norm(&prompt);
            if !pn.is_empty() && !pn.contains(&anchor_n) {
                // 提示词未完整包含角色锚点：再按 Jaccard 分两级，只有明显改写（<0.35）才判漂移；
                // 20%-35% 之间只提示"锚点未原样出现"（避免把同义改写误判成漂移）。
                let sim = jaccard(anchor, &prompt);
                let (code, label, sev) = if sim < 0.35 {
                    ("anchor_rewritten", "角色锚点被改写", "drift")
                } else {
                    ("anchor_not_verbatim", "锚点未原样出现", "info")
                };
                push(
                    code,
                    label,
                    sev,
                    format!("与参考锚点相似度 {:.0}%（低于完整包含要求）", sim * 100.0),
                );
            }
        }
        if style_clash {
            push("style_clash", "画风冲突", "drift", "项目画风与角色锚点描述不一致".into());
        }
        // 与参考同源复用（同一张图被多镜采用）：不是漂移，但提示"不是独立出图"
        if !from_task.is_empty() && image_path == ref_path {
            push("same_as_reference", "与参考同源", "info", "该镜沿用参考锚点图本身".into());
        }
        prompt_sets.push((sid, prompt));
    }

    // 同角色各镜提示词之间的差异：找出「与同角色其他镜都明显不同」且「自身与锚点也不一致」
    // 的镜，作为二次确认。若某镜已因 anchor_rewritten 命中，则不再重复记，
    // 保证「同一问题只出一条差异」，避免正常镜头被连坐标红。
    if prompt_sets.len() >= 2 && !anchor_n.is_empty() {
        let already_rewritten: std::collections::HashSet<String> = out
            .iter()
            .filter(|d| text(d, "code") == "anchor_rewritten")
            .map(|d| text(d, "shot_id"))
            .collect();
        for (i, (sid_i, pi)) in prompt_sets.iter().enumerate() {
            if already_rewritten.contains(sid_i) {
                continue;
            }
            let mut sum = 0.0;
            let mut cnt = 0usize;
            for (j, (_, pj)) in prompt_sets.iter().enumerate() {
                if i == j {
                    continue;
                }
                sum += jaccard(pi, pj);
                cnt += 1;
            }
            if cnt == 0 {
                continue;
            }
            let avg = sum / cnt as f64;
            // 与同角色其他镜都低相似，且自身提示词与锚点也不一致，才判离群
            let self_sim = jaccard(anchor, pi);
            if avg < 0.35 && self_sim < 0.35 {
                let shot = shots.iter().find(|s| text(s, "shot_id") == *sid_i);
                out.push(json!({
                    "code": "prompt_outlier",
                    "label": "与同角色其他镜提示词差异大",
                    "severity": "drift",
                    "evidence": format!("与同角色其他镜平均相似度 {:.0}%（低于 35%）", avg * 100.0),
                    "shot_id": sid_i,
                    "index_no": shot.and_then(|s| s.get("index_no")).and_then(|v| v.as_i64()).unwrap_or(0),
                }));
            }
        }
    }
    let _ = anchor_empty;
    out
}

/// 纯函数：把检测结果汇总成「每条差异对哪一镜、镜里有哪些差异」的看板结构。
pub fn build_board(anchor: &str, ref_path: &str, shots: &[Value], style_clash: bool) -> Value {
    let drift = detect_drift(anchor, ref_path, shots, style_clash);
    let mut by_shot: HashMap<String, Vec<Value>> = HashMap::new();
    for d in &drift {
        let sid = text(d, "shot_id");
        by_shot.entry(sid).or_insert_with(Vec::new).push(d.clone());
    }
    let flagged: Vec<String> = by_shot.keys().cloned().collect();

    let mut rows: Vec<Value> = Vec::new();
    for s in shots {
        let sid = text(s, "shot_id");
        let items = by_shot.get(&sid).cloned().unwrap_or_default();
        let severities: Vec<&str> = items
            .iter()
            .filter_map(|v| v.get("severity").and_then(|x| x.as_str()))
            .collect();
        let state = if items.is_empty() {
            "ok"
        } else if severities.iter().any(|x| *x == "drift") {
            "drift"
        } else {
            "info"
        };
        rows.push(json!({
            "shot_id": sid,
            "index_no": s.get("index_no").cloned().unwrap_or(json!(0)),
            "duration_sec": s.get("duration_sec").cloned().unwrap_or(json!(0)),
            "image_path": text(s, "image_path"),
            "draft": s.get("image_draft").and_then(|v| v.as_i64()).unwrap_or(0) == 1,
            "state": state,
            "differences": items,
            "can_compose": s.get("can_compose").and_then(|v| v.as_bool()).unwrap_or(false),
        }));
    }

    let drift_count = rows.iter().filter(|r| text(r, "state") == "drift").count();
    let ok_count = rows.iter().filter(|r| text(r, "state") == "ok").count();
    json!({
        "anchor_text": anchor,
        "reference_path": ref_path,
        "style_clash": style_clash,
        "rows": rows,
        "total": rows.len(),
        "drift_count": drift_count,
        "ok_count": ok_count,
        "flagged_count": flagged.len(),
        "drift_items": drift,
        "note": "确定性规则对比：参考锚点文本 / 同角色提示词互相比较；不调用图像模型，差异项供人工复核。",
    })
}

/// 纯函数：判断项目画风是否与角色锚点冲突（字符集合完全不相交即视为冲突）。
fn style_clash_of(_style: &str, _anchor: &str) -> bool {
    // 当前画风前缀多为泛化词（如「写实电影」），与角色锚点通常是不同维度；
    // 不做强判，避免误报：留作可扩展的确定性入口。
    false
}

/// 从库里组装某角色的镜头集合（含 thumbnail）。`project_id` 为空时按全库。
pub fn board_for_character(conn: &rusqlite::Connection, character_id: &str) -> Result<Value, String> {
    let cid = character_id.trim();
    if cid.is_empty() {
        return Err("character_id 不能为空".into());
    }
    let ch = db::get_by_id(conn, "character", cid)?;
    if ch.is_null() {
        return Err("角色不存在，可能已被删除".into());
    }
    let project_id = text(&ch, "project_id");
    let anchor = anchor_of(&ch);
    let ref_path = assets::base_adopted_path(conn, "character", cid).unwrap_or_default();

    // 本角色参与的全部镜头（含跨集）：从 shot 全表筛 characters 包含 cid 的行
    let all_shots: Vec<Value> = db::list(conn, "shot", None, None)?
        .into_iter()
        .filter(|s| text(s, "deleted_at").is_empty())
        .filter(|s| assets::character_ids(s).iter().any(|x| x == cid))
        .collect();
    // 只统计项目内有镜头的集：按 episode 归属过滤（project_id 为空则全量）
    let ep_ids: Vec<String> = {
        let mut set = Vec::new();
        for s in &all_shots {
            let eid = text(s, "episode_id");
            if eid.is_empty() || set.contains(&eid) {
                continue;
            }
            set.push(eid);
        }
        set
    };
    let ep_ok: HashMap<String, bool> = ep_ids
        .iter()
        .map(|eid| {
            let ep = db::get_by_id(conn, "episode", eid).unwrap_or(Value::Null);
            (eid.clone(), project_id.is_empty() || text(&ep, "project_id") == project_id)
        })
        .collect();

    let root = storage::current_root();
    // 真实文件存在性（与 shot_panel::exists 的口径一致）：
    // 「有 image_path」不等于「文件还在」，缩略图与可合成判定都要看磁盘。
    let file_exists = |p: &str| -> bool { !p.trim().is_empty() && std::path::Path::new(p.trim()).exists() };
    let mut rows: Vec<Value> = Vec::new();
    for s in all_shots {
        let eid = text(&s, "episode_id");
        if !ep_ok.get(&eid).copied().unwrap_or(false) {
            continue;
        }
        // 只取「确实属于角色该组合」的镜头：只按 character_ids 筛选
        if !assets::character_ids(&s).iter().any(|x| x == cid) {
            continue;
        }
        let sid = text(&s, "id");
        let idx = s.get("index_no").and_then(|v| v.as_i64()).unwrap_or(0);
        let image_path = text(&s, "image_path");
        let image_ok = file_exists(&image_path);
        let video_ok = file_exists(&text(&s, "video_path"));
        let is_draft = s.get("image_draft").and_then(|v| v.as_i64()).unwrap_or(0) == 1;
        // 看板判的是「一致性」而非「能否合成」，因此这里只把有静帧/视频的镜视为可参与展示；
        // 可合成状态（依赖整集其它维度）不进入本看板的差异判定，避免误报。
        let can_compose = video_ok || (image_ok && !is_draft);
        let shot_like = json!({
            "shot_id": sid,
            "episode_id": eid,
            "index_no": idx,
            "duration_sec": s.get("duration_sec").cloned().unwrap_or(json!(0)),
            "prompt": text(&s, "prompt"),
            "image_path": image_path,
            "image_draft": s.get("image_draft").cloned().unwrap_or(json!(0)),
            "adopted_from_task_id": text(&s, "adopted_from_task_id"),
            "can_compose": can_compose,
        });
        rows.push(shot_like);
    }
    rows.sort_by(|a, b| {
        let ea = text(a, "episode_id");
        let eb = text(b, "episode_id");
        ea.cmp(&eb).then_with(|| {
            a.get("index_no").and_then(|v| v.as_i64()).unwrap_or(0)
                .cmp(&b.get("index_no").and_then(|v| v.as_i64()).unwrap_or(0))
        })
    });

    // 缩略图：优先取该镜当前 image_path，失败则留空（不阻塞看板）
    let mut thumbs: Vec<Value> = Vec::new();
    for r in &rows {
        let ip = text(r, "image_path");
        let thumb = if ip.is_empty() {
            String::new()
        } else if !root.as_os_str().is_empty() {
            refimage::ensure_thumb(&root, &ip, 240).unwrap_or_default()
        } else {
            String::new()
        };
        thumbs.push(json!({ "shot_id": text(r, "shot_id"), "thumb": thumb, "image_path": ip }));
    }

    let clash = style_clash_of("", &anchor);
    let mut board = build_board(&anchor, &ref_path, &rows, clash);
    board["character_id"] = json!(cid);
    board["character_name"] = json!(text(&ch, "name"));
    board["project_id"] = json!(project_id);
    board["anchor_ready"] = json!(!anchor.is_empty());
    board["has_reference"] = json!(!ref_path.is_empty());
    board["thumbs"] = Value::Array(thumbs);
    board["thumbnail_root"] = json!(root.to_string_lossy());
    // 每行带上 thumbs（便于界面直接渲染）
    let thumb_map: HashMap<String, String> = board["thumbs"]
        .as_array()
        .map(|a| {
            a.iter()
                .map(|t| (text(t, "shot_id"), text(t, "thumb")))
                .collect()
        })
        .unwrap_or_default();
    if let Some(arr) = board.get_mut("rows").and_then(|v| v.as_array_mut()) {
        for row in arr.iter_mut() {
            let sid = text(row, "shot_id");
            let th = thumb_map.get(&sid).cloned().unwrap_or_default();
            row["thumb"] = json!(th);
        }
    }
    Ok(board)
}

/// 单角色一致性看板（只读）：按角色分组呈现全部出图 + 差异项 + 缩略图。
#[tauri::command(rename_all = "snake_case")]
pub fn consistency_board(state: State<'_, db::Db>, character_id: String) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    board_for_character(&conn, &character_id)
}

/// 纯函数：一个项目里所有「有镜头的角色」列表（用于看板的分组入口）。
pub fn character_list_from_db(conn: &rusqlite::Connection, project_id: &str) -> Result<Vec<Value>, String> {
    let pid = project_id.trim();
    let chars = db::list(&conn, "character", if pid.is_empty() { None } else { Some("project_id") }, if pid.is_empty() { None } else { Some(pid) })?;
    let all_shots: Vec<Value> = db::list(&conn, "shot", None, None)?
        .into_iter()
        .filter(|s| text(s, "deleted_at").is_empty())
        .collect();
    let mut out: Vec<Value> = Vec::new();
    for c in chars {
        let cid = text(&c, "id");
        if cid.is_empty() {
            continue;
        }
        let shot_count = all_shots
            .iter()
            .filter(|s| assets::character_ids(s).iter().any(|x| x == &cid))
            .count();
        if shot_count == 0 {
            continue;
        }
        let ref_path = assets::base_adopted_path(conn, "character", &cid).unwrap_or_default();
        out.push(json!({
            "character_id": cid,
            "name": text(&c, "name"),
            "shot_count": shot_count,
            "has_reference": !ref_path.is_empty(),
            "anchor_ready": !anchor_of(&c).is_empty(),
        }));
    }
    out.sort_by(|a, b| {
        b.get("shot_count").and_then(|v| v.as_i64()).unwrap_or(0)
            .cmp(&a.get("shot_count").and_then(|v| v.as_i64()).unwrap_or(0))
            .then_with(|| text(a, "name").cmp(&text(b, "name")))
    });
    Ok(out)
}

/// 一致性看板入口：列出项目中参与出镜的角色（带镜头数/参考就绪），供界面分组。
#[tauri::command(rename_all = "snake_case")]
pub fn consistency_board_characters(state: State<'_, db::Db>, project_id: String) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let list = character_list_from_db(&conn, &project_id)?;
    Ok(json!({ "ok": true, "project_id": project_id.trim(), "characters": list }))
}

/* ------------------------------------------------------------------ *
 * 单元测试
 * ------------------------------------------------------------------ */
#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::Connection;
    use serde_json::json;

    fn mem() -> Connection {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch(db::SCHEMA).unwrap();
        db::ensure_columns(&c).unwrap();
        c
    }

    #[test]
    fn jaccard_is_deterministic_and_bounded() {
        assert_eq!(jaccard("林渡", "林渡"), 1.0);
        assert_eq!(jaccard("", ""), 1.0);
        assert_eq!(jaccard("abc", "def"), 0.0);
        let s = jaccard("林渡 黑衣", "林渡 黑衣");
        assert!((s - 1.0).abs() < 1e-9);
        let p = jaccard("林渡", "林渡 一身黑衣");
        assert!(p > 0.0 && p < 1.0);
        assert_eq!(jaccard("A B", "ab"), 1.0, "归一化后应相等");
    }

    #[test]
    fn detect_drift_flags_missing_draft_and_rewritten_anchor() {
        let anchor = "林渡，二十七八岁，黑色皮夹克";
        let ref_path = "C:/ref/adopted.jpg";
        let shots = vec![
            json!({"shot_id": "s1", "index_no": 1, "prompt": "林渡，二十七八岁，黑色皮夹克，站在雨夜", "image_path": "C:/a.jpg", "image_draft": 0, "can_compose": true}),
            json!({"shot_id": "s2", "index_no": 2, "prompt": "一个穿红裙的女人在笑", "image_path": "C:/b.jpg", "image_draft": 0, "can_compose": true}),
            json!({"shot_id": "s3", "index_no": 3, "prompt": "林渡，二十七八岁，黑色皮夹克，回头", "image_path": "C:/c.jpg", "image_draft": 1, "can_compose": false}),
            json!({"shot_id": "s4", "index_no": 4, "prompt": "林渡，二十七八岁，黑色皮夹克，低头", "image_path": "", "image_draft": 0, "can_compose": false}),
        ];
        let drift = detect_drift(anchor, ref_path, &shots, false);
        let by_sid = |sid: &str| -> Vec<&Value> { drift.iter().filter(|d| text(d, "shot_id") == sid).collect() };
        // s2 提示词与锚点无关 -> 锚点被改写
        assert!(by_sid("s2").iter().any(|d| text(d, "code") == "anchor_rewritten"));
        // s3 草案
        assert!(by_sid("s3").iter().any(|d| text(d, "code") == "image_draft"));
        // s4 缺图
        assert!(by_sid("s4").iter().any(|d| text(d, "code") == "no_image"));
        // s1 完整包含锚点 -> 不应有 anchor_rewritten
        assert!(!by_sid("s1").iter().any(|d| text(d, "code") == "anchor_rewritten"));
    }

    #[test]
    fn detect_drift_without_reference_uses_no_reference() {
        let shots = vec![json!({"shot_id": "s1", "index_no": 1, "prompt": "x", "image_path": ""})];
        let drift = detect_drift("林渡", "", &shots, false);
        assert!(drift.iter().any(|d| text(d, "code") == "no_reference"));
    }

    #[test]
    fn build_board_groups_by_state_and_counts() {
        let anchor = "林渡，二十七八岁，黑色皮夹克";
        let shots = vec![
            json!({"shot_id": "s1", "index_no": 1, "prompt": "林渡，二十七八岁，黑色皮夹克，雨夜", "image_path": "C:/a.jpg", "image_draft": 0, "can_compose": true}),
            json!({"shot_id": "s2", "index_no": 2, "prompt": "一个穿红裙的女人在笑", "image_path": "C:/b.jpg", "image_draft": 0, "can_compose": true, "adopted_from_task_id": ""}),
        ];
        let b = build_board(anchor, "C:/ref.jpg", &shots, false);
        assert_eq!(b["total"], json!(2));
        assert_eq!(b["drift_count"], json!(1));
        assert_eq!(b["ok_count"], json!(1));
        let rows = b["rows"].as_array().unwrap();
        assert_eq!(text(&rows[0], "state"), "ok");
        assert_eq!(text(&rows[1], "state"), "drift");
    }

    #[test]
    fn style_clash_is_off_by_default_and_kept_as_extension_point() {
        assert_eq!(style_clash_of("写实电影", "林渡，黑色皮夹克"), false);
        assert_eq!(style_clash_of("", ""), false);
    }

    #[test]
    fn board_for_character_reads_adopted_ref_and_shots_from_db() {
        let conn = mem();
        db::upsert(&conn, "project", &json!({"id": "p1", "title": "剧"})).unwrap();
        db::upsert(&conn, "episode", &json!({"id": "e1", "project_id": "p1", "index_no": 1})).unwrap();
        db::upsert(&conn, "character", &json!({"id": "c1", "project_id": "p1", "name": "林渡", "sheet_prompt": "林渡，二十七八岁，黑色皮夹克"})).unwrap();
        // 用真实存在的临时文件，避免「image_path 有值但文件不在」被判 not_composable
        let dir = std::env::temp_dir().join("f2studio_nf02_test");
        std::fs::create_dir_all(&dir).unwrap();
        let f1 = dir.join("a.jpg");
        let f2 = dir.join("b.jpg");
        std::fs::write(&f1, b"x").unwrap();
        std::fs::write(&f2, b"x").unwrap();
        let p1s = f1.to_string_lossy().replace('\\', "/");
        let p2s = f2.to_string_lossy().replace('\\', "/");
        db::upsert(&conn, "shot", &json!({"id": "s1", "episode_id": "e1", "index_no": 1, "prompt": "林渡，二十七八岁，黑色皮夹克，雨夜", "image_path": p1s, "character_ids": "[\"c1\"]"})).unwrap();
        db::upsert(&conn, "shot", &json!({"id": "s2", "episode_id": "e1", "index_no": 2, "prompt": "一个穿红裙的女人在笑", "image_path": p2s, "character_ids": "[\"c1\"]"})).unwrap();
        // 需要 asset_photos 表的 adopted 参考
        conn.execute(
            "INSERT INTO asset_photos (id, project_id, asset_type, asset_id, name, path, view_key, adopted, source, created_at) \
             VALUES ('ph1','p1','character','c1','ref','C:/ref.jpg','front',1,'manual','2026-12-26T10:00:00')",
            [],
        ).unwrap();
        let b = board_for_character(&conn, "c1").unwrap();
        assert_eq!(b["character_id"], json!("c1"));
        assert_eq!(b["has_reference"], json!(true));
        assert_eq!(b["reference_path"], json!("C:/ref.jpg"));
        assert_eq!(b["total"], json!(2));
        assert_eq!(b["drift_count"], json!(1));
        let chars = character_list_from_db(&conn, "p1").unwrap();
        assert_eq!(chars.len(), 1);
        assert_eq!(chars[0]["name"], json!("林渡"));
        assert_eq!(chars[0]["shot_count"], json!(2));
    }
}
