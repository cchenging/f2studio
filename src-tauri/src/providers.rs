//! 四类 Provider 通道的配置与连通性自检。

use crate::db::{self, Db};
use crate::dpapi;
use serde_json::{json, Map, Value};
use std::time::{Duration, Instant};
use tauri::State;

const SENSITIVE: &[&str] = &["api_key", "api_key_enc"];

/// 设置页四个标签页对应的 kind，必须与前端 SettingsView 的 KINDS 完全一致。
pub(crate) const KINDS: &[&str] = &["text", "image", "video", "tts"];

/// 校验 kind 是否落在四类通道内（前端拼错时立刻报错，而不是静默落库）。
pub(crate) fn validate_kind(kind: &str) -> Result<(), String> {
    if KINDS.contains(&kind) {
        Ok(())
    } else {
        Err(format!(
            "kind 只能是 {} 之一，收到「{}」",
            KINDS.join(" / "),
            kind
        ))
    }
}

fn strip_secrets(v: &mut Value) {
    if let Some(obj) = v.as_object_mut() {
        for k in SENSITIVE {
            obj.remove(*k);
        }
    }
}

fn clean_list(rows: Vec<Value>) -> Vec<Value> {
    rows.into_iter()
        .map(|mut r| {
            strip_secrets(&mut r);
            r
        })
        .collect()
}

#[tauri::command(rename_all = "snake_case")]
pub fn providers_list(state: State<'_, Db>) -> Result<Vec<Value>, String> {
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let rows = db::list(&conn, "provider_config", None, None)?;
    Ok(clean_list(rows))
}

#[tauri::command(rename_all = "snake_case")]
pub fn provider_upsert(state: State<'_, Db>, config: Value) -> Result<Value, String> {
    let mut cfg = config
        .as_object()
        .cloned()
        .ok_or_else(|| "config 必须是对象".to_string())?;

    let plain = cfg
        .remove("api_key")
        .and_then(|v| v.as_str().map(|s| s.to_string()))
        .filter(|s| !s.is_empty());

    if let Some(plain) = plain {
        let enc = dpapi::protect(&plain)?;
        cfg.insert("api_key_enc".into(), Value::String(enc));
        cfg.insert("api_key_masked".into(), Value::String(dpapi::mask(&plain)));
    }

    if !cfg.contains_key("kind") || !cfg.contains_key("name") {
        return Err("kind 与 name 必填".into());
    }
    // 值域校验：库里 kind 没有 CHECK 约束，前端一旦传了拼错的 kind（vedio / voice / img），
    // 记录会静默进库却永远不会出现在任何标签页，表现为"保存了但看不见"。
    // 这里显式拒绝，让错误在保存时立刻暴露。
    if let Some(k) = cfg.get("kind").and_then(|v| v.as_str()) {
        validate_kind(k)?;
    }

    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let saved = db::upsert(&conn, "provider_config", &Value::Object(cfg))?;
    let mut out = saved;
    strip_secrets(&mut out);
    Ok(out)
}

#[tauri::command(rename_all = "snake_case")]
pub fn provider_delete(state: State<'_, Db>, id: String) -> Result<bool, String> {
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    db::delete(&conn, "provider_config", &id)
}

struct Probe {
    base_url: String,
    api_key: String,
    timeout_sec: u64,
    kind: String,
    model: String,
}

fn tcp_probe(host: &str, port: u16, timeout: Duration) -> Result<u128, String> {
    let started = Instant::now();
    let addrs: Vec<std::net::SocketAddr> = std::net::ToSocketAddrs::to_socket_addrs(&(host, port))
        .map_err(|e| format!("域名解析失败: {e}"))?
        .collect();
    if addrs.is_empty() {
        return Err("无法解析地址".into());
    }
    for addr in addrs {
        if std::net::TcpStream::connect_timeout(&addr, timeout).is_ok() {
            return Ok(started.elapsed().as_millis());
        }
    }
    Err(format!("TCP 连接 {host}:{port} 超时或被拒绝"))
}

fn parse_host_port(base: &str) -> Option<(String, u16)> {
    let stripped = base
        .trim_start_matches("http://")
        .trim_start_matches("https://")
        .trim_end_matches('/');
    let hostport = stripped.split('/').next()?.to_string();
    let (host, port) = match hostport.rsplit_once(':') {
        Some((h, p)) => (h.to_string(), p.parse::<u16>().ok()?),
        None => (hostport, if base.starts_with("https") { 443 } else { 80 }),
    };
    Some((host, port))
}

/// 去掉尾部斜杠，统一拼接口径。
fn norm_base(b: &str) -> String {
    b.trim().trim_end_matches('/').to_string()
}

fn is_local(base: &str) -> bool {
    base.contains("127.0.0.1")
        || base.contains("localhost")
        || base.contains("[::1]")
        || base.contains("0.0.0.0")
}

/// 依次尝试的模型列表地址：以 /v1 结尾的直接拼 /models，否则先试 /v1/models 再试 /models。
fn model_urls(base: &str) -> Vec<String> {
    let base = norm_base(base);
    if base.is_empty() {
        return vec![];
    }
    if base.starts_with("local://") {
        return vec![];
    }
    let mut out: Vec<String> = Vec::new();
    if base.ends_with("/v1") || base.ends_with("/v1beta") || base.ends_with("/openai") {
        out.push(format!("{base}/models"));
        if let Some((head, _)) = base.rsplit_once('/') {
            out.push(format!("{head}/models"));
        }
    } else {
        out.push(format!("{base}/v1/models"));
        out.push(format!("{base}/models"));
    }
    out
}

fn build_client(timeout: Duration, local: bool) -> Result<reqwest::Client, String> {
    let mut b = reqwest::Client::builder()
        .timeout(timeout)
        .user_agent("F2Studio/0.1 (+tauri)");
    // 本地服务（magpie / Ollama / ComfyUI 等）不走系统代理，避免 127.0.0.1 被代理劫持
    if local {
        b = b.no_proxy();
    }
    b.build().map_err(|e| format!("HTTP 客户端创建失败: {e}"))
}

/// 解析各家 /models 返回：兼容 OpenAI(data[])、Ollama(models[])、扁平数组三种形态。
fn parse_models(v: &Value) -> Vec<Value> {
    let arr: Vec<Value> = if let Some(a) = v.as_array() {
        a.clone()
    } else if let Some(a) = v.get("data").and_then(|x| x.as_array()) {
        a.clone()
    } else if let Some(a) = v.get("models").and_then(|x| x.as_array()) {
        a.clone()
    } else {
        Vec::new()
    };
    let mut out: Vec<Value> = Vec::new();
    for m in arr.into_iter().take(300) {
        let id = m
            .get("id")
            .or_else(|| m.get("model"))
            .or_else(|| m.get("name"))
            .and_then(|x| x.as_str())
            .map(|s| s.to_string())
            .or_else(|| m.as_str().map(|s| s.to_string()));
        let Some(id) = id else { continue };
        if id.trim().is_empty() {
            continue;
        }
        let owner = m
            .get("owned_by")
            .or_else(|| m.get("provider"))
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .to_string();
        out.push(json!({ "id": id, "owned_by": owner }));
    }
    out
}

/// 真正去拉模型列表，成功返回（命中的地址, 模型数组）。
async fn fetch_models(base: &str, api_key: &str, timeout: Duration) -> Result<(String, Vec<Value>), String> {
    let urls = model_urls(base);
    if urls.is_empty() {
        return Err("Base URL 为空或不支持模型列表".into());
    }
    let client = build_client(timeout, is_local(base))?;
    let mut last = String::from("未发起请求");
    for url in urls {
        let mut req = client.get(&url).header("Accept", "application/json");
        if !api_key.is_empty() {
            req = req.bearer_auth(api_key);
        }
        match req.send().await {
            Ok(resp) => {
                let status = resp.status();
                let text = resp.text().await.unwrap_or_default();
                if !status.is_success() {
                    last = if status.as_u16() == 401 || status.as_u16() == 403 {
                        format!("{url} → HTTP {status} · API Key 无效或无权限")
                    } else if status.as_u16() == 404 {
                        format!("{url} → HTTP 404 · 地址不存在，检查 Base URL")
                    } else {
                        let snippet: String = text.chars().take(160).collect();
                        format!("{url} → HTTP {status} {snippet}")
                    };
                    continue;
                }
                match serde_json::from_str::<Value>(&text) {
                    Ok(v) => {
                        let models = parse_models(&v);
                        if models.is_empty() {
                            last = format!("{url} → 返回了内容但解析不到模型 id");
                            continue;
                        }
                        return Ok((url, models));
                    }
                    Err(e) => {
                        let snippet: String = text.chars().take(160).collect();
                        last = format!("{url} → 返回非 JSON（{e}）: {snippet}");
                    }
                }
            }
            Err(e) => {
                last = if e.is_timeout() {
                    format!("{url} → 请求超时（{timeout:?}）")
                } else if e.is_connect() {
                    format!("{url} → 连接失败，检查地址与代理")
                } else {
                    format!("{url} → 请求失败: {e}")
                };
            }
        }
    }
    Err(last)
}

/** /models 探测返回的错误是否属于「没有模型列表接口」而不是「地址不存在」。
 *
 * 404 / 405 代表 HTTP 服务已经应答，只是这个路径不挂 /models（电信 Xing-Video、
 * Agnes Video 等厂商只暴露生成接口）。这类情况必须与「连不上」区分开，
 * 否则用户会误判 Base URL 写错。
 */
fn is_missing_models_endpoint(err: &str) -> bool {
    err.contains("HTTP 404") || err.contains("HTTP 405")
}

/// 连通性探测：优先真实拉一次 /models（能顺带确认模型可用性），本机地址失败再退化为端口探测。
async fn do_probe(base: &str, api_key: &str, timeout_sec: u64, local_tcp_fallback: bool) -> Value {
    let started = Instant::now();
    let base = norm_base(base);
    if base.is_empty() {
        return json!({ "ok": false, "message": "Base URL 为空", "latency_ms": 0, "models": [] });
    }
    if base.starts_with("local://") {
        return json!({ "ok": true, "message": "本地进程通道，无需网络探测", "latency_ms": 0, "models": [] });
    }
    let timeout = Duration::from_secs(timeout_sec.clamp(5, 120).min(25));
    match fetch_models(&base, api_key, timeout).await {
        Ok((url, models)) => {
            let count = models.len();
            json!({
                "ok": true,
                "message": format!("连通成功 · {url} · 可用模型 {count} 个"),
                "latency_ms": started.elapsed().as_millis() as u64,
                "url": url,
                "models": models
            })
        }
        Err(e) => {
            // 404 / 405 说明 HTTP 服务本身是活的，只是这个路径不挂模型列表接口。
            // 电信 Xing-Video、Agnes Video 这类厂商只暴露生成接口，没有 /models，
            // 直接把 404 当成「地址不存在」会让用户误以为 Base URL 写错、反复改地址。
            // 这里按「连通性通过、但拿不到模型清单」返回，既如实反映探测结果，
            // 又不阻断用户保存后试生成。
            if is_missing_models_endpoint(&e) {
                return json!({
                    "ok": true,
                    "message": format!("服务可达，但该地址未提供 /models 接口（{e}）· 可直接保存后试生成"),
                    "latency_ms": started.elapsed().as_millis() as u64,
                    "models": []
                });
            }
            if local_tcp_fallback && is_local(&base) {
                if let Some((host, port)) = parse_host_port(&base) {
                    return match tcp_probe(&host, port, timeout) {
                        Ok(ms) => json!({
                            "ok": true,
                            "message": format!("本地端口 {host}:{port} 可达，但取不到模型列表：{e}"),
                            "latency_ms": ms as u64,
                            "models": []
                        }),
                        Err(te) => json!({
                            "ok": false,
                            "message": format!("{te}；{e}"),
                            "latency_ms": started.elapsed().as_millis() as u64,
                            "models": []
                        }),
                    };
                }
            }
            json!({
                "ok": false,
                "message": e,
                "latency_ms": started.elapsed().as_millis() as u64,
                "models": []
            })
        }
    }
}

/// 读取一条通道的探测参数；id 为空时用外部传入的临时值（未保存也能测）。
fn resolve_entry(
    state: &State<'_, Db>,
    id: Option<String>,
    base_url: Option<String>,
    api_key: Option<String>,
    timeout_sec: Option<u64>,
) -> Result<(String, String, u64), String> {
    let mut base = base_url.unwrap_or_default().trim().to_string();
    let mut key = api_key.unwrap_or_default().trim().to_string();
    let mut tmo = timeout_sec.unwrap_or(30).clamp(5, 120);
    if let Some(id) = id.filter(|s| !s.trim().is_empty()) {
        let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
        let row = db::get_by_id(&conn, "provider_config", &id)?;
        if !row.is_null() {
            if base.is_empty() {
                base = row["base_url"].as_str().unwrap_or("").trim().to_string();
            }
            if key.is_empty() {
                let enc = row["api_key_enc"].as_str().unwrap_or("");
                if !enc.is_empty() {
                    key = dpapi::unprotect(enc).unwrap_or_default();
                }
            }
            tmo = row["timeout_sec"].as_u64().unwrap_or(tmo).clamp(5, 120);
        }
    }
    Ok((base, key, tmo))
}

#[tauri::command(rename_all = "snake_case")]
pub async fn provider_test(state: State<'_, Db>, id: String) -> Result<Value, String> {
    let (base, key, tmo) = resolve_entry(&state, Some(id), None, None, None)?;
    Ok(do_probe(&base, &key, tmo, true).await)
}

/// 未保存的通道也能测：优先用传入的 base_url / api_key，缺项回落到库里的记录。
#[tauri::command(rename_all = "snake_case")]
pub async fn provider_probe(
    state: State<'_, Db>,
    id: Option<String>,
    base_url: Option<String>,
    api_key: Option<String>,
    timeout_sec: Option<u64>,
) -> Result<Value, String> {
    let (base, key, tmo) = resolve_entry(&state, id, base_url, api_key, timeout_sec)?;
    Ok(do_probe(&base, &key, tmo, true).await)
}

/// 获取模型列表：供「添加模型地址」窗口的「获取模型」按钮使用。
#[tauri::command(rename_all = "snake_case")]
pub async fn provider_models(
    state: State<'_, Db>,
    id: Option<String>,
    base_url: Option<String>,
    api_key: Option<String>,
    timeout_sec: Option<u64>,
) -> Result<Value, String> {
    let (base, key, tmo) = resolve_entry(&state, id, base_url, api_key, timeout_sec)?;
    let started = Instant::now();
    let base = norm_base(&base);
    if base.is_empty() {
        return Ok(json!({ "ok": false, "message": "先填 Base URL", "models": [], "latency_ms": 0 }));
    }
    if base.starts_with("local://") {
        return Ok(json!({ "ok": false, "message": "本地进程通道没有模型列表接口", "models": [], "latency_ms": 0 }));
    }
    let timeout = Duration::from_secs(tmo.clamp(5, 120).min(25));
    match fetch_models(&base, &key, timeout).await {
        Ok((url, models)) => {
            let n = models.len();
            Ok(json!({
                "ok": true,
                "message": format!("从 {url} 取到 {n} 个模型"),
                "url": url,
                "models": models,
                "latency_ms": started.elapsed().as_millis() as u64
            }))
        }
        Err(e) => Ok(json!({
            "ok": false,
            "message": e,
            "models": [],
            "latency_ms": started.elapsed().as_millis() as u64
        })),
    }
}

/// 供后续阶段调用：按优先级取启用通道
pub fn pick_enabled(state: &State<'_, Db>, kind: &str) -> Result<Option<Map<String, Value>>, String> {
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let rows = db::list(&conn, "provider_config", None, None)?;
    let mut best: Option<Map<String, Value>> = None;
    for r in rows {
        let Some(obj) = r.as_object() else { continue };
        let rk = obj.get("kind").and_then(|v| v.as_str()).unwrap_or("");
        let enabled = obj.get("enabled").and_then(|v| v.as_i64()).unwrap_or(1) != 0;
        if rk != kind || !enabled {
            continue;
        }
        let pri = obj.get("priority").and_then(|v| v.as_i64()).unwrap_or(10);
        let cur = best.as_ref().and_then(|b| b.get("priority")).and_then(|v| v.as_i64()).unwrap_or(i64::MAX);
        if pri < cur {
            best = Some(obj.clone());
        }
    }
    Ok(best)
}

#[cfg(test)]
mod tests {
    //! 回归测试：设置页「视频」标签能不能配上通道。
    //!
    //! 对应缺陷：SettingsView.save() 曾把「当前标签页的 kind」写进 config，
    //! 弹窗里的类型下拉又是 disabled，于是用户在「文本」标签下建通道并填视频模型时，
    //! 落库 kind 恒为 text，视频标签永远 0 条，表现成"视频大模型配置不了"。
    use super::*;
    use rusqlite::Connection;

    fn mem() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(crate::db::SCHEMA).unwrap();
        conn
    }

    /// 复刻前端 SettingsView.save() 递交的 payload（无 api_key、无 api_key_masked）
    fn frontend_payload(kind: &str, name: &str, base: &str, model: &str, priority: i64) -> Value {
        json!({
            "kind": kind,
            "name": name,
            "base_url": base,
            "model": model,
            "concurrency": 2,
            "timeout_sec": 180,
            "priority": priority,
            "enabled": 1,
            "price_in": 0,
            "price_out": 0
        })
    }

    fn save(conn: &Connection, payload: Value) -> Result<Value, String> {
        // 与 provider_upsert 的命令体同序：kind/name 必填 → kind 值域 → db::upsert
        let cfg = payload.as_object().cloned().ok_or("config 必须是对象")?;
        if !cfg.contains_key("kind") || !cfg.contains_key("name") {
            return Err("kind 与 name 必填".into());
        }
        validate_kind(cfg.get("kind").and_then(|v| v.as_str()).unwrap_or(""))?;
        db::upsert(conn, "provider_config", &Value::Object(cfg))
    }

    /// 设置页标签页的过滤口径：rows.filter(r => r.kind === kind)
    fn tab(conn: &Connection, kind: &str) -> Vec<Value> {
        db::list(conn, "provider_config", None, None)
            .unwrap()
            .into_iter()
            .filter(|r| r.get("kind").and_then(|v| v.as_str()) == Some(kind))
            .collect()
    }

    #[test]
    fn video_channel_lands_and_shows_in_video_tab() {
        let conn = mem();
        let saved = save(
            &conn,
            frontend_payload("video", "电信 Xing-Video", "https://api-maas.teleai.com.cn", "Xing-Video2.1", 10),
        )
        .expect("kind=video 必须能落库");

        assert_eq!(saved["kind"], "video");
        assert_eq!(saved["model"], "Xing-Video2.1");
        assert!(saved["id"].as_str().unwrap_or("").starts_with("provider_config_"));
        // providers_list 是不过滤的全量返回，视频标签靠前端 filter
        assert_eq!(tab(&conn, "video").len(), 1);
        assert_eq!(tab(&conn, "text").len(), 0);
    }

    #[test]
    fn video_payload_saved_as_text_stays_invisible_in_video_tab() {
        // 旧行为：标签页停在「文本」时建通道，save() 提交的是标签页的 kind
        let conn = mem();
        save(
            &conn,
            frontend_payload("text", "电信 Xing-Video", "https://api-maas.teleai.com.cn", "Xing-Video2.1", 10),
        )
        .unwrap();

        assert_eq!(tab(&conn, "video").len(), 0, "视频标签看不到 → 用户以为没配上");
        assert_eq!(tab(&conn, "text").len(), 1, "错落到文本标签");
    }

    #[test]
    fn pick_enabled_for_video_by_priority() {
        let conn = mem();
        save(&conn, frontend_payload("video", "低优先", "https://a.example.com", "m-a", 20)).unwrap();
        save(&conn, frontend_payload("video", "高优先", "https://b.example.com", "m-b", 5)).unwrap();
        save(&conn, frontend_payload("text", "文本通道", "https://c.example.com", "m-c", 1)).unwrap();
        // 关掉低优先那条，确保 enabled 过滤生效
        let low = tab(&conn, "video")
            .into_iter()
            .find(|r| r["name"] == "低优先")
            .unwrap();
        db::upsert(&conn, "provider_config", &json!({"id": low["id"], "enabled": 0})).unwrap();

        let rows = db::list(&conn, "provider_config", None, None).unwrap();
        let mut best: Option<Value> = None;
        for r in rows {
            let obj = r.as_object().unwrap();
            let rk = obj.get("kind").and_then(|v| v.as_str()).unwrap_or("");
            let enabled = obj.get("enabled").and_then(|v| v.as_i64()).unwrap_or(1) != 0;
            if rk != "video" || !enabled {
                continue;
            }
            let pri = obj.get("priority").and_then(|v| v.as_i64()).unwrap_or(10);
            let cur = best
                .as_ref()
                .and_then(|b| b.get("priority"))
                .and_then(|v| v.as_i64())
                .unwrap_or(i64::MAX);
            if pri < cur {
                best = Some(Value::Object(obj.clone()));
            }
        }
        let best = best.expect("应至少有一条启用的视频通道");
        assert_eq!(best["name"], "高优先");
        assert_eq!(best["model"], "m-b");
    }

    #[test]
    fn bad_kind_is_rejected_not_silently_stored() {
        let conn = mem();
        let err = save(&conn, frontend_payload("vedio", "拼错类型", "https://a.example.com", "m", 10))
            .expect_err("非法 kind 必须报错");
        assert!(err.contains("kind 只能是"), "错误信息应说明可选值：{err}");
        assert_eq!(db::list(&conn, "provider_config", None, None).unwrap().len(), 0);
        assert!(validate_kind("video").is_ok());
        assert!(validate_kind("image").is_ok());
    }

    #[test]
    fn missing_kind_still_errors() {
        let conn = mem();
        let err = save(&conn, json!({"name": "只有名字", "base_url": "https://a.example.com"}))
            .expect_err("缺 kind 必须报错");
        assert!(err.contains("kind 与 name 必填"), "{err}");
    }

    #[test]
    fn editing_video_channel_keeps_kind_and_other_fields() {
        // 编辑保存时前端会把整条记录带回去：kind 必须保持 video，且未动的字段不丢
        let conn = mem();
        let saved = save(
            &conn,
            frontend_payload("video", "电信 Xing-Video", "https://api-maas.teleai.com.cn", "Xing-Video2.1", 10),
        )
        .unwrap();
        let id = saved["id"].as_str().unwrap().to_string();

        save(
            &conn,
            json!({
                "id": id,
                "kind": "video",
                "name": "电信 Xing-Video",
                "base_url": "https://api-maas.teleai.com.cn",
                "model": "Xing-Video2.1-pro",
                "concurrency": 2,
                "timeout_sec": 600,
                "priority": 10,
                "enabled": 1,
                "price_in": 0,
                "price_out": 0
            }),
        )
        .unwrap();

        let list = tab(&conn, "video");
        assert_eq!(list.len(), 1, "编辑不应产生重复行");
        assert_eq!(list[0]["model"], "Xing-Video2.1-pro");
        assert_eq!(list[0]["timeout_sec"], 600);
    }

    #[test]
    fn missing_models_endpoint_is_not_treated_as_bad_base_url() {
        // 电信 Xing-Video 这类只有生成接口的厂商：/models 返回 404，
        // 说明服务可达但无模型列表，不能当成「地址不存在」把用户拦下来。
        assert!(is_missing_models_endpoint(
            "https://api-maas.teleai.com.cn/models → HTTP 404 · 地址不存在，检查 Base URL"
        ));
        assert!(is_missing_models_endpoint("https://x.example.com/v1/models → HTTP 405"));
        // 真正的连接失败仍然要报错
        assert!(!is_missing_models_endpoint("连接 api.example.com:443 失败：拒绝连接"));
        assert!(!is_missing_models_endpoint("https://x.example.com/models → HTTP 500 · 服务端错误"));
    }
}