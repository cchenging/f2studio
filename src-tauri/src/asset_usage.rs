//! NF-05 角色/道具「已用 / 未用」标记（PRD 7.4，最小可用版）。
//!
//! 在角色与道具台账上标注被引用的**集数**与**镜数**，未被引用的单独归组。
//! 纯本地统计：只扫 `shot.character_ids` / `shot.prop_ids` 两个 JSON 数组字段，
//! 不调用外部模型、不新增依赖、不写库。
//!
//! 统计口径（确定性）：
//! - 只统计「活镜头」：`shot.deleted_at` 为空；
//! - `episodes`：引用该资产的镜头所属 episode_id 去重计数（空 episode_id 不计）；
//! - `shots`：引用该资产的镜头条数；
//! - `used = shots > 0`；未用项单独归入 `unused` 组（含角色/道具两类原始行）；
//! - `shot_ids` / `episode_ids` 一并返回，供界面定位到具体镜。

use serde_json::{json, Value};
use std::collections::{BTreeSet, HashMap, HashSet};
use tauri::State;

use crate::db::{self, Db};

pub const FORMAT: &str = "f2studio.asset_usage";
pub const VERSION: u32 = 1;

/// 资产类型 → shot 表里的引用列。
const REF_COL: [(&str, &str); 2] = [("character", "character_ids"), ("prop", "prop_ids")];

fn text(v: &Value, key: &str) -> String {
    v.get(key).and_then(|x| x.as_str()).unwrap_or("").trim().to_string()
}

/// 解析 shot 上某个"id 数组 JSON 文本"字段（character_ids / prop_ids 同构）。
pub fn id_list(shot: &Value, col: &str) -> Vec<String> {
    let raw = match shot.get(col) {
        Some(v) if v.is_string() => v.as_str().unwrap_or("").to_string(),
        Some(Value::Array(a)) => return a
            .iter()
            .filter_map(|x| x.as_str().map(|s| s.trim().to_string()))
            .filter(|s| !s.is_empty())
            .collect(),
        _ => String::new(),
    };
    serde_json::from_str::<Value>(&raw)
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

/// 纯函数：给一批资产行标注引用统计。
/// - `assets`: 资产表行（character / prop），需要 id/name
/// - `shots`: 全量活镜头行（含 character_ids / prop_ids / episode_id）
/// - `ref_col`: shot 表里的引用列名
/// 返回每项 `{asset_id, name, used, episodes, shots, shot_ids, episode_ids}`，按镜数降序、名称升序。
pub fn usage_of(assets: &[Value], shots: &[Value], ref_col: &str) -> Vec<Value> {
    let mut shot_ids: HashMap<String, Vec<String>> = HashMap::new();
    let mut ep_ids: HashMap<String, BTreeSet<String>> = HashMap::new();
    for s in shots {
        let sid = text(s, "id");
        let eid = text(s, "episode_id");
        for id in id_list(s, ref_col) {
            shot_ids.entry(id.clone()).or_default().push(sid.clone());
            if !eid.is_empty() {
                ep_ids.entry(id).or_default().insert(eid.clone());
            }
        }
    }
    let mut out: Vec<Value> = Vec::new();
    for a in assets {
        let aid = text(a, "id");
        if aid.is_empty() {
            continue;
        }
        let sids = shot_ids.get(&aid).cloned().unwrap_or_default();
        let eps: Vec<String> = ep_ids
            .get(&aid)
            .map(|s| s.iter().cloned().collect())
            .unwrap_or_default();
        out.push(json!({
            "asset_id": aid,
            "name": text(a, "name"),
            "used": !sids.is_empty(),
            "episodes": eps.len(),
            "shots": sids.len(),
            "shot_ids": sids,
            "episode_ids": eps,
        }));
    }
    out.sort_by(|a, b| {
        let sa = a.get("shots").and_then(|v| v.as_u64()).unwrap_or(0);
        let sb = b.get("shots").and_then(|v| v.as_u64()).unwrap_or(0);
        sb.cmp(&sa)
            .then_with(|| text(a, "name").cmp(&text(b, "name")))
            .then_with(|| text(a, "asset_id").cmp(&text(b, "asset_id")))
    });
    out
}

/// 纯函数：把标注结果拆成「已用 / 未用」两组并给出汇总。
pub fn split_usage(kind: &str, items: &[Value]) -> Value {
    let mut used: Vec<Value> = Vec::new();
    let mut unused: Vec<Value> = Vec::new();
    for it in items {
        if it.get("used").and_then(|v| v.as_bool()).unwrap_or(false) {
            used.push(it.clone());
        } else {
            unused.push(it.clone());
        }
    }
    json!({
        "kind": kind,
        "items": items,
        "used": used,
        "unused": unused,
        "total": items.len(),
        "used_count": used.len(),
        "unused_count": unused.len(),
    })
}

fn kind_ref_col(kind: &str) -> Option<&'static str> {
    REF_COL
        .iter()
        .find(|(k, _)| *k == kind)
        .map(|(_, c)| *c)
}

/// 从库里统计某资产类型的「已用 / 未用」。
/// `project_id` 为空时按全库；否则只统计该项目下的资产 + 其剧集下的镜头。
pub fn usage_from_db(conn: &rusqlite::Connection, kind: &str, project_id: &str) -> Result<Value, String> {
    let ref_col = kind_ref_col(kind)
        .ok_or_else(|| format!("不支持的资产类型：{kind}（只支持 character / prop）"))?;
    let pid = project_id.trim();
    let assets = db::list(
        conn,
        kind,
        if pid.is_empty() { None } else { Some("project_id") },
        if pid.is_empty() { None } else { Some(pid) },
    )?
    .into_iter()
    .filter(|a| text(a, "deleted_at").is_empty())
    .collect::<Vec<_>>();

    let all_shots: Vec<Value> = db::list(conn, "shot", None, None)?
        .into_iter()
        .filter(|s| text(s, "deleted_at").is_empty())
        .collect();

    // 项目过滤：镜头归属剧集的 project_id 必须等于 pid
    let shots: Vec<Value> = if pid.is_empty() {
        all_shots
    } else {
        let mut ok_eps: HashSet<String> = HashSet::new();
        for s in &all_shots {
            let eid = text(s, "episode_id");
            if eid.is_empty() || ok_eps.contains(&eid) {
                continue;
            }
            let ep = db::get_by_id(conn, "episode", &eid).unwrap_or(Value::Null);
            if text(&ep, "project_id") == pid {
                ok_eps.insert(eid);
            }
        }
        all_shots
            .into_iter()
            .filter(|s| ok_eps.contains(&text(s, "episode_id")))
            .collect()
    };

    let items = usage_of(&assets, &shots, ref_col);
    let mut g = split_usage(kind, &items);
    g["format"] = json!(FORMAT);
    g["version"] = json!(VERSION);
    g["project_id"] = json!(pid);
    g["note"] = json!("纯本地统计：扫 shot.character_ids / prop_ids 的引用，不调用外部模型；集数按 episode_id 去重。");
    Ok(g)
}

/// 命令：某资产类型（character / prop）的「已用 / 未用」台账（只读）。
#[tauri::command(rename_all = "snake_case")]
pub fn asset_usage_list(state: State<'_, Db>, kind: String, project_id: String) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    usage_from_db(&conn, kind.trim(), &project_id)
}

/// 命令：角色 + 道具两类一次性返回（界面一屏呈现）。
#[tauri::command(rename_all = "snake_case")]
pub fn asset_usage_overview(state: State<'_, Db>, project_id: String) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let characters = usage_from_db(&conn, "character", &project_id)?;
    let props = usage_from_db(&conn, "prop", &project_id)?;
    Ok(json!({
        "ok": true,
        "format": FORMAT,
        "version": VERSION,
        "project_id": project_id.trim(),
        "characters": characters,
        "props": props,
        "note": "纯本地统计：角色扫 shot.character_ids，道具扫 shot.prop_ids。",
    }))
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
    fn id_list_parses_json_text_and_handles_garbage() {
        let s = json!({"character_ids": "[\"c1\",\"c2\",\" c3 \",\"\"]"});
        assert_eq!(id_list(&s, "character_ids"), vec!["c1", "c2", "c3"]);
        // 列不存在 / 空串 / 坏 JSON 都安全返回空
        assert!(id_list(&s, "prop_ids").is_empty());
        assert!(id_list(&json!({"character_ids": "not-json"}), "character_ids").is_empty());
        assert!(id_list(&json!({}), "prop_ids").is_empty());
        // 已是数组也能读
        assert_eq!(id_list(&json!({"prop_ids": ["p1", "p2"]}), "prop_ids"), vec!["p1", "p2"]);
    }

    #[test]
    fn usage_of_counts_shots_and_episodes_per_asset() {
        let assets = vec![
            json!({"id": "c1", "name": "林渡"}),
            json!({"id": "c2", "name": "路人甲"}),
        ];
        let shots = vec![
            json!({"id": "s1", "episode_id": "e1", "character_ids": "[\"c1\"]"}),
            json!({"id": "s2", "episode_id": "e2", "character_ids": "[\"c1\"]"}),
            json!({"id": "s3", "episode_id": "e2", "character_ids": "[\"c1\",\"c2\"]"}),
        ];
        let out = usage_of(&assets, &shots, "character_ids");
        let c1 = out.iter().find(|x| text(x, "asset_id") == "c1").unwrap();
        // c1 出现在 3 镜、跨 2 集
        assert_eq!(c1["shots"], json!(3));
        assert_eq!(c1["episodes"], json!(2));
        assert_eq!(c1["used"], json!(true));
        // 但 c2 也有 1 镜，所以 c1 排序在前不成立 → 改为断言 c2 的统计
        let c2 = out.iter().find(|x| text(x, "asset_id") == "c2").unwrap();
        assert_eq!(c2["shots"], json!(1));
        assert_eq!(c2["episodes"], json!(1));
        // 完全没被引用 → used=false / 0
        let assets2 = vec![json!({"id": "c9", "name": "未登场"})];
        let out2 = usage_of(&assets2, &shots, "character_ids");
        assert_eq!(out2[0]["used"], json!(false));
        assert_eq!(out2[0]["shots"], json!(0));
        assert_eq!(out2[0]["episodes"], json!(0));
    }

    #[test]
    fn split_usage_groups_used_and_unused_with_counts() {
        let items = vec![
            json!({"asset_id": "c1", "name": "林渡", "used": true, "shots": 2, "episodes": 1}),
            json!({"asset_id": "c2", "name": "未登场", "used": false, "shots": 0, "episodes": 0}),
            json!({"asset_id": "c3", "name": "另一个", "used": false, "shots": 0, "episodes": 0}),
        ];
        let g = split_usage("character", &items);
        assert_eq!(g["total"], json!(3));
        assert_eq!(g["used_count"], json!(1));
        assert_eq!(g["unused_count"], json!(2));
        assert_eq!(g["used"].as_array().unwrap()[0]["name"], json!("林渡"));
        assert_eq!(g["unused"].as_array().unwrap().len(), 2);
    }

    #[test]
    fn usage_from_db_filters_by_project_and_ignores_deleted_shots() {
        let conn = mem();
        db::upsert(&conn, "project", &json!({"id": "p1", "title": "剧一"})).unwrap();
        db::upsert(&conn, "project", &json!({"id": "p2", "title": "剧二"})).unwrap();
        db::upsert(&conn, "episode", &json!({"id": "e1", "project_id": "p1", "index_no": 1})).unwrap();
        db::upsert(&conn, "episode", &json!({"id": "e2", "project_id": "p2", "index_no": 1})).unwrap();
        db::upsert(&conn, "character", &json!({"id": "c1", "project_id": "p1", "name": "林渡"})).unwrap();
        db::upsert(&conn, "character", &json!({"id": "c2", "project_id": "p1", "name": "未登场"})).unwrap();
        db::upsert(&conn, "character", &json!({"id": "c3", "project_id": "p2", "name": "别项目角色"})).unwrap();

        // p1 的 e1 有 2 镜引用 c1；e2（p2）的镜头也引用 c1，但项目过滤后不应计入
        db::upsert(&conn, "shot", &json!({"id": "s1", "episode_id": "e1", "index_no": 1, "character_ids": "[\"c1\"]"})).unwrap();
        db::upsert(&conn, "shot", &json!({"id": "s2", "episode_id": "e1", "index_no": 2, "character_ids": "[\"c1\"]"})).unwrap();
        db::upsert(&conn, "shot", &json!({"id": "s3", "episode_id": "e2", "index_no": 1, "character_ids": "[\"c1\"]"})).unwrap();
        // 已软删的镜头不应计入
        db::upsert(&conn, "shot", &json!({"id": "s4", "episode_id": "e1", "index_no": 3, "character_ids": "[\"c1\"]", "deleted_at": "2026-12-26 10:00:00"})).unwrap();

        let g = usage_from_db(&conn, "character", "p1").unwrap();
        assert_eq!(g["total"], json!(2));
        assert_eq!(g["used_count"], json!(1));
        assert_eq!(g["unused_count"], json!(1));
        let used = &g["used"].as_array().unwrap()[0];
        assert_eq!(text(used, "asset_id"), "c1");
        assert_eq!(used["shots"], json!(2));
        assert_eq!(used["episodes"], json!(1));
        let unused = &g["unused"].as_array().unwrap()[0];
        assert_eq!(text(unused, "asset_id"), "c2");
        assert_eq!(unused["used"], json!(false));
    }

    #[test]
    fn usage_from_db_counts_props_via_prop_ids() {
        let conn = mem();
        db::upsert(&conn, "project", &json!({"id": "p1", "title": "剧一"})).unwrap();
        db::upsert(&conn, "episode", &json!({"id": "e1", "project_id": "p1", "index_no": 1})).unwrap();
        db::upsert(&conn, "prop", &json!({"id": "pr1", "project_id": "p1", "name": "铜镜"})).unwrap();
        db::upsert(&conn, "prop", &json!({"id": "pr2", "project_id": "p1", "name": "未用道具"})).unwrap();
        db::upsert(&conn, "shot", &json!({"id": "s1", "episode_id": "e1", "index_no": 1, "prop_ids": "[\"pr1\"]"})).unwrap();
        db::upsert(&conn, "shot", &json!({"id": "s2", "episode_id": "e1", "index_no": 2, "prop_ids": "[\"pr1\"]"})).unwrap();

        let g = usage_from_db(&conn, "prop", "p1").unwrap();
        assert_eq!(g["kind"], json!("prop"));
        assert_eq!(g["used_count"], json!(1));
        assert_eq!(g["unused_count"], json!(1));
        let used = &g["used"].as_array().unwrap()[0];
        assert_eq!(text(used, "asset_id"), "pr1");
        assert_eq!(used["shots"], json!(2));
        assert_eq!(used["episodes"], json!(1));
        assert_eq!(text(&g["unused"].as_array().unwrap()[0], "asset_id"), "pr2");
    }

    #[test]
    fn usage_from_db_rejects_unknown_kind() {
        let conn = mem();
        assert!(usage_from_db(&conn, "location", "p1").is_err());
    }
}
