//! G-16 诊断包：一键生成可交付的排错压缩包。
//!
//! 内容固定为 5 份文本 + 1 份说明，全部过脱敏：
//!   1. info.json          应用版本 / 运行时 / 数据与库概况 / 日志位置与行数 / 各类计数
//!   2. providers.json     脱敏后的通道清单（去掉 api_key 与 api_key_enc，只留尾号与主机）
//!   3. failed_jobs.json   最近 20 条失败 / 待人工处理的任务（错误分类、人话原因、脱敏后的详情）
//!   4. log_tail.txt       应用日志尾部 2000 行（逐行洗掉 Key、Bearer、URL query）
//!   5. boot_log_tail.txt  启动日志尾部 300 行（存在才有）
//!   6. README.txt         包内文件说明与脱敏规则
//!
//! 产出位置：<数据根>/diagnostics/f2studio-diag-<YYYYMMDD-HHMMSS>.zip，返回路径与条目大小，
//! 前端负责把路径复制到剪贴板。
use crate::applog;
use crate::db::{self, Db};
use crate::db_lock;
use crate::redact;
use crate::storage;
use crate::task;
use crate::zipstore;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use tauri::State;

/// 日志尾部保留行数（需求口径 2000 行）
pub const LOG_TAIL_LINES: usize = 2000;
/// 启动日志尾部行数
pub const BOOT_LOG_TAIL_LINES: usize = 300;
/// 失败任务条数
pub const FAILED_JOB_LIMIT: usize = 20;

fn is_tok(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '_' || c == '-' || c == '.'
}

fn starts_with(chars: &[char], i: usize, pat: &str) -> bool {
    let p: Vec<char> = pat.chars().collect();
    if i + p.len() > chars.len() {
        return false;
    }
    chars[i..i + p.len()] == p[..]
}

fn key_name_at(lower: &[char], i: usize) -> Option<usize> {
    for k in [
        "x-api-key",
        "api_key",
        "api-key",
        "apikey",
        "access_token",
        "refresh_token",
        "authorization",
        "password",
        "secret",
        "token",
    ] {
        if starts_with(lower, i, k) {
            return Some(k.len());
        }
    }
    None
}

/// 逐行清洗日志里的敏感值：`sk-…`、`Bearer …`、`key=value` / `key: value`、URL query。
///
/// 与 `redact::redact` 的区别：日志行里时间戳、任务 id、文件名都是长 ASCII 串，
/// 全量抹长 token 会把排错必需的信息一起吃掉，所以这里只命中「长得像凭据」的位置。
pub fn scrub_secret_line(line: &str) -> String {
    let c: Vec<char> = line.chars().collect();
    let lower: Vec<char> = c.iter().map(|x| x.to_ascii_lowercase()).collect();
    let mut out = String::with_capacity(line.len());
    let mut i = 0usize;
    while i < c.len() {
        // URL：保留 scheme://host，抹掉路径与 query
        let scheme_len = if starts_with(&lower, i, "https://") {
            8
        } else if starts_with(&lower, i, "http://") {
            7
        } else {
            0
        };
        if scheme_len > 0 {
            let end = |ch: char| {
                ch.is_whitespace() || matches!(ch, '"' | '\'' | ')' | ']' | '}' | '，' | '。')
            };
            out.extend(&c[i..i + scheme_len]);
            i += scheme_len;
            while i < c.len() && !end(c[i]) && c[i] != '?' && c[i] != '/' {
                out.push(c[i]);
                i += 1;
            }
            // 路径不进包（与 redact::redact 同口径：只留 scheme://host）
            if i < c.len() && c[i] == '/' {
                while i < c.len() && !end(c[i]) && c[i] != '?' {
                    i += 1;
                }
            }
            if i < c.len() && c[i] == '?' {
                out.push_str("?***");
                i += 1;
                while i < c.len() && !end(c[i]) {
                    i += 1;
                }
            }
            continue;
        }
        // Bearer <token>
        if starts_with(&lower, i, "bearer ") || starts_with(&lower, i, "bearer\t") {
            out.extend(&c[i..i + 7]);
            i += 7;
            out.push_str("***");
            while i < c.len() && is_tok(c[i]) {
                i += 1;
            }
            continue;
        }
        // key = value / "key": "value" / key: value
        if let Some(klen) = key_name_at(&lower, i) {
            let boundary = i == 0 || !is_tok(c[i - 1]);
            if boundary {
                let mut j = i + klen;
                let mut closing: Option<char> = None;
                if j < c.len() && (c[j] == '"' || c[j] == '\'') {
                    closing = Some(c[j]);
                    j += 1;
                }
                while j < c.len() && c[j] == ' ' {
                    j += 1;
                }
                if j < c.len() && (c[j] == '=' || c[j] == ':') {
                    out.extend(&c[i..i + klen]);
                    if let Some(q) = closing {
                        out.push(q);
                    }
                    i += klen;
                    if let Some(q) = closing {
                        out.push(q);
                        i += 1;
                    }
                    while i < c.len() && c[i] == ' ' {
                        out.push(' ');
                        i += 1;
                    }
                    out.push(c[i]);
                    i += 1;
                    while i < c.len() && c[i] == ' ' {
                        out.push(' ');
                        i += 1;
                    }
                    if i < c.len() && (c[i] == '"' || c[i] == '\'') {
                        let q = c[i];
                        out.push(q);
                        i += 1;
                        while i < c.len() && c[i] != q {
                            i += 1;
                        }
                        out.push_str("***");
                        if i < c.len() {
                            out.push(c[i]);
                            i += 1;
                        }
                    } else {
                        let start = i;
                        while i < c.len()
                            && !c[i].is_whitespace()
                            && !matches!(c[i], ',' | '}' | ')' | '&' | ';')
                        {
                            i += 1;
                        }
                        let val: String = c[start..i].iter().collect();
                        out.push_str("***");
                        // `Authorization: Bearer xxx`：Bearer 后还有一个 token，一并抹掉
                        if val.eq_ignore_ascii_case("bearer") {
                            while i < c.len() && c[i] == ' ' {
                                i += 1;
                            }
                            while i < c.len() && is_tok(c[i]) {
                                i += 1;
                            }
                        } else {
                            while i < c.len() && c[i] == ' ' {
                                out.push(' ');
                                i += 1;
                            }
                        }
                    }
                    continue;
                }
            }
        }
        // sk- 开头的长 token（OpenAI 风格 Key）
        if starts_with(&lower, i, "sk-") && (i == 0 || !is_tok(c[i - 1])) {
            let mut j = i + 3;
            while j < c.len() && is_tok(c[j]) {
                j += 1;
            }
            if j - i >= 8 {
                out.push_str("***");
                i = j;
                continue;
            }
        }
        out.push(c[i]);
        i += 1;
    }
    out
}

/// 读文件尾部若干行：大文件只取末 1.5MB，再按行截断；逐行脱敏。
/// 返回 (文本, 原始总行数)。
pub fn tail_text(path: &Path, max_lines: usize) -> (String, usize) {
    const TAIL_BYTES: usize = 1_500_000;
    let raw = match std::fs::read(path) {
        Ok(b) => b,
        Err(_) => return (String::new(), 0),
    };
    let total = raw.iter().filter(|&&b| b == b'\n').count() + usize::from(!raw.is_empty() && !raw.ends_with(b"\n"));
    let truncated = raw.len() > TAIL_BYTES;
    let slice = if truncated { &raw[raw.len() - TAIL_BYTES..] } else { &raw[..] };
    let text = String::from_utf8_lossy(slice);
    let mut lines: Vec<&str> = text.lines().collect();
    if truncated && !lines.is_empty() {
        // 第一条可能是被切断的半行
        lines.remove(0);
    }
    let start = lines.len().saturating_sub(max_lines);
    let body = lines[start..]
        .iter()
        .map(|l| scrub_secret_line(l))
        .collect::<Vec<_>>()
        .join("\n");
    (body, total)
}

fn truncate_chars(s: &str, max: usize) -> String {
    if s.chars().count() <= max {
        return s.to_string();
    }
    let mut out: String = s.chars().take(max).collect();
    out.push('…');
    out
}

/// 单条通道配置 → 可随诊断包外发的字段（白名单 + 脱敏）。
pub fn sanitize_provider(row: &Value) -> Value {
    let get = |k: &str| row.get(k).cloned().unwrap_or(Value::Null);
    let str_of = |k: &str| row.get(k).and_then(|v| v.as_str()).unwrap_or("").to_string();
    let base_url = str_of("base_url");
    let has_key = !str_of("api_key_enc").is_empty() || !str_of("api_key").is_empty();
    let last_msg = str_of("last_test_msg");
    json!({
        "id": str_of("id"),
        "kind": str_of("kind"),
        "name": redact::redact(&str_of("name")),
        // 只留 scheme://host[:port]，路径与 query 不进包
        "base_url": redact::redact(&base_url),
        "host": redact::redact(&base_url),
        "model": redact::redact(&str_of("model")),
        "has_key": has_key,
        // 尾号掩码本身就是脱敏后的展示值（sk-…1234 形态）
        "api_key_masked": str_of("api_key_masked"),
        "concurrency": get("concurrency"),
        "price_in": get("price_in"),
        "price_out": get("price_out"),
        "timeout_sec": get("timeout_sec"),
        "priority": get("priority"),
        "enabled": get("enabled"),
        "last_test_at": get("last_test_at"),
        "last_test_ok": get("last_test_ok"),
        "last_test_msg": if last_msg.is_empty() { Value::Null } else { Value::String(truncate_chars(&redact::redact(&scrub_secret_line(&last_msg)), 300)) },
        "capabilities": truncate_chars(&redact::redact(&str_of("capabilities")), 500),
    })
}

pub fn redact_providers(rows: Vec<Value>) -> Vec<Value> {
    rows.iter().map(sanitize_provider).collect()
}

fn job_time_key(row: &Value) -> String {
    for k in ["finished_at", "updated_at", "created_at"] {
        let s = row.get(k).and_then(|v| v.as_str()).unwrap_or("");
        if !s.is_empty() {
            return s.to_string();
        }
    }
    String::new()
}

/// 过滤出失败 / 待人工处理的任务，按最近时间倒序取前 N 条，字段脱敏裁剪。
pub fn pick_failed_jobs(rows: Vec<Value>, limit: usize) -> Vec<Value> {
    let mut failed: Vec<Value> = rows
        .into_iter()
        .filter(|r| {
            let st = r.get("status").and_then(|v| v.as_str()).unwrap_or("");
            let gone = r
                .get("deleted_at")
                .and_then(|v| v.as_str())
                .map(|s| !s.trim().is_empty())
                .unwrap_or(false);
            !gone && (st == task::ST_FAILED || st == task::ST_ACTION)
        })
        .collect();
    failed.sort_by(|a, b| job_time_key(b).cmp(&job_time_key(a)));
    failed.truncate(limit);
    failed
        .into_iter()
        .map(|r| {
            let s = |k: &str| r.get(k).and_then(|v| v.as_str()).map(|x| x.to_string()).unwrap_or_default();
            json!({
                "id": s("id"),
                "kind": s("kind"),
                "status": s("status"),
                "provider": redact::redact(&s("provider")),
                "model": redact::redact(&s("model")),
                "episode_id": s("episode_id"),
                "shot_id": s("shot_id"),
                "scope_project_id": s("scope_project_id"),
                "scope_episode_id": s("scope_episode_id"),
                "scope_shot_id": s("scope_shot_id"),
                "error_code": s("error_code"),
                "error_message": truncate_chars(&redact::redact(&scrub_secret_line(&s("error_message").chars().take(1000).collect::<String>())), 400),
                "error_detail": truncate_chars(&redact::redact(&scrub_secret_line(&s("error_detail").chars().take(4000).collect::<String>())), 1500),
                "prompt": truncate_chars(&redact::redact(&scrub_secret_line(&s("prompt").chars().take(1200).collect::<String>())), 400),
                "attempt": r.get("attempt").cloned().unwrap_or(Value::Null),
                "cost": r.get("cost").cloned().unwrap_or(Value::Null),
                "created_at": s("created_at"),
                "started_at": s("started_at"),
                "finished_at": s("finished_at"),
                "next_retry_at": s("next_retry_at"),
            })
        })
        .collect()
}

const README: &str = "F2Studio 诊断包\n\
\n\
本压缩包用于把问题一次讲清楚，可整包发给支持人员。包内不含任何 API Key 原文。\n\
\n\
包含文件：\n\
  info.json          版本、运行时、数据与库概况、日志位置与行数、各类计数\n\
  providers.json     脱敏后的模型通道清单（主机地址、模型、开关、最近测试结果；Key 只留尾号）\n\
  failed_jobs.json   最近 20 条失败或待人工处理的任务（错误分类、原因、脱敏后的详情与提示词摘要）\n\
  log_tail.txt       应用日志尾部 2000 行\n\
  boot_log_tail.txt  启动日志尾部 300 行（存在时）\n\
\n\
脱敏规则：\n\
  - 通道清单只保留 id / 类型 / 名称 / 主机 / 模型 / 价格与超时等配置，api_key 与 api_key_enc 不进包；\n\
  - URL 去掉路径与查询参数，只留 scheme://host；\n\
  - 日志与错误文本逐行抹掉 sk-… 凭据、Bearer token、key=value / key: value 形式的密钥与 URL query。\n";

fn find_app_meta() -> Value {
    json!({
        "name": "F2Studio",
        "en_name": "frame flow",
        "short_name": "f2",
        "version": env!("CARGO_PKG_VERSION"),
        "runtime": format!("{} / tauri2", std::env::consts::OS),
        "arch": std::env::consts::ARCH,
        "os": std::env::consts::OS,
    })
}

fn count_of(conn: &rusqlite::Connection, table: &str) -> usize {
    db::list(conn, table, None, None).map(|v| v.len()).unwrap_or(0)
}

/// 生成诊断包并返回路径与条目摘要（只读操作，只读实例也能导）。
#[tauri::command(rename_all = "snake_case")]
pub fn diagnostic_export(
    state: State<'_, Db>,
    lock: State<'_, db_lock::InstanceLock>,
    dbpath: State<'_, crate::DbPath>,
) -> Result<Value, String> {
    let now = chrono::Local::now();
    let mut root = storage::current_root();
    let log_file = applog::log_file();
    if root.as_os_str().is_empty() {
        // 未初始化时退回日志目录的上一级（data/logs → data）
        root = log_file
            .parent()
            .and_then(|p| p.parent())
            .map(|p| p.to_path_buf())
            .unwrap_or_else(|| std::env::current_dir().unwrap_or_else(|_| PathBuf::from(".")));
    }

    let (log_body, log_total) = tail_text(&log_file, LOG_TAIL_LINES);
    let log_included = if log_body.is_empty() { 0 } else { log_body.lines().count() };
    let log_bytes = std::fs::metadata(&log_file).map(|m| m.len()).unwrap_or(0);

    let store = storage::storage_info();
    let boot_log_path = store.get("log_path").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let mut boot_body = String::new();
    if !boot_log_path.is_empty() {
        let p = PathBuf::from(&boot_log_path);
        let (b, _) = tail_text(&p, BOOT_LOG_TAIL_LINES);
        boot_body = b;
    }

    let (providers, failed_jobs, job_counts, table_counts) = {
        let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
        let providers = redact_providers(db::list(&conn, "provider_config", None, None)?);
        let jobs = db::list(&conn, "job", None, None)?;
        let mut counts = serde_json::Map::new();
        for st in [
            task::ST_QUEUED,
            task::ST_RUNNING,
            task::ST_COMPLETED,
            task::ST_FAILED,
            task::ST_ACTION,
            task::ST_CANCELLED,
        ] {
            let n = jobs
                .iter()
                .filter(|r| r.get("status").and_then(|v| v.as_str()) == Some(st))
                .count();
            counts.insert(st.to_string(), json!(n));
        }
        let failed = pick_failed_jobs(jobs, FAILED_JOB_LIMIT);
        let mut tc = serde_json::Map::new();
        for t in ["project", "episode", "shot", "character", "asset", "provider_config"] {
            tc.insert(t.to_string(), json!(count_of(&conn, t)));
        }
        (providers, failed, Value::Object(counts), Value::Object(tc))
    };

    let db_path = dbpath.0.lock().map(|g| g.clone()).unwrap_or_default();
    let lock_info = lock.info_json();
    let info = json!({
        "generated_at": now.format("%Y-%m-%dT%H:%M:%S%.3f%:z").to_string(),
        "app": find_app_meta(),
        "db_path": db_path,
        "read_only": lock_info.get("read_only").cloned().unwrap_or(json!(false)),
        "instance_hint": lock_info.get("hint").cloned().unwrap_or(json!("")),
        "storage": {
            "root": root.to_string_lossy(),
            "db_exists": store.get("db_exists").cloned().unwrap_or(json!(false)),
            "db_size": store.get("db_size").cloned().unwrap_or(json!(0)),
            "writable": store.get("writable").cloned().unwrap_or(json!(false)),
            "is_default": store.get("is_default").cloned().unwrap_or(json!(false)),
            "fallback_reason": store.get("fallback_reason").cloned().unwrap_or(json!("")),
            "migrate_note": store.get("migrate_note").cloned().unwrap_or(json!("")),
        },
        "log": {
            "path": log_file.to_string_lossy(),
            "bytes": log_bytes,
            "total_lines": log_total,
            "included_lines": log_included,
            "limit_lines": LOG_TAIL_LINES,
        },
        "boot_log": {
            "path": boot_log_path,
            "included_lines": if boot_body.is_empty() { 0 } else { boot_body.lines().count() },
        },
        "job_counts": job_counts,
        "table_counts": table_counts,
        "providers_count": providers.len(),
        "failed_jobs_count": failed_jobs.len(),
    });

    let pretty = |v: &Value| -> Vec<u8> {
        serde_json::to_vec_pretty(v).unwrap_or_else(|_| b"{}".to_vec())
    };
    let mut entries: Vec<(&str, Vec<u8>)> = vec![
        ("README.txt", README.as_bytes().to_vec()),
        ("info.json", pretty(&info)),
        ("providers.json", pretty(&Value::Array(providers))),
        ("failed_jobs.json", pretty(&Value::Array(failed_jobs))),
        ("log_tail.txt", log_body.as_bytes().to_vec()),
    ];
    if !boot_body.is_empty() {
        entries.push(("boot_log_tail.txt", boot_body.as_bytes().to_vec()));
    }

    let dir = root.join("diagnostics");
    std::fs::create_dir_all(&dir).map_err(|e| format!("创建诊断包目录失败: {e}"))?;
    let stamp = now.format("%Y%m%d-%H%M%S").to_string();
    let mut out_path = dir.join(format!("f2studio-diag-{stamp}.zip"));
    let mut seq = 2;
    while out_path.exists() {
        out_path = dir.join(format!("f2studio-diag-{stamp}-{seq}.zip"));
        seq += 1;
    }

    let zip = zipstore::build(&entries)?;
    std::fs::write(&out_path, &zip).map_err(|e| format!("写入诊断包失败: {e}"))?;
    applog::event(
        "diag",
        "诊断包已生成",
        &format!("path={} bytes={} entries={}", out_path.display(), zip.len(), entries.len()),
    );

    let mut manifest: Vec<Value> = Vec::new();
    for (name, data) in &entries {
        manifest.push(json!({ "name": name, "bytes": data.len() }));
    }
    Ok(json!({
        "ok": true,
        "path": out_path.to_string_lossy(),
        "bytes": zip.len(),
        "entries": manifest,
        "log_lines": log_included,
        "providers": entries.iter().find(|(n, _)| *n == "providers.json").map(|_| info.get("providers_count").and_then(|v| v.as_u64()).unwrap_or(0)).unwrap_or(0),
        "failed_jobs": info.get("failed_jobs_count").and_then(|v| v.as_u64()).unwrap_or(0),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp_dir(tag: &str) -> PathBuf {
        let p = std::env::temp_dir().join(format!(
            "f2_diag_{tag}_{}_{}",
            std::process::id(),
            chrono::Local::now().timestamp_nanos_opt().unwrap_or(0)
        ));
        std::fs::create_dir_all(&p).unwrap();
        p
    }

    #[test]
    fn scrub_masks_keys_tokens_and_url_query() {
        assert_eq!(
            scrub_secret_line("Authorization: Bearer abcdef1234567890"),
            "Authorization: ***"
        );
        let l = scrub_secret_line("call failed with sk-proj-ABCDEFGH1234567890 at end");
        assert!(!l.contains("ABCDEFGH1234567890"), "sk- 凭据必须被抹掉：{l}");
        assert!(l.contains("***"));
        let l2 = scrub_secret_line("{\"api_key\":\"plain-secret-value\",\"model\":\"x\"}");
        assert!(!l2.contains("plain-secret-value"), "api_key 值必须被抹掉：{l2}");
        let l3 = scrub_secret_line("GET https://api.example.com/v1/images?token=abcd&sig=efgh failed");
        assert_eq!(l3, "GET https://api.example.com?*** failed");
        // 非敏感内容保持原样（时间戳、任务 id、普通路径不能被吃）
        let normal = "2026-12-25T21:39:16.123 [EVENT][image] 出图完成 | task=job_abc123 path=C:\\data\\assets\\a.png";
        assert_eq!(scrub_secret_line(normal), normal);
    }

    #[test]
    fn sanitize_provider_drops_secrets_and_path_query() {
        let row = json!({
            "id": "p1", "kind": "image", "name": "主通道",
            "base_url": "https://api.vendor.com/v1/images?key=leak",
            "api_key": "sk-raw-secret-value-123456",
            "api_key_enc": "DPAPI-ENCRYPTED-BLOB",
            "api_key_masked": "sk-***3456",
            "model": "img-v1", "concurrency": 2, "enabled": 1,
            "last_test_msg": "ok Bearer abcdef1234567890",
            "extra": {"Authorization": "Bearer leak"}
        });
        let s = sanitize_provider(&row);
        let text = s.to_string();
        assert!(!text.contains("sk-raw-secret-value"), "原文 Key 不得进包：{text}");
        assert!(!text.contains("DPAPI-ENCRYPTED-BLOB"), "密文不得进包：{text}");
        assert!(!text.contains("leak"), "query / extra 不得进包：{text}");
        assert!(!text.contains("abcdef1234567890"));
        assert_eq!(s["base_url"], json!("https://api.vendor.com"));
        assert_eq!(s["has_key"], json!(true));
        assert_eq!(s["api_key_masked"], json!("sk-***3456"));
        assert_eq!(s["model"], json!("img-v1"));
    }

    #[test]
    fn pick_failed_jobs_sorts_limits_and_redacts() {
        let mut rows = vec![
            json!({"id": "ok1", "status": "completed", "finished_at": "2026-12-25T10:00:00"}),
            json!({"id": "f_old", "kind": "image", "status": "failed", "finished_at": "2026-12-24T10:00:00",
                   "error_message": "上游返回 http 500", "error_detail": "Bearer secretsecret1234567890",
                   "prompt": "一个女孩 sk-abcdefgh12345678", "request_json": "{raw}"}),
            json!({"id": "a_new", "kind": "video", "status": "action_required", "finished_at": "2026-12-25T12:00:00",
                   "error_message": "没有可用通道", "next_retry_at": "2026-12-25T12:01:00"}),
            json!({"id": "del", "status": "failed", "deleted_at": "2026-12-25T11:00:00", "finished_at": "2026-12-25T11:30:00"}),
        ];
        rows.push(json!({"id": "cancelled", "status": "cancelled", "finished_at": "2026-12-25T12:30:00"}));
        let out = pick_failed_jobs(rows, 20);
        assert_eq!(out.len(), 2);
        assert_eq!(out[0]["id"], json!("a_new"));
        assert_eq!(out[1]["id"], json!("f_old"));
        let txt = out[1].to_string();
        assert!(!txt.contains("secretsecret1234567890"));
        assert!(!txt.contains("sk-abcdefgh12345678"));
        assert!(!txt.contains("request_json"));
        // 超限截断
        let many: Vec<Value> = (0..30)
            .map(|i| json!({"id": format!("j{i}"), "status": "failed", "finished_at": format!("2026-12-25T10:{i:02}:00")}))
            .collect();
        let lim = pick_failed_jobs(many, 20);
        assert_eq!(lim.len(), 20);
        assert_eq!(lim[0]["id"], json!("j29"));
    }

    #[test]
    fn tail_text_keeps_last_lines_and_scrubs() {
        let dir = tmp_dir("tail");
        let p = dir.join("f2studio.log");
        let body: String = (1..=50).map(|i| format!("line-{i} token=secret{i}\n")).collect();
        std::fs::write(&p, body).unwrap();
        let (text, total) = tail_text(&p, 10);
        assert_eq!(total, 50);
        let lines: Vec<&str> = text.lines().collect();
        assert_eq!(lines.len(), 10);
        assert!(lines[0].starts_with("line-41"));
        assert!(lines.iter().all(|l| l.contains("token=***")));
        assert!(!text.contains("secret4"));
        // 文件不存在不报错
        let (empty, n) = tail_text(&dir.join("nope.log"), 10);
        assert!(empty.is_empty());
        assert_eq!(n, 0);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn bundle_zip_contains_expected_entries() {
        let dir = tmp_dir("zip");
        let entries = vec![
            ("README.txt", README.as_bytes().to_vec()),
            ("info.json", serde_json::to_vec_pretty(&json!({"app": find_app_meta()})).unwrap()),
            ("providers.json", b"[]".to_vec()),
        ];
        let zip = zipstore::build(&entries).unwrap();
        let files = dir.join("diag.zip");
        std::fs::write(&files, &zip).unwrap();
        let parsed = zipstore::read_entries(&std::fs::read(&files).unwrap()).unwrap();
        let names: Vec<&str> = parsed.iter().map(|(n, _)| n.as_str()).collect();
        assert_eq!(names, vec!["README.txt", "info.json", "providers.json"]);
        let info: Value = serde_json::from_slice(&parsed[1].1).unwrap();
        assert_eq!(info["app"]["name"], json!("F2Studio"));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
