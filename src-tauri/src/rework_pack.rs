//! NF-04 一键返工包（PRD 7.4，最小可用版）。
//!
//! 从审片反馈（`review_feedback`）批量生成返工任务包：
//! - 只取**未通过**的反馈（`status = rejected`，`deleted_at` 为空）；
//! - 按镜头聚合（同一镜的多条反馈合成一条返工项，带备注列表与重出类型）；
//! - 包一出来就过一遍**已有成本护栏口径**（`cost::episode_summary_value` 读单集预算 +
//!   `cost::budget_allows` 判定）：超预算的包 `allowed=false` 并给出原因，
//!   前端据此阻断提交；提交时还必须带 `ack_guard=true`（「已过成本护栏确认」）；
//! - 提交（`rework_pack_submit`）只把返工项落到既有 `job` 表为 `queued`（kind =
//!   image / video），真正的重出由既有任务链路（`task_retry` / 任务面板）执行，
//!   本模块不另起执行器、不调外部模型，也不改既有出图/生视频命令。
//!
//! 纯本地编排：只读 `review_feedback` / `shot` / `project`，只写本地 `job` 行。

use std::collections::HashMap;

use serde_json::{json, Value};
use tauri::State;

use crate::db::{self, Db};

pub const FORMAT: &str = "f2studio.rework_pack";
pub const VERSION: u32 = 1;

fn text(v: &Value, k: &str) -> String {
    v.get(k)
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .trim()
        .to_string()
}

fn num(v: &Value, k: &str) -> f64 {
    v.get(k).and_then(|x| x.as_f64()).unwrap_or(0.0)
}

fn round4(x: f64) -> f64 {
    (x * 10000.0).round() / 10000.0
}

/// 一条反馈是否进入返工包：状态必须是 rejected 且未软删。
pub fn is_rework_feedback(fb: &Value) -> bool {
    if !text(fb, "deleted_at").is_empty() {
        return false;
    }
    text(fb, "status") == "rejected"
}

/// 从一条反馈推重出类型：默认出图（画面类意见最常见），备注里出现视频/镜头运动等词才生出视频。
#[allow(dead_code)]
pub fn rework_kind_of(fb: &Value) -> &'static str {
    let note = text(fb, "note").to_lowercase();
    if note.contains("视频") || note.contains("运镜") || note.contains("镜头运动") || note.contains("时长") {
        "video"
    } else {
        "image"
    }
}

/// 纯函数：把一批审片反馈按镜头聚合成返工项（确定性、顺序稳定）。
/// 入参是 `review_feedback` 行（含 shot_id / shot_no / timecode / note / status / deleted_at），
/// 另传镜头表 `shots`（含 id / index_no）用于补镜号与排序；缺镜的反馈也会保留（shot 存在性由调用方标注）。
pub fn pack_of(feedback: &[Value], episode_id: &str, project_id: &str) -> Vec<Value> {
    let mut by_shot: HashMap<String, Vec<Value>> = HashMap::new();
    let mut order: Vec<String> = Vec::new();
    for fb in feedback {
        if !is_rework_feedback(fb) {
            continue;
        }
        let sid = text(fb, "shot_id");
        if sid.is_empty() {
            continue;
        }
        if !by_shot.contains_key(&sid) {
            order.push(sid.clone());
        }
        by_shot.entry(sid).or_default().push(fb.clone());
    }
    let mut items: Vec<Value> = Vec::new();
    for sid in order {
        let fbs = by_shot.remove(&sid).unwrap_or_default();
        let mut notes: Vec<String> = Vec::new();
        let mut timecodes: Vec<String> = Vec::new();
        let mut kind = "image";
        let mut shot_no = String::new();
        for fb in &fbs {
            let n = text(fb, "note");
            if !n.is_empty() && !notes.contains(&n) {
                notes.push(n);
            }
            let tc = text(fb, "timecode");
            if !tc.is_empty() && !timecodes.contains(&tc) {
                timecodes.push(tc);
            }
            if likely_video(fb) {
                kind = "video";
            }
            if shot_no.is_empty() {
                shot_no = text(fb, "shot_no");
            }
        }
        items.push(json!({
            "shot_id": sid,
            "shot_no": shot_no,
            "timecodes": timecodes,
            "notes": notes,
            "note": notes.join("；"),
            "kind": kind,
            "feedback_count": fbs.len(),
            "feedback_ids": fbs.iter().map(|f| text(f, "id")).filter(|s| !s.is_empty()).collect::<Vec<_>>(),
        }));
    }
    // 按镜号升序（没有镜号的排最后），同号按 shot_id 稳
    let no_of = |it: &Value| -> i64 {
        if let Some(v) = it.get("shot_no").and_then(|x| x.as_i64()) {
            return v;
        }
        text(it, "shot_no").parse::<i64>().unwrap_or(i64::MAX)
    };
    items.sort_by(|a, b| {
        no_of(a)
            .cmp(&no_of(b))
            .then_with(|| text(a, "shot_id").cmp(&text(b, "shot_id")))
    });
    let mut out = items;
    // 把 episode/project 带上（方便包脱离库单独读）
    for it in out.iter_mut() {
        it["episode_id"] = json!(episode_id);
        it["project_id"] = json!(project_id);
    }
    out
}

fn likely_video(fb: &Value) -> bool {
    let n = text(fb, "note").to_lowercase();
    n.contains("视频") || n.contains("运镜") || n.contains("镜头运动") || n.contains("时长")
}

/// 纯函数：成本护栏判定（与 `cost_guard_check` 同口径，不依赖命令层）。
/// budget / used 来自 `cost::episode_summary_value`（episode_budget + budget_used）。
pub fn guard_of(budget: f64, used: f64, amount: f64) -> Value {
    let unlimited = !(budget > 0.0);
    let allowed = crate::cost::budget_allows(budget, used, amount);
    json!({
        "allowed": allowed,
        "unlimited": unlimited,
        "budget": round4(budget),
        "used": round4(used),
        "amount": round4(amount),
        "projected": round4(used + amount),
        "remaining": if unlimited { Value::Null } else { json!(round4(budget - used)) },
        "estimate": true,
        "reason": if unlimited {
            "未设置单集预算上限，不阻断".to_string()
        } else if allowed {
            format!("估算 ¥{amount:.2} 未超单集上限 ¥{budget:.2}（已用 ¥{used:.2}）")
        } else {
            format!(
                "估算费用超单集预算上限：已用 ¥{used:.2} + 本次 ¥{amount:.2} > 上限 ¥{budget:.2}，已阻断执行"
            )
        },
    })
}

/// 取本集预算与已用（走 cost 模块的同一口径）。
fn budget_ctx(conn: &rusqlite::Connection, episode_id: &str) -> Result<(f64, f64), String> {
    let s = crate::cost::episode_summary_value(conn, episode_id)?;
    let budget = num(&s, "episode_budget");
    let used = num(&s, "budget_used");
    Ok((budget, used))
}

/// 库里某集的审片反馈（未软删）。
fn feedback_of(conn: &rusqlite::Connection, episode_id: &str) -> Result<Vec<Value>, String> {
    let mut rows = db::list(conn, "review_feedback", Some("episode_id"), Some(episode_id))?;
    rows.retain(|r| text(r, "deleted_at").is_empty());
    Ok(rows)
}

/// 包里每条返工项重出 1 次（出图）：单价未知时按 0 计（未知≠超支，与 cost 口径一致）。
fn estimate_amount(conn: &rusqlite::Connection, items: &[Value]) -> f64 {
    let n = items.len() as f64;
    if n <= 0.0 {
        return 0.0;
    }
    let mut sum = 0.0;
    // 出图与生视频单价不同：合并时按条数分开算（简化：都是按数量线性），
    // 这里只用 image 的单价乘总条数 —— 通道单价未知时返回 0。
    let kind = "image";
    let row = match crate::cost::pick_provider(conn, kind) {
        Ok(Some(r)) => r,
        _ => return 0.0,
    };
    let price = crate::cost::price_from_row(&row);
    let res = "";
    match crate::cost::unit_price(kind, &price, res) {
        Some(p) => sum += p * n,
        None => {}
    }
    round4(sum)
}

/// 命令：生成某集的返工任务包（只读，不写库）。
/// 包内按镜头聚合 + 带入成本护栏判定；`allowed=false` 时前端不得提交。
#[tauri::command(rename_all = "snake_case")]
pub fn rework_pack_build(state: State<'_, Db>, episode_id: String) -> Result<Value, String> {
    let eid = episode_id.trim().to_string();
    if eid.is_empty() {
        return Err("episode_id 不能为空".into());
    }
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let ep = db::get_by_id(&conn, "episode", &eid)?;
    if ep.is_null() {
        return Err("剧集不存在，无法生成返工包".into());
    }
    let project_id = text(&ep, "project_id");
    let feedback = feedback_of(&conn, &eid)?;
    let items = pack_of(&feedback, &eid, &project_id);
    let amount = estimate_amount(&conn, &items);
    let (budget, used) = budget_ctx(&conn, &eid)?;
    let guard = guard_of(budget, used, amount);
    let now = chrono::Local::now().format("%Y-%m-%dT%H:%M:%S").to_string();
    Ok(json!({
        "format": FORMAT,
        "version": VERSION,
        "ok": true,
        "episode_id": eid,
        "project_id": project_id,
        "generated_at": now,
        "items": items,
        "count": items.len(),
        "feedback_count": items.iter().map(|it| it.get("feedback_count").and_then(|v| v.as_i64()).unwrap_or(0)).sum::<i64>(),
        "guard": guard,
        "note": "从审片反馈（status=rejected）按镜头聚合的返工包：提交前必须过成本护栏确认；纯本地编排，不调用外部模型。",
    }))
}

/// 选重出类型：按镜聚合后的返工项 → image / video。
fn kind_of_item(it: &Value) -> &'static str {
    if text(it, "kind") == "video" {
        "video"
    } else {
        "image"
    }
}

/// 核心提交逻辑（命令与单测共用，不依赖 tauri State）：
/// 校验 ack_guard → 去重 → 成本护栏（重算金额）→ 写 queued job（既有未完成任务跳过）。
pub fn submit_core(
    conn: &rusqlite::Connection,
    eid: &str,
    items: &[Value],
    ack_guard: Option<bool>,
) -> Result<Value, String> {
    if ack_guard != Some(true) {
        return Err("提交返工包前必须完成成本护栏确认（ack_guard=true）".into());
    }
    let ep = db::get_by_id(conn, "episode", eid)?;
    if ep.is_null() {
        return Err("剧集不存在，无法提交返工包".into());
    }
    let project_id = text(&ep, "project_id");

    // 去重：同一 shot_id 只提交一次（保留第一条）
    let mut seen: Vec<String> = Vec::new();
    let mut deduped: Vec<Value> = Vec::new();
    for it in items {
        let sid = text(it, "shot_id");
        if sid.is_empty() || seen.contains(&sid) {
            continue;
        }
        seen.push(sid);
        deduped.push(it.clone());
    }
    if deduped.is_empty() {
        return Err("返工包是空的：没有可提交的镜头".into());
    }

    // 成本护栏：用当前返工包的估算重算一次（不信任前端传来的金额），超限直接拒绝
    let amount = estimate_amount(conn, &deduped);
    let (budget, used) = budget_ctx(conn, eid)?;
    let guard = guard_of(budget, used, amount);
    if guard.get("allowed").and_then(|v| v.as_bool()) == Some(false) {
        return Err(format!("已阻断：{}", text(&guard, "reason")));
    }

    // 既有未完成任务检查（同镜同类型有未完成 → 跳过，不重复计费）
    let all_jobs = db::list(conn, "job", None, None)?;
    let active = |j: &Value, kind: &str| -> bool {
        let st = text(j, "status");
        let is_active = st == "queued" || st == "running" || st == "action_required";
        is_active && text(j, "kind") == kind && text(j, "deleted_at").is_empty()
    };
    let mut created: Vec<Value> = Vec::new();
    let mut skipped: Vec<Value> = Vec::new();
    let now = db::now_iso();
    for it in &deduped {
        let sid = text(it, "shot_id");
        let kind = kind_of_item(it);
        // 镜头存在性：不存在就跳过（不写坏行）
        if db::get_by_id(conn, "shot", &sid)?.is_null() {
            skipped.push(json!({ "shot_id": sid, "reason": "镜头不存在或已删除" }));
            continue;
        }
        if all_jobs
            .iter()
            .any(|j| text(j, "shot_id") == sid && active(j, kind))
        {
            skipped.push(json!({ "shot_id": sid, "reason": "该镜已有未完成的同类型任务，等它结束再提交" }));
            continue;
        }
        let note = text(it, "note");
        let request = json!({
            "kind": kind,
            "shot_id": sid,
            "episode_id": eid,
            "project_id": project_id,
            "rework": true,
            "note": note,
            "prompt": it.get("prompt").cloned().unwrap_or(Value::Null),
        });
        let row = db::upsert(
            conn,
            "job",
            &json!({
                "kind": kind,
                "status": "queued",
                "scope_project_id": project_id,
                "scope_episode_id": eid,
                "scope_shot_id": sid,
                "episode_id": eid,
                "shot_id": sid,
                "request_json": request.to_string(),
                "attempt": 1,
                "started_at": now,
                "prompt": note,
            }),
        )?;
        created.push(json!({
            "job_id": row.get("id").cloned().unwrap_or(Value::Null),
            "shot_id": sid,
            "kind": kind,
            "note": note,
        }));
    }
    crate::storage::log_line(&format!(
        "返工包提交：第 {eid} 集，新建 {} 个返工任务，跳过 {} 条（估算 ¥{amount:.2}）",
        created.len(),
        skipped.len()
    ));
    Ok(json!({
        "ok": true,
        "episode_id": eid,
        "created": created.len(),
        "skipped": skipped.len(),
        "jobs": created,
        "skipped_items": skipped,
        "guard": guard,
        "message": if created.is_empty() {
            "没有新建返工任务（都被跳过）".to_string()
        } else {
            format!("已提交 {} 个返工任务（按镜聚合，估算 ¥{amount:.2}）", created.len())
        },
    }))
}

/// 命令：提交返工包（按镜聚合后的返工项落成 queued job）。
///
/// **提交前必须过成本护栏确认**：没有 `ack_guard=true` 直接拒绝；护栏 `allowed=false` 直接拒绝；
/// 同一镜已有未完成任务时跳过（不重复计费，与 `task::begin` 同口径）。
/// `items` 为包内项（shot_id + kind + notes）；`note` 作为 job 的 `prompt` 留痕（不覆盖镜头提示词）。
#[tauri::command(rename_all = "snake_case")]
pub fn rework_pack_submit(
    state: State<'_, Db>,
    episode_id: String,
    items: Vec<Value>,
    ack_guard: Option<bool>,
) -> Result<Value, String> {
    let eid = episode_id.trim().to_string();
    if eid.is_empty() {
        return Err("episode_id 不能为空".into());
    }
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    submit_core(&conn, &eid, &items, ack_guard)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fb(id: &str, shot: &str, note: &str, status: &str) -> Value {
        json!({
            "id": id,
            "shot_id": shot,
            "shot_no": "S01",
            "timecode": "00:01",
            "status": status,
            "note": note,
            "deleted_at": "",
        })
    }

    #[test]
    fn pack_of_aggregates_by_shot_and_only_takes_rejected() {
        let fbs = vec![
            fb("f1", "s1", "画面偏暗", "rejected"),
            fb("f2", "s1", "人物站位不对", "rejected"),
            fb("f3", "s2", "镜头运动太快", "rejected"),
            fb("f4", "s3", "已通过", "accepted"),
            fb("f5", "s4", "待定", "pending"),
        ];
        let items = pack_of(&fbs, "e1", "p1");
        assert_eq!(items.len(), 2, "只取 rejected 且按镜聚合");
        let s1 = &items[0];
        assert_eq!(s1["shot_id"], "s1");
        assert_eq!(s1["feedback_count"], 2);
        assert_eq!(s1["notes"].as_array().unwrap().len(), 2);
        assert_eq!(s1["note"], "画面偏暗；人物站位不对");
        assert_eq!(s1["kind"], "image", "纯画面意见默认出图");
        let s2 = &items[1];
        assert_eq!(s2["shot_id"], "s2");
        assert_eq!(s2["kind"], "video", "提到镜头运动应走生视频");
        assert_eq!(s2["episode_id"], "e1");
        assert_eq!(s2["project_id"], "p1");
    }

    #[test]
    fn pack_of_skips_deleted_and_empty_feedback() {
        let mut bad = fb("f9", "s9", "已撤回", "rejected");
        bad["deleted_at"] = json!("2026-12-26T00:00:00");
        let mut no_shot = fb("f8", "", "无镜头", "rejected");
        no_shot["shot_id"] = json!("");
        let items = pack_of(&[bad, no_shot], "e1", "p1");
        assert!(items.is_empty(), "软删反馈与无镜头反馈不进包");
    }

    #[test]
    fn pack_of_sorts_by_shot_no_then_id() {
        let a = json!({"id":"fa","shot_id":"s10","shot_no":"10","status":"rejected","note":"a"});
        let b = json!({"id":"fb","shot_id":"s2","shot_no":"2","status":"rejected","note":"b"});
        let c = json!({"id":"fc","shot_id":"s9","shot_no":"","status":"rejected","note":"c"});
        let items = pack_of(&[a, b, c], "e1", "p1");
        let ids: Vec<&str> = items.iter().map(|it| it["shot_id"].as_str().unwrap()).collect();
        assert_eq!(ids, vec!["s2", "s10", "s9"], "按镜号升序，没镜号的排最后");
    }

    #[test]
    fn guard_of_blocks_when_over_budget_and_allows_when_unlimited() {
        // 未设预算（0）→ 不阻断
        let g = guard_of(0.0, 12.0, 5.0);
        assert_eq!(g["allowed"], true);
        assert_eq!(g["unlimited"], true);
        // 设了预算且未超 → 放行
        let g2 = guard_of(10.0, 3.0, 2.0);
        assert_eq!(g2["allowed"], true);
        assert_eq!(g2["unlimited"], false);
        assert_eq!(g2["projected"], 5.0);
        // 超预算 → 阻断
        let g3 = guard_of(10.0, 9.0, 5.0);
        assert_eq!(g3["allowed"], false);
        assert!(g3["reason"].as_str().unwrap().contains("阻断"));
    }

    #[test]
    fn submit_requires_ack_and_guard_and_writes_queued_jobs() {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        conn.execute_batch(crate::db::SCHEMA).unwrap();
        crate::db::ensure_columns(&conn).unwrap();
        db::upsert(&conn, "project", &json!({"id":"p1","title":"项目","episode_budget":0})).unwrap();
        db::upsert(&conn, "episode", &json!({"id":"e1","project_id":"p1","index_no":1,"title":"第一集"})).unwrap();
        db::upsert(&conn, "shot", &json!({"id":"s1","episode_id":"e1","index_no":1,"dialogue":""})).unwrap();
        db::upsert(&conn, "shot", &json!({"id":"s2","episode_id":"e1","index_no":2,"dialogue":""})).unwrap();
        for (id, sid, note) in [("f1", "s1", "画面偏暗"), ("f2", "s1", "手部穿模"), ("f3", "s2", "换镜头")] {
            db::upsert(
                &conn,
                "review_feedback",
                &json!({"id": id, "project_id": "p1", "episode_id": "e1", "shot_id": sid, "status": "rejected", "note": note}),
            )
            .unwrap();
        }

        // 1) 没带 ack_guard → 拒绝（有副作用之前就必须拦住）
        let st = submit_core(&conn, "e1", &pack_of(&feedback_of(&conn, "e1").unwrap(), "e1", "p1"), None);
        assert!(st.is_err(), "未确认成本护栏不得提交");
        assert!(st.unwrap_err().contains("成本护栏"));

        // 2) 超预算 → 拒绝
        db::upsert(&conn, "project", &json!({"id":"p1","episode_budget":1.0})).unwrap();
        db::upsert(&conn, "job", &json!({"id":"j0","status":"completed","cost":9.0,"episode_id":"e1","kind":"image"})).unwrap();
        let items = pack_of(&feedback_of(&conn, "e1").unwrap(), "e1", "p1");
        let over = submit_core(&conn, "e1", &items, Some(true));
        assert!(over.is_err(), "超预算应被阻断");
        assert!(over.unwrap_err().contains("已阻断"));

        // 3) 预算放开 → 正常提交，按镜聚合后每镜一条 queued job
        db::upsert(&conn, "project", &json!({"id":"p1","episode_budget":0})).unwrap();
        let ok = submit_core(&conn, "e1", &items, Some(true)).unwrap();
        assert_eq!(ok["created"], 2, "两镜各一条");
        assert_eq!(ok["skipped"], 0);
        let jobs = db::list(&conn, "job", None, None).unwrap();
        let rework_jobs: Vec<&Value> = jobs.iter().filter(|j| text(j, "status") == "queued" && text(j, "kind") == "image").collect();
        assert_eq!(rework_jobs.len(), 2);
        // 再次提交同包：既有未完成任务 → 全部跳过，不重复计费
        let again = submit_core(&conn, "e1", &items, Some(true)).unwrap();
        assert_eq!(again["created"], 0);
        assert_eq!(again["skipped"], 2);
    }
}
