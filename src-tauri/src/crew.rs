//! 剧组编排骨架（PRD §5.2）。
//!
//! **职责边界（有意为之）**：本模块只做「状态机 + 事件总线 + 持久化」，**不重复实现任何生成逻辑**。
//! 真正干活仍由前端已有的 `pipeline.ts` / `runEpisode` 执行 —— 这样同一件事永远只有一套实现，
//! 不会出现「Rust 版和前端版结果不一致」的经典问题。
//!
//! 工作方式：
//!   1. 前端调 `crew_start` 交一次「这一集要跑哪几步」以及暂停确认点；
//!   2. 后端把 run 落进内存状态 + `crew_messages` 表，并广播 `crew_event { kind: "start" }`；
//!   3. 前端按事件逐步执行，每步结束调 `crew_report` 汇报；
//!   4. 后端更新状态、写库、广播 `crew_event { kind: "step" | "paused" | "done" | "failed" }`；
//!   5. 遇到需要老板确认的节点，状态转 `paused`，等 `crew_resume` 再继续。
//!
//! 这样前端拿到的是**实时事件**（不再靠 12 秒轮询任务表），断点续跑也有了服务端状态可依。

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, State};

use crate::db::{self, Db};

/// 一次剧组任务的内存状态（进程内；持久化副本在 crew_messages 表里）
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RunState {
    pub run_id: String,
    pub project_id: String,
    pub episode_id: Option<String>,
    /// 待执行步骤队列（前端按序消费）
    pub queue: Vec<String>,
    /// 已完成步骤
    pub done: Vec<String>,
    /// running / paused / finished / failed / canceled
    pub status: String,
    /// 暂停确认点：命中这些步骤时停下来等确认
    pub confirm_at: Vec<String>,
    pub message: String,
    /// 派单 DAG（spec 2026-12-20 §4.3）：这一轮要派哪些工单，JSON 数组文本；没派单就是 None
    #[serde(default)]
    pub job_dag: Option<String>,
    /// 正在等哪个确认（如 `dispatch.resume:av`）；空表示没在等
    #[serde(default)]
    pub awaiting_action: Option<String>,
    pub started_at: String,
    pub updated_at: String,
}

#[derive(Default)]
pub struct CrewRuntime(pub Mutex<Option<RunState>>);

fn now_iso() -> String {
    chrono::Local::now().format("%Y-%m-%dT%H:%M:%S%.3f").to_string()
}

fn new_id(prefix: &str) -> String {
    format!(
        "{}_{}",
        prefix,
        chrono::Local::now().format("%Y%m%d%H%M%S%.3f")
    )
}

/// 广播给前端：payload 形状固定，前端只认 kind + step + message
fn emit_crew(app: &AppHandle, kind: &str, state: &RunState, step: &str) {
    let payload = json!({
        "kind": kind,
        "run_id": state.run_id,
        "status": state.status,
        "step": step,
        "queue": state.queue,
        "done": state.done,
        "message": state.message,
        "project_id": state.project_id,
        "episode_id": state.episode_id,
        "job_dag": state.job_dag,
        "awaiting_action": state.awaiting_action,
        "ts": state.updated_at,
    });
    // 广播失败只记日志：事件丢了不影响库里的状态，前端下次查询仍能对齐
    if let Err(e) = app.emit("crew_event", payload) {
        crate::storage::log_line(&format!("crew_event 广播失败: {e}"));
    }
}

/// 落一条群聊消息（播报），让「剧组工作群」在重启后仍能看到历史
fn log_message(
    db: &Db,
    project_id: &str,
    episode_id: Option<&str>,
    msg_type: &str,
    station: &str,
    text: &str,
) {
    let conn = match db.0.lock() {
        Ok(c) => c,
        Err(_) => return,
    };
    let row = json!({
        "id": new_id("crew"),
        "project_id": project_id,
        "episode_id": episode_id,
        "msg_type": msg_type,
        "station": station,
        "focus_json": null,
        "undo_snapshot_json": null,
        "text": text,
        "created_at": now_iso(),
        // 新读取路径（crew/*）按 role + kind + status 渲染；老播报一律当作已完成的背景流
        "role": station,
        "kind": if msg_type == "broadcast" { "broadcast" } else { "result" },
        "status": "done",
        "risk": "read",
    });
    if let Err(e) = db::upsert(&conn, "crew_messages", &row) {
        crate::storage::log_line(&format!("crew_messages 写入失败: {e}"));
    }
}

/// 把内存 RunState 同步落一行到 `crew_run`：重启后 `crew_run_get` 能读回，
/// 派单 DAG 与「正等哪个确认」不再只活在进程内存里。
fn save_run(db: &Db, run: &RunState) {
    let conn = match db.0.lock() {
        Ok(c) => c,
        Err(_) => return,
    };
    let row = json!({
        "id": run.run_id,
        "run_id": run.run_id,
        "project_id": run.project_id,
        "episode_id": run.episode_id,
        "queue_json": serde_json::to_string(&run.queue).unwrap_or_else(|_| "[]".into()),
        "done_json": serde_json::to_string(&run.done).unwrap_or_else(|_| "[]".into()),
        "status": run.status,
        "confirm_at_json": serde_json::to_string(&run.confirm_at).unwrap_or_else(|_| "[]".into()),
        "message": run.message,
        "job_dag": run.job_dag,
        "awaiting_action": run.awaiting_action,
        "started_at": run.started_at,
        "updated_at": run.updated_at,
    });
    if let Err(e) = db::upsert(&conn, "crew_run", &row) {
        crate::storage::log_line(&format!("crew_run 写入失败: {e}"));
    }
}

/// 从库里读回最近一次 run 快照（进程重启后 `crew_run_get` 的兜底）。
/// 读回的字段与内存 RunState 的 JSON 形状一致，另加 `restored_from_db` 标记。
fn load_run_json(conn: &rusqlite::Connection) -> Option<Value> {
    let mut stmt = conn
        .prepare("SELECT * FROM crew_run ORDER BY updated_at DESC LIMIT 1")
        .ok()?;
    let rows = rows_to_json(&mut stmt, &[]).ok()?;
    let row = rows.into_iter().next()?;
    let o = row.as_object()?;
    let text = |k: &str| o.get(k).and_then(|v| v.as_str()).unwrap_or("").to_string();
    let arr = |k: &str| -> Value { serde_json::from_str(&text(k)).unwrap_or_else(|_| json!([])) };
    let opt = |k: &str| -> Value {
        let t = text(k);
        if t.is_empty() {
            Value::Null
        } else {
            Value::String(t)
        }
    };
    Some(json!({
        "run_id": opt("run_id"),
        "project_id": opt("project_id"),
        "episode_id": opt("episode_id"),
        "queue": arr("queue_json"),
        "done": arr("done_json"),
        "status": opt("status"),
        "confirm_at": arr("confirm_at_json"),
        "message": opt("message"),
        // 派单 DAG 按数组回给前端；等待点按字符串回
        "job_dag": arr("job_dag"),
        "awaiting_action": opt("awaiting_action"),
        "started_at": opt("started_at"),
        "updated_at": opt("updated_at"),
        "restored_from_db": true,
    }))
}

/// 把 load_run_json 的读回形状还原成 RunState（job_dag 从数组还原成 JSON 文本）。
fn run_from_json(v: &Value) -> Option<RunState> {
    let s = |k: &str| v.get(k).and_then(|x| x.as_str()).unwrap_or("").to_string();
    let opt = |k: &str| {
        v.get(k)
            .and_then(|x| x.as_str())
            .filter(|x| !x.is_empty())
            .map(|x| x.to_string())
    };
    let arr = |k: &str| -> Vec<String> {
        v.get(k)
            .and_then(|x| x.as_array())
            .map(|a| a.iter().filter_map(|x| x.as_str().map(|s| s.to_string())).collect())
            .unwrap_or_default()
    };
    let run_id = s("run_id");
    if run_id.is_empty() {
        return None;
    }
    let job_dag = match v.get("job_dag") {
        Some(Value::Array(a)) if !a.is_empty() => Some(serde_json::to_string(a).unwrap_or_default()),
        Some(Value::String(t)) if !t.is_empty() => Some(t.clone()),
        _ => None,
    };
    Some(RunState {
        run_id,
        project_id: s("project_id"),
        episode_id: opt("episode_id"),
        queue: arr("queue"),
        done: arr("done"),
        status: s("status"),
        confirm_at: arr("confirm_at"),
        message: s("message"),
        job_dag,
        awaiting_action: opt("awaiting_action"),
        started_at: s("started_at"),
        updated_at: s("updated_at"),
    })
}

/// 启动恢复（G-06）：把 crew_run 快照重建进进程内存，运行时状态与库不再脱节。
/// 若上次退出时还在 running / paused，前端执行主体已随进程消失：落终态 canceled，
/// 保留已完成步骤与群聊历史，并允许重新 crew_start；绝不假装还在跑。
pub fn recover_from_db(db: &Db, runtime: &CrewRuntime) -> Result<Value, String> {
    let snapshot = {
        let conn = db.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
        load_run_json(&conn)
    };
    let Some(v) = snapshot.and_then(|x| run_from_json(&x)) else {
        return Ok(json!({"restored": false, "interrupted": false}));
    };
    let interrupted = v.status == "running" || v.status == "paused";
    let mut run = v;
    if interrupted {
        run.status = "canceled".into();
        run.queue.clear();
        run.awaiting_action = None;
        run.message = "应用重启：上次运行已中断（已完成步骤保留，可重新开跑）".into();
        run.updated_at = now_iso();
    }
    save_run(db, &run);
    let mut guard = runtime.0.lock().map_err(|e| format!("状态锁失败: {e}"))?;
    *guard = Some(run.clone());
    Ok(json!({
        "restored": true,
        "interrupted": interrupted,
        "run_id": run.run_id,
        "status": run.status,
        "message": run.message,
    }))
}

/// 前端首屏可显式调用的一次性恢复（幂等；setup 已自动跑过一次）
#[tauri::command(rename_all = "snake_case")]
pub fn crew_recover(db: State<'_, Db>, runtime: State<'_, CrewRuntime>) -> Result<Value, String> {
    recover_from_db(db.inner(), runtime.inner())
}

/// 启动一次剧组任务
#[tauri::command(rename_all = "snake_case")]
pub fn crew_start(
    app: AppHandle,
    state: State<'_, CrewRuntime>,
    db: State<'_, Db>,
    project_id: String,
    episode_id: Option<String>,
    steps: Vec<String>,
    confirm_at: Option<Vec<String>>,
    job_dag: Option<Vec<String>>,
    awaiting_action: Option<String>,
) -> Result<Value, String> {
    if steps.is_empty() {
        return Err("没有要执行的步骤".into());
    }
    let mut guard = state.0.lock().map_err(|e| format!("状态锁失败: {e}"))?;

    let run = RunState {
        run_id: new_id("run"),
        project_id: project_id.clone(),
        episode_id: episode_id.clone(),
        queue: steps.clone(),
        done: Vec::new(),
        status: "running".into(),
        confirm_at: confirm_at.unwrap_or_default(),
        message: format!("开机制作：{} 个步骤", steps.len()),
        job_dag: job_dag.map(|d| serde_json::to_string(&d).unwrap_or_else(|_| "[]".into())),
        awaiting_action: awaiting_action.filter(|a| !a.trim().is_empty()),
        started_at: now_iso(),
        updated_at: now_iso(),
    };

    log_message(
        &db,
        &project_id,
        episode_id.as_deref(),
        "broadcast",
        "producer",
        &run.message,
    );
    emit_crew(&app, "start", &run, steps.first().cloned().unwrap_or_default().as_str());
    save_run(&db, &run);
    let out = serde_json::to_value(&run).unwrap_or_else(|_| json!({}));
    *guard = Some(run);
    Ok(out)
}

/// 前端汇报某一步的结果：Rust 侧推进队列、必要时停在确认点
#[tauri::command(rename_all = "snake_case")]
pub fn crew_report(
    app: AppHandle,
    state: State<'_, CrewRuntime>,
    db: State<'_, Db>,
    run_id: String,
    step: String,
    ok: bool,
    detail: Option<String>,
) -> Result<Value, String> {
    let mut guard = state.0.lock().map_err(|e| format!("状态锁失败: {e}"))?;
    let run = guard.as_mut().ok_or("没有正在跑的剧组任务")?;
    if run.run_id != run_id {
        return Err("run_id 不匹配（可能已经换了一次任务）".into());
    }

    let detail_text = detail.unwrap_or_default();
    if ok {
        if !run.done.iter().any(|s| s == &step) {
            run.done.push(step.clone());
        }
        run.queue.retain(|s| s != &step);
        run.message = if detail_text.is_empty() {
            format!("{step} 完成")
        } else {
            format!("{step} 完成：{detail_text}")
        };
    } else {
        run.status = "failed".into();
        run.message = if detail_text.is_empty() {
            format!("{step} 失败")
        } else {
            format!("{step} 失败：{detail_text}")
        };
    }

    run.updated_at = now_iso();

    // 成功且下一个节点是确认点 → 停在 paused，等老板审定
    let mut kind = if ok { "step" } else { "failed" };
    if ok {
        if let Some(next) = run.queue.first().cloned() {
            if run.confirm_at.iter().any(|c| c == &next) && run.status != "failed" {
                run.status = "paused".into();
                run.message = format!("到确认点「{next}」：等老板审定后继续");
                kind = "paused";
            }
        } else {
            run.status = "finished".into();
            run.message = "全部步骤完成".into();
            kind = "done";
        }
    }

    log_message(
        &db,
        &run.project_id,
        run.episode_id.as_deref(),
        if ok { "broadcast" } else { "approval" },
        "producer",
        &run.message,
    );
    emit_crew(&app, kind, run, step.as_str());
    save_run(&db, run);
    Ok(serde_json::to_value(&*run).unwrap_or_else(|_| json!({})))
}

/// 手动暂停：把状态置 paused 并广播，前端据此在节点边界挂起流水线
#[tauri::command(rename_all = "snake_case")]
pub fn crew_pause(
    app: AppHandle,
    state: State<'_, CrewRuntime>,
    db: State<'_, Db>,
    run_id: String,
) -> Result<Value, String> {
    let mut guard = state.0.lock().map_err(|e| format!("状态锁失败: {e}"))?;
    let run = guard.as_mut().ok_or("没有正在跑的剧组任务")?;
    if run.run_id != run_id {
        return Err("run_id 不匹配".into());
    }
    run.status = "paused".into();
    run.message = "已暂停：当前节点跑完就停住".into();
    run.updated_at = now_iso();
    emit_crew(&app, "paused", run, "");
    save_run(&db, run);
    Ok(serde_json::to_value(&*run).unwrap_or_else(|_| json!({})))
}

/// 终止本次运行：区别于 `crew_pause`（跑完当前节点再停）与 `crew_resume{cancel}`
/// （只在确认点取消）——任意时刻调用都立即落终态，已完成步骤与产物保留，可重新 `crew_start`。
#[tauri::command(rename_all = "snake_case")]
pub fn crew_stop(
    app: AppHandle,
    state: State<'_, CrewRuntime>,
    db: State<'_, Db>,
    run_id: String,
    reason: Option<String>,
) -> Result<Value, String> {
    let mut guard = state.0.lock().map_err(|e| format!("状态锁失败: {e}"))?;
    let run = guard.as_mut().ok_or("没有正在跑的剧组任务")?;
    if run.run_id != run_id {
        return Err("run_id 不匹配（可能已经换了一次任务）".into());
    }
    if run.status == "finished" {
        return Err("本次运行已完成，无需终止".into());
    }
    // 已在终态则不重复落库，避免把「已完成步骤」写乱
    if run.status != "canceled" {
        run.status = "canceled".into();
        run.queue.clear();
        run.awaiting_action = None;
        run.message = match reason.as_deref().map(str::trim) {
            Some(r) if !r.is_empty() => format!("已终止：{r}（已完成步骤保留，可重新启动）"),
            _ => "已终止：已完成步骤保留，可重新启动".into(),
        };
        run.updated_at = now_iso();
        emit_crew(&app, "canceled", run, "");
        save_run(&db, run);
    }
    Ok(serde_json::to_value(&*run).unwrap_or_else(|_| json!({})))
}

/// 确认点放行 / 暂停 / 取消
#[tauri::command(rename_all = "snake_case")]
pub fn crew_resume(
    app: AppHandle,
    state: State<'_, CrewRuntime>,
    db: State<'_, Db>,
    run_id: String,
    cancel: Option<bool>,
) -> Result<Value, String> {
    let mut guard = state.0.lock().map_err(|e| format!("状态锁失败: {e}"))?;
    let run = guard.as_mut().ok_or("没有正在跑的剧组任务")?;
    if run.run_id != run_id {
        return Err("run_id 不匹配".into());
    }
    let cancel = cancel.unwrap_or(false);
    if cancel {
        run.status = "canceled".into();
        run.queue.clear();
        run.message = "已取消".into();
    } else if run.queue.is_empty() {
        // 队列已空时再点「继续」不该把已完成的任务拉回 running
        run.status = "finished".into();
        run.message = "全部步骤完成".into();
    } else {
        run.status = "running".into();
        run.message = "继续制作".into();
    }
    run.updated_at = now_iso();
    let kind = if cancel { "canceled" } else { "resume" };
    emit_crew(&app, kind, run, "");
    save_run(&db, run);
    Ok(serde_json::to_value(&*run).unwrap_or_else(|_| json!({})))
}

/// 记录本次派单的工单图与「正等哪个确认」（前端 dispatch 层调用）。
/// `job_dag` 为空时不覆盖已存的图；`awaiting_action` 传空串表示「不再等确认」。
#[tauri::command(rename_all = "snake_case")]
pub fn crew_plan(
    app: AppHandle,
    state: State<'_, CrewRuntime>,
    db: State<'_, Db>,
    run_id: String,
    job_dag: Option<Vec<String>>,
    awaiting_action: Option<String>,
) -> Result<Value, String> {
    let mut guard = state.0.lock().map_err(|e| format!("状态锁失败: {e}"))?;
    let run = guard.as_mut().ok_or("没有正在跑的剧组任务")?;
    if run.run_id != run_id {
        return Err("run_id 不匹配（可能已经换了一次任务）".into());
    }
    if let Some(d) = job_dag {
        run.job_dag = Some(serde_json::to_string(&d).unwrap_or_else(|_| "[]".into()));
    }
    if let Some(a) = awaiting_action {
        run.awaiting_action = if a.trim().is_empty() { None } else { Some(a) };
    }
    run.updated_at = now_iso();
    save_run(&db, run);
    emit_crew(&app, "plan", run, "");
    Ok(serde_json::to_value(&*run).unwrap_or_else(|_| json!({})))
}

/// 查询当前剧组状态（前端启动时对齐用；事件丢失也能靠它恢复）
#[tauri::command(rename_all = "snake_case")]
pub fn crew_state(state: State<'_, CrewRuntime>) -> Value {
    let guard = match state.0.lock() {
        Ok(g) => g,
        Err(_) => return json!(null),
    };
    match guard.as_ref() {
        Some(r) => serde_json::to_value(r).unwrap_or_else(|_| json!(null)),
        None => json!(null),
    }
}

/// 把查询结果整体转成 JSON 数组（列名即字段名，NULL → null）
fn rows_to_json(stmt: &mut rusqlite::Statement<'_>, params: &[&dyn rusqlite::ToSql]) -> Result<Vec<Value>, String> {
    let cols: Vec<String> = stmt.column_names().iter().map(|c| c.to_string()).collect();
    let rows = stmt
        .query_map(params, |r| {
            let mut obj = serde_json::Map::new();
            for (i, c) in cols.iter().enumerate() {
                let v: Value = match r.get::<_, Option<String>>(i) {
                    Ok(Some(s)) => Value::String(s),
                    Ok(None) => Value::Null,
                    Err(_) => Value::Null,
                };
                obj.insert(c.clone(), v);
            }
            Ok(Value::Object(obj))
        })
        .map_err(|e| format!("查询剧组消息失败: {e}"))?;
    let mut out = Vec::new();
    for row in rows {
        if let Ok(v) = row {
            out.push(v);
        }
    }
    Ok(out)
}

/// 群聊历史：读 crew_messages（重启后也能看到之前的播报）
///
/// `before` 是向上翻页游标（created_at），始终按 created_at 倒序返回。
#[tauri::command(rename_all = "snake_case")]
pub fn crew_messages(
    db: State<'_, Db>,
    project_id: Option<String>,
    episode_id: Option<String>,
    limit: Option<i64>,
    before: Option<String>,
) -> Result<Vec<Value>, String> {
    let conn = db.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let take = limit.unwrap_or(50).clamp(1, 200);

    let mut sql = String::from("SELECT * FROM crew_messages WHERE 1 = 1");
    if project_id.is_some() {
        sql.push_str(" AND project_id = ?");
    }
    if episode_id.is_some() {
        sql.push_str(" AND episode_id = ?");
    }
    if before.is_some() {
        sql.push_str(" AND created_at < ?");
    }
    sql.push_str(" ORDER BY created_at DESC LIMIT ?");

    let pid = project_id.unwrap_or_default();
    let eid = episode_id.unwrap_or_default();
    let cur = before.unwrap_or_default();
    let mut binds: Vec<&dyn rusqlite::ToSql> = Vec::new();
    if !pid.is_empty() {
        binds.push(&pid);
    }
    if !eid.is_empty() {
        binds.push(&eid);
    }
    if !cur.is_empty() {
        binds.push(&cur);
    }
    binds.push(&take);

    let mut stmt = conn.prepare(&sql).map_err(|e| format!("查询群聊失败: {e}"))?;
    rows_to_json(&mut stmt, &binds)
}

/// 写入 / 更新一条剧组消息（前端乐观消息拿回真实 id 与落库后整行）
///
/// - 缺 `id` 或传空串 → 由 db::upsert 生成
/// - 只给 `role` 不给 `station`（或反之）时双向补齐，保证老读取路径仍能按 station 分组
/// - 只给 `kind` 不给 `msg_type` 时补齐 msg_type，老读取路径不至于读到空类型
#[tauri::command(rename_all = "snake_case")]
pub fn crew_message_upsert(db: State<'_, Db>, message: Value) -> Result<Value, String> {
    let conn = db.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let mut obj = message
        .as_object()
        .cloned()
        .ok_or_else(|| "message 必须是 JSON 对象".to_string())?;

    let str_of = |o: &serde_json::Map<String, Value>, k: &str| -> Option<String> {
        o.get(k).and_then(|v| v.as_str()).filter(|s| !s.is_empty()).map(str::to_string)
    };

    match (str_of(&obj, "role"), str_of(&obj, "station")) {
        (Some(r), None) => {
            obj.insert("station".into(), Value::String(r));
        }
        (None, Some(s)) => {
            obj.insert("role".into(), Value::String(s));
        }
        _ => {}
    }
    if str_of(&obj, "msg_type").is_none() {
        if let Some(k) = str_of(&obj, "kind") {
            obj.insert("msg_type".into(), Value::String(k));
        }
    }
    // 空 id 交给后端生成，避免 upsert 把 "" 当成已存在的行
    if str_of(&obj, "id").is_none() {
        obj.remove("id");
    }

    db::upsert(&conn, "crew_messages", &Value::Object(obj))
}

/// 未完成消息的实际查询（连接级，供两个命令复用，避免 State 跨命令传递）
fn pending_rows(
    conn: &rusqlite::Connection,
    project_id: &str,
    episode_id: &str,
) -> Result<Vec<Value>, String> {
    let mut sql = String::from(
        "SELECT * FROM crew_messages WHERE status IN ('pending','awaiting','running')",
    );
    if !project_id.is_empty() {
        sql.push_str(" AND project_id = ?");
    }
    if !episode_id.is_empty() {
        sql.push_str(" AND episode_id = ?");
    }
    sql.push_str(" ORDER BY created_at ASC LIMIT 200");

    let mut binds: Vec<&dyn rusqlite::ToSql> = Vec::new();
    if !project_id.is_empty() {
        binds.push(&project_id);
    }
    if !episode_id.is_empty() {
        binds.push(&episode_id);
    }

    let mut stmt = conn.prepare(&sql).map_err(|e| format!("查询未完成消息失败: {e}"))?;
    rows_to_json(&mut stmt, &binds)
}

/// 未完成的消息（pending / awaiting / running）：重启后用它做恢复提示。
/// **不自动重放 costly 动作**，由前端按 risk 决定是「继续等」还是「重新确认」。
#[tauri::command(rename_all = "snake_case")]
pub fn crew_message_pending(
    db: State<'_, Db>,
    project_id: Option<String>,
    episode_id: Option<String>,
) -> Result<Vec<Value>, String> {
    let conn = db.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    pending_rows(
        &conn,
        project_id.as_deref().unwrap_or_default(),
        episode_id.as_deref().unwrap_or_default(),
    )
}

/// 一次性取「当前 run + 未完成消息」，减少前端启动时的两次 IPC
#[tauri::command(rename_all = "snake_case")]
pub fn crew_run_get(
    state: State<'_, CrewRuntime>,
    db: State<'_, Db>,
    project_id: Option<String>,
    episode_id: Option<String>,
) -> Value {
    // 先在内存里取快照再放锁（save_run 是 state→db 加锁顺序，这里不能反过来拿，避免死锁）
    let mem = match state.0.lock() {
        Ok(g) => g.as_ref().cloned(),
        Err(_) => None,
    };
    let conn = match db.0.lock() {
        Ok(c) => Some(c),
        Err(_) => None,
    };
    // 内存里没有（刚重启）→ 从 crew_run 快照读回，派单 DAG 与等待点不丢
    let run = match mem {
        Some(r) => serde_json::to_value(r).unwrap_or(Value::Null),
        None => conn.as_ref().and_then(|g| load_run_json(g)).unwrap_or(Value::Null),
    };
    let pending = match conn.as_ref() {
        Some(c) => pending_rows(
            c,
            project_id.as_deref().unwrap_or_default(),
            episode_id.as_deref().unwrap_or_default(),
        )
        .unwrap_or_default(),
        None => Vec::new(),
    };
    json!({ "run": run, "pending": pending })
}

/// 让 Tauri 状态在 setup 阶段注册（main.rs 调用）
pub fn init() -> CrewRuntime {
    CrewRuntime(Mutex::new(None))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    fn tmp_db(tag: &str) -> (std::path::PathBuf, Db) {
        let dir = std::env::temp_dir().join(format!("f2_crew_run_{}_{}", tag, std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        let path = dir.join("t.db");
        let _ = std::fs::remove_file(&path);
        let conn = crate::db::open(&path).expect("建库失败");
        (path, Db(Mutex::new(conn)))
    }

    fn sample() -> RunState {
        RunState {
            run_id: "run_test_1".into(),
            project_id: "p1".into(),
            episode_id: Some("e1".into()),
            queue: vec!["images".into()],
            done: vec!["setting".into()],
            status: "paused".into(),
            confirm_at: vec!["images".into()],
            message: "等确认".into(),
            job_dag: Some("[\"av:images,videos\"]".into()),
            awaiting_action: Some("dispatch.resume:av".into()),
            started_at: "2026-12-20T10:00:00.000".into(),
            updated_at: "2026-12-20T10:00:01.000".into(),
        }
    }

    /// spec §4.3：派单 DAG 与「正等哪个确认」必须落库；重开库（等价重启）后能读回
    #[test]
    fn crew_run_snapshot_roundtrip_keeps_job_dag_and_awaiting_action() {
        let (path, db) = tmp_db("roundtrip");
        save_run(&db, &sample());
        // 重新开库 = 模拟进程重启：内存里的 RunState 已丢，只剩 crew_run 快照
        let conn2 = crate::db::open(&path).expect("重开失败");
        let v = load_run_json(&conn2).expect("应能读回 run 快照");
        assert_eq!(v["status"], "paused");
        assert_eq!(v["awaiting_action"], "dispatch.resume:av");
        assert_eq!(v["job_dag"][0], "av:images,videos");
        assert_eq!(v["queue"][0], "images");
        assert_eq!(v["done"][0], "setting");
        assert_eq!(v["restored_from_db"], true);
        let _ = std::fs::remove_dir_all(path.parent().unwrap());
    }

    /// 同一 run 再存一次只更新那一行（updated_at 变），不新增行
    #[test]
    fn crew_run_snapshot_upserts_single_row() {
        let (path, db) = tmp_db("upsert");
        save_run(&db, &sample());
        let mut again = sample();
        again.status = "running".into();
        again.awaiting_action = None;
        again.updated_at = "2026-12-20T10:00:09.000".into();
        save_run(&db, &again);
        let conn2 = crate::db::open(&path).expect("重开失败");
        let mut stmt = conn2.prepare("SELECT COUNT(*) FROM crew_run").unwrap();
        let n: i64 = stmt.query_row([], |r| r.get(0)).unwrap();
        assert_eq!(n, 1, "快照应只有一行");
        let v = load_run_json(&conn2).unwrap();
        assert_eq!(v["status"], "running");
        assert!(v["awaiting_action"].is_null(), "确认点清空后应读回 null");
        let _ = std::fs::remove_dir_all(path.parent().unwrap());
    }

    /// G-06：重启时 running / paused 的 run 必须落终态并重建进内存，不能假装还在跑
    #[test]
    fn recover_from_db_marks_interrupted_run_canceled_and_restores_memory() {
        let (path, db) = tmp_db("recover_interrupted");
        let mut run = sample();
        run.status = "running".into();
        run.awaiting_action = None;
        save_run(&db, &run);
        // 新进程：内存为空，重新开库
        drop(db);
        let conn2 = crate::db::open(&path).expect("重开失败");
        let db2 = Db(Mutex::new(conn2));
        let runtime = CrewRuntime(Mutex::new(None));
        let out = recover_from_db(&db2, &runtime).expect("恢复失败");
        assert_eq!(out["restored"], true);
        assert_eq!(out["interrupted"], true);
        assert_eq!(out["status"], "canceled");
        let mem = runtime.0.lock().unwrap().as_ref().unwrap().clone();
        assert_eq!(mem.status, "canceled");
        assert!(mem.queue.is_empty(), "中断后的队列应清空，不可自动续跑");
        assert!(mem.awaiting_action.is_none());
        assert!(mem.message.contains("重启"));
        assert_eq!(mem.done, vec!["setting"], "已完成步骤与产物保留");
        let v = load_run_json(&db2.0.lock().unwrap()).unwrap();
        assert_eq!(v["status"], "canceled", "内存与库必须同口径");
        let _ = std::fs::remove_dir_all(path.parent().unwrap());
    }

    /// G-06：已结束的 run 原样恢复，不能被误标成中断
    #[test]
    fn recover_from_db_keeps_terminal_run_untouched() {
        let (path, db) = tmp_db("recover_terminal");
        let mut run = sample();
        run.status = "finished".into();
        run.awaiting_action = None;
        save_run(&db, &run);
        drop(db);
        let conn2 = crate::db::open(&path).expect("重开失败");
        let db2 = Db(Mutex::new(conn2));
        let runtime = CrewRuntime(Mutex::new(None));
        let out = recover_from_db(&db2, &runtime).expect("恢复失败");
        assert_eq!(out["interrupted"], false);
        assert_eq!(out["status"], "finished");
        assert_eq!(runtime.0.lock().unwrap().as_ref().unwrap().status, "finished");
        let _ = std::fs::remove_dir_all(path.parent().unwrap());
    }
}
