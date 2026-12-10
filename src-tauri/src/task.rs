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
use tauri::State;

pub const ST_QUEUED: &str = "queued";
pub const ST_RUNNING: &str = "running";
pub const ST_ACTION: &str = "action_required";
pub const ST_COMPLETED: &str = "completed";
pub const ST_FAILED: &str = "failed";
pub const ST_CANCELLED: &str = "cancelled";

/// 视为「占着这个镜头」的活跃状态。
const ACTIVE: [&str; 2] = [ST_QUEUED, ST_RUNNING];

pub fn kind_label(kind: &str) -> &'static str {
    match kind {
        "image" => "出图",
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
        detail
    );
    std::fs::write(&path, body).ok()?;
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
        let tail: String = e[pos..].chars().take(12).collect();
        if tail.contains('4') || tail.contains('5') {
            return ("upstream_http", "上游返回错误：详情见下方原文", true);
        }
    }
    if e.contains("尚未") || e.contains("还没有") || e.contains("请先") || e.contains("不存在") {
        return ("precondition", "前置条件不满足：按提示补齐后再重试", true);
    }
    ("unknown", "生成失败：详情见下方原文，可重试", true)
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
    Ok(id)
}

/// 收尾：成功写 completed + result_path；失败写 failed / action_required + 三层错误并落盘原文。
/// 这里不返回错误——任务记录失败不能反过来把业务结果吞掉。
pub fn settle(db: &Db, id: &str, res: &Result<Value, String>) {
    let conn = match db.0.lock() {
        Ok(c) => c,
        Err(_) => return,
    };
    match res {
        Ok(v) => {
            let path = result_path_of(v);
            crate::applog::event(
                "task.completed",
                "任务成功",
                &format!("id={id} path={}", path.clone().unwrap_or_else(|| "-".into())),
            );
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
            let (code, message, retryable) = classify(e);
            // 可重试的配置类错误用 action_required（人能修），其余算 failed
            let status = if retryable && (code == "no_provider" || code == "unauthorized" || code == "precondition") {
                ST_ACTION
            } else {
                ST_FAILED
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
                    "finished_at": now_iso(),
                }),
            );
        }
    }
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
    Ok(Value::Array(rows))
}

/// 取消：把 queued / action_required 的任务标记为 cancelled（running 由执行侧自行结束）。
#[tauri::command(rename_all = "snake_case")]
pub async fn task_cancel(state: State<'_, Db>, id: String) -> Result<bool, String> {
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let row = db::get_by_id(&conn, "job", id.trim())?;
    if row.is_null() {
        return Err("任务不存在".into());
    }
    let st = row.get("status").and_then(|v| v.as_str()).unwrap_or("");
    if !ACTIVE.contains(&st) && st != ST_ACTION {
        return Err(format!("当前状态（{st}）不能取消"));
    }
    db::upsert(
        &conn,
        "job",
        &json!({
            "id": id.trim(),
            "status": ST_CANCELLED,
            "finished_at": now_iso(),
            "error_message": "用户已取消",
        }),
    )?;
    Ok(true)
}

/// 重试：按 request_json 重放原请求。失败/需人工处理的任务才允许重试。
#[tauri::command(rename_all = "snake_case")]
pub async fn task_retry(
    app: tauri::AppHandle,
    state: State<'_, Db>,
    id: String,
) -> Result<Value, String> {
    let (kind, req) = {
        let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
        let row = db::get_by_id(&conn, "job", id.trim())?;
        if row.is_null() {
            return Err("任务不存在，可能已被删除".into());
        }
        let st = row.get("status").and_then(|v| v.as_str()).unwrap_or("");
        if st != ST_FAILED && st != ST_ACTION && st != ST_CANCELLED {
            return Err(format!("当前状态（{st}）不需要重试：只有失败或需人工处理的任务可以重试"));
        }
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
        "image" => {
            crate::media::image_generate(
                app,
                state,
                g("shot_id").unwrap_or_default(),
                g("provider_id"),
                g("prompt"),
                g("size"),
                None, // 重试沿用「批量」语义：不强制覆盖
            )
            .await
        }
        "video" => {
            crate::media::video_generate(
                app,
                state,
                g("shot_id").unwrap_or_default(),
                g("provider_id"),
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
                g("voice"),
                g("format"),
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
