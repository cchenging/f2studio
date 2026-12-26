//! G-24 项目数据洞察（最小可用版，PRD 6.4）。
//!
//! 单集累计统计，全部复用 `cost.rs` 的累计口径与 `job` / `shot` 表，不新增服务与表：
//! - 调用次数 / 失败率：直接复用 `cost::episode_summary_value`（含 scope 归属三条路）
//! - 单集耗时：本集任务 `started_at → finished_at` 的跨度总和（含串行/并发重叠口径说明），
//!   并按本集 `shot.duration_sec` 之和给「成片时长参考」
//! - 素材复用率：本集镜头中复用同一素材路径（image_path / video_path / adopted_from_task_id）
//!   的镜头占比；0 镜时为 0，单镜不重复即 0%
//!
//! 费用相关字段沿用「估算值」口径，不承诺与实际账单一致。

use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use tauri::State;

use crate::cost;
use crate::db::{self, Db};

fn text(v: &Value, key: &str) -> String {
    v.get(key).and_then(|x| x.as_str()).unwrap_or("").trim().to_string()
}

fn round2(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

fn parse_ts(s: &str) -> Option<i64> {
    let s = s.trim();
    if s.is_empty() { return None; }
    chrono::DateTime::parse_from_rfc3339(s)
        .ok()
        .map(|d| d.timestamp_millis())
        .or_else(|| chrono::NaiveDateTime::parse_from_str(s, "%Y-%m-%dT%H:%M:%S%.f")
            .ok()
            .map(|d| d.and_utc().timestamp_millis()))
        .or_else(|| chrono::NaiveDateTime::parse_from_str(s, "%Y-%m-%dT%H:%M:%S")
            .ok()
            .map(|d| d.and_utc().timestamp_millis()))
}

/// 纯函数：任务耗时（秒）。缺 started_at / finished_at 或时间倒置均记 0，不伪造。
fn job_secs(row: &Value) -> f64 {
    let start = parse_ts(&text(row, "started_at")).or_else(|| parse_ts(&text(row, "created_at")));
    let Some(t0) = start else { return 0.0 };
    let end = parse_ts(&text(row, "finished_at"));
    let Some(t1) = end else { return 0.0 };
    let ms = (t1 - t0).max(0);
    round2(ms as f64 / 1000.0)
}

/// 纯函数：由本集任务列表算累计耗时与已计时任务数。
pub fn duration_of(jobs: &[Value]) -> (f64, usize) {
    let mut total = 0.0;
    let mut timed = 0usize;
    for j in jobs {
        let s = job_secs(j);
        if s > 0.0 {
            total += s;
            timed += 1;
        }
    }
    (round2(total), timed)
}

fn asset_key(s: &Value) -> String {
    for k in ["image_path", "video_path", "adopted_from_task_id"] {
        let v = text(s, k);
        if !v.is_empty() {
            return v;
        }
    }
    String::new()
}

/// 纯函数：素材复用统计。
/// key 取 `image_path` / `video_path` / `adopted_from_task_id` 中的有效值（优先产物路径），
/// 同一 key 被本集 ≥2 镜采用即算一次复用；返回被复用的镜头数、复用素材种数与占比。
pub fn reuse_of(shots: &[Value]) -> (usize, usize, f64) {
    let mut freq: HashMap<String, usize> = HashMap::new();
    for s in shots {
        let key = asset_key(s);
        if !key.is_empty() {
            *freq.entry(key).or_insert(0) += 1;
        }
    }
    let shared_keys: HashSet<String> = freq.iter().filter(|(_, n)| **n >= 2).map(|(k, _)| k.clone()).collect();
    let mut reused = 0usize;
    for s in shots {
        let key = asset_key(s);
        if !key.is_empty() && shared_keys.contains(&key) {
            reused += 1;
        }
    }
    let pct = if shots.is_empty() { 0.0 } else { round2(reused as f64 * 100.0 / shots.len() as f64) };
    (reused, shared_keys.len(), pct)
}

/// 纯函数：由 cost 汇总 + 任务列表 + 镜头列表组装单集洞察 JSON。
pub fn insight_json(summary: &Value, jobs: &[Value], shots: &[Value]) -> Value {
    let calls = summary.get("calls").and_then(|v| v.as_i64()).unwrap_or(0);
    let failed = summary.get("failed").and_then(|v| v.as_i64()).unwrap_or(0);
    let completed = summary.get("completed").and_then(|v| v.as_i64()).unwrap_or(0);
    let fail_rate = if calls > 0 { round2(failed as f64 * 100.0 / calls as f64) } else { 0.0 };
    let (elapsed_sec, timed_jobs) = duration_of(jobs);
    let (reused_shots, shared_assets, reuse_pct) = reuse_of(shots);
    let planned_sec: f64 = round2(shots.iter().filter_map(|s| {
        s.get("duration_sec").and_then(|v| v.as_f64())
    }).sum());

    json!({
        "scope": "episode",
        "episode_id": text(summary, "id"),
        "calls": calls,
        "completed": completed,
        "failed": failed,
        "fail_rate_pct": fail_rate,
        "elapsed_sec": elapsed_sec,
        "timed_jobs": timed_jobs,
        "estimated_cost": summary.get("estimated_cost").cloned().unwrap_or(json!(0)),
        "cost_label": summary.get("cost_label").cloned().unwrap_or(json!("¥0.00")),
        "estimate": true,
        "shot_count": shots.len(),
        "planned_duration_sec": planned_sec,
        "reused_shots": reused_shots,
        "shared_assets": shared_assets,
        "reuse_rate_pct": reuse_pct,
        "note": "估算口径：费用按通道配置单价估算；耗时为任务 started_at→finished_at 累计（并发任务会重叠计）；复用率按本集多镜共用同一产物/任务计。",
    })
}

/// 底层纯函数：从库里直接算单集洞察，便于单测与复用。
pub fn episode_insight_value(conn: &rusqlite::Connection, episode_id: &str) -> Result<Value, String> {
    let eid = episode_id.trim();
    if eid.is_empty() {
        return Err("episode_id 不能为空".into());
    }
    let summary = cost::episode_summary_value(conn, eid)?;
    let shots = db::list(conn, "shot", Some("episode_id"), Some(eid))?;
    let jobs = db::list(conn, "job", None, None)?
        .into_iter()
        .filter(|j| {
            let ep = text(j, "episode_id");
            let s_ep = text(j, "scope_episode_id");
            let sid = text(j, "shot_id");
            ep == eid
                || s_ep == eid
                || (!sid.is_empty()
                    && shots.iter().any(|s| text(s, "id") == sid && text(s, "episode_id") == eid))
        })
        .collect::<Vec<_>>();
    Ok(insight_json(&summary, &jobs, &shots))
}

/// 单集累计数据洞察（PRD 6.4 / G-24）。
#[tauri::command(rename_all = "snake_case")]
pub fn insight_episode(state: State<'_, Db>, episode_id: String) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    episode_insight_value(&conn, &episode_id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::Connection;

    fn mem() -> Connection {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch(db::SCHEMA).unwrap();
        db::ensure_columns(&c).unwrap();
        c
    }

    #[test]
    fn duration_of_sums_valid_spans_and_skips_invalid() {
        let jobs = vec![
            json!({"started_at": "2026-12-26T10:00:00.000", "finished_at": "2026-12-26T10:00:12.500"}),
            json!({"started_at": "2026-12-26T10:00:05", "finished_at": "2026-12-26T10:00:09"}),
            json!({"started_at": "2026-12-26T10:00:01", "finished_at": "2026-12-26T09:00:01"}),
            json!({"started_at": "2026-12-26T10:00:01"}),
        ];
        assert_eq!(duration_of(&jobs), (16.5, 2));
        assert_eq!(duration_of(&[]), (0.0, 0));
    }

    #[test]
    fn reuse_of_counts_only_assets_shared_by_two_or_more_shots() {
        let shots = vec![
            json!({"image_path": "a.png", "duration_sec": 3}),
            json!({"image_path": "a.png", "duration_sec": 4}),
            json!({"adopted_from_task_id": "t1", "duration_sec": 2}),
            json!({"adopted_from_task_id": "t1", "duration_sec": 5}),
            json!({"image_path": "b.png", "duration_sec": 3}),
        ];
        assert_eq!(reuse_of(&shots), (4, 2, 80.0));
        assert_eq!(reuse_of(&[]), (0, 0, 0.0));
        assert_eq!(reuse_of(&[json!({"image_path": "a.png"})]), (0, 0, 0.0));
    }

    #[test]
    fn insight_from_db_uses_cost_scope_and_reuses_shots() {
        let conn = mem();
        db::upsert(&conn, "project", &json!({"id": "p1", "title": "剧", "episode_budget": 100.0})).unwrap();
        db::upsert(&conn, "episode", &json!({"id": "other", "project_id": "p1", "index_no": 2})).unwrap();
        db::upsert(&conn, "episode", &json!({"id": "e1", "project_id": "p1", "index_no": 1})).unwrap();
        db::upsert(&conn, "shot", &json!({"id": "s1", "episode_id": "e1", "index_no": 1, "image_path": "a.png", "duration_sec": 3})).unwrap();
        db::upsert(&conn, "shot", &json!({"id": "s2", "episode_id": "e1", "index_no": 2, "image_path": "a.png", "duration_sec": 4})).unwrap();
        db::upsert(&conn, "job", &json!({
            "id": "j1", "episode_id": "e1", "status": "completed", "cost": 1.5,
            "started_at": "2026-12-26T10:00:00.000", "finished_at": "2026-12-26T10:00:10.000"
        })).unwrap();
        db::upsert(&conn, "job", &json!({
            "id": "j2", "scope_episode_id": "e1", "status": "failed", "cost": 0,
            "started_at": "2026-12-26T10:00:02.000", "finished_at": "2026-12-26T10:00:05.000"
        })).unwrap();
        db::upsert(&conn, "job", &json!({"id": "j3", "episode_id": "other", "status": "completed", "cost": 9.0})).unwrap();

        let v = episode_insight_value(&conn, "e1").unwrap();
        assert_eq!(v["calls"], 2);
        assert_eq!(v["failed"], 1);
        assert_eq!(v["fail_rate_pct"], 50.0);
        assert_eq!(v["elapsed_sec"], 13.0);
        assert_eq!(v["reuse_rate_pct"], 100.0);
        assert_eq!(v["planned_duration_sec"], 7.0);
        assert_eq!(v["estimate"], true);
    }

    #[test]
    fn empty_episode_returns_zero_without_division_by_zero() {
        let conn = mem();
        db::upsert(&conn, "project", &json!({"id": "p1", "title": "剧"})).unwrap();
        db::upsert(&conn, "episode", &json!({"id": "e1", "project_id": "p1"})).unwrap();
        let v = episode_insight_value(&conn, "e1").unwrap();
        assert_eq!(v["calls"], 0);
        assert_eq!(v["fail_rate_pct"], 0.0);
        assert_eq!(v["reuse_rate_pct"], 0.0);
        assert_eq!(v["elapsed_sec"], 0.0);
    }
}
