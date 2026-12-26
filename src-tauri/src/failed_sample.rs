//! NF-10 失败样本保留（PRD 7.4，最小可用版）。
//!
//! 把失败任务的**提示词 + 原始报文 + 原请求参数**归档到本地 JSON 清单，
//! 每条样本可**用原参数一键重试**（前端直接调用已有的 `task_retry`，它按
//! `job.request_json` 重放原请求，与自动重试同一条路径）。
//!
//! 关键约束：
//! - 纯本地：只读 `job` 表 + 写本地 JSON 清单，不调外部模型、不新增依赖；
//! - **失败样本归档必须脱敏**：任何落盘的文本（prompt / 报文 / error_detail / request_json）
//!   一律过 `redact`（`redact::redact` 洗 URL/token + 这里再兜一层 key/secret/bearer 掩码），
//!   不落明文密钥；
//! - 归档幂等：同一 job_id 只留一条（重复归档覆盖自己那条），清单上限 200 条。

use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use crate::db;
use crate::redact as redact_lib;

pub const FORMAT: &str = "f2studio.failed_samples";
pub const VERSION: u32 = 1;
pub const FILE_NAME: &str = "failed_samples.json";
pub const MAX_FILE_BYTES: usize = 2 * 1024 * 1024;
pub const MAX_SAMPLES: usize = 200;
/// 单条样本里 prompt / 报文 / error 的最大字符数（防止把整段长文塞进清单）
const MAX_TEXT_CHARS: usize = 4000;

/// 失败样本清单目录（应用数据目录下的 assets/，与其它本地清单同处）。
pub fn sample_dir() -> PathBuf {
    let root = crate::storage::current_root();
    if root.as_os_str().is_empty() {
        return PathBuf::from("temp");
    }
    root.join("assets")
}

fn sample_path(dir: &Path) -> PathBuf {
    dir.join(FILE_NAME)
}

/// 顶层脱敏：在 `redact::redact`（URL/token）之上，再按 key=value 形态掩码常见密钥字段。
/// 规则（确定性、不依赖外部库）：
/// - `Authorization: Bearer <token>` → `Authorization: Bearer ***`
/// - `api_key` / `apikey` / `api-key` / `access_token` / `refresh_token` / `token` / `secret` / `password`
///   后跟 `:` 或 `=` 的值 → `***`
/// - 以 `sk-` 开头的长串 → `sk-***`
pub fn scrub(text: &str) -> String {
    let first = redact_lib::redact(text);
    let lines: Vec<String> = first.lines().map(scrub_line).collect();
    lines.join("\n")
}

fn scrub_line(line: &str) -> String {
    let low = line.to_lowercase();
    // 1) Authorization: Bearer xxx
    if let Some(i) = low.find("bearer ") {
        let head: String = line.chars().take(i + 7).collect();
        return format!("{head}***");
    }
    if low.contains("authorization") && (low.contains(':') || low.contains('=')) {
        if let Some(i) = line.find(':').or_else(|| line.find('=')) {
            return format!("{}***", &line[..i + 1]);
        }
        return "Authorization: ***".to_string();
    }
    // 2) key=value / key: value 形态的敏感字段
    const SENSITIVE: [&str; 7] = [
        "api_key",
        "apikey",
        "api-key",
        "access_token",
        "refresh_token",
        "secret",
        "password",
    ];
    for k in SENSITIVE {
        if let Some(pos) = low.find(k) {
            let after = &line[pos + k.len()..];
            if let Some(sep) = after.find([':', '=']) {
                let cut = pos + k.len() + sep + 1;
                return format!("{}***", &line[..cut]);
            }
        }
    }
    // 3) 单独的 `token=` / `token:` 以及 JSON 里的 `"token":` 形态
    //    （必须紧跟分隔符，避免把普通英文词 token 误伤）
    if let Some(pos) = low.find("token") {
        let after = &line[pos + 5..];
        let starts_sep = after.starts_with('=')
            || after.starts_with(':')
            || after.starts_with('"')
            || after
                .trim_start()
                .starts_with('=')
            || after.trim_start().starts_with(':');
        if starts_sep {
            let cut = pos + 5;
            return format!("{}***", &line[..cut]);
        }
    }
    // 4) sk- 前缀长串
    if low.contains("sk-") {
        if let Some(i) = low.find("sk-") {
            let pre: String = line.chars().take(i + 3).collect();
            return format!("{pre}***");
        }
    }
    line.to_string()
}

fn text(v: &Value, k: &str) -> String {
    v.get(k).and_then(|x| x.as_str()).unwrap_or("").trim().to_string()
}

fn capped(s: &str) -> String {
    s.chars().take(MAX_TEXT_CHARS).collect()
}

/// 从 job 行抽一条样本（纯函数，脱敏后返回）。
/// `job` 是 `job` 表原始行（含 id / kind / status / prompt / error_code / error_message /
/// error_detail / request_json / started_at / finished_at / result_path / attempt）。
pub fn sample_of_job(job: &Value) -> Value {
    let prompt = text(job, "prompt");
    let detail = text(job, "error_detail");
    let err_msg = text(job, "error_message");
    let req_raw = text(job, "request_json");
    json!({
        "job_id": text(job, "id"),
        "kind": text(job, "kind"),
        "status": text(job, "status"),
        "prompt": capped(&scrub(&prompt)),
        "error_code": text(job, "error_code"),
        "error_message": capped(&scrub(&err_msg)),
        "error_detail": capped(&scrub(&detail)),
        "request_json": capped(&scrub(&req_raw)),
        "raw_body_path": text(job, "result_path"),
        "started_at": text(job, "started_at"),
        "finished_at": text(job, "finished_at"),
        "attempt": job.get("attempt").and_then(|v| v.as_i64()).unwrap_or(0),
    })
}

/// 纯函数：把一批失败 job 行合成归档清单（幂等：同 job_id 覆盖自己那条）。
pub fn archive_payload(failed_jobs: &[Value], now: &str, existing: Option<&Value>) -> Value {
    let mut by_id: BTreeMap<String, Value> = BTreeMap::new();
    if let Some(old) = existing {
        if let Some(arr) = old.get("samples").and_then(|v| v.as_array()) {
            for s in arr {
                let id = text(s, "job_id");
                if !id.is_empty() {
                    by_id.insert(id, s.clone());
                }
            }
        }
    }
    for j in failed_jobs {
        let s = sample_of_job(j);
        let id = text(&s, "job_id");
        if !id.is_empty() {
            by_id.insert(id, s);
        }
    }
    let mut samples: Vec<Value> = by_id.into_values().collect();
    // 新样本在前（按 finished_at 倒序，空排最后）
    samples.sort_by(|a, b| text(b, "finished_at").cmp(&text(a, "finished_at")));
    if samples.len() > MAX_SAMPLES {
        samples.truncate(MAX_SAMPLES);
    }
    json!({
        "format": FORMAT,
        "version": VERSION,
        "updated_at": now,
        "samples": samples,
        "total": samples.len(),
        "note": "失败样本归档：prompt / 原始报文 / 请求参数一律脱敏（URL 与密钥已掩码），可用原参数一键重试。",
    })
}

/// 写本地清单（原子写：tmp → rename），失败不致命（返回错误给上层决定）。
pub fn write_manifest(dir: &Path, manifest: &Value) -> Result<PathBuf, String> {
    std::fs::create_dir_all(dir).map_err(|e| format!("创建样本目录失败: {e}"))?;
    let body = serde_json::to_string_pretty(manifest).map_err(|e| format!("序列化失败: {e}"))?;
    if body.len() > MAX_FILE_BYTES {
        return Err(format!(
            "失败样本清单超过 {} 字节上限，已拒绝写入（请先清理旧样本）",
            MAX_FILE_BYTES
        ));
    }
    let path = sample_path(dir);
    let tmp = dir.join("failed_samples.json.tmp");
    std::fs::write(&tmp, &body).map_err(|e| format!("写临时文件失败: {e}"))?;
    std::fs::rename(&tmp, &path).map_err(|e| format!("落盘失败: {e}"))?;
    Ok(path)
}

/// 读本地清单（不存在/坏 JSON → 空清单）。
pub fn read_manifest(dir: &Path) -> Value {
    let raw = std::fs::read_to_string(sample_path(dir)).unwrap_or_default();
    let v: Value = serde_json::from_str(&raw).unwrap_or_else(|_| json!({}));
    if v.get("samples").map(|x| x.is_array()).unwrap_or(false) {
        v
    } else {
        json!({ "samples": [], "total": 0 })
    }
}

/// 库里所有失败/需人工/取消任务（最新在前）。
fn failed_jobs_of(conn: &rusqlite::Connection, job_id: Option<&str>) -> Result<Vec<Value>, String> {
    let mut all = db::list(conn, "job", None, None)?;
    all.retain(|j| {
        if !text(j, "deleted_at").is_empty() {
            return false;
        }
        let st = text(j, "status");
        let ok = st == "failed" || st == "action_required" || st == "cancelled";
        if !ok {
            return false;
        }
        match job_id {
            Some(id) if !id.is_empty() => text(j, "id") == id,
            _ => true,
        }
    });
    // 按时间倒序（有 finished_at 的在前）
    all.sort_by(|a, b| text(b, "finished_at").cmp(&text(a, "finished_at")));
    Ok(all)
}

/// 命令：归档失败样本（`job_id` 为空 → 归档当前全部失败任务；给 job_id 只归档那一条）。
/// 返回新增/覆盖后的样本数。
#[tauri::command(rename_all = "snake_case")]
pub fn failed_sample_archive(
    state: tauri::State<'_, db::Db>,
    job_id: Option<String>,
) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let jobs = failed_jobs_of(&conn, job_id.as_deref())?;
    if jobs.is_empty() {
        return Ok(json!({
            "ok": true,
            "archived": 0,
            "total": read_manifest(&sample_dir()).get("total").and_then(|v| v.as_i64()).unwrap_or(0),
            "message": if job_id.as_deref().unwrap_or("").trim().is_empty() {
                "当前没有失败任务可归档"
            } else {
                "这条任务不是失败状态，无需归档"
            },
        }));
    }
    let dir = sample_dir();
    let existing = read_manifest(&dir);
    let now = chrono::Local::now().format("%Y-%m-%dT%H:%M:%S").to_string();
    let manifest = archive_payload(&jobs, &now, Some(&existing));
    let path = write_manifest(&dir, &manifest)?;
    let total = manifest.get("total").and_then(|v| v.as_i64()).unwrap_or(0);
    crate::storage::log_line(&format!(
        "失败样本已归档：{} 条（总 {total} 条）-> {}",
        jobs.len(),
        path.display()
    ));
    Ok(json!({
        "ok": true,
        "archived": jobs.len(),
        "total": total,
        "path": path.to_string_lossy(),
        "manifest": manifest,
    }))
}

/// 命令：读失败样本清单（只读）。
#[tauri::command(rename_all = "snake_case")]
pub fn failed_sample_list() -> Result<Value, String> {
    let dir = sample_dir();
    let m = read_manifest(&dir);
    Ok(json!({
        "ok": true,
        "samples": m.get("samples").cloned().unwrap_or(json!([])),
        "total": m.get("total").and_then(|v| v.as_i64()).unwrap_or(0),
        "updated_at": m.get("updated_at").cloned().unwrap_or(json!("")),
        "path": sample_path(&dir).to_string_lossy(),
    }))
}

/// 命令：删除一条样本（只删清单条目，不碰 job 表与原始文件）。
#[tauri::command(rename_all = "snake_case")]
pub fn failed_sample_delete(job_id: String) -> Result<Value, String> {
    let id = job_id.trim().to_string();
    if id.is_empty() {
        return Err("job_id 不能为空".into());
    }
    let dir = sample_dir();
    let mut m = read_manifest(&dir);
    let before = m
        .get("samples")
        .and_then(|v| v.as_array())
        .map(|a| a.len())
        .unwrap_or(0);
    if let Some(arr) = m.get_mut("samples").and_then(|v| v.as_array_mut()) {
        arr.retain(|s| text(s, "job_id") != id);
    }
    let after = m
        .get("samples")
        .and_then(|v| v.as_array())
        .map(|a| a.len())
        .unwrap_or(0);
    m["total"] = json!(after);
    let path = write_manifest(&dir, &m)?;
    Ok(json!({
        "ok": true,
        "deleted": id,
        "removed": before - after,
        "total": after,
        "path": path.to_string_lossy(),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp_dir(tag: &str) -> PathBuf {
        let p = std::env::temp_dir().join(format!("f2studio_nf10_{tag}_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&p);
        std::fs::create_dir_all(&p).unwrap();
        p
    }

    #[test]
    fn scrub_masks_keys_but_keeps_normal_text() {
        let s = scrub(
            "Authorization: Bearer abc123def456\napi_key=sk-live-99887766\nnormal prompt 中文描述",
        );
        assert!(!s.contains("abc123def456"), "bearer token 应被掩码: {s}");
        assert!(!s.contains("sk-live-99887766"), "sk- 密钥应被掩码: {s}");
        assert!(s.contains("normal prompt 中文描述"), "普通文本不应被误伤: {s}");
        // 单独出现的普通英文词 token 不动（没有紧跟分隔符）
        assert_eq!(scrub_line("this token is fine"), "this token is fine");
        // 常见字段形态
        assert!(scrub_line("password: hunter2").ends_with("***"));
        assert!(scrub_line("{\"refresh_token\": \"r-123\"}").contains("***"));
        assert!(!scrub_line("refresh_token=r-123").contains("r-123"));
    }

    #[test]
    fn sample_of_job_keeps_prompt_and_redacts_secrets() {
        let job = json!({
            "id": "job-1",
            "kind": "image",
            "status": "failed",
            "prompt": "a hero 主角 standing api_key=sk-9f8e7d6c5b4a",
            "error_code": "E_PROVIDER",
            "error_message": "401 Authorization: Bearer tok-abcdef",
            "error_detail": "{\"url\":\"https://api.example.com/v1/img?key=secret-xyz\"}",
            "request_json": "{\"shot_id\":\"s1\",\"token\":\"t-9999\"}",
            "result_path": "/tmp/raw.txt",
            "started_at": "2026-12-26T10:00:00",
            "finished_at": "2026-12-26T10:00:05",
            "attempt": 2
        });
        let s = sample_of_job(&job);
        assert_eq!(s["job_id"], "job-1");
        assert_eq!(s["kind"], "image");
        assert_eq!(s["status"], "failed");
        assert!(s["prompt"].as_str().unwrap().contains("a hero 主角"));
        assert!(!s["prompt"].as_str().unwrap().contains("sk-9f8e7d6c5b4a"));
        assert!(s["error_message"].as_str().unwrap().contains("Authorization: Bearer ***"));
        assert!(!s["error_message"].as_str().unwrap().contains("tok-abcdef"));
        assert!(!s["request_json"].as_str().unwrap().contains("t-9999"));
        assert_eq!(s["attempt"], 2);
        // 任何字段都不得残留明文密钥
        let all = serde_json::to_string(&s).unwrap();
        assert!(!all.contains("tok-abcdef"));
        assert!(!all.contains("t-9999"));
        assert!(!all.contains("secret-xyz"));
    }

    #[test]
    fn archive_payload_is_idempotent_and_sorted() {
        let jobs = vec![
            json!({"id":"a","status":"failed","finished_at":"2026-12-26T10:00:00","prompt":"p1","attempt":1}),
            json!({"id":"b","status":"failed","finished_at":"2026-12-26T11:00:00","prompt":"p2","attempt":1}),
        ];
        let first = archive_payload(&jobs, "now", None);
        assert_eq!(first["samples"].as_array().unwrap().len(), 2);
        // 新样本在前
        assert_eq!(first["samples"][0]["job_id"], "b");
        assert_eq!(first["samples"][1]["job_id"], "a");
        // 再归档同 id（attempt 已变）应覆盖而非追加
        let again = vec![json!({"id":"a","status":"failed","finished_at":"2026-12-26T10:00:00","prompt":"p1-retry","attempt":2})];
        let second = archive_payload(&again, "now2", Some(&first));
        assert_eq!(second["samples"].as_array().unwrap().len(), 2);
        let a = second["samples"].as_array().unwrap().iter().find(|s| s["job_id"] == "a").unwrap();
        assert_eq!(a["attempt"], 2);
        assert_eq!(a["prompt"], "p1-retry");
    }

    #[test]
    fn write_manifest_refuses_oversize_and_reads_back_safely() {
        let dir = tmp_dir("write");
        let small = archive_payload(&[json!({"id":"a","finished_at":"2026-12-26T10:00:00","prompt":"hi"})], "now", None);
        let path = write_manifest(&dir, &small).unwrap();
        assert!(path.exists());
        assert!(!dir.join("failed_samples.json.tmp").exists());
        let back = read_manifest(&dir);
        assert_eq!(back["total"], 1);
        // 超上限拒绝写入
        let huge = json!({"samples": [ {"job_id": "x", "prompt": "y".repeat(MAX_FILE_BYTES + 100)} ]});
        let err = write_manifest(&dir, &huge).unwrap_err();
        assert!(err.contains("上限"), "应提示超上限: {err}");
        // 原文件未被破坏
        assert_eq!(read_manifest(&dir)["total"], 1);
        // 坏 JSON 回退空清单
        std::fs::write(dir.join(FILE_NAME), "{not json").unwrap();
        assert_eq!(read_manifest(&dir)["total"], 0);
        assert_eq!(read_manifest(&dir)["samples"].as_array().unwrap().len(), 0);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn failed_jobs_of_only_picks_failed_states_in_memory() {
        // 直接验证筛选口径：用真实内存库写入各状态 job
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        conn.execute_batch(crate::db::SCHEMA).unwrap();
        crate::db::ensure_columns(&conn).unwrap();
        for (id, st, del) in [
            ("j1", "failed", ""),
            ("j2", "cancelled", ""),
            ("j3", "action_required", ""),
            ("j4", "done", ""),
            ("j5", "failed", "2026-12-26T12:00:00"),
        ] {
            let row = json!({"id": id, "kind": "image", "status": st, "deleted_at": del, "prompt": "p"});
            crate::db::upsert(&conn, "job", &row).unwrap();
        }
        let got = failed_jobs_of(&conn, None).unwrap();
        let ids: Vec<String> = got.iter().map(|j| text(j, "id")).collect();
        assert_eq!(ids.len(), 3, "只取未软删的失败/取消/需人工任务: {ids:?}");
        assert!(!ids.contains(&"j4".to_string()));
        assert!(!ids.contains(&"j5".to_string()));
        // 指定 job_id 只取那一条
        let one = failed_jobs_of(&conn, Some("j1")).unwrap();
        assert_eq!(one.len(), 1);
        assert_eq!(text(&one[0], "id"), "j1");
        // 非失败状态不归档
        let none = failed_jobs_of(&conn, Some("j4")).unwrap();
        assert!(none.is_empty());
    }
}
