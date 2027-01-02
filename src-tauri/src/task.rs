//! 生成任务表：把 `job` 表改造成真任务表。
//!
//! 设计要点（对齐 reveric 的 GenerationTasks）：
//! - 一行任务 = 一次可追溯的生成请求：request_json 存请求快照，重试按它重放；
//! - 6 态状态机：queued / running / action_required / completed / failed / cancelled；
//! - 三层错误：error_message（界面人话）、error_code（分类，便于统计与判断能否重试）、
//!   error_detail（脱敏原文，界面上折叠展示），并把原文落盘到 temp\task_raw_<kind>_<ts>.txt；
//! - 同一 (shot_id, kind) 有未完成任务时拒绝新提交，避免重复计费；
//! - 启动时把遗留 running 标成 action_required，让用户在「生成」页看到并决定重试。
use crate::db::{self, Db};
use serde_json::{json, Value};
use std::path::PathBuf;
use tauri::{Emitter, Manager, State};

/// 进程内 AppHandle：任务状态一变就广播 `job_event`，前端各页据此失效重取。
/// 用 OnceLock 而不是给 begin/settle 加参数，是为了不动 23 个现有调用点。
static APP: std::sync::OnceLock<tauri::AppHandle> = std::sync::OnceLock::new();

/// 应用启动时登记 AppHandle（main.rs setup 里调用一次）。
pub fn bind_app(app: tauri::AppHandle) {
    let _ = APP.set(app);
}

/// 广播一次任务状态变化。前端只认 id/status/path/message，具体归属自己回查。
fn emit_job(id: &str, status: &str, path: Option<String>, message: Option<String>) {
    let Some(app) = APP.get() else { return };
    let payload = json!({ "id": id, "status": status, "path": path, "message": message });
    let _ = app.emit("job_event", payload);
}

pub const ST_QUEUED: &str = "queued";
pub const ST_RUNNING: &str = "running";
pub const ST_ACTION: &str = "action_required";
pub const ST_COMPLETED: &str = "completed";
pub const ST_FAILED: &str = "failed";
pub const ST_CANCELLED: &str = "cancelled";

/// 取消标记的返回文案：调用方据此把结果区分为「用户取消」而不是「失败」。
pub const ERR_CANCELLED: &str = "已取消";

/// 已请求取消的任务 id。
/// 合成这种多阶段任务（逐镜归一化 → concat / 叠化 → 混音）在阶段边界查一次标记，
/// 已生成的片段保留，整体落「已取消」，不再继续烧后面的阶段。
static CANCEL_REQ: std::sync::OnceLock<std::sync::Mutex<std::collections::HashSet<String>>> =
    std::sync::OnceLock::new();

fn cancel_set() -> &'static std::sync::Mutex<std::collections::HashSet<String>> {
    CANCEL_REQ.get_or_init(|| std::sync::Mutex::new(std::collections::HashSet::new()))
}

/// 这个任务是否已被请求取消（阶段边界轮询用）。
pub fn is_cancelled(id: &str) -> bool {
    let key = id.trim();
    if key.is_empty() {
        return false;
    }
    match cancel_set().lock() {
        Ok(g) => g.contains(key),
        Err(_) => false,
    }
}

fn mark_cancelled(id: &str) {
    if let Ok(mut g) = cancel_set().lock() {
        g.insert(id.trim().to_string());
    }
}

fn clear_cancelled(id: &str) {
    if let Ok(mut g) = cancel_set().lock() {
        g.remove(id.trim());
    }
}

/// 用户点「取消」的落库逻辑：置标记 + 把 job 落「已取消」，真正停手由任务自己在阶段边界完成。
/// 已完成的任务拒绝取消（它已经结束了，取消没有意义）；已取消的重复点幂等返回。
/// 对 crate 内可见：合成页按剧集 id 查任务后复用同一套取消口径（`media::compose_cancel`）。
pub(crate) fn cancel_locked(conn: &rusqlite::Connection, id: &str) -> Result<Value, String> {
    let jid = id.trim().to_string();
    if jid.is_empty() {
        return Err("没给任务 id".into());
    }
    let row = db::get_by_id(conn, "job", &jid)?;
    if row.is_null() {
        return Err("任务不存在，可能已被删除".into());
    }
    let st = row.get("status").and_then(|v| v.as_str()).unwrap_or("").to_string();
    if st == ST_CANCELLED {
        return Ok(json!({ "ok": true, "id": jid, "status": ST_CANCELLED, "already": true }));
    }
    if !ACTIVE.contains(&st.as_str()) && st != ST_ACTION {
        let label = match st.as_str() {
            ST_COMPLETED => "已完成",
            ST_FAILED => "已失败",
            _ => "已结束",
        };
        return Err(format!("这个任务{label}，不用取消"));
    }
    mark_cancelled(&jid);
    crate::applog::event(
        "task.cancel",
        "任务取消",
        &format!("id={jid} kind={}", row.get("kind").and_then(|v| v.as_str()).unwrap_or("-")),
    );
    db::upsert(
        conn,
        "job",
        &json!({
            "id": jid,
            "status": ST_CANCELLED,
            "error_code": "cancelled",
            "error_message": ERR_CANCELLED,
            "error": ERR_CANCELLED,
            "finished_at": now_iso(),
        }),
    )?;
    emit_job(&jid, ST_CANCELLED, None, Some(ERR_CANCELLED.to_string()));
    Ok(json!({ "ok": true, "id": jid, "status": ST_CANCELLED }))
}

/// 收尾：任务被取消时保留「已取消」，不要被 settle 的失败分支覆盖成 failed。
pub fn settle_cancelled(db: &Db, id: &str) {
    {
        let conn = match db.0.lock() {
            Ok(c) => c,
            Err(_) => return,
        };
        let _ = db::upsert(
            &conn,
            "job",
            &json!({
                "id": id,
                "status": ST_CANCELLED,
                "error_code": "cancelled",
                "error_message": ERR_CANCELLED,
                "error": ERR_CANCELLED,
                "finished_at": now_iso(),
            }),
        );
    }
    clear_cancelled(id);
    emit_job(id, ST_CANCELLED, None, Some(ERR_CANCELLED.to_string()));
}

/// 视为「占着这个镜头」的活跃状态。
const ACTIVE: [&str; 2] = [ST_QUEUED, ST_RUNNING];

pub fn kind_label(kind: &str) -> &'static str {
    match kind {
        "image" => "出图",
        "image_edit" => "局部重绘",
        "video" => "生视频",
        "tts" => "配音",
        "compose" => "合成",
        _ => "生成",
    }
}

fn now_iso() -> String {
    chrono::Local::now().format("%Y-%m-%dT%H:%M:%S%.3f").to_string()
}

fn stamp() -> String {
    chrono::Local::now().format("%Y%m%d_%H%M%S").to_string()
}

/// 原始错误落盘目录：与应用数据目录分开，避免和用户素材混在一起。
fn raw_dir() -> PathBuf {
    if let Ok(d) = std::env::var("F2_TASK_RAW_DIR") {
        let d = d.trim();
        if !d.is_empty() {
            return PathBuf::from(d);
        }
    }
    let base = std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."));
    base.join("temp")
}


/// 落盘前脱敏：注释一直写「脱敏后落盘」，实际是把上游原文原样写下去。
/// 上游错误常带 Authorization、api_key、sk- 前缀的密钥，这里按行掩码。
fn redact(text: &str) -> String {
    fn mask_after(line: &str, needle: &str) -> String {
        match line.find(needle) {
            Some(i) => format!("{}{}***", &line[..i + needle.len()], ""),
            None => line.to_string(),
        }
    }
    let mut out = String::with_capacity(text.len() + 8);
    for line in text.lines() {
        let low = line.to_lowercase();
        let masked = if low.contains("authorization") && low.contains("bearer") {
            match line.to_lowercase().find("bearer") {
                Some(i) => format!("{}***", &line[..i + 6]),
                None => "Authorization: ***".to_string(),
            }
        } else if low.contains("api_key") || low.contains("apikey") || low.contains("api-key") {
            match line.find(':') {
                Some(i) => format!("{}***", &line[..i + 1]),
                None => match line.find('=') {
                    Some(i) => format!("{}***", &line[..i + 1]),
                    None => "api_key = ***".to_string(),
                },
            }
        } else if low.contains("sk-") {
            mask_after(line, "sk-")
        } else {
            line.to_string()
        };
        out.push_str(&masked);
        out.push('\n');
    }
    out
}

/// 把上游原文脱敏后落盘，返回路径。落盘失败不影响主流程。
fn dump_raw(kind: &str, detail: &str) -> Option<String> {
    let dir = raw_dir();
    if std::fs::create_dir_all(&dir).is_err() {
        return None;
    }
    let path = dir.join(format!("task_raw_{}_{}.txt", kind, stamp()));
    let body = format!(
        "kind: {kind}\ncreated_at: {}\n\n===== error_detail =====\n{}\n",
        now_iso(),
        redact(detail)
    );
    std::fs::write(&path, redact(&body)).ok()?;
    Some(path.to_string_lossy().to_string())
}

/// 把上游原始响应落盘（取证专用：只写文件、不改任何流程与返回值）。
///
/// 与 `dump_raw` 的区别：`dump_raw` 写的是错误文案，这里写的是**上游响应原文**，
/// 用来复查「到底返回了什么字段、链接长什么样」，例如视频轮询的 JSON。
/// 返回落盘路径，失败时返回 None（调用方一律忽略）。
pub fn dump_raw_body(kind: &str, label: &str, body: &str) -> Option<String> {
    let dir = raw_dir();
    if std::fs::create_dir_all(&dir).is_err() {
        return None;
    }
    // 轮询可能在同秒内连发多次，用毫秒时间戳，避免同名覆盖丢证据
    let millis = chrono::Local::now().format("%Y%m%d_%H%M%S%3f").to_string();
    let path = dir.join(format!("task_raw_{}_{}.txt", kind, millis));
    let text = format!(
        "kind: {kind}\nlabel: {label}\ncreated_at: {}\n\n===== body =====\n{}\n",
        now_iso(),
        body
    );
    std::fs::write(&path, text).ok()?;
    Some(path.to_string_lossy().to_string())
}

/// 错误分类：决定「重试」是否有意义，以及界面上给什么建议。
pub fn classify(err: &str) -> (&'static str, &'static str, bool) {
    let e = err.to_lowercase();
    if e.contains("没有可用的") || e.contains("没有填") || e.contains("未配置") {
        return ("no_provider", "没有可用的通道或通道没填全（Base URL / 模型名 / Key），到「设置」补全后再重试", true);
    }
    if e.contains("401") || e.contains("403") || e.contains("unauthorized") || e.contains("invalid api") {
        return ("unauthorized", "通道鉴权失败（401/403）：Key 无效或没有该模型权限", true);
    }
    if e.contains("请求失败")
        || e.contains("连接")
        || e.contains("connection")
        || e.contains("dns")
        || e.contains("network")
    {
        return ("network", "连不上上游：检查通道的 Base URL 与网络后重试", true);
    }
    if e.contains("超时") || e.contains("timeout") || e.contains("timed out") {
        return ("timeout", "上游超时：可稍后重试，或在通道里调大 timeout_sec", true);
    }
    if e.contains("http 429") || e.contains("rate limit") {
        return ("rate_limited", "上游限流（429）：稍等再试", true);
    }
    if let Some(pos) = e.find("http ") {
        let digits: String = e[pos + 5..].chars().take_while(|c| c.is_ascii_digit()).collect();
        if digits.len() == 3 {
            if digits.starts_with('5') {
                return ("upstream_5xx", "上游服务异常（5xx）：稍后自动重试", true);
            }
            if digits.starts_with('4') {
                return ("upstream_http", "上游返回错误：详情见下方原文", true);
            }
        } else {
            let tail: String = e[pos..].chars().take(12).collect();
            if tail.contains('4') || tail.contains('5') {
                return ("upstream_http", "上游返回错误：详情见下方原文", true);
            }
        }
    }
    if e.contains("尚未") || e.contains("还没有") || e.contains("请先") || e.contains("不存在") {
        return ("precondition", "前置条件不满足：按提示补齐后再重试", true);
    }
    ("unknown", "生成失败：详情见下方原文，可重试", true)
}

// —— G-10 自动重试与退避 ——
// 只对「瞬时错误」自动重放：429 限流、超时、网络/连接、上游 5xx。
// 配置类（缺通道 / 鉴权 / 前置条件 / 4xx 参数错）绝不自动重试，避免重复扣费或刷坏请求。
pub const MAX_AUTO_ATTEMPTS: i64 = 3;

pub fn is_auto_retryable(code: &str) -> bool {
    matches!(code, "network" | "timeout" | "rate_limited" | "upstream_5xx")
}

/// 指数退避：429 从 5s 起（给上游限流窗口留时间），其余从 2s 起，封顶 120s。
pub fn backoff_sec(attempt: i64, code: &str) -> i64 {
    let base: i64 = if code == "rate_limited" { 5 } else { 2 };
    let exp = (attempt - 1).clamp(0, 6) as u32;
    (base * 2i64.pow(exp)).min(120)
}

pub struct RetryDecision {
    pub auto: bool,
    pub status: &'static str,
    pub delay_sec: i64,
    pub next_attempt: i64,
}

pub fn decide_retry(code: &str, attempt: i64) -> RetryDecision {
    let a = attempt.max(1);
    if is_auto_retryable(code) && a < MAX_AUTO_ATTEMPTS {
        RetryDecision {
            auto: true,
            status: ST_QUEUED,
            delay_sec: backoff_sec(a, code),
            next_attempt: a + 1,
        }
    } else {
        RetryDecision {
            auto: false,
            status: if matches!(code, "no_provider" | "unauthorized" | "precondition") {
                ST_ACTION
            } else {
                ST_FAILED
            },
            delay_sec: 0,
            next_attempt: a,
        }
    }
}

fn iso_after_sec(sec: i64) -> String {
    (chrono::Local::now() + chrono::Duration::seconds(sec))
        .format("%Y-%m-%dT%H:%M:%S%.3f")
        .to_string()
}

/// 列出到点的自动重试任务（只认 attempt>1 且带 next_retry_at 的行；
/// 普通新提交的 queued 任务 attempt=1、next_retry_at 为空，不会被误重放）。
pub fn due_retry_ids(db: &Db) -> Result<Vec<String>, String> {
    let conn = db.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let rows = db::list(&conn, "job", None, None)?;
    let now = now_iso();
    let mut ids = Vec::new();
    for r in rows {
        let st = r.get("status").and_then(|v| v.as_str()).unwrap_or("");
        let attempt = r.get("attempt").and_then(|v| v.as_i64()).unwrap_or(1);
        let at = r.get("next_retry_at").and_then(|v| v.as_str()).unwrap_or("");
        let gone = r.get("deleted_at").and_then(|v| v.as_str()).unwrap_or("").trim().len() > 0;
        if st == ST_QUEUED && attempt > 1 && !gone && !at.is_empty() && at <= now.as_str() {
            if let Some(id) = r.get("id").and_then(|v| v.as_str()) {
                ids.push(id.to_string());
            }
        }
    }
    Ok(ids)
}

/// 原子占坑：把到点任务落「已自动重试」，防止 sweeper 多轮并发重放同一条。
pub fn claim_due_retry(db: &Db, id: &str) -> Result<bool, String> {
    let conn = db.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let row = db::get_by_id(&conn, "job", id)?;
    if row.is_null() {
        return Ok(false);
    }
    let st = row.get("status").and_then(|v| v.as_str()).unwrap_or("");
    let attempt = row.get("attempt").and_then(|v| v.as_i64()).unwrap_or(1);
    let at = row.get("next_retry_at").and_then(|v| v.as_str()).unwrap_or("");
    if st != ST_QUEUED || attempt <= 1 || at.is_empty() || at > now_iso().as_str() {
        return Ok(false);
    }
    db::upsert(
        &conn,
        "job",
        &json!({
            "id": id,
            "status": ST_CANCELLED,
            "error_code": "auto_retried",
            "error_message": "已自动重试（新任务见下方）",
            "next_retry_at": Value::Null,
            "finished_at": now_iso(),
        }),
    )?;
    Ok(true)
}

/// 从成功返回值里取产物路径（不同 kind 字段名不同）。
fn result_path_of(res: &Value) -> Option<String> {
    for k in ["path", "video_path", "audio_path", "output_path"] {
        if let Some(s) = res.get(k).and_then(|v| v.as_str()) {
            if !s.trim().is_empty() {
                return Some(s.to_string());
            }
        }
    }
    None
}

/// 开始一个任务：先做防重复检查，再落一行 queued 并置 running。
/// 资产的去重键：asset_type + asset_id + view（view 为空表示整资产）。
fn asset_key(request: &Value) -> Option<String> {
    let aid = request.get("asset_id").and_then(|v| v.as_str())?.trim();
    if aid.is_empty() {
        return None;
    }
    let atype = request.get("asset_type").and_then(|v| v.as_str()).unwrap_or("asset");
    let view = request.get("view").and_then(|v| v.as_str()).unwrap_or("");
    Some(format!("{atype}:{aid}:{view}"))
}

pub fn begin(
    db: &Db,
    kind: &str,
    episode_id: Option<&str>,
    shot_id: Option<&str>,
    project_id: Option<&str>,
    request: &Value,
) -> Result<String, String> {
    let conn = db.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;

    if let Some(sid) = shot_id.map(str::trim).filter(|s| !s.is_empty()) {
        let rows = db::list(&conn, "job", Some("shot_id"), Some(sid))?;
        for r in &rows {
            let k = r.get("kind").and_then(|v| v.as_str()).unwrap_or("");
            let st = r.get("status").and_then(|v| v.as_str()).unwrap_or("");
            let gone = r
                .get("deleted_at")
                .and_then(|v| v.as_str())
                .map(|s| !s.trim().is_empty())
                .unwrap_or(false);
            if k == kind && ACTIVE.contains(&st) && !gone {
                return Err(format!(
                    "该镜头已有未完成的{}任务（{}），等它结束或先取消再提交",
                    kind_label(kind),
                    if st == ST_RUNNING { "执行中" } else { "排队中" }
                ));
            }
        }
    }

    // 没显式给集时，用 shot 反查一次，保证任务能按集过滤
    // 资产出图：同 (asset_type, asset_id, view) 有未完成任务时拒绝
    if let Some(akey) = asset_key(request) {
        let rows = db::list(&conn, "job", Some("kind"), Some(kind))?;
        for r in &rows {
            let st = r.get("status").and_then(|v| v.as_str()).unwrap_or("");
            let gone = r
                .get("deleted_at")
                .and_then(|v| v.as_str())
                .map(|s| !s.trim().is_empty())
                .unwrap_or(false);
            if !ACTIVE.contains(&st) || gone {
                continue;
            }
            let raw = r.get("request_json").and_then(|v| v.as_str()).unwrap_or("");
            if let Ok(prev) = serde_json::from_str::<Value>(raw) {
                if asset_key(&prev).as_deref() == Some(akey.as_str()) {
                    return Err(format!(
                        "该资产这个视角已有未完成的{}任务（{}），等它结束再提交",
                        kind_label(kind),
                        if st == ST_RUNNING { "执行中" } else { "排队中" }
                    ));
                }
            }
        }
    }

    let ep_owned: Option<String> = match (episode_id, shot_id) {
        (Some(e), _) => Some(e.trim().to_string()).filter(|s| !s.is_empty()),
        (None, Some(s)) if !s.trim().is_empty() => {
            let shot = db::get_by_id(&conn, "shot", s.trim())?;
            shot.get("episode_id")
                .and_then(|v| v.as_str())
                .map(|x| x.to_string())
        }
        _ => None,
    };
    let episode_id = ep_owned.as_deref();

    let payload = json!({
        "kind": kind,
        "status": ST_QUEUED,
        "scope_project_id": project_id,
        "scope_episode_id": episode_id,
        // 兼容旧列：老页面/老数据仍按 episode_id / shot_id 读，这里同时写入
        "episode_id": episode_id,
        "shot_id": shot_id,
        "request_json": request.to_string(),
        "attempt": 1,
        "started_at": now_iso(),
        "provider": request.get("provider_name").and_then(|v| v.as_str()),
        "model": request.get("model").and_then(|v| v.as_str()),
        "prompt": request.get("prompt").and_then(|v| v.as_str()),
    });
    let row = db::upsert(&conn, "job", &payload)?;
    let id = row.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let _ = db::upsert(&conn, "job", &json!({ "id": id, "status": ST_RUNNING }));
    crate::applog::event(
        &format!("{kind}.begin"),
        "任务开始",
        &format!(
            "id={id} shot={} episode={} model={}",
            shot_id.unwrap_or("-"),
            episode_id.unwrap_or("-"),
            request.get("model").and_then(|v| v.as_str()).unwrap_or("-")
        ),
    );
    // 锁先放掉再广播：前端收到事件会立刻回查 task_list，别让它等这把锁
    drop(conn);
    emit_job(&id, ST_RUNNING, None, None);
    Ok(id)
}

/// 收尾：成功写 completed + result_path；失败写 failed / action_required + 三层错误并落盘原文。
/// 这里不返回错误——任务记录失败不能反过来把业务结果吞掉。
pub fn settle(db: &Db, id: &str, res: &Result<Value, String>) {
    let conn = match db.0.lock() {
        Ok(c) => c,
        Err(_) => return,
    };
    // 广播内容先攒下来，等锁放掉再发（前端收到事件会立刻回查 task_list）
    let mut out_status = ST_COMPLETED.to_string();
    let mut out_path: Option<String> = None;
    let mut out_msg: Option<String> = None;
    match res {
        Ok(v) => {
            let path = result_path_of(v);
            crate::applog::event(
                "task.completed",
                "任务成功",
                &format!("id={id} path={}", path.clone().unwrap_or_else(|| "-".into())),
            );
            out_path = path.clone();
            // B2-08：先把估算费用写回 job.cost，再标记 completed ——
            // 顺序反了会出现「已完成但费用还是 0」的中间态，看板一刷新就少算一笔
            match crate::cost::write_back_job_cost(&conn, id, v) {
                Ok(amount) if amount > 0.0 => crate::applog::event(
                    "task.cost",
                    "任务估算费用已记账",
                    &format!("id={id} cost={amount}（估算值）"),
                ),
                Ok(_) => {}
                Err(e) => crate::applog::event("task.cost_error", "估算费用记账失败", &format!("id={id} err={e}")),
            }
            let _ = db::upsert(
                &conn,
                "job",
                &json!({
                    "id": id,
                    "status": ST_COMPLETED,
                    "result_path": path,
                    "output_path": path,
                    "finished_at": now_iso(),
                    "error_code": Value::Null,
                    "error_message": Value::Null,
                    "error_detail": Value::Null,
                    "error": Value::Null,
                }),
            );
        }
        Err(e) => {
            let (code, message, _retryable) = classify(e);
            // G-10：瞬时错误按指数退避自动重排；配置类仍落 action_required，其余 failed
            let attempt = match conn.query_row(
                "SELECT attempt FROM job WHERE id = ?1",
                rusqlite::params![id],
                |r| r.get::<_, Option<i64>>(0),
            ) {
                Ok(Some(a)) => a,
                _ => 1,
            };
            let decision = decide_retry(code, attempt);
            let status = decision.status;
            out_status = status.to_string();
            out_msg = if decision.auto {
                Some(format!(
                    "{}（{} 秒后自动重试，第 {}/{} 次）",
                    message, decision.delay_sec, decision.next_attempt, MAX_AUTO_ATTEMPTS
                ))
            } else {
                Some(message.to_string())
            };
            let detail_path = dump_raw("task", e);
            let detail = match &detail_path {
                Some(p) => format!("{e}\n\n[原文已存档] {p}"),
                None => e.clone(),
            };
            crate::applog::event(
                "task.failed",
                "任务失败",
                &format!(
                    "id={id} code={code} msg={message} detail_path={}",
                    detail_path.clone().unwrap_or_else(|| "-".into())
                ),
            );
            let _ = db::upsert(
                &conn,
                "job",
                &json!({
                    "id": id,
                    "status": status,
                    "error_code": code,
                    "error_message": message,
                    "error_detail": detail.chars().take(4000).collect::<String>(),
                    // 兼容旧列：老页面读 error 字段
                    "error": message,
                    "attempt": decision.next_attempt,
                    "next_retry_at": if decision.auto { Value::String(iso_after_sec(decision.delay_sec)) } else { Value::Null },
                    "finished_at": if decision.auto { Value::Null } else { Value::String(now_iso()) },
                }),
            );
        }
    }
    drop(conn);
    emit_job(id, &out_status, out_path, out_msg);
}

/// 应用启动时调用：把遗留的 running/queued 标成 action_required，让用户能看见并重试。
pub fn recover_stale(db: &Db) -> Result<usize, String> {
    let conn = db.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let rows = db::list(&conn, "job", None, None)?;
    let mut n = 0usize;
    for r in rows {
        let st = r.get("status").and_then(|v| v.as_str()).unwrap_or("");
        if !ACTIVE.contains(&st) {
            continue;
        }
        let id = r.get("id").and_then(|v| v.as_str()).unwrap_or("");
        if id.is_empty() {
            continue;
        }
        let _ = db::upsert(
            &conn,
            "job",
            &json!({
                "id": id,
                "status": ST_ACTION,
                "error_code": "interrupted",
                "error_message": "应用退出时任务未完成，可重试",
                "error_detail": "任务在执行过程中被应用退出打断，未拿到上游结果；重试会按原请求参数重新提交",
                "finished_at": now_iso(),
            }),
        );
        n += 1;
    }
    if n > 0 {
        crate::storage::log_line(&format!("启动恢复：{n} 个未完成任务已标记为 action_required"));
    }
    Ok(n)
}

/// 任务清单：前端「生成」页读它。
#[tauri::command(rename_all = "snake_case")]
pub async fn task_list(
    state: State<'_, Db>,
    episode_id: Option<String>,
    limit: Option<usize>,
) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let parent = episode_id.as_deref().filter(|s| !s.trim().is_empty());
    let mut rows = if let Some(ep) = parent {
        db::list(&conn, "job", Some("episode_id"), Some(ep.trim()))?
    } else {
        db::list(&conn, "job", None, None)?
    };
    rows.retain(|r| {
        r.get("deleted_at")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().is_empty())
            .unwrap_or(true)
    });
    rows.sort_by(|a, b| {
        let ka = a.get("created_at").and_then(|v| v.as_str()).unwrap_or("");
        let kb = b.get("created_at").and_then(|v| v.as_str()).unwrap_or("");
        kb.cmp(ka)
    });
    let cap = limit.unwrap_or(200);
    rows.truncate(cap);
    enrich_ctx(&conn, &mut rows);
    Ok(Value::Array(rows))
}

/// 任务上下文：把「哪个项目 / 哪一集 / 哪个镜头或哪个人物 / 哪张图」直接算进返回行。
///
/// job 表的 scope_* 列大量为空（历史行、资产类任务），前端拿到一行只能看见 id 尾巴，
/// 所以归属统一在后端算好，前端只负责显示，不再拼四次请求去猜。
/// 字典表都是百级数据，一次读进内存比每行各查一次省得多。
fn enrich_ctx(conn: &rusqlite::Connection, rows: &mut [Value]) {
    use std::collections::HashMap;

    let mut project: HashMap<String, String> = HashMap::new();
    if let Ok(mut st) = conn.prepare("SELECT id, COALESCE(title, '') FROM project") {
        if let Ok(it) = st.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))) {
            for (id, title) in it.flatten() {
                project.insert(id, title);
            }
        }
    }

    // episode: id -> (project_id, index_no, title)
    let mut episode: HashMap<String, (String, i64, String)> = HashMap::new();
    if let Ok(mut st) = conn.prepare("SELECT id, COALESCE(project_id, ''), COALESCE(index_no, 0), COALESCE(title, '') FROM episode")
    {
        if let Ok(it) = st.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, i64>(2)?,
                r.get::<_, String>(3)?,
            ))
        }) {
            for (id, pid, no, title) in it.flatten() {
                episode.insert(id, (pid, no, title));
            }
        }
    }

    // shot: id -> (episode_id, index_no, image_path)
    let mut shot: HashMap<String, (String, i64, String)> = HashMap::new();
    if let Ok(mut st) = conn.prepare("SELECT id, COALESCE(episode_id, ''), COALESCE(index_no, 0), COALESCE(image_path, '') FROM shot")
    {
        if let Ok(it) = st.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, i64>(2)?,
                r.get::<_, String>(3)?,
            ))
        }) {
            for (id, ep, no, img) in it.flatten() {
                shot.insert(id, (ep, no, img));
            }
        }
    }

    // 资产：id -> (project_id, 中文类别, 名称)
    let mut asset: HashMap<String, (String, String, String)> = HashMap::new();
    for (table, label) in [("character", "人物"), ("location", "场景"), ("prop", "道具")] {
        let sql = format!("SELECT id, COALESCE(project_id, ''), COALESCE(name, '') FROM {table}");
        if let Ok(mut st) = conn.prepare(&sql) {
            if let Ok(it) = st.query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                ))
            }) {
                for (id, pid, name) in it.flatten() {
                    asset.insert(id, (pid, label.to_string(), name));
                }
            }
        }
    }

    let is_img = |p: &str| {
        let l = p.to_lowercase();
        [".jpg", ".jpeg", ".png", ".webp", ".gif", ".avif"].iter().any(|e| l.ends_with(e))
    };

    for row in rows.iter_mut() {
        let obj = match row.as_object_mut() {
            Some(o) => o,
            None => continue,
        };
        let s = |k: &str| -> String {
            obj.get(k)
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string()
        };
        let req: Value = serde_json::from_str(&s("request_json")).unwrap_or_else(|_| json!({}));
        let rs = |k: &str| -> String {
            req.get(k)
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string()
        };

        // 镜头 / 资产 / 集：三个来源按可信度依次取，不猜
        let shot_id = {
            let a = s("scope_shot_id");
            if a.is_empty() { rs("shot_id") } else { a }
        };
        let asset_id = {
            let a = s("scope_asset_id");
            if a.is_empty() { rs("asset_id") } else { a }
        };
        let mut ep_id = {
            let a = s("scope_episode_id");
            if a.is_empty() { s("episode_id") } else { a }
        };
        if ep_id.is_empty() {
            if let Some((ep, _, _)) = shot.get(&shot_id) {
                ep_id = ep.clone();
            }
        }
        let mut proj_id = s("scope_project_id");
        if proj_id.is_empty() {
            if let Some((pid, _, _)) = episode.get(&ep_id) {
                proj_id = pid.clone();
            }
        }
        if proj_id.is_empty() {
            if let Some((pid, _, _)) = asset.get(&asset_id) {
                proj_id = pid.clone();
            }
        }

        let ep_title = episode.get(&ep_id).map(|v| v.2.clone()).unwrap_or_default();
        let ep_no = episode.get(&ep_id).map(|v| v.1).unwrap_or(0);
        let proj_title = project.get(&proj_id).cloned().unwrap_or_default();

        // 目标：资产任务给「人物 · 陈小满」，镜头任务给「第 4 镜」，整集任务给「整集」
        let (t_kind, t_name) = if let Some((_, kind, name)) = asset.get(&asset_id) {
            (kind.clone(), name.clone())
        } else if let Some((_, no, _)) = shot.get(&shot_id) {
            ("镜头".to_string(), format!("第 {no} 镜"))
        } else if s("kind") == "compose" {
            ("整集".to_string(), "整集合成".to_string())
        } else {
            (String::new(), String::new())
        };

        // 缩略图：优先本次产物；视频/配音任务退回该镜已入的静帧，取不到就空着（不编）
        let mut thumb = {
            let a = s("result_path");
            if a.is_empty() { s("output_path") } else { a }
        };
        if !is_img(&thumb) {
            thumb = shot.get(&shot_id).map(|v| v.2.clone()).unwrap_or_default();
            if !is_img(&thumb) {
                thumb.clear();
            }
        }

        obj.insert("ctx_project_id".into(), json!(proj_id));
        obj.insert("ctx_project".into(), json!(proj_title));
        obj.insert("ctx_episode_id".into(), json!(ep_id));
        obj.insert("ctx_episode_no".into(), json!(ep_no));
        obj.insert("ctx_episode".into(), json!(ep_title));
        obj.insert("ctx_target_kind".into(), json!(t_kind));
        obj.insert("ctx_target".into(), json!(t_name));
        obj.insert("ctx_thumb".into(), json!(thumb));
    }
}

/// 取消：queued / running / action_required 一律落「已取消」。
/// running 的合成任务不会被打断在 ffmpeg 半截：它在阶段边界查取消标记后收手，
/// 已生成的片段与已完成产物保留，最终状态仍是「已取消」而不是「失败」。
#[tauri::command(rename_all = "snake_case")]
pub async fn task_cancel(state: State<'_, Db>, id: String) -> Result<bool, String> {
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    cancel_locked(&conn, &id)?;
    Ok(true)
}

/// 重试：按 request_json 重放原请求。失败/需人工处理的任务才允许重试。
#[tauri::command(rename_all = "snake_case")]
pub async fn task_retry(
    app: tauri::AppHandle,
    state: State<'_, Db>,
    id: String,
) -> Result<Value, String> {
    let row = {
        let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
        db::get_by_id(&conn, "job", id.trim())?
    };
    if row.is_null() {
        return Err("任务不存在，可能已被删除".into());
    }
    let st = row.get("status").and_then(|v| v.as_str()).unwrap_or("");
    if st != ST_FAILED && st != ST_ACTION && st != ST_CANCELLED {
        return Err(format!("当前状态（{st}）不需要重试：只有失败或需人工处理的任务可以重试"));
    }
    replay_job(app, state, &row).await
}

/// 按 request_json 重放原请求（手动重试与自动重试共用同一条路径）。
async fn replay_job(
    app: tauri::AppHandle,
    state: State<'_, Db>,
    row: &Value,
) -> Result<Value, String> {
    let (kind, req) = {
        let kind = row.get("kind").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let raw = row.get("request_json").and_then(|v| v.as_str()).unwrap_or("");
        let req: Value = serde_json::from_str(raw).unwrap_or_else(|_| json!({}));
        if req.as_object().map(|o| o.is_empty()).unwrap_or(true) {
            return Err("这条任务没有留下请求快照，无法按原参数重试".into());
        }
        (kind, req)
    };

    let g = |k: &str| req.get(k).and_then(|v| v.as_str()).map(|s| s.to_string());
    match kind.as_str() {
        // G-18：局部重绘 / 姿态锁按原参数重放（选区、指令、姿态参考图都留在请求快照里）
        "image_edit" => {
            crate::media::shot_image_edit(
                app,
                state,
                g("shot_id").unwrap_or_default(),
                g("mode"),
                req.get("rect").cloned(),
                g("instruction"),
                g("pose_ref"),
                g("provider_id"),
                g("model_override"),
                g("size"),
            )
            .await
        }
        "image" => {
            // 资产出图（角色/场景/道具）与镜头出图共用 kind=image，但请求快照里
            // 没有 shot_id，只有 asset_type/asset_id：以前一律按 shot_id 重试，
            // 等于拿空镜头 id 重放，必然失败。
            match (g("asset_type"), g("asset_id")) {
                (Some(table), Some(aid)) => {
                    crate::media::asset_image_generate(
                        app,
                        state,
                        table,
                        aid,
                        g("prompt"),
                        g("size"),
                        g("provider_id"),
                        g("model_override"),
                        // 角色页图片生成设置：重试沿用请求快照里的负向/质量/比例/参考图
                        g("negative_prompt"),
                        g("quality"),
                        g("ratio"),
                        // 请求快照里 ref_paths 是 JSON 数组；兼容存量 JSON 字符串快照
                        match req.get("ref_paths") {
                            Some(Value::String(s)) => serde_json::from_str::<Value>(s).ok(),
                            Some(v) => Some(v.clone()),
                            None => None,
                        },
                    )
                    .await
                }
                _ => {
                    crate::media::image_generate(
                        app,
                        state,
                        g("shot_id").unwrap_or_default(),
                        g("provider_id"),
                        g("model_override"),
                        g("prompt"),
                        g("size"),
                        None, // 重试沿用「批量」语义：不强制覆盖
                    )
                    .await
                }
            }
        }
        "video" => {
            crate::media::video_generate(
                app,
                state,
                g("shot_id").unwrap_or_default(),
                g("provider_id"),
                g("model_override"),
                g("prompt"),
                req.get("duration_sec").and_then(|v| v.as_f64()),
            )
            .await
        }
        "tts" => {
            crate::media::tts_generate(
                app,
                state,
                g("shot_id"),
                g("text"),
                g("provider_id"),
                g("model_override"),
                g("voice"),
                g("format"),
                g("emotion"),
                req.get("pitch").and_then(|v| v.as_f64()),
                req.get("split_tracks").and_then(|v| v.as_bool()),
            )
            .await
        }
        "compose" => {
            crate::media::compose_render(
                app,
                state,
                g("episode_id").unwrap_or_default(),
                None,
                None,
                None,
                g("srt_path"),
                g("srt_text"),
                g("bgm_path"),
                req.get("bgm_volume").and_then(|v| v.as_f64()),
                req.get("subtitle").and_then(|v| v.as_bool()),
                req.get("include_voice").and_then(|v| v.as_bool()),
                g("transition"),
                g("subtitle_style"),
            )
            .await
        }
        other => Err(format!("未知任务类型：{other}")),
    }
}

/// 消费所有到点的自动重试任务：先原子占坑再重放，重放失败交由新任务自己的 settle 处理。
pub async fn retry_due_now(app: tauri::AppHandle, state: State<'_, Db>) -> Result<Value, String> {
    let ids = due_retry_ids(state.inner())?;
    let mut done: Vec<String> = Vec::new();
    for id in ids {
        if !claim_due_retry(state.inner(), &id)? {
            continue;
        }
        let row = {
            let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
            db::get_by_id(&conn, "job", &id)?
        };
        let Some(st) = app.try_state::<Db>() else { break };
        match replay_job(app.clone(), st, &row).await {
            Ok(v) => {
                let new_id = v.get("id").and_then(|x| x.as_str()).unwrap_or("").to_string();
                if !new_id.is_empty() {
                    if let Ok(conn) = state.0.lock() {
                        let _ = db::upsert(
                            &conn,
                            "job",
                            &json!({"id": id, "error_message": format!("已自动重试，新任务 {new_id}") }),
                        );
                    }
                }
            }
            Err(e) => {
                if let Ok(conn) = state.0.lock() {
                    let _ = db::upsert(
                        &conn,
                        "job",
                        &json!({"id": id, "error_message": format!("自动重试派发失败：{e}，可手动重试") }),
                    );
                }
            }
        }
        done.push(id);
    }
    Ok(json!({ "ok": true, "retried": done.len(), "ids": done }))
}

/// 手动触发一次到点重试巡检（也便于烟测，不等 2 秒定时）
#[tauri::command(rename_all = "snake_case")]
pub async fn task_retry_due(app: tauri::AppHandle, state: State<'_, Db>) -> Result<Value, String> {
    retry_due_now(app, state).await
}

/// 启动后台退避巡检：每 2 秒看一次 due 队列；无到点任务时只读一次 job 表，开销可忽略。
pub fn spawn_retry_sweeper(app: tauri::AppHandle) {
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(std::time::Duration::from_secs(2)).await;
            let Some(state) = app.try_state::<Db>() else { continue };
            let _ = retry_due_now(app.clone(), state).await;
        }
    });
}

#[cfg(test)]
mod cancel_tests {
    use super::*;
    use rusqlite::Connection;

    fn test_conn() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        db::exec(&conn, db::SCHEMA).unwrap();
        // SCHEMA 只是建表基线，真实库靠 ensure_columns 补列（error_code / finished_at 等）
        db::ensure_columns(&conn).unwrap();
        conn
    }

    fn add_job(conn: &Connection, id: &str, status: &str) {
        conn.execute(
            "INSERT INTO job (id, kind, status, created_at, updated_at) VALUES (?1, 'compose', ?2, ?3, ?3)",
            rusqlite::params![id, status, db::now_iso()],
        )
        .unwrap();
    }

    fn status_of(conn: &Connection, id: &str) -> String {
        conn.query_row("SELECT status FROM job WHERE id = ?1", rusqlite::params![id], |r| r.get(0))
            .unwrap()
    }

    /// running 的合成任务可以被取消：状态落 cancelled，并且取消标记能被执行侧查到
    #[test]
    fn cancel_running_job_marks_flag_and_status() {
        let conn = test_conn();
        add_job(&conn, "job_run", ST_RUNNING);
        let out = cancel_locked(&conn, "job_run").unwrap();
        assert_eq!(out["status"], json!(ST_CANCELLED));
        assert_eq!(status_of(&conn, "job_run"), ST_CANCELLED);
        assert!(is_cancelled("job_run"), "取消标记必须置上，执行侧才能在阶段边界收手");
        // 收尾时保持「已取消」，不被失败分支覆盖
        settle_cancelled(&Db(std::sync::Mutex::new(test_conn())), "job_run");
        assert!(!is_cancelled("job_run"), "收尾后标记要清掉，避免同一个 id 被重复判取消");
    }

    /// 已完成的任务拒绝取消，且状态不被改写
    #[test]
    fn cancel_completed_job_is_rejected() {
        let conn = test_conn();
        add_job(&conn, "job_done", ST_COMPLETED);
        let err = cancel_locked(&conn, "job_done").unwrap_err();
        assert!(err.contains("已完成"), "文案要说清为什么不能取消：{err}");
        assert_eq!(status_of(&conn, "job_done"), ST_COMPLETED);
        assert!(!is_cancelled("job_done"));
    }

    /// 重复点取消幂等，不报错也不重复落库
    #[test]
    fn cancel_twice_is_idempotent() {
        let conn = test_conn();
        add_job(&conn, "job_twice", ST_QUEUED);
        assert_eq!(cancel_locked(&conn, "job_twice").unwrap()["status"], json!(ST_CANCELLED));
        let second = cancel_locked(&conn, "job_twice").unwrap();
        assert_eq!(second["already"], json!(true));
        assert_eq!(status_of(&conn, "job_twice"), ST_CANCELLED);
    }
}

#[cfg(test)]
mod retry_tests {
    use super::*;

    fn test_db() -> Db {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        db::exec(&conn, db::SCHEMA).unwrap();
        db::ensure_columns(&conn).unwrap();
        Db(std::sync::Mutex::new(conn))
    }

    #[test]
    fn classify_distinguishes_5xx_and_4xx() {
        assert_eq!(classify("HTTP 500 internal error").0, "upstream_5xx");
        assert_eq!(classify("HTTP 503 service unavailable").0, "upstream_5xx");
        assert_eq!(classify("HTTP 400 bad request").0, "upstream_http");
        assert_eq!(classify("HTTP 429 rate limit").0, "rate_limited");
        assert_eq!(classify("请求失败：connection reset").0, "network");
    }

    #[test]
    fn backoff_is_exponential_and_capped() {
        assert_eq!(backoff_sec(1, "rate_limited"), 5);
        assert_eq!(backoff_sec(2, "rate_limited"), 10);
        assert_eq!(backoff_sec(1, "timeout"), 2);
        assert_eq!(backoff_sec(2, "network"), 4);
        assert_eq!(backoff_sec(10, "upstream_5xx"), 120);
    }

    #[test]
    fn decide_retry_only_replays_transient_errors_within_attempt_limit() {
        let d = decide_retry("rate_limited", 1);
        assert!(d.auto);
        assert_eq!(d.status, ST_QUEUED);
        assert_eq!(d.delay_sec, 5);
        assert_eq!(d.next_attempt, 2);

        assert!(!decide_retry("rate_limited", 3).auto, "超过 3 次不再自动重试");
        assert!(!decide_retry("no_provider", 1).auto, "配置错误必须人工处理");
        assert_eq!(decide_retry("no_provider", 1).status, ST_ACTION);
        assert!(!decide_retry("unauthorized", 1).auto);
        assert!(!decide_retry("upstream_http", 1).auto, "4xx 参数错误不自动重试");
        assert!(!decide_retry("unknown", 1).auto);
    }

    #[test]
    fn settle_schedules_auto_retry_and_claim_is_atomic() {
        let db = test_db();
        {
            let conn = db.0.lock().unwrap();
            db::upsert(
                &conn,
                "job",
                &json!({
                    "id": "job_auto",
                    "kind": "image",
                    "status": ST_RUNNING,
                    "attempt": 1,
                    "request_json": "{\"shot_id\":\"s1\"}",
                }),
            )
            .unwrap();
        }
        settle(&db, "job_auto", &Err("HTTP 429 rate limit".into()));
        {
            let conn = db.0.lock().unwrap();
            let row = db::get_by_id(&conn, "job", "job_auto").unwrap();
            assert_eq!(row["status"], ST_QUEUED);
            assert_eq!(row["attempt"], 2);
            assert!(!row["next_retry_at"].as_str().unwrap_or("").is_empty());
            assert_eq!(row["error_code"], "rate_limited");
        }
        // 未到点不消费
        assert!(due_retry_ids(&db).unwrap().is_empty());
        // 把 next_retry_at 拨到过去，模拟退避到期
        {
            let conn = db.0.lock().unwrap();
            db::upsert(&conn, "job", &json!({"id": "job_auto", "next_retry_at": "2020-01-01T00:00:00.000"})).unwrap();
        }
        assert_eq!(due_retry_ids(&db).unwrap(), vec!["job_auto"]);
        assert!(claim_due_retry(&db, "job_auto").unwrap());
        assert!(!claim_due_retry(&db, "job_auto").unwrap(), "重复占坑必须返回 false");
        assert!(due_retry_ids(&db).unwrap().is_empty());
        let conn = db.0.lock().unwrap();
        let row = db::get_by_id(&conn, "job", "job_auto").unwrap();
        assert_eq!(row["status"], ST_CANCELLED);
        assert_eq!(row["error_code"], "auto_retried");
        assert!(row["next_retry_at"].is_null());
    }

    #[test]
    fn normal_queued_job_is_never_replayed_by_sweeper() {
        let db = test_db();
        {
            let conn = db.0.lock().unwrap();
            db::upsert(&conn, "job", &json!({"id": "job_fresh", "kind": "image", "status": ST_QUEUED, "attempt": 1})).unwrap();
        }
        assert!(due_retry_ids(&db).unwrap().is_empty(), "普通排队任务 attempt=1 不能被自动重放");
    }
}
