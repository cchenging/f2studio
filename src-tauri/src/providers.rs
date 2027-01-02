//! 四类 Provider 通道的配置与连通性自检。

use crate::db::{self, Db};
use crate::dpapi;
use serde_json::{json, Map, Value};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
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

/// 保存前归一 models_json 与 model：
/// - 勾选列表大小写不敏感去重（保留首次写法）；
/// - 已勾选列表非空时，model 必须是其中一个（大小写不敏感匹配规范名），否则回落第一项，
///   避免库里留下「当前模型未勾选」的脏数据，后续选路按勾选列表校验。
fn normalize_models_fields(cfg: &mut Map<String, Value>) {
    let Some(raw) = cfg.get("models_json").and_then(|v| v.as_str()).map(|s| s.to_string()) else {
        return;
    };
    let mut seen = HashSet::new();
    let mut list: Vec<String> = Vec::new();
    if let Ok(Value::Array(arr)) = serde_json::from_str::<Value>(&raw) {
        for x in arr {
            let Some(s) = x.as_str() else { continue };
            let s = s.trim();
            if s.is_empty() {
                continue;
            }
            let k = s.to_lowercase();
            if seen.insert(k) {
                list.push(s.to_string());
            }
        }
    }
    cfg.insert(
        "models_json".into(),
        Value::String(serde_json::to_string(&list).unwrap_or_else(|_| "[]".into())),
    );
    if list.is_empty() {
        return;
    }
    let current = cfg
        .get("model")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    let matched = list.iter().find(|m| m.eq_ignore_ascii_case(&current)).cloned();
    let next_model = matched.unwrap_or_else(|| list[0].clone());
    cfg.insert("model".into(), Value::String(next_model));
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
    normalize_models_fields(&mut cfg);

    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let saved = db::upsert(&conn, "provider_config", &Value::Object(cfg))?;
    let mut out = saved;
    strip_secrets(&mut out);
    Ok(out)
}

#[tauri::command(rename_all = "snake_case")]
pub fn provider_delete(state: State<'_, Db>, id: String) -> Result<bool, String> {    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    db::delete(&conn, "provider_config", &id)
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

/// 取出 URL 的 host 部分（去 scheme、去路径、去端口、去 IPv6 方括号）。
///
/// 只做定位用途，不解析 userinfo；拿不到 host 时返回空串。
fn host_of(base: &str) -> String {
    let s = base.trim();
    let s = s
        .trim_start_matches("http://")
        .trim_start_matches("https://");
    let hp = s.split('/').next().unwrap_or("");
    // [::1]:11434 这种带方括号的 IPv6
    if hp.starts_with('[') {
        if let Some(end) = hp.find(']') {
            return hp[1..end].to_string();
        }
    }
    // 未加方括号的 IPv6（::1）无法靠冒号切分端口，整串当 host
    if hp.matches(':').count() > 1 {
        return hp.to_string();
    }
    match hp.rsplit_once(':') {
        Some((h, port)) if !port.is_empty() && port.chars().all(|c| c.is_ascii_digit()) => {
            h.to_string()
        }
        _ => hp.to_string(),
    }
}

/// 判断一个 Base URL 是否指向「本机或局域网」（本地模型通道）。
///
/// 局域网地址必须算本地：NAS、第二台机器跑 Ollama / LM Studio / vLLM 是常见部署形态，
/// 这类地址同样要走 `.no_proxy()`——否则请求会被系统代理劫持，表现成"本地模型连不上"。
/// 判定按 host 精确比对，不做子串包含，避免 `localhost.evil.com` 这类地址被误判为本地。
fn is_local(base: &str) -> bool {
    let h = host_of(base).trim().to_ascii_lowercase();
    if h.is_empty() {
        return false;
    }
    if h == "localhost" || h.ends_with(".localhost") || h.ends_with(".local") {
        return true;
    }
    if h == "0.0.0.0" {
        return true;
    }
    if let Ok(ip) = h.parse::<std::net::IpAddr>() {
        return match ip {
            std::net::IpAddr::V4(v4) => {
                v4.is_loopback() || v4.is_private() || v4.is_link_local() || v4.is_unspecified()
            }
            std::net::IpAddr::V6(v6) => v6.is_loopback() || v6.is_unspecified(),
        };
    }
    false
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

fn build_client(timeout: Duration, _local: bool) -> Result<crate::smart_proxy::SmartClient, String> {
    crate::smart_proxy::SmartClient::build(timeout)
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
    let mut seen: HashSet<String> = HashSet::new();
    for m in arr.into_iter().take(300) {
        let id = m
            .get("id")
            .or_else(|| m.get("model"))
            .or_else(|| m.get("name"))
            .and_then(|x| x.as_str())
            .map(|s| s.to_string())
            .or_else(|| m.as_str().map(|s| s.to_string()));
        let Some(id) = id else { continue };
        let id = id.trim();
        if id.is_empty() {
            continue;
        }
        if !seen.insert(id.to_lowercase()) {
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
        match client.send(req).await {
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

/// 拼 chat 接口地址（口径同 llm.rs 的 chat_url；那边是私有函数，探测侧自带一份）。
fn chat_probe_url(base: &str) -> String {
    let b = base.trim().trim_end_matches('/');
    if b.ends_with("/chat/completions") {
        b.to_string()
    } else if b.ends_with("/v1") {
        format!("{b}/chat/completions")
    } else {
        format!("{b}/v1/chat/completions")
    }
}

/** 最小生成探针：拿不到 /models 时，实际发一次 1 token 的 chat 请求。
 *
 * 为什么需要它——端口通 ≠ 模型可用。llama.cpp 只挂 `/v1/chat/completions`、
 * 部分 Ollama 部署裁掉了 `/v1/models`，此时「TCP 端口能连上就判就绪」会把通道
 * 标成可用，用户一直走到生成才失败。探针失败即判通道未就绪，并如实带出原因。
 * 模型名为空时不发请求：没有模型名无从验证，交由调用方按「服务可达但未验证」处理。
 */
async fn chat_probe(
    base: &str,
    api_key: &str,
    model: &str,
    timeout: Duration,
) -> Result<u128, String> {
    let model = model.trim();
    if model.is_empty() {
        return Err("未填模型名，无法验证生成能力".to_string());
    }
    let client = build_client(timeout, is_local(base))?;
    let url = chat_probe_url(base);
    let mut req = client
        .post(&url)
        .header("Accept", "application/json")
        .json(&json!({
            "model": model,
            "messages": [{ "role": "user", "content": "ping" }],
            "max_tokens": 1,
            "stream": false
        }));
    if !api_key.trim().is_empty() {
        req = req.header("Authorization", format!("Bearer {}", api_key.trim()));
    }
    let started = Instant::now();
    match client.send(req).await {
        Ok(resp) => {
            let code = resp.status().as_u16();
            if resp.status().is_success() {
                Ok(started.elapsed().as_millis())
            } else if code == 401 || code == 403 {
                Err(format!("API Key 无效或无该模型权限（HTTP {code}）"))
            } else if code == 404 {
                Err(format!("chat 地址不存在（HTTP 404）：检查 Base URL 是否少写 /v1"))
            } else {
                Err(format!("chat 请求返回 HTTP {code}"))
            }
        }
        Err(e) => Err(format!(
            "chat 请求失败：{}",
            crate::redact::redact(&e.to_string())
        )),
    }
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
/// `model` 用于 /models 缺失时跑最小生成探针；空串表示没配模型名，只验服务可达。
async fn do_probe(
    base: &str,
    api_key: &str,
    model: &str,
    timeout_sec: u64,
    local_tcp_fallback: bool,
) -> Value {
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
                // HTTP 服务应答了 404/405 只说明"服务活着"，不等于模型可用：
                // 有模型名就再发一次最小生成探针，把「可达」升级成「可生成」。
                if model.trim().is_empty() {
                    return json!({
                        "ok": true,
                        "message": format!("服务可达，但该地址未提供 /models 接口（{e}）· 未填模型名，生成能力未验证"),
                        "latency_ms": started.elapsed().as_millis() as u64,
                        "models": []
                    });
                }
                return match chat_probe(&base, api_key, model, timeout).await {
                    Ok(ms) => json!({
                        "ok": true,
                        "message": format!(
                            "服务可达 · 未提供 /models，chat 探针 {ms} ms 通过 · 模型 {} 可生成",
                            model.trim()
                        ),
                        "latency_ms": started.elapsed().as_millis() as u64,
                        "models": []
                    }),
                    Err(pe) => json!({
                        "ok": false,
                        "message": format!("服务可达但生成不可用：{pe}（/models：{e}）"),
                        "latency_ms": started.elapsed().as_millis() as u64,
                        "models": []
                    }),
                };
            }
            if local_tcp_fallback && is_local(&base) {
                if let Some((host, port)) = parse_host_port(&base) {
                    return match tcp_probe(&host, port, timeout) {
                        Ok(_) => {
                            // 端口通只是必要条件。本地/局域网模型服务常常没有 /models，
                            // 只靠端口会把"端口开着但模型没加载"判成就绪，必须验一次生成。
                            let probe = chat_probe(&base, api_key, model, timeout).await;
                            match probe {
                                Ok(ms) => json!({
                                    "ok": true,
                                    "message": format!(
                                        "本地服务 {host}:{port} 可达，chat 探针 {ms} ms 通过 · 模型 {} 可生成",
                                        model.trim()
                                    ),
                                    "latency_ms": started.elapsed().as_millis() as u64,
                                    "models": []
                                }),
                                Err(_) if model.trim().is_empty() => json!({
                                    "ok": false,
                                    "message": format!("本地端口 {host}:{port} 可达，但未填模型名，无法确认可生成（{e}）"),
                                    "latency_ms": started.elapsed().as_millis() as u64,
                                    "models": []
                                }),
                                Err(pe) => json!({
                                    "ok": false,
                                    "message": format!("本地端口 {host}:{port} 可达，但生成不可用：{pe}"),
                                    "latency_ms": started.elapsed().as_millis() as u64,
                                    "models": []
                                }),
                            }
                        }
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
    model: Option<String>,
) -> Result<(String, String, u64, String), String> {
    let mut base = base_url.unwrap_or_default().trim().to_string();
    let mut key = api_key.unwrap_or_default().trim().to_string();
    let mut model = model.unwrap_or_default().trim().to_string();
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
            if model.is_empty() {
                model = row["model"].as_str().unwrap_or("").trim().to_string();
            }
        }
    }
    Ok((base, key, tmo, model))
}

/// 把一次探活结果写进 provider_config 行（T5-4）。
///
/// 走 `db::upsert` 而不是手写 UPDATE：provider_config 的列白名单、`updated_at` 维护、
/// 派生指纹刷新都在 db.rs 里，绕过白名单的裸 SQL 会被 db.rs 的结构校验和单测抓出来。
/// 行可能在这期间被删掉——那就返回 Ok(false) 让调用方记日志，绝不 INSERT 一条缺
/// kind/name 的残行。
fn record_test_result(
    conn: &rusqlite::Connection,
    id: &str,
    at: &str,
    ok: bool,
    msg: &str,
) -> Result<bool, String> {
    if db::prepare_provider_row(conn, id)?.is_none() {
        return Ok(false);
    }
    db::upsert(
        conn,
        "provider_config",
        &json!({
            "id": id,
            "last_test_at": at,
            // 0/1 而不是 true/false：列建的是 INTEGER，前端按 `last_test_ok === 1` 判断
            "last_test_ok": i64::from(ok),
            "last_test_msg": msg,
        }),
    )?;
    Ok(true)
}

/// 探活一次，并把结果写回该通道（只在有已保存 id 时写）。
///
/// 返回值在原有 `ok` / `message` / `latency_ms` / `models`（成功时还有 `url`）之外，
/// 追加 `last_test_at` / `last_test_ok` / `last_test_msg` 三个字段：前端拿到即可更新徽章，
/// 不必再发一次 list 请求。id 为空（未保存的通道）时这三个字段只描述本次探测，没有落库。
async fn probe_and_record(
    state: &State<'_, Db>,
    id: Option<&str>,
    base: &str,
    key: &str,
    model: &str,
    tmo: u64,
) -> Value {
    let result = do_probe(base, key, model, tmo, true).await;
    let at = db::now_iso();
    let ok = result["ok"].as_bool().unwrap_or(false);
    // 脱敏后再落库与回显：第三方返回里可能带完整 URL 与 Key
    let msg = crate::redact::redact(result["message"].as_str().unwrap_or(""));

    if let Some(id) = id.map(str::trim).filter(|s| !s.is_empty()) {
        let write = || -> Result<bool, String> {
            let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
            record_test_result(&conn, id, &at, ok, &msg)
        };
        match write() {
            Ok(true) => {}
            Ok(false) => {
                crate::storage::log_line(&format!("通道测试结果未写回（{id}）：该通道记录已不存在"))
            }
            // 写回失败不能把本次探测结果吞掉：测试本身有结果，用户至少还能看到它
            Err(e) => crate::storage::log_line(&format!("通道测试结果写回失败（{id}）：{e}")),
        }
    }

    let mut out = result;
    if let Some(obj) = out.as_object_mut() {
        obj.insert("last_test_at".to_string(), Value::String(at));
        obj.insert("last_test_ok".to_string(), json!(i64::from(ok)));
        obj.insert("last_test_msg".to_string(), Value::String(msg));
    }
    out
}

#[tauri::command(rename_all = "snake_case")]
pub async fn provider_test(state: State<'_, Db>, id: String) -> Result<Value, String> {
    let (base, key, tmo, model) = resolve_entry(&state, Some(id.clone()), None, None, None, None)?;
    Ok(probe_and_record(&state, Some(&id), &base, &key, &model, tmo).await)
}

/// 未保存的通道也能测：优先用传入的 base_url / api_key，缺项回落到库里的记录。
/// 带 id 时探活结果会写回该行；不带 id（弹窗里还没保存的新通道）就只返回结果、不落库。
#[tauri::command(rename_all = "snake_case")]
pub async fn provider_probe(
    state: State<'_, Db>,
    id: Option<String>,
    base_url: Option<String>,
    api_key: Option<String>,
    timeout_sec: Option<u64>,
    model: Option<String>,
) -> Result<Value, String> {
    let (base, key, tmo, model) =
        resolve_entry(&state, id.clone(), base_url, api_key, timeout_sec, model)?;
    Ok(probe_and_record(&state, id.as_deref(), &base, &key, &model, tmo).await)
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
    let id = id.filter(|s| !s.trim().is_empty());
    let (base, key, tmo, _model) =
        resolve_entry(&state, id.clone(), base_url, api_key, timeout_sec, None)?;
    let started = Instant::now();
    let base = norm_base(&base);
    if base.is_empty() {
        return Ok(json!({ "ok": false, "message": "先填 Base URL", "models": [], "latency_ms": 0 }));
    }
    if base.starts_with("local://") {
        return Ok(json!({ "ok": false, "message": "本地服务没有模型列表接口", "models": [], "latency_ms": 0 }));
    }
    let timeout = Duration::from_secs(tmo.clamp(5, 120).min(25));
    match fetch_models(&base, &key, timeout).await {
        Ok((url, models)) => {
            let n = models.len();
            let at = db::now_iso();
            // 带时间戳缓存：界面可显示「上次获取 x 天前」，勾选 spared 后无需反复拉全表
            if let Some(rid) = id.as_deref() {
                let write = || -> Result<(), String> {
                    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
                    if db::prepare_provider_row(&conn, rid)?.is_none() {
                        return Ok(());
                    }
                    db::upsert(
                        &conn,
                        "provider_config",
                        &json!({
                            "id": rid,
                            "models_cache_json": serde_json::to_string(&models).unwrap_or_default(),
                            "models_fetched_at": at,
                        }),
                    )?;
                    Ok(())
                };
                if let Err(e) = write() {
                    crate::storage::log_line(&format!("模型列表缓存写回失败（{rid}）：{e}"));
                }
            }
            Ok(json!({
                "ok": true,
                "message": format!("从 {} 取到 {n} 个模型", crate::redact::redact(&url)),
                "url": url,
                "models": models,
                "fetched_at": at,
                "latency_ms": started.elapsed().as_millis() as u64
            }))
        }
        Err(e) => Ok(json!({
            "ok": false,
            "message": crate::redact::redact(&e),
            "models": [],
            "latency_ms": started.elapsed().as_millis() as u64
        })),
    }
}

/// 厂商 logo 文件目录：<数据根目录>/assets/provider_logos/<key>.<ext>
fn logo_dir() -> PathBuf {
    crate::storage::current_root()
        .join("assets")
        .join("provider_logos")
}

fn logo_key(key: &str) -> String {
    let s: String = key
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .take(48)
        .collect();
    if s.is_empty() { "custom".into() } else { s }
}

fn origin_of_base(base: &str) -> String {
    let s = base.trim();
    let Some(rest) = s.strip_prefix("https://").or_else(|| s.strip_prefix("http://")) else {
        return String::new();
    };
    let host = rest.split('/').next().unwrap_or("");
    if host.is_empty() { String::new() } else { format!("https://{host}") }
}

/// 本地回环/通配地址：这类 host 不可能有公开 logo，直接跳过、不构造 https（也不写失败日志）。
/// 2026-12-30：修掉 origin_of_base 对本地 http 端口强拼 https 造成的 TLS 失败噪声。
fn is_loopback_host(host: &str) -> bool {
    matches!(
        host.trim().to_ascii_lowercase().as_str(),
        "127.0.0.1" | "localhost" | "0.0.0.0"
    )
}

/// 去掉接口子域前缀（api. / apihub. / www.）得到裸品牌域名；识别不到前缀时原样返回。
fn bare_host(host: &str) -> String {
    let h = host.trim().trim_end_matches('.').to_ascii_lowercase();
    for p in ["api.", "apihub.", "www."] {
        if let Some(rest) = h.strip_prefix(p) {
            if !rest.is_empty() && rest.contains('.') {
                return rest.to_string();
            }
        }
    }
    h
}

/// logo 候选 origin 序列（去重保序）：预设 logo_host（前端已知厂商）→ Base URL origin → https://裸域 → https://www.裸域。
/// 每个候选仍按 /favicon.ico → /logo.svg → /logo.png 依次试，命中即停。
fn logo_origins(base_url: &str, logo_host: Option<&str>) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut push = |o: String| {
        if !o.is_empty() && !out.iter().any(|x| x.eq_ignore_ascii_case(&o)) {
            out.push(o);
        }
    };
    if let Some(h) = logo_host {
        let h = h.trim().trim_end_matches('/').to_ascii_lowercase();
        if !h.is_empty() && !is_loopback_host(&h) {
            if h.starts_with("http://") || h.starts_with("https://") {
                push(h);
            } else {
                push(format!("https://{h}"));
            }
        }
    }
    let base_origin = origin_of_base(base_url);
    if !base_origin.is_empty() && !is_loopback_host(&host_of(&base_origin)) {
        push(base_origin);
    }
    let host = host_of(base_url).to_ascii_lowercase();
    if !host.is_empty() && !is_loopback_host(&host) {
        let bare = bare_host(&host);
        push(format!("https://{bare}"));
        push(format!("https://www.{bare}"));
    }
    out
}

/// 首页 HTML 只读前 16KB：够覆盖 <head> 里的 <link rel="icon"> 声明，又不至于下整页。
const ICON_HTML_LIMIT: usize = 16 * 1024;

/// 流式读响应体，读够 limit 字节立即停止（丢弃剩余连接），不下载整页。
async fn read_head_bytes(resp: reqwest::Response, limit: usize) -> Vec<u8> {
    use futures_util::StreamExt;
    let mut buf: Vec<u8> = Vec::new();
    let mut stream = resp.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let Ok(chunk) = chunk else { break };
        let need = limit.saturating_sub(buf.len());
        if need == 0 {
            break;
        }
        let take = need.min(chunk.len());
        buf.extend_from_slice(&chunk[..take]);
        if buf.len() >= limit {
            break;
        }
    }
    buf
}

/// 解析单个 HTML 标签的属性键值（小写键名），支持单/双引号与无引号值。
fn tag_attrs(tag: &str) -> Vec<(String, String)> {
    let b = tag.as_bytes();
    let mut i = 0usize;
    let mut out: Vec<(String, String)> = Vec::new();
    while i < b.len() {
        while i < b.len() && (b[i] as char).is_ascii_whitespace() {
            i += 1;
        }
        if i >= b.len() || b[i] == b'/' || b[i] == b'>' {
            break;
        }
        let ks = i;
        while i < b.len()
            && !(b[i] as char).is_ascii_whitespace()
            && b[i] != b'='
            && b[i] != b'>'
            && b[i] != b'/'
        {
            i += 1;
        }
        let key = tag[ks..i].to_ascii_lowercase();
        while i < b.len() && (b[i] as char).is_ascii_whitespace() {
            i += 1;
        }
        let mut val = String::new();
        if i < b.len() && b[i] == b'=' {
            i += 1;
            while i < b.len() && (b[i] as char).is_ascii_whitespace() {
                i += 1;
            }
            if i < b.len() && (b[i] == b'"' || b[i] == b'\'') {
                let q = b[i];
                i += 1;
                let vs = i;
                while i < b.len() && b[i] != q {
                    i += 1;
                }
                val = tag[vs..i].to_string();
                if i < b.len() {
                    i += 1;
                }
            } else {
                let vs = i;
                while i < b.len() && !(b[i] as char).is_ascii_whitespace() && b[i] != b'>' {
                    i += 1;
                }
                val = tag[vs..i].to_string();
            }
        }
        if !key.is_empty() {
            out.push((key, val));
        }
    }
    out
}

/// 从 HTML 头部提取 <link rel="icon|shortcut icon|apple-touch-icon" href="..."> 的 href（按出现顺序去重）。
fn icon_links_from_html(html: &str) -> Vec<String> {
    let lower = html.to_ascii_lowercase();
    let b = lower.as_bytes();
    let mut out: Vec<String> = Vec::new();
    let mut pos = 0usize;
    while let Some(rel) = lower[pos..].find("<link") {
        let start = pos + rel;
        let after = start + 5;
        let next_ok = b
            .get(after)
            .map(|c| c.is_ascii_whitespace() || *c == b'>' || *c == b'/')
            .unwrap_or(false);
        if !next_ok {
            pos = after;
            continue;
        }
        let Some(gt) = lower[after..].find('>') else { break };
        let end = after + gt;
        let attrs = tag_attrs(&html[start..=end]);
        let relv = attrs
            .iter()
            .find(|(k, _)| k == "rel")
            .map(|(_, v)| v.to_ascii_lowercase())
            .unwrap_or_default();
        let is_icon = relv.split_whitespace().any(|t| {
            t == "icon" || t == "apple-touch-icon" || t.starts_with("apple-touch-icon-")
        });
        if is_icon {
            if let Some((_, href)) = attrs.iter().find(|(k, _)| k == "href") {
                let h = href.trim();
                if !h.is_empty() && !out.iter().any(|x| x.eq_ignore_ascii_case(h)) {
                    out.push(h.to_string());
                }
            }
        }
        pos = end + 1;
    }
    out
}

/// 把 icon 声明里的 href 补全成绝对 URL（协议相对 / 根路径 / 相对路径）；data: 等不可抓地址返回空串。
fn resolve_icon_url(origin: &str, href: &str) -> String {
    let h = href.trim();
    if h.is_empty() || h.to_ascii_lowercase().starts_with("data:") {
        return String::new();
    }
    if h.starts_with("http://") || h.starts_with("https://") {
        return h.to_string();
    }
    if let Some(rest) = h.strip_prefix("//") {
        return format!("https://{rest}");
    }
    if h.starts_with('/') {
        return format!("{origin}{h}");
    }
    format!("{origin}/{h}")
}

/// 校验并保存 logo 文件；成功返回 {ok,path,kind}，格式不符返回 None（由调用方记原因）。
fn save_logo(dir: &Path, safe: &str, bytes: &[u8], via: &str) -> Option<Value> {
    let (ext, kind) = sniff_logo(bytes)?;
    std::fs::create_dir_all(dir).ok()?;
    let dest = dir.join(format!("{safe}{ext}"));
    std::fs::write(&dest, bytes).ok()?;
    crate::storage::log_line(&format!("厂商 logo 已保存：{safe}.{kind}（{via}）"));
    Some(json!({ "ok": true, "path": dest.to_string_lossy(), "kind": kind }))
}

/// 已知占位图标内容指纹（字节数, FNV-1a 64）：阿里通用占位图（橙色底+白色符号，32x32 ICO，4286 B），
/// 与 dashscope 卡片橙色首字块几乎同色，视为「没抓到」继续试下一候选。用精确指纹而非像素解码，零新依赖。
const PLACEHOLDER_LOGO_FP: &[(usize, u64)] = &[(4286, 0xbb79_dcdc_82d7_4913)];

fn fnv1a64(bytes: &[u8]) -> u64 {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for &b in bytes {
        h ^= b as u64;
        h = h.wrapping_mul(0x0000_0100_0000_01b3);
    }
    h
}

fn is_placeholder_logo(bytes: &[u8]) -> bool {
    PLACEHOLDER_LOGO_FP
        .iter()
        .any(|(len, fp)| bytes.len() == *len && fnv1a64(bytes) == *fp)
}

fn sniff_logo(bytes: &[u8]) -> Option<(&'static str, String)> {
    if bytes.len() < 16 {
        return None;
    }
    if is_placeholder_logo(bytes) {
        return None;
    }
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        return Some((".png", "png".into()));
    }
    if bytes.starts_with(b"\x00\x00\x01\x00") {
        return Some((".ico", "ico".into()));
    }
    let head = String::from_utf8_lossy(&bytes[..bytes.len().min(256)]).to_ascii_lowercase();
    if head.contains("<svg") || head.contains("image/svg+xml") {
        return Some((".svg", "svg".into()));
    }
    if bytes.starts_with(b"\xff\xd8\xff") {
        return Some((".jpg", "jpg".into()));
    }
    None
}

/// 该 key 是否已有抓好的 logo 文件（4 种后缀任一，要求非空）。
/// 2026-12-30 补抓机制：老配置打开设置页会重入 `provider_logo_fetch`，命中这里直接秒回，不联网。
fn existing_logo(dir: &Path, safe: &str) -> Option<(PathBuf, &'static str)> {
    for (ext, kind) in [
        (".png", "png"),
        (".ico", "ico"),
        (".svg", "svg"),
        (".jpg", "jpg"),
    ] {
        let p = dir.join(format!("{safe}{ext}"));
        if let Ok(md) = std::fs::metadata(&p) {
            if md.is_file() && md.len() > 0 {
                return Some((p, kind));
            }
        }
    }
    None
}

/// Base URL 配通后静默抓官方 logo。
/// 候选顺序（去重保序）：前端预设 logo_host → Base URL origin → 裸品牌域 → www.裸品牌域；
/// 每个候选依次试 /favicon.ico → /logo.svg → /logo.png，命中即停。
/// 本地地址（127.0.0.1 / localhost / 0.0.0.0）直接返回 ok:false，不构造 https 也不记失败日志。
/// 成功存 assets/provider_logos/<key>.<ext> 并返回文件路径；失败静默回落首字块，不弹错不阻塞。
/// 已存在本地文件则直接返回（不联网，秒回），保证设置页每次打开补抓老配置时零网络开销。
#[tauri::command(rename_all = "snake_case")]
pub async fn provider_logo_fetch(
    key: String,
    base_url: String,
    logo_host: Option<String>,
) -> Result<Value, String> {
    let dir = logo_dir();
    let safe = logo_key(&key);
    if let Some((path, kind)) = existing_logo(&dir, &safe) {
        return Ok(json!({ "ok": true, "path": path.to_string_lossy(), "kind": kind, "cached": true }));
    }
    // 本地/通配地址：没有公开 logo，直接跳过（不联网、不记日志）；但预设显式给了非本地 logo_host 时仍可抓（如 Ollama 本地通道 → ollama.com）
    let host_usable = logo_host
        .as_deref()
        .map(|h| {
            let t = h.trim().trim_end_matches('/').to_ascii_lowercase();
            !t.is_empty() && !is_loopback_host(&host_of(&t))
        })
        .unwrap_or(false);
    if is_loopback_host(&host_of(&base_url)) && !host_usable {
        return Ok(json!({ "ok": false, "path": "" }));
    }
    let candidates = logo_origins(&base_url, logo_host.as_deref());
    if candidates.is_empty() {
        return Ok(json!({ "ok": false, "path": "" }));
    }
    // 走到这里说明没有可用旧图；清掉空文件/残片，避免换地址后残留
    for ext in [".png", ".ico", ".svg", ".jpg"] {
        let old = dir.join(format!("{safe}{ext}"));
        if old.exists() {
            let _ = std::fs::remove_file(old);
        }
    }
    let client = build_client(Duration::from_secs(8), false)?;
    let mut fails: Vec<String> = Vec::new();
    for (ci, origin) in candidates.iter().enumerate() {
        let tag = format!("候选{}", ci + 1);
        for path in ["/favicon.ico", "/logo.svg", "/logo.png"] {
            let url = format!("{origin}{path}");
            let resp = match client.send(client.get(&url)).await {
                Ok(r) => r,
                Err(_) => {
                    fails.push(format!("{tag} {path} 请求失败"));
                    continue;
                }
            };
            if !resp.status().is_success() {
                fails.push(format!("{tag} {path} HTTP {}", resp.status().as_u16()));
                continue;
            }
            let Ok(bytes) = resp.bytes().await else {
                fails.push(format!("{tag} {path} 读取响应失败"));
                continue;
            };
            if is_placeholder_logo(&bytes) {
                fails.push(format!("{tag} {path} 占位图已跳过"));
                continue;
            }
            if sniff_logo(&bytes).is_some() {
                if let Some(v) = save_logo(&dir, &safe, &bytes, "地址已脱敏") {
                    return Ok(v);
                }
            } else {
                fails.push(format!("{tag} {path} 不是图片"));
            }
        }
        // 固定路径全失败 → GET 该 origin 首页（只读前 16KB），解析 HTML 头部声明的 icon 逐个试
        let home = format!("{origin}/");
        let resp = match client.send(client.get(&home)).await {
            Ok(r) => r,
            Err(_) => {
                fails.push(format!("{tag} / 请求失败"));
                continue;
            }
        };
        if !resp.status().is_success() {
            fails.push(format!("{tag} / HTTP {}", resp.status().as_u16()));
            continue;
        }
        let head = read_head_bytes(resp, ICON_HTML_LIMIT).await;
        let html = String::from_utf8_lossy(&head);
        let links = icon_links_from_html(&html);
        if links.is_empty() {
            fails.push(format!("{tag} / 未声明 icon"));
            continue;
        }
        for (li, href) in links.iter().enumerate() {
            let url = resolve_icon_url(origin, href);
            if url.is_empty() {
                continue;
            }
            let resp = match client.send(client.get(&url)).await {
                Ok(r) => r,
                Err(_) => {
                    fails.push(format!("{tag} icon{} 请求失败", li + 1));
                    continue;
                }
            };
            if !resp.status().is_success() {
                fails.push(format!("{tag} icon{} HTTP {}", li + 1, resp.status().as_u16()));
                continue;
            }
            let Ok(bytes) = resp.bytes().await else {
                fails.push(format!("{tag} icon{} 读取响应失败", li + 1));
                continue;
            };
            if is_placeholder_logo(&bytes) {
                fails.push(format!("{tag} icon{} 占位图已跳过", li + 1));
                continue;
            }
            if let Some(v) = save_logo(&dir, &safe, &bytes, "首页 icon 声明，地址已脱敏") {
                return Ok(v);
            }
            fails.push(format!("{tag} icon{} 不是图片", li + 1));
        }
    }
    // 失败原因落日志（只记候选序号、固定路径与状态码，不记域名/完整地址）
    crate::storage::log_line(&format!(
        "厂商 logo 未抓到：{safe}（{}）",
        fails.join("；")
    ));
    Ok(json!({ "ok": false, "path": "" }))
}

/// 只读查询本地已缓存的厂商 logo（不联网）：模型选择器等只显示已抓到的图标，不触发补抓。
#[tauri::command(rename_all = "snake_case")]
pub fn provider_logo_get(key: String) -> Result<Value, String> {
    let dir = logo_dir();
    let safe = logo_key(&key);
    if let Some((path, kind)) = existing_logo(&dir, &safe) {
        return Ok(json!({ "ok": true, "path": path.to_string_lossy(), "kind": kind }));
    }
    Ok(json!({ "ok": false, "path": "" }))
}

/// 「重置为首字块」：删掉该厂商已抓取的 logo 文件
#[tauri::command(rename_all = "snake_case")]
pub fn provider_logo_reset(key: String) -> Result<bool, String> {
    let dir = logo_dir();
    let safe = logo_key(&key);
    let mut removed = false;
    for ext in [".png", ".ico", ".svg", ".jpg"] {
        let p = dir.join(format!("{safe}{ext}"));
        if p.exists() && std::fs::remove_file(&p).is_ok() {
            removed = true;
        }
    }
    Ok(removed)
}

/// 预留：按优先级取启用通道（当前前端自带通道选择逻辑，此函数暂未接线，先保留能力）。
#[allow(dead_code)]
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

    /// T5-4：探活结果要落库，徽章才能在重启后仍然可信。
    /// 这里只测写回这一层（探活本身要网络，不能进单测）：三列必须按类型读回，
    /// 且写回不能碰掉通道自己的 kind / base_url / model。
    #[test]
    fn test_result_is_persisted_on_provider_row() {
        let conn = mem();
        let saved = save(
            &conn,
            frontend_payload("image", "Agnes 出图", "https://api.agnes.example.com", "agnes-2.5", 5),
        )
        .unwrap();
        let id = saved["id"].as_str().unwrap().to_string();
        // 未测过的通道：三列为 NULL，前端据此显示「未测」
        assert!(saved["last_test_ok"].is_null());
        assert!(saved["last_test_at"].is_null());

        // 成功写回：ok 必须是数字 1，at/msg 是文本
        let wrote = record_test_result(&conn, &id, "2026-12-11T12:30:00.000", true, "连通成功 · 可用模型 2 个")
            .unwrap();
        assert!(wrote, "已存在的通道必须写回成功");
        let row = db::get_by_id(&conn, "provider_config", &id).unwrap();
        assert_eq!(row["last_test_ok"].as_i64().unwrap(), 1, "last_test_ok 读回必须是数字 1");
        assert_eq!(row["last_test_at"], "2026-12-11T12:30:00.000");
        assert_eq!(row["last_test_msg"], "连通成功 · 可用模型 2 个");
        assert_eq!(row["kind"], "image", "写回测试结果不能改通道类型");
        assert_eq!(row["base_url"], "https://api.agnes.example.com");
        assert_eq!(row["model"], "agnes-2.5");
        assert_eq!(tab(&conn, "image").len(), 1, "写回不应产生新行");

        // 失败写回覆盖为数字 0（同一行，不新增）
        record_test_result(&conn, &id, "2026-12-11T12:31:00.000", false, "连接 api.x:443 失败：拒绝连接")
            .unwrap();
        let row = db::get_by_id(&conn, "provider_config", &id).unwrap();
        assert_eq!(row["last_test_ok"].as_i64().unwrap(), 0, "失败结果必须按数字 0 读回");
        assert_eq!(row["last_test_msg"], "连接 api.x:443 失败：拒绝连接");
        assert_eq!(db::list(&conn, "provider_config", None, None).unwrap().len(), 1);

        // 通道已被删：只返回 false，不许 INSERT 一条缺 kind/name 的残行
        let ghost = record_test_result(&conn, "provider_config_不存在", "2026-12-11T12:32:00.000", true, "ok")
            .unwrap();
        assert!(!ghost, "记录不存在时应返回 false");
        assert_eq!(db::list(&conn, "provider_config", None, None).unwrap().len(), 1);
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

    /// B2-01(a)：本地模型通道必须认局域网地址。
    ///
    /// NAS、第二台机器跑 Ollama / LM Studio 是本地模型的常见部署形态；只认 127.0.0.1 会导致
    /// 这些地址走系统代理，表现成"本地模型连不上"。反向用例同时守住不误判公网地址。
    #[test]
    fn is_local_covers_lan_and_loopback() {
        for u in [
            "http://127.0.0.1:11434/v1",
            "http://localhost:1234/v1",
            "http://[::1]:8080/v1",
            "http://0.0.0.0:8000",
            "http://169.254.10.2:11434",
            "http://192.168.1.50:11434/v1",
            "http://10.0.0.7:8000/v1",
            "http://172.16.5.9:1234",
            "http://172.31.255.1:1234",
            "http://nas.local:11434",
        ] {
            assert!(is_local(u), "{u} 应判为本地/局域网通道");
        }
        for u in [
            "https://api.openai.com/v1",
            "https://api.deepseek.com/v1",
            "http://172.32.0.1:1234/v1",
            "http://8.8.8.8:80",
            "https://localhost.evil.com/v1",
        ] {
            assert!(!is_local(u), "{u} 不应判为本地通道");
        }
    }

    #[test]
    fn host_of_handles_ports_and_ipv6() {
        assert_eq!(host_of("http://192.168.1.5:11434/v1"), "192.168.1.5");
        assert_eq!(host_of("https://api.example.com/v1"), "api.example.com");
        assert_eq!(host_of("http://[::1]:8080/v1"), "::1");
        assert_eq!(host_of("http://nas.local:11434"), "nas.local");
        assert_eq!(host_of("192.168.1.5"), "192.168.1.5");
    }

    /// B2-01(b) 的地址口径：探针必须打真正的生成接口，不能重复拼路径。
    #[test]
    fn chat_probe_url_matches_generation_path() {
        assert_eq!(
            chat_probe_url("http://127.0.0.1:11434"),
            "http://127.0.0.1:11434/v1/chat/completions"
        );
        assert_eq!(
            chat_probe_url("http://127.0.0.1:11434/v1/"),
            "http://127.0.0.1:11434/v1/chat/completions"
        );
        assert_eq!(
            chat_probe_url("http://127.0.0.1:8080/v1/chat/completions"),
            "http://127.0.0.1:8080/v1/chat/completions"
        );
    }

    /// 没有模型名时不发探针：空模型名无从验证，调用方按"可达但未验证"处理。
    #[tokio::test]
    async fn chat_probe_without_model_is_rejected_early() {
        let e = chat_probe("http://127.0.0.1:11434/v1", "", "  ", Duration::from_secs(1))
            .await
            .unwrap_err();
        assert!(e.contains("未填模型名"), "实际: {e}");
    }

    /// 2026-12-30 补抓机制：已存 logo 文件必须命中本地缓存（provider_logo_fetch 开头直接返回，不联网）；
    /// 空文件/残片不算命中，仍走抓取。
    #[test]
    fn existing_logo_hits_local_file_and_skips_empty() {
        let dir = std::env::temp_dir().join(format!("f2_logo_cache_test_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        assert!(existing_logo(&dir, "deepseek").is_none());
        std::fs::write(dir.join("deepseek.ico"), b"\x00\x00\x01\x00fakeico").unwrap();
        let (p, kind) = existing_logo(&dir, "deepseek").unwrap();
        assert_eq!(kind, "ico");
        assert!(p.ends_with("deepseek.ico"));
        std::fs::write(dir.join("empty.png"), b"").unwrap();
        assert!(existing_logo(&dir, "empty").is_none());
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// 2026-12-30：logo 候选序列——预设 logo_host 优先，其次 Base origin，再裸域 / www 裸域，去重保序。
    #[test]
    fn logo_origins_prefers_logo_host_then_brand_fallback() {
        let got = logo_origins("https://api.deepseek.com/v1", Some("www.deepseek.com"));
        assert_eq!(
            got,
            vec![
                "https://www.deepseek.com".to_string(),
                "https://api.deepseek.com".to_string(),
                "https://deepseek.com".to_string(),
            ]
        );
        // 无预设时：apihub 前缀同样能剥出裸域
        let got = logo_origins("https://apihub.agnes-ai.com/v1", None);
        assert_eq!(
            got,
            vec![
                "https://apihub.agnes-ai.com".to_string(),
                "https://agnes-ai.com".to_string(),
                "https://www.agnes-ai.com".to_string(),
            ]
        );
        // 无法识别的前缀保持原域，www. 变体仍补上
        let got = logo_origins("https://api-maas.teleai.com.cn/v1", None);
        assert_eq!(
            got,
            vec![
                "https://api-maas.teleai.com.cn".to_string(),
                "https://www.api-maas.teleai.com.cn".to_string(),
            ]
        );
        assert!(logo_origins("", None).is_empty());
    }

    /// 本地/通配地址不参与抓取：直接跳过，避免对 http 本地端口强拼 https 造成 TLS 失败噪声。
    #[test]
    fn loopback_hosts_are_skipped() {
        for b in [
            "http://127.0.0.1:11434/v1",
            "http://localhost:8000/v1",
            "http://0.0.0.0:3000/v1",
            "http://LOCALHOST/v1",
        ] {
            assert!(is_loopback_host(&host_of(b)), "应判定为本地: {b}");
        }
        for b in ["https://api.deepseek.com/v1", "https://example.com"] {
            assert!(!is_loopback_host(&host_of(b)), "不应判定为本地: {b}");
        }
        // 本地 base 即使带 logo_host 也不生成任何候选
        assert!(logo_origins("http://127.0.0.1:8080/v1", None).iter().all(|o| !o.contains("127.0.0.1")));
        // 但显式预设的非本地 logo_host 仍保留（如 Ollama 本地通道 → ollama.com）
        assert_eq!(
            logo_origins("http://127.0.0.1:11434/v1", Some("ollama.com")),
            vec!["https://ollama.com".to_string()]
        );
    }

    /// 2026-12-30：解析首页 HTML 头部声明的 icon（rel 属性顺序/引号/相对路径都要兼容）。
    #[test]
    fn icon_links_from_html_extracts_icons_in_order() {
        let html = r#"<!DOCTYPE html><html><head>
            <meta charset="utf-8">
            <link rel="icon" type="image/x-icon" href="https://cdn.example.com/a.ico">
            <link href="/static/b.png" rel="shortcut icon">
            <link rel="apple-touch-icon" sizes="180x180" href="//img.example.com/c.png">
            <link rel="mask-icon" href="/mask.svg">
            <link rel="stylesheet" href="/app.css">
            <link rel='icon' href='icons/d.ico'>
            <link rel="icon" href="https://cdn.example.com/a.ico">
        </head><body></body></html>"#;
        let got = icon_links_from_html(html);
        assert_eq!(
            got,
            vec![
                "https://cdn.example.com/a.ico".to_string(),
                "/static/b.png".to_string(),
                "//img.example.com/c.png".to_string(),
                "icons/d.ico".to_string(),
            ]
        );
        assert!(icon_links_from_html("<html><head><title>x</title></head></html>").is_empty());
        assert_eq!(
            resolve_icon_url("https://www.example.com", "/static/b.png"),
            "https://www.example.com/static/b.png"
        );
        assert_eq!(
            resolve_icon_url("https://www.example.com", "//img.example.com/c.png"),
            "https://img.example.com/c.png"
        );
        assert_eq!(
            resolve_icon_url("https://www.example.com", "icons/d.ico"),
            "https://www.example.com/icons/d.ico"
        );
        assert_eq!(
            resolve_icon_url("https://www.example.com", "https://cdn.example.com/a.ico"),
            "https://cdn.example.com/a.ico"
        );
        assert_eq!(resolve_icon_url("https://www.example.com", "data:image/png;base64,xx"), "");
    }

    /// 2026-12-30：阿里通用占位图（橙色 32x32 ICO）按内容指纹拒绝，不保存、继续下一候选。
    #[test]
    fn placeholder_logo_is_rejected_by_fingerprint() {
        let mut fake = vec![0u8; 4286];
        fake[..4].copy_from_slice(b"\x00\x00\x01\x00");
        assert!(!is_placeholder_logo(&fake));
        assert!(sniff_logo(&fake).is_some());
        assert!(!is_placeholder_logo(&[]));
        assert!(!is_placeholder_logo(&fake[..4285]));
        // 指纹常量与 fnv1a 算法自洽（空输入为 FNV offset basis）
        assert_eq!(fnv1a64(&[]), 0xcbf2_9ce4_8422_2325);
    }
}
