//! 智能直连：按【域名】学习走直连还是代理（2026-12-29 模型配置页改造）。
//!
//! 规则：
//!   1. 未学习过的域名：先直连；若发生网络层失败（DNS / TCP / TLS / 超时），自动用代理重试一次。
//!   2. 直连成功 → 记住该域名「直连可用」；代理重试成功 → 记住该域名「需代理」；后续直接用学到的路。
//!   3. 每个厂商可在 provider_config.proxy_mode 手动覆盖：auto（默认）/ direct / proxy。
//!   4. 学习结果落 <数据根目录>/smart_proxy.json，重启保留；代理地址只存本机内存（由前端 localStorage 推入），
//!      绝不写进学习文件，日志只记「本次是否用了代理」，不记地址。
//!
//! 所有模型配置相关 HTTP 请求统一经 SmartClient 发出（media.rs / providers.rs），
//! 避免各写一份漏掉学习链路。

use reqwest::{Client, Method, Proxy, Request, RequestBuilder, Response};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

pub const MODE_AUTO: &str = "auto";
pub const MODE_DIRECT: &str = "direct";
pub const MODE_PROXY: &str = "proxy";

struct State {
    /// 代理地址（仅内存，来自 net_proxy_set / smart_proxy_set；永不写盘）
    url: Option<String>,
    /// 「智能直连」开关：填了地址默认开
    smart: bool,
    /// 域名 → 是否需要代理（true = 需代理，false = 直连可用）
    learned: BTreeMap<String, bool>,
    /// 学习结果文件 <root>/smart_proxy.json
    path: PathBuf,
}

static STATE: OnceLock<Mutex<State>> = OnceLock::new();

fn learn_path() -> PathBuf {
    let root = crate::storage::current_root();
    if root.as_os_str().is_empty() {
        PathBuf::new()
    } else {
        root.join("smart_proxy.json")
    }
}

fn load_learned(path: &PathBuf) -> (bool, BTreeMap<String, bool>) {
    if path.as_os_str().is_empty() {
        return (true, BTreeMap::new());
    }
    let Ok(text) = std::fs::read_to_string(path) else {
        return (true, BTreeMap::new());
    };
    let Ok(v) = serde_json::from_str::<Value>(&text) else {
        return (true, BTreeMap::new());
    };
    let smart = v.get("smart").and_then(|x| x.as_bool()).unwrap_or(true);
    let mut learned = BTreeMap::new();
    if let Some(obj) = v.get("learned").and_then(|x| x.as_object()) {
        for (k, val) in obj {
            if let Some(b) = val.as_bool() {
                learned.insert(k.clone(), b);
            }
        }
    }
    (smart, learned)
}

fn cell() -> &'static Mutex<State> {
    STATE.get_or_init(|| {
        let path = learn_path();
        let (smart, learned) = load_learned(&path);
        Mutex::new(State {
            url: None,
            smart,
            learned,
            path,
        })
    })
}

fn persist(g: &State) {
    if g.path.as_os_str().is_empty() {
        return;
    }
    let v = json!({ "smart": g.smart, "learned": g.learned });
    if let Ok(text) = serde_json::to_string_pretty(&v) {
        if let Err(e) = std::fs::write(&g.path, text) {
            crate::storage::log_line(&format!("智能代理学习结果写盘失败：{e}"));
        }
    }
}

fn normalize_proxy(raw: &str) -> Option<String> {
    let v = raw.trim();
    if v.is_empty() {
        return None;
    }
    let pick = if v.contains('=') {
        let mut chosen = String::new();
        for seg in v.split(';') {
            let seg = seg.trim();
            let (scheme, val) = seg.split_once('=').unwrap_or(("", seg));
            if scheme.eq_ignore_ascii_case("https") {
                chosen = val.trim().to_string();
                break;
            }
            if chosen.is_empty() && scheme.eq_ignore_ascii_case("http") {
                chosen = val.trim().to_string();
            }
        }
        chosen
    } else {
        v.to_string()
    };
    if pick.is_empty() {
        None
    } else if pick.contains("://") {
        Some(pick)
    } else {
        Some(format!("http://{pick}"))
    }
}

fn log_route(used_proxy: bool, note: &str) {
    // 纪律：只记是否用了代理，绝不记代理地址（地址可能含账号口令/内网信息）
    crate::storage::log_line(&format!(
        "智能代理：本次使用代理={}（{note}）",
        if used_proxy { "是" } else { "否" }
    ));
}

/// 设置页写入：enabled=false 或地址无效 → 直连；smart=true 时启用「先直连，失败自动转代理」
pub fn set_proxy(enabled: bool, url: Option<String>, smart: Option<bool>) {
    let normalized = if enabled {
        url.as_deref().and_then(normalize_proxy)
    } else {
        None
    };
    let has_url = normalized.is_some();
    if let Ok(mut g) = cell().lock() {
        g.url = normalized;
        // 填了地址默认开智能直连；显式关掉则 honor 显式值
        g.smart = smart.unwrap_or(true) && has_url;
        persist(&g);
    }
    log_route(false, if has_url { "配置已更新（地址已脱敏）" } else { "未启用代理" });
}

/// 当前生效代理地址（仅内部构造客户端用，不外泄到 UI / 日志）
pub(crate) fn proxy_url() -> Option<String> {
    cell().lock().ok().and_then(|g| g.url.clone())
}

fn smart_enabled() -> bool {
    cell().lock().ok().map(|g| g.smart && g.url.is_some()).unwrap_or(false)
}

/// 提取 URL 域名（host，不含端口、不含路径）
pub(crate) fn domain_of(url: &str) -> String {
    let s = url.trim();
    let s = s.trim_start_matches("http://").trim_start_matches("https://");
    let hp = s.split('/').next().unwrap_or("");
    let hp = if hp.starts_with('[') {
        match hp.find(']') {
            Some(end) => hp[1..end].to_string(),
            None => hp.to_string(),
        }
    } else if hp.matches(':').count() > 1 {
        hp.to_string()
    } else {
        match hp.rsplit_once(':') {
            Some((h, p)) if !p.is_empty() && p.chars().all(|c| c.is_ascii_digit()) => h.to_string(),
            _ => hp.to_string(),
        }
    };
    hp.trim().to_ascii_lowercase()
}

fn is_local_domain(domain: &str) -> bool {
    if domain.is_empty() {
        return false;
    }
    if domain == "localhost" || domain.ends_with(".localhost") || domain.ends_with(".local") {
        return true;
    }
    if let Ok(ip) = domain.parse::<std::net::IpAddr>() {
        return match ip {
            std::net::IpAddr::V4(v4) => {
                v4.is_loopback() || v4.is_private() || v4.is_link_local() || v4.is_unspecified()
            }
            std::net::IpAddr::V6(v6) => v6.is_loopback() || v6.is_unspecified(),
        };
    }
    false
}

/// 从 provider_config 查同域厂商的手动代理覆盖（auto / direct / proxy）。
/// SmartClient 不带 tauri State，因此只读打开当前库；失败一律当 auto，不阻塞请求。
fn override_of(domain: &str) -> String {
    // 若域名是本机/局域网，永远直连，忽略代理覆盖（避免 127.0.0.1 被劫持）
    if is_local_domain(domain) {
        return MODE_DIRECT.to_string();
    }
    let root = crate::storage::current_root();
    if root.as_os_str().is_empty() {
        return MODE_AUTO.to_string();
    }
    let path = root.join("project.db");
    let Ok(conn) = rusqlite::Connection::open_with_flags(
        &path,
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX,
    ) else {
        return MODE_AUTO.to_string();
    };
    if let Ok(rows) = crate::db::list(&conn, "provider_config", None, None) {
        for r in rows {
            let base = r.get("base_url").and_then(|v| v.as_str()).unwrap_or("");
            if domain_of(base) != domain {
                continue;
            }
            let mode = r
                .get("proxy_mode")
                .and_then(|v| v.as_str())
                .unwrap_or(MODE_AUTO);
            if matches!(mode, MODE_AUTO | MODE_DIRECT | MODE_PROXY) {
                return mode.to_string();
            }
        }
    }
    MODE_AUTO.to_string()
}

fn learned_needs_proxy(domain: &str) -> Option<bool> {
    cell().lock().ok().and_then(|g| g.learned.get(domain).copied())
}

fn remember(domain: &str, needs_proxy: bool) {
    if domain.is_empty() || is_local_domain(domain) {
        return;
    }
    if let Ok(mut g) = cell().lock() {
        if g.learned.get(domain) == Some(&needs_proxy) {
            return;
        }
        g.learned.insert(domain.to_string(), needs_proxy);
        persist(&g);
        log_route(needs_proxy, "已学习该域名");
    }
}

/// 统一 HTTP 客户端：直连 + 可选代理两份 client，请求经 send() 决定是否重试/学习。
pub(crate) struct SmartClient {
    direct: Client,
    proxied: Option<Client>,
}

impl SmartClient {
    pub(crate) fn build(timeout: Duration) -> Result<Self, String> {
        let direct = Client::builder()
            .timeout(timeout)
            .no_proxy()
            .build()
            .map_err(|e| format!("HTTP 客户端创建失败: {e}"))?;
        let proxied = if let Some(p) = proxy_url() {
            let b = Client::builder().timeout(timeout);
            match Proxy::all(p.as_str()) {
                Ok(proxy) => Some(
                    b.proxy(proxy)
                        .build()
                        .map_err(|e| format!("代理客户端创建失败: {e}"))?,
                ),
                Err(_) => None,
            }
        } else {
            None
        };
        Ok(Self { direct, proxied })
    }

    pub(crate) fn get(&self, url: &str) -> RequestBuilder {
        self.direct.get(url)
    }

    pub(crate) fn post(&self, url: &str) -> RequestBuilder {
        self.direct.post(url)
    }

    pub(crate) fn request(&self, method: Method, url: &str) -> RequestBuilder {
        self.direct.request(method, url)
    }

    /// 发送请求：按域名学习结果 + 厂商覆盖选路；网络层失败自动改用另一条路重试一次。
    pub(crate) async fn send(&self, builder: RequestBuilder) -> Result<Response, reqwest::Error> {
        let req = builder.build()?;
        let url = req.url().to_string();
        let domain = domain_of(&url);
        let override_mode = override_of(&domain);
        let override_used = override_mode != MODE_AUTO;
        let smart = smart_enabled() && self.proxied.is_some();

        // 决定第一条路：显式覆盖 > 学到的结论 > 智能直连首试直连
        let first_proxy = match override_mode.as_str() {
            MODE_PROXY => self.proxied.is_some(),
            MODE_DIRECT => false,
            _ => learned_needs_proxy(&domain).unwrap_or(false),
        };

        let Some(first_req) = req.try_clone() else {
            // 非可克隆请求体（流式上传）无法重试，按选中路线直接发一次
            return self.execute(first_proxy, req).await;
        };
        match self.execute(first_proxy, first_req).await {
            Ok(resp) => {
                if !override_used {
                    remember(&domain, first_proxy);
                }
                log_route(first_proxy, "请求完成");
                Ok(resp)
            }
            Err(e) if e.is_connect() || e.is_timeout() || e.is_request() => {
                // 只重试网络层失败；HTTP 4xx/5xx 属于业务响应，不切换路线
                let can_retry = !override_used && smart && self.proxied.is_some();
                if !can_retry {
                    log_route(first_proxy, "请求失败，未重试");
                    return Err(e);
                }
                let alt_proxy = !first_proxy;
                match self.execute(alt_proxy, req).await {
                    Ok(resp) => {
                        remember(&domain, alt_proxy);
                        log_route(alt_proxy, "自动切换后成功");
                        Ok(resp)
                    }
                    Err(_) => {
                        log_route(alt_proxy, "自动切换后仍失败");
                        Err(e)
                    }
                }
            }
            Err(e) => {
                log_route(first_proxy, "请求失败");
                Err(e)
            }
        }
    }

    async fn execute(&self, use_proxy: bool, req: Request) -> Result<Response, reqwest::Error> {
        if use_proxy {
            if let Some(c) = &self.proxied {
                return c.execute(req).await;
            }
        }
        self.direct.execute(req).await
    }
}

/// 设置页「高级设置」用：代理开关/智能直连/各域名学到的状态
#[tauri::command(rename_all = "snake_case")]
pub fn smart_proxy_status() -> Value {
    let g = cell().lock().ok();
    let enabled = g.as_ref().map(|x| x.url.is_some()).unwrap_or(false);
    let smart = g.as_ref().map(|x| x.smart && x.url.is_some()).unwrap_or(false);
    let learned: Vec<Value> = g
        .as_ref()
        .map(|x| {
            x.learned
                .iter()
                .map(|(domain, needs)| {
                    json!({ "domain": domain, "mode": if *needs { "代理" } else { "直连" } })
                })
                .collect()
        })
        .unwrap_or_default();
    json!({ "ok": true, "enabled": enabled, "smart": smart, "url_configured": enabled, "learned": learned })
}

#[tauri::command(rename_all = "snake_case")]
pub fn smart_proxy_set(enabled: bool, url: Option<String>, smart: bool) -> Value {
    set_proxy(enabled, url, Some(smart));
    smart_proxy_status()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn domain_of_strips_scheme_port_path() {
        assert_eq!(domain_of("https://api.openai.com/v1/models"), "api.openai.com");
        assert_eq!(domain_of("http://127.0.0.1:11434/v1"), "127.0.0.1");
        assert_eq!(domain_of("https://[::1]:8080/v1"), "::1");
    }

    #[test]
    fn local_domain_is_always_direct() {
        assert!(is_local_domain("127.0.0.1"));
        assert!(is_local_domain("localhost"));
        assert!(is_local_domain("192.168.1.9"));
        assert!(!is_local_domain("api.openai.com"));
    }

    #[test]
    fn normalize_proxy_handles_bare_and_host_port_pairs() {
        assert_eq!(normalize_proxy("127.0.0.1:7897"), Some("http://127.0.0.1:7897".into()));
        assert_eq!(
            normalize_proxy("http=127.0.0.1:7897;https=127.0.0.1:7898"),
            Some("http://127.0.0.1:7898".into())
        );
        assert_eq!(normalize_proxy("  "), None);
    }
}
