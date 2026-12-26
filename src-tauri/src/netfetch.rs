//! 外部只读 HTTP 直取（首页公开热榜接口用）。
//!
//! 为什么放 Rust 侧：webview 里 fetch 受 CORS 与 User-Agent 限制，公开榜单站点
//! （如 top.baidu.com/api/board、www.zongyimi.com 的榜单页）既不允许自定义 UA，
//! 也不返回 ACAO 头，前端直连必然失败。这里用已依赖的 reqwest 带桌面 UA 取回
//! 原始文本，由前端解析。只做 GET，不做任何写操作，不落盘。

use std::time::Duration;

const DESKTOP_UA: &str =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) \
     Chrome/120.0.0.0 Safari/537.36";


/// 只允许取这些域名的公开内容：首页热榜用到的两处。
/// 以前是「任意 URL 都能取」——前端一旦被注入，这个命令就是本机任意 HTTP GET 的跳板。
const ALLOW_HOSTS: [&str; 4] = ["top.baidu.com", "baidu.com", "zongyimi.com", "www.zongyimi.com"];

/// 校验目标 URL：只允许 https/http + 白名单域名，明确拒绝回环与内网地址。
fn guard_url(raw: &str) -> Result<reqwest::Url, String> {
    let url = reqwest::Url::parse(raw.trim()).map_err(|e| format!("URL 不合法：{e}"))?;
    match url.scheme() {
        "http" | "https" => {}
        other => return Err(format!("只允许 http/https，收到 {other}")),
    }
    let host = url.host_str().unwrap_or("").to_lowercase();
    if host.is_empty() {
        return Err("URL 缺少主机名".into());
    }
    // 回环 / 内网 / 链路本地：一律拒绝（SSRF 防护）
    let is_private = host == "localhost"
        || host == "127.0.0.1"
        || host.starts_with("127.")
        || host.starts_with("10.")
        || host.starts_with("192.168.")
        || host.starts_with("169.254.")
        || host == "0.0.0.0"
        || (host.starts_with("172.") && {
            let second = host.split('.').nth(1).and_then(|x| x.parse::<u8>().ok()).unwrap_or(0);
            (16..=31).contains(&second)
        });
    if is_private {
        return Err("拒绝访问本机或内网地址".into());
    }
    if !ALLOW_HOSTS.iter().any(|h| host == *h || host.ends_with(&format!(".{h}"))) {
        return Err(format!("该域名不在允许名单内：{host}"));
    }
    Ok(url)
}

/// GET 一个公开 JSON 接口，返回响应正文。
/// 失败（网络错误 / 非 2xx / 超时）一律返回 Err，由前端回退到本地兜底数据。
#[tauri::command]
pub async fn http_get_json(url: String) -> Result<String, String> {
    let client = reqwest::Client::builder()
        .user_agent(DESKTOP_UA)
        .timeout(Duration::from_secs(10))
        .build()
        .map_err(|e| format!("客户端初始化失败：{e}"))?;

    let target = guard_url(&url)?;
    let resp = client
        .get(target)
        .header("Accept", "application/json, text/plain, */*")
        .header("Accept-Language", "zh-CN,zh;q=0.9")
        .header("Referer", "https://top.baidu.com/")
        .send()
        .await
        .map_err(|e| format!("请求失败：{e}"))?;

    let status = resp.status();
    if !status.is_success() {
        return Err(format!("HTTP {}", status.as_u16()));
    }
    resp.text().await.map_err(|e| format!("读取响应失败：{e}"))
}

/// GET 一个公开 HTML 页面，返回响应正文（由前端用正则解析）。
/// 与 http_get_json 的差别：Accept 按浏览器文档流协商，不带任何站点的 Referer，
/// 避免被目标站当成盗链拒绝。同样只读、不落盘。
#[tauri::command]
pub async fn http_get_text(url: String) -> Result<String, String> {
    let client = reqwest::Client::builder()
        .user_agent(DESKTOP_UA)
        .timeout(Duration::from_secs(10))
        .build()
        .map_err(|e| format!("客户端初始化失败：{e}"))?;

    let resp = client
        .get(guard_url(&url)?)
        .header(
            "Accept",
            "text/html,application/xhtml+xml,application/xml;q=0.9,text/plain;q=0.8,*/*;q=0.7",
        )
        .header("Accept-Language", "zh-CN,zh;q=0.9")
        .header("Cache-Control", "no-cache")
        .send()
        .await
        .map_err(|e| format!("请求失败：{e}"))?;

    let status = resp.status();
    if !status.is_success() {
        return Err(format!("HTTP {}", status.as_u16()));
    }
    resp.text().await.map_err(|e| format!("读取响应失败：{e}"))
}