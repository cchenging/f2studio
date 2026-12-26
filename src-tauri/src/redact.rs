//! 敏感信息脱敏（spec 2026-12-21 security-info-design §3）。
//!
//! 所有会展示给用户或写进日志的「第三方返回信息」都过这里，避免把
//! API Key、带 query 的完整 URL、内网地址带出去。规则：
//!   - URL → 只保留 `scheme://host`（丢掉 path / query / fragment / userinfo）；
//!   - 连续 ≥16 个 `[A-Za-z0-9_\-\.]` 的片段 → `***`（Key、token、签名基本都是这种形态）；
//!   - 其它文字原样保留（含中文、状态码、错误短语）。

/// 长 token 的屏蔽阈值：短于这个长度的合法单词（`code`、`401`、`msg`）不动
const LONG_TOKEN: usize = 16;

/// 一把洗净：先抹 URL 的 path/query，再抹长 token
pub fn redact(text: &str) -> String {
    mask_tokens(&mask_urls(text))
}

fn is_token_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '_' || c == '-' || c == '.'
}

/// URL 的结束符：空白、引号、括号、中文标点
fn is_url_end(c: char) -> bool {
    c.is_whitespace()
        || matches!(
            c,
            '"' | '\'' | '`' | '<' | '>' | '(' | ')' | '[' | ']' | '，' | '。' | '；' | '、' | '：'
        )
}

fn mask_urls(s: &str) -> String {
    let chars: Vec<char> = s.chars().collect();
    let mut out = String::with_capacity(s.len());
    let mut i = 0usize;
    while i < chars.len() {
        let tail: String = chars[i..].iter().take(8).collect();
        let scheme_len = if tail.starts_with("https://") {
            8
        } else if tail.starts_with("http://") {
            7
        } else {
            0
        };
        if scheme_len == 0 {
            out.push(chars[i]);
            i += 1;
            continue;
        }
        let scheme: String = chars[i..i + scheme_len].iter().collect();
        let mut j = i + scheme_len;
        let host_start = j;
        while j < chars.len() && !is_url_end(chars[j]) && chars[j] != '/' && chars[j] != '?' && chars[j] != '#' {
            j += 1;
        }
        let host: String = chars[host_start..j].iter().collect();
        // user:pass@host → 只留 host
        let host = host.rsplit('@').next().unwrap_or(&host).to_string();
        out.push_str(&scheme);
        out.push_str(&host);
        // 跳过 URL 余下的 path / query / fragment
        while j < chars.len() && !is_url_end(chars[j]) {
            j += 1;
        }
        i = j;
    }
    out
}

fn mask_tokens(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut cur = String::new();
    for c in s.chars() {
        if is_token_char(c) {
            cur.push(c);
            continue;
        }
        flush(&mut out, &mut cur);
        out.push(c);
    }
    flush(&mut out, &mut cur);
    out
}

fn flush(out: &mut String, cur: &mut String) {
    if cur.is_empty() {
        return;
    }
    if cur.chars().count() >= LONG_TOKEN {
        out.push_str("***");
    } else {
        out.push_str(cur);
    }
    cur.clear();
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 含 API Key 与带 query 的 URL 必须洗净：只留 scheme://host
    #[test]
    fn redacts_key_and_url_query() {
        let raw = "请求失败: POST https://api.vendor.com/v1/chat/completions?api_key=sk-abcdefghijklmnopqrstuvwxyz&x=1 返回 401；Key=sk-abcdefghijklmnopqrstuvwxyz";
        let r = redact(raw);
        assert!(r.contains("https://api.vendor.com"), "host 应保留：{r}");
        assert!(!r.contains("/v1/chat"), "path 不应出现：{r}");
        assert!(!r.contains("api_key="), "query 不应出现：{r}");
        assert!(!r.contains("sk-abcdefghijklmnopqrstuvwxyz"), "Key 不应出现：{r}");
        assert!(!r.contains("abcdefghijklmnop"), "Key 片段不应出现：{r}");
        assert!(r.contains("401"), "状态码应保留：{r}");
    }

    /// userinfo 里的账号口令也不能带出去
    #[test]
    fn redacts_url_userinfo() {
        let r = redact("代理连不上 http://user:pass@10.0.0.8:7890/status?token=abcdefghijklmnop 已停用");
        assert!(r.contains("http://10.0.0.8:7890"), "{r}");
        assert!(!r.contains("user:pass"), "{r}");
        assert!(!r.contains("token="), "{r}");
    }

    /// 普通文案与短词不动，避免把错误信息洗成看不懂
    #[test]
    fn keeps_plain_text() {
        let raw = "连接失败：检查 Base URL、网络或代理 (code 401)";
        assert_eq!(redact(raw), raw);
    }
}