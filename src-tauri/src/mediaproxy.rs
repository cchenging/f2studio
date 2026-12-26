//! 回环媒体代理（B2-02 / N-02：内嵌播放的工程口径）。
//!
//! 为什么要代理，而不是让 `<video src="https://...">` 直连：
//! 1) 防盗链：站点按 `Referer` / `User-Agent` 拒流，webview 里改不了这两个头；
//! 2) CSP：`media-src` 只放行 `'self' / asset: / blob:`，远程媒体域必须显式追加，
//!    而追加一长串 CDN 域名等于把 CSP 拆开；代理只需要放行一个回环端口；
//! 3) Range：拖动进度条需要 206 + `Content-Range` 透传，代理原样转发，前端无感。
//!
//! 边界（刻意与 `netfetch` 分开）：
//! - 自带媒体域名白名单，不复用 `netfetch` 的 4 项抓取清单，也不因它改动而松绑；
//! - 只接受 GET；拒绝回环 / 内网 / 链路本地目标（防 SSRF 打穿到本机服务）；
//! - 不落盘，纯流式转发；上游失败如实回 502，由前端降级到「在浏览器中打开」。
//!
//! 端口：首次调用时绑定 `127.0.0.1:0`（系统分配空闲口），之后进程内复用。
//! CSP 侧按「回环代理」这一载体放行 `http://127.0.0.1:*`（见 tauri.conf.json）。

use futures_util::StreamExt;
use std::sync::OnceLock;
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

const DESKTOP_UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 \
     (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

/// 允许代理的媒体域名：短视频平台与其点播 CDN。
/// 只收媒体分发域，不收门户 / 资料页域——代理是给播放器喂流的，不是通用翻墙口子。
const MEDIA_HOSTS: [&str; 18] = [
    "douyin.com",
    "douyinvod.com",
    "douyinpic.com",
    "ixigua.com",
    "ixiguavideo.com",
    "hongguoduanju.com",
    "kuaishou.com",
    "gifshow.com",
    "kuaishouvideo.com",
    "bilibili.com",
    "bilivideo.com",
    "hdslb.com",
    "zongyimi.com",
    "byteimg.com",
    "bytecdn.cn",
    "pstatp.com",
    "snssdk.com",
    "myqcloud.com",
];

/// 监听端口（进程内单次绑定）。
static PORT: OnceLock<u16> = OnceLock::new();

fn is_private_host(host: &str) -> bool {
    host == "localhost"
        || host == "127.0.0.1"
        || host.starts_with("127.")
        || host.starts_with("10.")
        || host.starts_with("192.168.")
        || host.starts_with("169.254.")
        || host == "0.0.0.0"
        || host == "[::1]"
        || host == "::1"
        || (host.starts_with("172.") && {
            let second = host
                .split('.')
                .nth(1)
                .and_then(|x| x.parse::<u8>().ok())
                .unwrap_or(0);
            (16..=31).contains(&second)
        })
}

/// 校验待代理的媒体地址：http/https + 媒体白名单 + 拒绝内网。
fn guard_media_url(raw: &str) -> Result<reqwest::Url, String> {
    let url = reqwest::Url::parse(raw.trim()).map_err(|e| format!("媒体地址不合法：{e}"))?;
    match url.scheme() {
        "http" | "https" => {}
        other => return Err(format!("只允许 http/https，收到 {other}")),
    }
    let host = url.host_str().unwrap_or("").to_lowercase();
    if host.is_empty() {
        return Err("媒体地址缺少主机名".into());
    }
    if is_private_host(&host) {
        return Err("拒绝代理本机或内网地址".into());
    }
    if !MEDIA_HOSTS
        .iter()
        .any(|h| host == *h || host.ends_with(&format!(".{h}")))
    {
        return Err(format!("该域名不在媒体白名单内：{host}"));
    }
    Ok(url)
}

/// 百分号编码：只保留 RFC3986 unreserved 字符。
fn pct_encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.as_bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(*b as char)
            }
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

fn pct_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).unwrap_or("");
            if let Ok(v) = u8::from_str_radix(hex, 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

/// 从 `/m?u=...&r=...` 里取 (媒体地址, 可选 Referer)。
fn parse_proxy_path(path: &str) -> Result<(String, Option<String>), String> {
    let (route, query) = match path.split_once('?') {
        Some((r, q)) => (r, q),
        None => (path, ""),
    };
    if route != "/m" {
        return Err("未知路由".into());
    }
    let mut u = String::new();
    let mut r: Option<String> = None;
    for pair in query.split('&').filter(|p| !p.is_empty()) {
        let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
        match k {
            "u" => u = pct_decode(v),
            "r" => {
                let d = pct_decode(v);
                if !d.trim().is_empty() {
                    r = Some(d);
                }
            }
            _ => {}
        }
    }
    if u.trim().is_empty() {
        return Err("缺少媒体地址参数 u".into());
    }
    Ok((u, r))
}

/// 启动回环代理（幂等），返回端口。
pub async fn ensure_started() -> Result<u16, String> {
    if let Some(p) = PORT.get() {
        return Ok(*p);
    }
    let listener = TcpListener::bind(("127.0.0.1", 0))
        .await
        .map_err(|e| format!("媒体代理端口绑定失败：{e}"))?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("媒体代理端口读取失败：{e}"))?
        .port();
    let _ = PORT.set(port);
    tauri::async_runtime::spawn(async move {
        loop {
            match listener.accept().await {
                Ok((stream, _)) => {
                    tauri::async_runtime::spawn(async move {
                        let _ = serve_conn(stream).await;
                    });
                }
                Err(_) => break,
            }
        }
    });
    Ok(port)
}

/// 读请求头（到 \r\n\r\n 为止，上限 16 KB），返回 (首行, 头部键值对)。
async fn read_head(stream: &mut TcpStream) -> Result<(String, Vec<(String, String)>), String> {
    let mut buf: Vec<u8> = Vec::with_capacity(2048);
    let mut chunk = [0u8; 1024];
    loop {
        let n = tokio::time::timeout(Duration::from_secs(10), stream.read(&mut chunk))
            .await
            .map_err(|_| "读取请求超时".to_string())?
            .map_err(|e| format!("读取请求失败：{e}"))?;
        if n == 0 {
            break;
        }
        buf.extend_from_slice(&chunk[..n]);
        if buf.windows(4).any(|w| w == b"\r\n\r\n") {
            break;
        }
        if buf.len() > 16 * 1024 {
            return Err("请求头过大".into());
        }
    }
    let text = String::from_utf8_lossy(&buf).to_string();
    let mut lines = text.split("\r\n");
    let first = lines.next().unwrap_or("").trim().to_string();
    let mut headers: Vec<(String, String)> = Vec::new();
    for line in lines {
        if line.is_empty() {
            break;
        }
        if let Some((k, v)) = line.split_once(':') {
            headers.push((k.trim().to_ascii_lowercase(), v.trim().to_string()));
        }
    }
    Ok((first, headers))
}

fn header_of<'a>(headers: &'a [(String, String)], name: &str) -> Option<&'a str> {
    headers
        .iter()
        .find(|(k, _)| k == name)
        .map(|(_, v)| v.as_str())
}

async fn write_simple(stream: &mut TcpStream, status: &str, body: &str) {
    let resp = format!(
        "HTTP/1.1 {status}\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n{body}",
        body.as_bytes().len()
    );
    let _ = stream.write_all(resp.as_bytes()).await;
    let _ = stream.shutdown().await;
}

async fn serve_conn(mut stream: TcpStream) -> Result<(), String> {
    let (first, headers) = read_head(&mut stream).await?;
    let mut parts = first.split_whitespace();
    let method = parts.next().unwrap_or("");
    let path = parts.next().unwrap_or("");
    if method != "GET" {
        write_simple(&mut stream, "405 Method Not Allowed", "只支持 GET").await;
        return Ok(());
    }
    let (raw, referer) = match parse_proxy_path(path) {
        Ok(v) => v,
        Err(e) => {
            write_simple(&mut stream, "400 Bad Request", &e).await;
            return Ok(());
        }
    };
    let target = match guard_media_url(&raw) {
        Ok(u) => u,
        Err(e) => {
            write_simple(&mut stream, "403 Forbidden", &e).await;
            return Ok(());
        }
    };

    let client = match reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .build()
    {
        Ok(c) => c,
        Err(e) => {
            write_simple(&mut stream, "502 Bad Gateway", &format!("代理客户端初始化失败：{e}"))
                .await;
            return Ok(());
        }
    };

    let mut req = client
        .get(target.clone())
        .header("User-Agent", DESKTOP_UA)
        .header("Accept", "*/*")
        .header("Accept-Language", "zh-CN,zh;q=0.9");
    // 防盗链的关键：把页面来源原样带上（仅取 origin+path，不含查询串）
    if let Some(r) = referer.as_deref() {
        req = req.header("Referer", r);
    }
    // 进度条 / 拖动：Range 必须透传，否则播放器只能从头拉
    if let Some(range) = header_of(&headers, "range") {
        req = req.header("Range", range);
    }

    let resp = match req.send().await {
        Ok(r) => r,
        Err(e) => {
            write_simple(
                &mut stream,
                "502 Bad Gateway",
                &format!("上游媒体请求失败：{}", crate::redact::redact(&e.to_string())),
            )
            .await;
            return Ok(());
        }
    };

    let status = resp.status();
    let code = status.as_u16();
    let reason = status.canonical_reason().unwrap_or("OK").to_string();
    let ctype = resp
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("application/octet-stream")
        .to_string();
    let clen = resp
        .headers()
        .get("content-length")
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string());
    let crange = resp
        .headers()
        .get("content-range")
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string());
    let aranges = resp
        .headers()
        .get("accept-ranges")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("bytes")
        .to_string();

    let mut head = format!("HTTP/1.1 {code} {reason}\r\n");
    head.push_str(&format!("Content-Type: {ctype}\r\n"));
    if let Some(l) = clen.as_deref() {
        head.push_str(&format!("Content-Length: {l}\r\n"));
    }
    if let Some(cr) = crange.as_deref() {
        head.push_str(&format!("Content-Range: {cr}\r\n"));
    }
    head.push_str(&format!("Accept-Ranges: {aranges}\r\n"));
    head.push_str("Access-Control-Allow-Origin: *\r\n");
    head.push_str("Cache-Control: no-store\r\n");
    head.push_str("Connection: close\r\n\r\n");
    if stream.write_all(head.as_bytes()).await.is_err() {
        return Ok(());
    }

    // 非 2xx 不转发正文（上游错误页对播放器没意义，前端按状态码降级）
    if !status.is_success() {
        let _ = stream.shutdown().await;
        return Ok(());
    }

    let mut body = resp.bytes_stream();
    while let Some(chunk) = body.next().await {
        match chunk {
            Ok(bytes) => {
                if stream.write_all(&bytes).await.is_err() {
                    // 播放器主动断开（seek / 关闭）属正常现象，不记错误
                    return Ok(());
                }
            }
            Err(e) => {
                crate::applog::event("media_proxy", "代理中断", &e.to_string());
                break;
            }
        }
    }
    let _ = stream.shutdown().await;
    Ok(())
}

/// 把一个远程媒体地址映射成本机回环代理地址（前端 `<video src>` 直接用这个）。
///
/// `referer` 传来源页面地址；拿不到就不带（部分 CDN 不校验）。
#[tauri::command(rename_all = "snake_case")]
pub async fn media_proxy_url(url: String, referer: Option<String>) -> Result<String, String> {
    let target = guard_media_url(&url)?;
    let port = ensure_started().await?;
    let mut out = format!(
        "http://127.0.0.1:{port}/m?u={}",
        pct_encode(target.as_str())
    );
    if let Some(r) = referer.filter(|s| !s.trim().is_empty()) {
        out.push_str(&format!("&r={}", pct_encode(r.trim())));
    }
    Ok(out)
}

/// 代理当前监听的端口（未启动时返回 0，仅用于诊断显示）。
#[allow(dead_code)]
pub fn current_port() -> u16 {
    PORT.get().copied().unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn media_guard_allows_known_cdn_and_rejects_others() {
        for u in [
            "https://v3-web.douyinvod.com/abc/video.mp4",
            "https://upos-sz-mirror.myrepo.bilivideo.com/x.m3u8",
            "https://cdn.ixigua.com/a/b.mp4",
        ] {
            assert!(guard_media_url(u).is_ok(), "{u} 应放行");
        }
        for u in [
            "https://example.com/a.mp4",
            "https://api.deepseek.com/v1/chat/completions",
        ] {
            assert!(guard_media_url(u).is_err(), "{u} 应拒绝");
        }
    }

    #[test]
    fn media_guard_blocks_ssrf_targets() {
        for u in [
            "http://127.0.0.1:11434/v1/models",
            "http://localhost/douyin.com/a.mp4",
            "http://192.168.1.5/douyin.com/a.mp4",
            "http://10.0.0.2/x.mp4",
            "http://169.254.169.254/latest/meta-data",
            "file:///C:/Windows/win.ini",
        ] {
            assert!(guard_media_url(u).is_err(), "{u} 必须被拒（SSRF）");
        }
    }

    #[test]
    fn pct_roundtrip_keeps_query_and_slash() {
        let raw = "https://v3-web.douyinvod.com/a/b.mp4?x=1&y=中";
        let enc = pct_encode(raw);
        assert!(!enc.contains('?') && !enc.contains('&'), "查询串必须被编码：{enc}");
        assert_eq!(pct_decode(&enc), raw);
    }

    #[test]
    fn proxy_path_parses_url_and_referer() {
        let (u, r) = parse_proxy_path("/m?u=https%3A%2F%2Fa.douyinvod.com%2Fx.mp4&r=https%3A%2F%2Fwww.douyin.com%2F").unwrap();
        assert_eq!(u, "https://a.douyinvod.com/x.mp4");
        assert_eq!(r.as_deref(), Some("https://www.douyin.com/"));
        assert!(parse_proxy_path("/x?u=1").is_err(), "未知路由应报错");
        assert!(parse_proxy_path("/m").is_err(), "缺 u 应报错");
    }
}