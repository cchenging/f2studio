//! NF-09 出图生视频参数配方记录（PRD 7.4，最小可用版）。
//!
//! 把一次**成功的**出图/生视频任务里的「通道 + 参数 + 提示词」组合存成配方，
//! 配方落本地 JSON 清单（数据目录 `assets/shot_recipes.json`），支持一键套用：
//! 套用返回该配方里的参数，前端直接拿去调已有的 `image_generate` / `video_generate`
//! （**不改**既有出图链路，只在提交前把配方参数填进去）。
//!
//! 关键约束：
//! - 纯本地：只读 `job` 表 + 写本地 JSON 清单，不调外部模型、不新增依赖；
//! - 配方来源两条路：从已成功的 job 自动抽取（确定性：同「通道+参数+提示词」指纹
//!   归为一条，重复保存幂等覆盖）、或显式传参保存一条手工配方；
//! - 脱敏：落盘前一律过 `redact`（URL 与 token 被洗掉），不落明文密钥。

use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use crate::db;
use crate::redact as redact_lib;

pub const FORMAT: &str = "f2studio.shot_recipes";
pub const VERSION: u32 = 1;
pub const FILE_NAME: &str = "shot_recipes.json";
pub const MAX_FILE_BYTES: usize = 1024 * 1024;
pub const MAX_RECIPES: usize = 200;
/// 配方数量上限之外，单条提示词最长字符数。
const MAX_TEXT_CHARS: usize = 4000;

/// 允许的出图/生视频任务类型（配方只服务这两类）。
pub const RECIPE_KINDS: [&str; 2] = ["image", "video"];

fn text(v: &Value, k: &str) -> String {
    v.get(k)
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .trim()
        .to_string()
}

fn capped(s: &str) -> String {
    s.chars().take(MAX_TEXT_CHARS).collect()
}

fn scrub(s: &str) -> String {
    redact_lib::redact(&capped(s))
}

/// 配方清单目录（数据目录下的 assets/，与其它本地清单同处）。
pub fn recipe_dir() -> PathBuf {
    let root = crate::storage::current_root();
    if root.as_os_str().is_empty() {
        return PathBuf::from("temp");
    }
    root.join("assets")
}

fn recipe_path(dir: &Path) -> PathBuf {
    dir.join(FILE_NAME)
}

/// 配方归一化键（确定性）：同一「通道 + 模型 + 尺寸 + 时长 + 提示词」视为同一条配方。
pub fn recipe_key(r: &Value) -> String {
    let parts = [
        text(r, "template_id"),
        text(r, "provider_id"),
        text(r, "model"),
        text(r, "size"),
        text(r, "duration_sec"),
        text(r, "prompt"),
    ];
    parts.join("|")
}

/// 纯函数：从 job 行抽一条配方（只对「成功的出图/生视频任务」有效）。
/// - `job.status` 必须是 completed（失败/取消/需人工的任务不算「成功组合」）；
/// - `job.kind` 必须是 image / video；
/// - 参数优先从 `request_json` 的快照里取（channel / size / duration / prompt），
///   快照缺字段时回退到 job 行的 provider / model / prompt。
pub fn recipe_of_job(job: &Value) -> Option<Value> {
    let kind = text(job, "kind");
    if !RECIPE_KINDS.contains(&kind.as_str()) {
        return None;
    }
    if text(job, "status") != "completed" {
        return None;
    }
    let raw = text(job, "request_json");
    let req: Value = serde_json::from_str(&raw).unwrap_or_else(|_| json!({}));
    let prompt = {
        let from_req = text(&req, "prompt");
        if from_req.is_empty() {
            text(job, "prompt")
        } else {
            from_req
        }
    };
    let provider_id = {
        let from_req = text(&req, "provider_id");
        if from_req.is_empty() {
            text(job, "provider")
        } else {
            from_req
        }
    };
    let model = {
        // 任务快照带模型覆盖时，以实际生效的覆盖模型为准（配方记录真正跑出来的组合）
        let ov = text(&req, "model_override");
        if !ov.is_empty() {
            ov
        } else {
            let from_req = text(&req, "model");
            if from_req.is_empty() {
                text(job, "model")
            } else {
                from_req
            }
        }
    };
    let size = if kind == "image" { text(&req, "size") } else { String::new() };
    let duration = if kind == "video" {
        req.get("duration_sec")
            .and_then(|v| v.as_f64().or_else(|| v.as_str().and_then(|s| s.parse().ok())))
            .unwrap_or(0.0)
    } else {
        0.0
    };
    let now = text(job, "finished_at");
    let completed_at = if now.is_empty() {
        text(job, "started_at")
    } else {
        now
    };
    let mut r = json!({
        "kind": kind,
        "provider_id": provider_id,
        "model": model,
        "size": size,
        "duration_sec": duration,
        "prompt": scrub(&prompt),
        "source_job_id": text(job, "id"),
        "source_shot_id": text(job, "shot_id"),
        "completed_at": completed_at,
        "saved_at": "",
    });
    let key = recipe_key(&json!({
        "template_id": "",
        "provider_id": r["provider_id"],
        "model": r["model"],
        "size": r["size"],
        "duration_sec": r["duration_sec"],
        "prompt": r["prompt"],
    }));
    r["key"] = json!(key);
    Some(r)
}

/// 纯函数：把一批成功 job 行合进清单（按 key 幂等覆盖、按 completed_at 倒序、截断到上限）。
pub fn archive_payload(jobs: &[Value], now: &str, existing: Option<&Value>) -> Value {
    let mut by_key: BTreeMap<String, Value> = BTreeMap::new();
    if let Some(old) = existing {
        if let Some(arr) = old.get("recipes").and_then(|v| v.as_array()) {
            for r in arr {
                let k = text(r, "key");
                if !k.is_empty() {
                    by_key.insert(k, r.clone());
                }
            }
        }
    }
    for j in jobs {
        if let Some(r) = recipe_of_job(j) {
            let k = text(&r, "key");
            if !k.is_empty() {
                let mut r = r;
                r["saved_at"] = json!(now);
                by_key.insert(k, r);
            }
        }
    }
    let mut recipes: Vec<Value> = by_key.into_values().collect();
    recipes.sort_by(|a, b| text(b, "completed_at").cmp(&text(a, "completed_at")));
    if recipes.len() > MAX_RECIPES {
        recipes.truncate(MAX_RECIPES);
    }
    json!({
        "format": FORMAT,
        "version": VERSION,
        "updated_at": now,
        "recipes": recipes,
        "total": recipes.len(),
        "note": "出图/生视频参数配方：通道 + 参数 + 提示词组合（成功任务抽取，提示词与 URL 已脱敏），可一键套用。",
    })
}

/// 写本地清单（原子写：tmp → rename）。
pub fn write_manifest(dir: &Path, manifest: &Value) -> Result<PathBuf, String> {
    std::fs::create_dir_all(dir).map_err(|e| format!("创建配方目录失败: {e}"))?;
    let body = serde_json::to_string_pretty(manifest).map_err(|e| format!("序列化失败: {e}"))?;
    if body.len() > MAX_FILE_BYTES {
        return Err(format!(
            "配方清单超过 {} 字节上限，已拒绝写入（请先清理旧配方）",
            MAX_FILE_BYTES
        ));
    }
    let path = recipe_path(dir);
    let tmp = dir.join("shot_recipes.json.tmp");
    std::fs::write(&tmp, &body).map_err(|e| format!("写临时文件失败: {e}"))?;
    std::fs::rename(&tmp, &path).map_err(|e| format!("落盘失败: {e}"))?;
    Ok(path)
}

/// 读本地清单（不存在 / 坏 JSON → 空清单）。
pub fn read_manifest(dir: &Path) -> Value {
    let raw = std::fs::read_to_string(recipe_path(dir)).unwrap_or_default();
    let v: Value = serde_json::from_str(&raw).unwrap_or_else(|_| json!({}));
    if v.get("recipes").map(|x| x.is_array()).unwrap_or(false) {
        v
    } else {
        json!({ "recipes": [], "total": 0 })
    }
}

/// 库里所有成功的出图/生视频任务（最新在前）。`job_id` 给定时只取那一条。
fn completed_jobs_of(conn: &rusqlite::Connection, job_id: Option<&str>) -> Result<Vec<Value>, String> {
    let mut all = db::list(conn, "job", None, None)?;
    all.retain(|j| {
        if !text(j, "deleted_at").is_empty() {
            return false;
        }
        if text(j, "status") != "completed" {
            return false;
        }
        if !RECIPE_KINDS.contains(&text(j, "kind").as_str()) {
            return false;
        }
        match job_id {
            Some(id) if !id.is_empty() => text(j, "id") == id,
            _ => true,
        }
    });
    all.sort_by(|a, b| text(b, "finished_at").cmp(&text(a, "finished_at")));
    Ok(all)
}

/// 命令：从成功的出图/生视频任务抽取配方存入清单。
/// `job_id` 为空 → 扫描当前全部成功任务；给 job_id 只抽那一条。
#[tauri::command(rename_all = "snake_case")]
pub fn shot_recipe_capture(state: tauri::State<'_, db::Db>, job_id: Option<String>) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let jobs = completed_jobs_of(&conn, job_id.as_deref())?;
    let dir = recipe_dir();
    let existing = read_manifest(&dir);
    let now = chrono::Local::now().format("%Y-%m-%dT%H:%M:%S").to_string();
    let manifest = archive_payload(&jobs, &now, Some(&existing));
    let path = write_manifest(&dir, &manifest)?;
    let total = manifest.get("total").and_then(|v| v.as_i64()).unwrap_or(0);
    crate::storage::log_line(&format!(
        "配方已抽取：扫到 {} 条成功任务，清单共 {total} 条 -> {}",
        jobs.len(),
        path.display()
    ));
    Ok(json!({
        "ok": true,
        "scanned": jobs.len(),
        "total": total,
        "path": path.to_string_lossy(),
        "manifest": manifest,
        "message": if jobs.is_empty() {
            "当前没有成功的出图/生视频任务可抽取配方"
        } else {
            ""
        },
    }))
}

/// 命令：手工保存一条配方（用户显式给出 通道 + 参数 + 提示词）。
#[tauri::command(rename_all = "snake_case")]
pub fn shot_recipe_save(
    kind: String,
    provider_id: Option<String>,
    model: Option<String>,
    // 模型粒度覆盖：非空时优先于 model（与生成命令同口径）
    model_override: Option<String>,
    size: Option<String>,
    duration_sec: Option<f64>,
    prompt: Option<String>,
) -> Result<Value, String> {
    let k = kind.trim().to_string();
    if !RECIPE_KINDS.contains(&k.as_str()) {
        return Err(format!("配方类型只支持出图（image）/ 生视频（video），收到：{k}"));
    }
    let p = prompt.unwrap_or_default().trim().to_string();
    if p.is_empty() {
        return Err("提示词不能为空：配方必须带提示词组合".into());
    }
    let now = chrono::Local::now().format("%Y-%m-%dT%H:%M:%S").to_string();
    let dir = recipe_dir();
    let existing = read_manifest(&dir);
    let draft = json!({
        "kind": k,
        "provider_id": provider_id.unwrap_or_default().trim().to_string(),
        "model": model_override
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string())
            .unwrap_or_else(|| model.unwrap_or_default().trim().to_string()),
        "size": size.unwrap_or_default().trim().to_string(),
        "duration_sec": duration_sec.unwrap_or(0.0),
        "prompt": scrub(&p),
        "source_job_id": "",
        "source_shot_id": "",
        "completed_at": now,
        "saved_at": now,
    });
    let key = recipe_key(&json!({
        "template_id": "",
        "provider_id": draft["provider_id"],
        "model": draft["model"],
        "size": draft["size"],
        "duration_sec": draft["duration_sec"],
        "prompt": draft["prompt"],
    }));
    let mut draft = draft;
    draft["key"] = json!(key);
    // 合进清单：同 key 覆盖
    let manifest = merge_one(&existing, &draft, &now);
    let path = write_manifest(&dir, &manifest)?;
    let total = manifest.get("total").and_then(|v| v.as_i64()).unwrap_or(0);
    Ok(json!({
        "ok": true,
        "key": key,
        "total": total,
        "path": path.to_string_lossy(),
        "recipe": draft,
    }))
}

/// 纯函数：把一条配方合进已有清单（同 key 覆盖、保持倒序、截断上限）。
fn merge_one(existing: &Value, recipe: &Value, now: &str) -> Value {
    let mut by_key: BTreeMap<String, Value> = BTreeMap::new();
    if let Some(arr) = existing.get("recipes").and_then(|v| v.as_array()) {
        for r in arr {
            let k = text(r, "key");
            if !k.is_empty() {
                by_key.insert(k, r.clone());
            }
        }
    }
    let k = text(recipe, "key");
    if !k.is_empty() {
        let mut r = recipe.clone();
        r["saved_at"] = json!(now);
        by_key.insert(k, r);
    }
    let mut recipes: Vec<Value> = by_key.into_values().collect();
    recipes.sort_by(|a, b| text(b, "completed_at").cmp(&text(a, "completed_at")));
    if recipes.len() > MAX_RECIPES {
        recipes.truncate(MAX_RECIPES);
    }
    json!({
        "format": FORMAT,
        "version": VERSION,
        "updated_at": now,
        "recipes": recipes,
        "total": recipes.len(),
        "note": "出图/生视频参数配方：通道 + 参数 + 提示词组合（成功任务抽取，提示词与 URL 已脱敏），可一键套用。",
    })
}

/// 命令：读配方清单（只读）。
#[tauri::command(rename_all = "snake_case")]
pub fn shot_recipe_list() -> Result<Value, String> {
    let dir = recipe_dir();
    let m = read_manifest(&dir);
    Ok(json!({
        "ok": true,
        "recipes": m.get("recipes").cloned().unwrap_or(json!([])),
        "total": m.get("total").and_then(|v| v.as_i64()).unwrap_or(0),
        "updated_at": m.get("updated_at").cloned().unwrap_or(json!("")),
        "path": recipe_path(&dir).to_string_lossy(),
    }))
}

/// 命令：一键套用一条配方 —— 返回该配方的参数（前端拿去调已有的出图/生视频命令）。
#[tauri::command(rename_all = "snake_case")]
pub fn shot_recipe_apply(key: String) -> Result<Value, String> {
    let k = key.trim().to_string();
    if k.is_empty() {
        return Err("配方 key 不能为空".into());
    }
    let dir = recipe_dir();
    let m = read_manifest(&dir);
    let hit = m
        .get("recipes")
        .and_then(|v| v.as_array())
        .and_then(|arr| arr.iter().find(|r| text(r, "key") == k))
        .cloned();
    let Some(r) = hit else {
        return Err("配方不存在，可能已被删除".into());
    };
    Ok(json!({
        "ok": true,
        "key": k,
        "kind": text(&r, "kind"),
        "provider_id": text(&r, "provider_id"),
        "model": text(&r, "model"),
        "size": text(&r, "size"),
        "duration_sec": r.get("duration_sec").and_then(|v| v.as_f64()).unwrap_or(0.0),
        "prompt": text(&r, "prompt"),
        "applied_at": chrono::Local::now().format("%Y-%m-%dT%H:%M:%S").to_string(),
    }))
}

/// 命令：删除一条配方（只删清单条目，不碰 job 表与原始文件）。
#[tauri::command(rename_all = "snake_case")]
pub fn shot_recipe_delete(key: String) -> Result<Value, String> {
    let k = key.trim().to_string();
    if k.is_empty() {
        return Err("配方 key 不能为空".into());
    }
    let dir = recipe_dir();
    let mut m = read_manifest(&dir);
    let before = m
        .get("recipes")
        .and_then(|v| v.as_array())
        .map(|a| a.len())
        .unwrap_or(0);
    if let Some(arr) = m.get_mut("recipes").and_then(|v| v.as_array_mut()) {
        arr.retain(|r| text(r, "key") != k);
    }
    let after = m
        .get("recipes")
        .and_then(|v| v.as_array())
        .map(|a| a.len())
        .unwrap_or(0);
    m["total"] = json!(after);
    let path = write_manifest(&dir, &m)?;
    Ok(json!({
        "ok": true,
        "deleted": k,
        "removed": before - after,
        "total": after,
        "path": path.to_string_lossy(),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp_dir(tag: &str) -> PathBuf {
        let p = std::env::temp_dir().join(format!("f2studio_nf09_{tag}_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&p);
        std::fs::create_dir_all(&p).unwrap();
        p
    }

    fn ok_job(id: &str, kind: &str, req: &str, status: &str) -> Value {
        json!({
            "id": id,
            "kind": kind,
            "status": status,
            "shot_id": "s1",
            "request_json": req,
            "provider": "prov-a",
            "model": "m-1",
            "prompt": "fallback prompt",
            "started_at": "2026-12-26T10:00:00",
            "finished_at": "2026-12-26T10:00:05",
            "deleted_at": "",
        })
    }

    #[test]
    fn recipe_of_job_only_accepts_successful_image_or_video() {
        let img = ok_job(
            "j1",
            "image",
            r#"{"kind":"image","shot_id":"s1","provider_id":"prov-a","prompt":"a hero 主角","size":"1024x1024"}"#,
            "completed",
        );
        let r = recipe_of_job(&img).expect("成功出图任务应能抽配方");
        assert_eq!(r["kind"], "image");
        assert_eq!(r["provider_id"], "prov-a");
        assert_eq!(r["size"], "1024x1024");
        assert_eq!(r["prompt"], "a hero 主角");
        assert_eq!(r["source_job_id"], "j1");
        assert_eq!(r["duration_sec"], 0.0);
        assert!(!r["key"].as_str().unwrap().is_empty());

        // 失败的、取消的、需人工的都不是「成功的组合」
        for st in ["failed", "cancelled", "action_required", "running", "queued"] {
            let j = ok_job("jx", "image", r#"{"prompt":"p"}"#, st);
            assert!(recipe_of_job(&j).is_none(), "状态 {st} 不应产出配方");
        }
        // 非出图/生视频类型不算
        let tts = ok_job("jt", "tts", r#"{"prompt":"p"}"#, "completed");
        assert!(recipe_of_job(&tts).is_none());
    }

    #[test]
    fn recipe_of_job_scrubs_prompt_and_falls_back_to_job_columns() {
        let j = ok_job(
            "j2",
            "video",
            r#"{"kind":"video","shot_id":"s1","provider_id":"","prompt":"pan with sk-live-9988776655","duration_sec":6}"#,
            "completed",
        );
        let r = recipe_of_job(&j).unwrap();
        assert!(!r["prompt"].as_str().unwrap().contains("sk-live-9988776655"));
        assert_eq!(r["duration_sec"], 6.0);
        // provider_id 快照为空 → 回退 job.provider 列
        assert_eq!(r["provider_id"], "prov-a");
        assert_eq!(r["model"], "m-1");
        // 快照里没有 prompt → 回退 job.prompt 列
        let j3 = ok_job("j3", "image", r#"{"kind":"image","shot_id":"s1","size":"512x512"}"#, "completed");
        let r3 = recipe_of_job(&j3).unwrap();
        assert_eq!(r3["prompt"], "fallback prompt");
    }

    #[test]
    fn archive_payload_is_idempotent_and_sorted() {
        let a = ok_job(
            "j1",
            "image",
            r#"{"provider_id":"p","prompt":"p1","size":"1024x1024"}"#,
            "completed",
        );
        let mut b = ok_job(
            "j2",
            "image",
            r#"{"provider_id":"p","prompt":"p2","size":"1024x1024"}"#,
            "completed",
        );
        b["finished_at"] = json!("2026-12-26T11:00:00");
        let first = archive_payload(&[a.clone(), b.clone()], "now", None);
        assert_eq!(first["recipes"].as_array().unwrap().len(), 2);
        // 新完成在前
        assert_eq!(first["recipes"][0]["source_job_id"], "j2");
        // 同 key 再抽一次（同通道+参数+提示词）→ 覆盖而非追加
        let again = archive_payload(&[a], "now2", Some(&first));
        assert_eq!(again["recipes"].as_array().unwrap().len(), 2);
        // 失败的 job 不产生新配方
        let bad = ok_job("j9", "image", r#"{"provider_id":"p","prompt":"p9"}"#, "failed");
        let third = archive_payload(&[bad], "now3", Some(&again));
        assert_eq!(third["recipes"].as_array().unwrap().len(), 2);
    }

    #[test]
    fn write_manifest_refuses_oversize_and_reads_back_safely() {
        let dir = tmp_dir("write");
        let m = archive_payload(
            &[ok_job("j1", "image", r#"{"prompt":"hi"}"#, "completed")],
            "now",
            None,
        );
        let path = write_manifest(&dir, &m).unwrap();
        assert!(path.exists());
        assert!(!dir.join("shot_recipes.json.tmp").exists());
        assert_eq!(read_manifest(&dir)["total"], 1);
        // 超上限拒写
        let huge = json!({"recipes": [{"key":"k","prompt":"y".repeat(MAX_FILE_BYTES + 100)}]});
        assert!(write_manifest(&dir, &huge).unwrap_err().contains("上限"));
        assert_eq!(read_manifest(&dir)["total"], 1, "拒写后原文件不应被破坏");
        // 坏 JSON 回退空清单
        std::fs::write(dir.join(FILE_NAME), "{not json").unwrap();
        assert_eq!(read_manifest(&dir)["total"], 0);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn merge_one_keeps_key_identity_and_truncates() {
        let now = "2026-12-26T22:00:00";
        let base = json!({"recipes":[],"total":0});
        let r1 = json!({
            "kind":"image","provider_id":"p","model":"","size":"1024x1024","duration_sec":0.0,
            "prompt":"a cat","source_job_id":"","completed_at":"2026-12-26T10:00:00","key":"k1"
        });
        let m1 = merge_one(&base, &r1, now);
        assert_eq!(m1["total"], 1);
        assert_eq!(m1["recipes"][0]["saved_at"], now);
        // 同 key 覆盖：提示词改了但 key 若相同则替换（这里手工构造同 key）
        let mut r1b = r1.clone();
        r1b["completed_at"] = json!("2026-12-26T12:00:00");
        let m2 = merge_one(&m1, &r1b, "now2");
        assert_eq!(m2["total"], 1, "同 key 应覆盖不追加");
        assert_eq!(m2["recipes"][0]["completed_at"], "2026-12-26T12:00:00");
        // 上限截断
        let many: Vec<Value> = (0..MAX_RECIPES + 5)
            .map(|i| json!({"key":format!("k{i}"),"completed_at":"2026-12-26T10:00:00","prompt":"p"}))
            .collect();
        let ex = json!({"recipes": many});
        let m3 = merge_one(&ex, &json!({"key":"zzz","completed_at":"2026-12-26T23:00:00","prompt":"p"}), now);
        assert_eq!(m3["total"], MAX_RECIPES, "应截断到上限");
        assert_eq!(m3["recipes"][0]["key"], "zzz", "最新的排最前并保留");
    }

    #[test]
    fn completed_jobs_of_only_picks_successful_generation_jobs() {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        conn.execute_batch(crate::db::SCHEMA).unwrap();
        crate::db::ensure_columns(&conn).unwrap();
        for (id, kind, st, del) in [
            ("j1", "image", "completed", ""),
            ("j2", "video", "completed", ""),
            ("j3", "image", "failed", ""),
            ("j4", "tts", "completed", ""),
            ("j5", "image", "completed", "2026-12-26T12:00:00"),
        ] {
            let row = json!({"id": id, "kind": kind, "status": st, "deleted_at": del, "prompt": "p"});
            crate::db::upsert(&conn, "job", &row).unwrap();
        }
        let got = completed_jobs_of(&conn, None).unwrap();
        let ids: Vec<String> = got.iter().map(|j| text(j, "id")).collect();
        assert_eq!(ids.len(), 2, "只取未软删的成功出图/生视频任务: {ids:?}");
        assert!(ids.contains(&"j1".to_string()));
        assert!(ids.contains(&"j2".to_string()));
        // 指定 job_id 只取那一条；非成功的不给
        assert_eq!(completed_jobs_of(&conn, Some("j1")).unwrap().len(), 1);
        assert!(completed_jobs_of(&conn, Some("j3")).unwrap().is_empty());
    }
}
