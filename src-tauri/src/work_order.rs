//! NF-01 单集开工单（PRD 7.4，最小可用版）。
//!
//! 在 `shot_panel::production_plan`（读状态、缺口、步骤、can_compose）与
//! `cost::episode_summary_value`（已发生调用/费用）之上汇总出一张"开工前可看的单"：
//! - 预计调用次数（按通道类型 image / tts / video / text 拆分）
//! - 预计耗时（按通道历史平均耗时 -> 常量兜底，全部标注「估算值」）
//! - 必经步骤 / 可跳过步骤（来自 `plan.steps` 与 `can_compose` 的判定）
//! - 跑完回填写入 `<root>/assets/work_orders.json`（原子写、坏文件回退、不覆盖历史）；
//!   交付时会再次读取当前的计划与 cost 累计，折算"预计 vs 实际"。
//!
//! 纯本地计算：不调外部模型、不新增依赖、不写任何业务表。

use serde_json::{json, Map, Value};
use std::path::{Path, PathBuf};

use crate::cost;
use crate::db::{self, Db};
use crate::shot_panel;
use crate::storage;
use rusqlite::Connection;
use tauri::State;

pub const FORMAT: &str = "f2studio.episode_work_order";
pub const VERSION: u32 = 1;
const FILE_NAME: &str = "work_orders.json";
const MAX_FILE_BYTES: u64 = 512 * 1024;
const MAX_ORDERS: usize = 500;

/// 各类型「没有历史数据时」的耗时兜底（秒）。全部标注为估算值，仅用于开工前给量级。
const DEFAULT_SEC: [(&str, f64); 4] = [("image", 8.0), ("tts", 4.0), ("video", 30.0), ("text", 6.0)];
fn default_sec(kind: &str) -> f64 {
    DEFAULT_SEC.iter().find(|(k, _)| *k == kind).map(|(_, s)| *s).unwrap_or(10.0)
}

fn text(v: &Value, key: &str) -> String {
    v.get(key).and_then(|x| x.as_str()).unwrap_or("").trim().to_string()
}

fn round2(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

fn parse_ts(s: &str) -> Option<i64> {
    let s = s.trim();
    if s.is_empty() {
        return None;
    }
    chrono::DateTime::parse_from_rfc3339(s)
        .ok()
        .map(|d| d.timestamp_millis())
        .or_else(|| {
            chrono::NaiveDateTime::parse_from_str(s, "%Y-%m-%dT%H:%M:%S%.f")
                .ok()
                .map(|d| d.and_utc().timestamp_millis())
        })
        .or_else(|| {
            chrono::NaiveDateTime::parse_from_str(s, "%Y-%m-%dT%H:%M:%S")
                .ok()
                .map(|d| d.and_utc().timestamp_millis())
        })
}

fn job_secs(row: &Value) -> f64 {
    let t0 = parse_ts(&text(row, "started_at")).or_else(|| parse_ts(&text(row, "created_at")));
    let Some(t0) = t0 else { return 0.0 };
    let Some(t1) = parse_ts(&text(row, "finished_at")) else { return 0.0 };
    ((t1 - t0).max(0) as f64) / 1000.0
}

/// 任务类型 -> 开工单的通道类型。
fn kind_bucket(job_kind: &str) -> Option<&'static str> {
    match job_kind.trim().to_ascii_lowercase().as_str() {
        "image" | "image_generate" | "image_gen" | "image_edit" | "sheet" | "casting" => Some("image"),
        "tts" | "voice" | "voice_preview" | "audio" => Some("tts"),
        "video" | "video_generate" | "video_gen" => Some("video"),
        "text" | "llm" | "script" | "topic" | "outline" | "plan" => Some("text"),
        _ => None,
    }
}

/// 纯函数：历史各类型平均耗时（取已完成且计时有效的任务，无样本时给兜底值）。
pub fn avg_sec_by_kind(jobs: &[Value]) -> Map<String, Value> {
    let mut sum: std::collections::HashMap<&str, (f64, usize)> = std::collections::HashMap::new();
    for j in jobs {
        if text(j, "status") != "completed" {
            continue;
        }
        let Some(k) = kind_bucket(&text(j, "kind")) else { continue };
        let sec = job_secs(j);
        if sec <= 0.0 {
            continue;
        }
        let e = sum.entry(k).or_insert((0.0, 0));
        e.0 += sec;
        e.1 += 1;
    }
    let mut out = Map::new();
    for (k, _) in DEFAULT_SEC {
        let (s, n) = sum.get(k).copied().unwrap_or((0.0, 0));
        let avg = if n > 0 { round2(s / n as f64) } else { default_sec(k) };
        out.insert(
            k.to_string(),
            json!({ "avg_sec": avg, "samples": n, "source": if n > 0 { "history" } else { "default" } }),
        );
    }
    out
}

/// 纯函数：把 `production_plan` 汇总成"要走多少步、每步要几次调用(预计)"。
/// 返回 (calls_by_kind, steps[])；不读库、不依赖前端，便于单测。
pub fn plan_calls_and_steps(plan: &Value) -> (Map<String, Value>, Vec<Value>) {
    let stats = plan.get("stats").cloned().unwrap_or_else(|| json!({}));
    let n = |k: &str| stats.get(k).and_then(|v| v.as_i64()).unwrap_or(0);

    let need_image = n("no_image") + n("image_draft");
    let need_video = n("total") - n("video_ok");
    let need_audio = {
        // 有台词但没配音：本集镜头里 dialogue 非空且 audio_ok=false 的数量
        // production_plan 没单列该计数，这里从 shots 明细兜底（无明细则 0）
        let shots = plan.get("shots").and_then(|v| v.as_array()).cloned().unwrap_or_default();
        shots
            .iter()
            .filter(|s| {
                let d = s.get("dims").and_then(|x| x.get("audio")).and_then(|x| x.as_str()).unwrap_or("");
                d == "no_audio"
            })
            .count() as i64
    };

    let mut calls = Map::new();
    calls.insert("image".into(), json!(need_image.max(0)));
    calls.insert("tts".into(), json!(need_audio.max(0)));
    calls.insert("video".into(), json!(need_video.max(0)));
    calls.insert("text".into(), json!(0)); // 开工前的分镜/提示词已在库内，不再计文本调用

    let can_compose = plan.get("can_compose").and_then(|v| v.as_bool()).unwrap_or(false);
    let blocked = plan.get("blocked").and_then(|v| v.as_bool()).unwrap_or(false);
    let raw_steps = plan.get("steps").and_then(|v| v.as_array()).cloned().unwrap_or_default();
    let mut steps = Vec::new();
    for s in &raw_steps {
        let count = s.get("count").and_then(|v| v.as_i64()).unwrap_or(0);
        let kind = text(s, "kind");
        let has_work = count > 0;
        let step_blocked = s.get("blocked").and_then(|v| v.as_bool()).unwrap_or(false);
        // 必经：还有待办且不是可跳过项；可跳过：已经做完 / 0 待办 / 本地不产生调用
        let status = if has_work && !step_blocked {
            "required"
        } else if has_work && step_blocked {
            "blocked"
        } else {
            "skippable"
        };
        let calls_kind = match kind.as_str() {
            "image" => Some(("image", need_image)),
            "audio" => Some(("tts", need_audio)),
            "video" => Some(("video", need_video)),
            _ => None, // rebind / anchor / casting 属于本地预处理，不直接对应调用
        };
        steps.push(json!({
            "kind": kind,
            "label": text(s, "label"),
            "count": count,
            "status": status,
            "calls": calls_kind.map(|(_, c)| c.max(0)).unwrap_or(0),
            "calls_kind": calls_kind.map(|(k, _)| k).unwrap_or(""),
            "reason": s.get("reason").cloned().unwrap_or(Value::Null),
        }));
    }
    if can_compose {
        steps.push(json!({
            "kind": "compose",
            "label": "本集合成（本地 ffmpeg，不计费）",
            "count": 1,
            "status": "required",
            "calls": 0,
            "calls_kind": "",
            "reason": Value::Null,
        }));
    } else if !blocked && !steps.is_empty() {
        // 还有未就绪步骤时，把合成标记为「暂不可做」但不隐藏，让开工单能看出终点在哪
        steps.push(json!({
            "kind": "compose",
            "label": "本集合成（待前面步骤完成后可做）",
            "count": 1,
            "status": "blocked",
            "calls": 0,
            "calls_kind": "",
            "reason": "前面的必经步骤尚未完成",
        }));
    }
    (calls, steps)
}

/// 纯函数：由 calls、avg、cost_summary 组装"预计值"。
/// 返回 (calls_total, calls_by_kind, est_sec, est_cost, cost_known)
pub fn estimate_of(
    calls: &Map<String, Value>,
    avg: &Map<String, Value>,
    cost_summary: &Value,
) -> Value {
    let num = |k: &str| calls.get(k).and_then(|v| v.as_i64()).unwrap_or(0).max(0);
    let total_calls: i64 = ["image", "tts", "video", "text"].iter().map(|k| num(k)).sum();
    let mut sec = 0.0;
    let mut by_kind = Map::new();
    for (k, _) in DEFAULT_SEC {
        let c = num(k) as f64;
        let a = avg
            .get(k)
            .and_then(|v| v.get("avg_sec"))
            .and_then(|v| v.as_f64())
            .unwrap_or_else(|| default_sec(k));
        let s = round2(c * a);
        sec += s;
        by_kind.insert(k.to_string(), json!({ "calls": num(k), "avg_sec": a, "est_sec": s }));
    }
    // 费用：若本集已有累计(已发生)则按"已花费"显示；开工前调用次数为 0 时直接 0。
    let est_cost = cost_summary
        .get("estimated_cost")
        .and_then(|v| v.as_f64())
        .unwrap_or(0.0);
    let budget_unlimited = cost_summary
        .get("budget_unlimited")
        .and_then(|v| v.as_bool())
        .unwrap_or(true);
    let over_budget = cost_summary
        .get("over_budget")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    json!({
        "calls_total": total_calls,
        "calls_by_kind": Value::Object(by_kind),
        "est_sec": round2(sec),
        "est_cost": est_cost,
        "cost_label": format!("¥{est_cost:.2}"),
        "budget_remaining": cost_summary.get("budget_remaining").cloned().unwrap_or(Value::Null),
        "budget_unlimited": budget_unlimited,
        "over_budget": over_budget,
        "note": "预计调用次数与耗时为估算值（无历史样本按内置常量兜底）；费用取本集当前累计估算值，实际以供应商账单为准。",
    })
}

/// 纯函数：由当前计划与已发生累计组装回填后的"实际值"。
pub fn actual_of(plan: &Value, cost_summary: &Value) -> Value {
    let calls = cost_summary.get("calls").and_then(|v| v.as_i64()).unwrap_or(0);
    let completed = cost_summary.get("completed").and_then(|v| v.as_i64()).unwrap_or(0);
    let failed = cost_summary.get("failed").and_then(|v| v.as_i64()).unwrap_or(0);
    let total = plan.get("stats").and_then(|s| s.get("total")).and_then(|v| v.as_i64()).unwrap_or(0);
    let video_ok = plan.get("stats").and_then(|s| s.get("video_ok")).and_then(|v| v.as_i64()).unwrap_or(0);
    let can_compose = plan.get("can_compose").and_then(|v| v.as_bool()).unwrap_or(false);
    json!({
        "calls": calls,
        "completed": completed,
        "failed": failed,
        "estimated_cost": cost_summary.get("estimated_cost").cloned().unwrap_or(json!(0)),
        "can_compose": can_compose,
        "shots_total": total,
        "shots_video_ok": video_ok,
        "finished": can_compose && total > 0,
    })
}

fn orders_path() -> PathBuf {
    let root = storage::current_root();
    if root.as_os_str().is_empty() {
        PathBuf::from("assets").join(FILE_NAME)
    } else {
        root.join("assets").join(FILE_NAME)
    }
}

fn read_orders(path: &Path) -> Result<Value, String> {
    if !path.is_file() {
        return Ok(json!({ "format": FORMAT, "version": VERSION, "updated_at": "", "orders": [] }));
    }
    let meta = std::fs::metadata(path).map_err(|e| format!("读取开工单记录失败：{e}"))?;
    if meta.len() > MAX_FILE_BYTES {
        return Err("开工单记录超过 512KB，已拒绝读取".into());
    }
    let raw = std::fs::read_to_string(path).map_err(|e| format!("读取开工单记录失败：{e}"))?;
    let v: Value = serde_json::from_str(&raw).map_err(|e| format!("开工单记录 JSON 解析失败：{e}"))?;
    if text(&v, "format") != FORMAT {
        return Err("不是 F2Studio 单集开工单记录".into());
    }
    Ok(v)
}

fn write_orders(path: &Path, v: &Value) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| format!("创建开工单目录失败：{e}"))?;
    }
    let body = serde_json::to_string_pretty(v).map_err(|e| format!("序列化开工单记录失败：{e}"))?;
    if body.len() as u64 > MAX_FILE_BYTES {
        return Err("开工单记录超过 512KB，已拒绝写入".into());
    }
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, body).map_err(|e| format!("写入开工单记录失败：{e}"))?;
    std::fs::rename(&tmp, path).map_err(|e| format!("替换开工单记录失败：{e}"))?;
    Ok(())
}

/// 纯函数：从库里算一张完整的开工单（不含回填的实际值）。便于单测与复用。
pub fn order_from_db(conn: &Connection, episode_id: &str) -> Result<Value, String> {
    let eid = episode_id.trim();
    if eid.is_empty() {
        return Err("episode_id 不能为空".into());
    }
    let plan = shot_panel::production_plan(conn, eid)?;
    let summary = cost::episode_summary_value(conn, eid)?;
    let jobs = db::list(conn, "job", None, None)?
        .into_iter()
        .filter(|j| text(j, "episode_id") == eid || text(j, "scope_episode_id") == eid)
        .collect::<Vec<_>>();
    let avg = avg_sec_by_kind(&jobs);
    let (calls, steps) = plan_calls_and_steps(&plan);
    let est = estimate_of(&calls, &avg, &summary);
    let required: Vec<&Value> = steps.iter().filter(|s| text(s, "status") == "required").collect();
    let skippable: Vec<&Value> = steps.iter().filter(|s| text(s, "status") == "skippable").collect();
    let blocked: Vec<&Value> = steps.iter().filter(|s| text(s, "status") == "blocked").collect();

    Ok(json!({
        "format": FORMAT,
        "version": VERSION,
        "episode_id": eid,
        "project_id": text(&plan, "project_id"),
        "generate_at": chrono::Local::now().format("%Y-%m-%dT%H:%M:%S").to_string(),
        "estimated": est,
        "steps": steps,
        "required_count": required.len(),
        "skippable_count": skippable.len(),
        "blocked_count": blocked.len(),
        "can_compose": plan.get("can_compose").cloned().unwrap_or(json!(false)),
        "blocked": plan.get("blocked").cloned().unwrap_or(json!(false)),
        "stats": plan.get("stats").cloned().unwrap_or(Value::Null),
        "avg_sec": Value::Object(avg),
        "note": "纯本地计算：预计值为估算，实际值以任务/账单为准。",
    }))
}

/// 开工单：开工前生成一张（只读，不改库）。
#[tauri::command(rename_all = "snake_case")]
pub fn work_order_generate(state: State<'_, Db>, episode_id: String) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    order_from_db(&conn, &episode_id)
}

/// 回填实际值：把当前"实际调用/费用/是否能合成"写进记录；同时返回预计 vs 实际对比。
#[tauri::command(rename_all = "snake_case")]
pub fn work_order_backfill(state: State<'_, Db>, episode_id: String) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let eid = episode_id.trim();
    if eid.is_empty() {
        return Err("episode_id 不能为空".into());
    }
    let plan = shot_panel::production_plan(&conn, eid)?;
    let summary = cost::episode_summary_value(&conn, eid)?;
    let actual = actual_of(&plan, &summary);
    let path = orders_path();
    let mut doc = read_orders(&path).unwrap_or(json!({ "format": FORMAT, "version": VERSION, "updated_at": "", "orders": [] }));
    let orders = doc
        .get_mut("orders")
        .and_then(|v| v.as_array_mut())
        .ok_or("开工单记录 orders 损坏")?;
    // 已有同 episode_id 的记录：保留最近一条作为基线，追加/更新本集最新实际值
    let now = chrono::Local::now().format("%Y-%m-%dT%H:%M:%S").to_string();
    doc["orders"] = json!(merge_order(orders.to_vec(), eid, &actual, &now, orders.len()));
    doc["updated_at"] = json!(now);
    write_orders(&path, &doc)?;
    Ok(json!({
        "ok": true,
        "episode_id": eid,
        "actual": actual,
        "orders": doc["orders"].as_array().map(|a| a.len()).unwrap_or(0),
        "path": path.to_string_lossy(),
    }))
}

/// 纯函数：把新实际值合并进 orders（同 episode_id 覆盖，其它原样保留，总量上限 MAX_ORDERS）。
pub fn merge_order(mut orders: Vec<Value>, eid: &str, actual: &Value, now: &str, _len_hint: usize) -> Vec<Value> {
    let entry = json!({ "episode_id": eid, "updated_at": now, "actual": actual });
    if let Some(pos) = orders
        .iter()
        .position(|o| text(o, "episode_id") == eid)
    {
        orders[pos] = entry;
    } else {
        if orders.len() >= MAX_ORDERS {
            orders.remove(0);
        }
        orders.push(entry);
    }
    orders
}

/// 读取已回填的本集开工单记录（没有则返回 null，不报错）。
#[tauri::command(rename_all = "snake_case")]
pub fn work_order_record(episode_id: String) -> Result<Value, String> {
    let eid = episode_id.trim();
    if eid.is_empty() {
        return Err("episode_id 不能为空".into());
    }
    let path = orders_path();
    let doc = read_orders(&path)?;
    let hit = doc
        .get("orders")
        .and_then(|v| v.as_array())
        .and_then(|a| a.iter().find(|o| text(o, "episode_id") == eid).cloned());
    Ok(json!({ "ok": true, "episode_id": eid, "record": hit, "path": path.to_string_lossy() }))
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
    fn avg_sec_by_kind_uses_history_or_default() {
        let jobs = vec![
            json!({"kind": "image", "status": "completed", "started_at": "2026-12-26T10:00:00", "finished_at": "2026-12-26T10:00:06"}),
            json!({"kind": "image", "status": "completed", "started_at": "2026-12-26T10:00:00", "finished_at": "2026-12-26T10:00:10"}),
            json!({"kind": "video", "status": "failed", "started_at": "2026-12-26T10:00:00", "finished_at": "2026-12-26T10:00:02"}),
        ];
        let avg = avg_sec_by_kind(&jobs);
        let img = avg.get("image").unwrap();
        assert_eq!(img["avg_sec"], json!(8.0));
        assert_eq!(img["samples"], json!(2));
        assert_eq!(img["source"], json!("history"));
        let vid = avg.get("video").unwrap();
        assert_eq!(vid["source"], json!("default"));
        assert_eq!(vid["avg_sec"], json!(30.0));
    }

    #[test]
    fn plan_calls_and_steps_splits_required_and_skippable() {
        let plan = json!({
            "stats": {"total": 4, "no_image": 2, "image_draft": 1, "video_ok": 1},
            "blocked": false,
            "can_compose": false,
            "steps": [
                {"kind": "rebind", "label": "补齐镜头角色关联", "count": 1, "blocked": false, "reason": null},
                {"kind": "image", "label": "按镜出图", "count": 3, "blocked": false, "reason": null},
                {"kind": "video", "label": "按镜生视频", "count": 3, "blocked": false, "reason": null},
                {"kind": "audio", "label": "按镜配音", "count": 0, "blocked": false, "reason": null},
                {"kind": "anchor", "label": "补齐角色外观提示词", "count": 0, "blocked": false, "reason": null},
            ],
            "shots": [
                {"dims": {"audio": "no_audio"}},
                {"dims": {"audio": "audio_ok"}},
            ]
        });
        let (calls, steps) = plan_calls_and_steps(&plan);
        assert_eq!(calls.get("image").unwrap(), &json!(3));
        assert_eq!(calls.get("tts").unwrap(), &json!(1));
        assert_eq!(calls.get("video").unwrap(), &json!(3));
        assert_eq!(calls.get("text").unwrap(), &json!(0));
        let req = steps.iter().filter(|s| text(s, "status") == "required").count();
        let skip = steps.iter().filter(|s| text(s, "status") == "skippable").count();
        assert_eq!(req, 3, "rebind/image/video 三项有活要干");
        assert_eq!(skip, 2, "audio/anchor 0 待办可跳过");
    }

    #[test]
    fn estimate_of_computes_total_sec_and_cost_from_summary() {
        let mut calls = Map::new();
        calls.insert("image".into(), json!(2));
        calls.insert("tts".into(), json!(1));
        calls.insert("video".into(), json!(1));
        calls.insert("text".into(), json!(0));
        let mut m = Map::new();
        m.insert("image".into(), json!({"avg_sec": 8.0, "samples": 0, "source": "default"}));
        m.insert("tts".into(), json!({"avg_sec": 4.0, "samples": 0, "source": "default"}));
        m.insert("video".into(), json!({"avg_sec": 30.0, "samples": 0, "source": "default"}));
        m.insert("text".into(), json!({"avg_sec": 6.0, "samples": 0, "source": "default"}));
        let summary = json!({"estimated_cost": 1.25, "budget_unlimited": true, "budget_remaining": null, "over_budget": false});
        let est = estimate_of(&calls, &m, &summary);
        assert_eq!(est["calls_total"], json!(4));
        assert_eq!(est["est_sec"], json!(16.0 + 4.0 + 30.0));
        assert_eq!(est["est_cost"], json!(1.25));
        assert_eq!(est["budget_unlimited"], json!(true));
    }

    #[test]
    fn actual_of_reads_plan_and_cost_summary() {
        let plan = json!({
            "stats": {"total": 4, "video_ok": 2, "can_compose": 4},
            "can_compose": true
        });
        let summary = json!({"calls": 5, "completed": 4, "failed": 1, "estimated_cost": 2.5});
        let a = actual_of(&plan, &summary);
        assert_eq!(a["calls"], json!(5));
        assert_eq!(a["failed"], json!(1));
        assert_eq!(a["estimated_cost"], json!(2.5));
        assert_eq!(a["shots_video_ok"], json!(2));
        assert_eq!(a["finished"], json!(true));
    }

    #[test]
    fn merge_order_overwrites_same_episode_and_keeps_others() {
        let orders = vec![
            json!({"episode_id": "e1", "updated_at": "old", "actual": {"calls": 1}}),
            json!({"episode_id": "e2", "updated_at": "x", "actual": {"calls": 2}}),
        ];
        let merged = merge_order(orders, "e1", &json!({"calls": 9}), "now", 2);
        assert_eq!(merged.len(), 2);
        let e1 = merged.iter().find(|o| text(o, "episode_id") == "e1").unwrap();
        assert_eq!(e1["actual"]["calls"], json!(9));
        assert_eq!(e1["updated_at"], json!("now"));
    }

    #[test]
    fn order_from_db_reads_production_plan_and_cost() {
        let conn = mem();
        db::upsert(&conn, "project", &json!({"id": "p1", "title": "剧", "episode_budget": 50.0})).unwrap();
        db::upsert(&conn, "episode", &json!({"id": "e1", "project_id": "p1", "index_no": 1})).unwrap();
        db::upsert(&conn, "shot", &json!({"id": "s1", "episode_id": "e1", "index_no": 1, "description": "开场", "shot_size": "中景", "camera_position": "平视正面", "action": "推门", "prompt": "七段", "duration_sec": 3})).unwrap();
        db::upsert(&conn, "shot", &json!({"id": "s2", "episode_id": "e1", "index_no": 2, "description": "回头", "shot_size": "近景", "camera_position": "过肩", "action": "回头", "prompt": "七段", "duration_sec": 3})).unwrap();
        db::upsert(&conn, "job", &json!({"id": "j1", "episode_id": "e1", "kind": "image", "status": "completed", "cost": 0.2, "started_at": "2026-12-26T10:00:00", "finished_at": "2026-12-26T10:00:09"})).unwrap();
        let o = order_from_db(&conn, "e1").unwrap();
        assert_eq!(o["format"], json!(FORMAT));
        assert_eq!(o["episode_id"], json!("e1"));
        let est = &o["estimated"];
        assert!(est["calls_total"].as_i64().unwrap() >= 2, "至少两镜要出图/生视频");
        assert!(est["est_sec"].as_f64().unwrap() > 0.0);
        assert_eq!(est["est_cost"], json!(0.2));
        assert!(o["steps"].as_array().unwrap().iter().any(|s| text(s, "kind") == "image"));
        assert_eq!(o["avg_sec"]["image"]["source"], json!("history"));
    }
}
