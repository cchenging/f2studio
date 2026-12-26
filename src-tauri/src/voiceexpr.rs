//! G-20 配音表达力：多角色对白分轨 + 情绪/语气参数的能力探测与下发。
//!
//! 两条硬口径（PRD 6.4 G-20 / FR-6.12）：
//! 1. 情绪/语气参数「有则下发、无则明示不支持」——电信 Xing 实时合成协议本身没有
//!    emotion / pitch 字段，只有通道 `extra` 显式声明支持时才往请求里放，否则返回
//!    明确的中文说明，绝不静默丢弃，也不给服务端下发它不认识的字段。
//! 2. 对白按「角色：台词」+ `——` 分隔自动分轨，每段单独解析音色/情绪，
//!    并把逐句时间码留在镜头上，作为口型对齐（可选）的可核对依据。
use serde_json::{json, Value};

/// 通道未开启表达参数时的统一中文说明（界面、返回体、日志共用一处口径）。
pub const MSG_EXPR_UNSUPPORTED: &str = "该语音通道不支持情绪/语气与音高字段（电信 Xing 实时合成协议只接收 text/format/voice）：情绪与音高仅记录、不下发；如需下发，请在通道 extra 里配置 tts_expression=true 并指定字段名";

/// 一次配音通道的表达参数能力（由 provider_config.extra 解析）。
#[derive(Clone, Debug)]
pub struct ExpressionSupport {
    pub enabled: bool,
    pub emotion_field: String,
    pub pitch_field: String,
    pub style_field: Option<String>,
    pub note: String,
}

impl ExpressionSupport {
    pub fn json(&self) -> Value {
        json!({
            "enabled": self.enabled,
            "emotion_field": self.emotion_field,
            "pitch_field": self.pitch_field,
            "style_field": self.style_field,
            "note": self.note,
        })
    }
}

fn truthy(v: Option<&Value>) -> bool {
    match v {
        Some(Value::Bool(b)) => *b,
        Some(Value::String(s)) => matches!(s.trim().to_lowercase().as_str(), "true" | "1" | "yes" | "on"),
        Some(Value::Number(n)) => n.as_f64().map(|x| x != 0.0).unwrap_or(false),
        _ => false,
    }
}

fn field_name(v: Option<&Value>, default: &str) -> String {
    let s = v
        .and_then(|x| x.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(default);
    // 字段名只允许字母/数字/下划线，避免把整段配置误当字段名下发
    if s.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') {
        s.to_string()
    } else {
        default.to_string()
    }
}

/// 解析通道能力：tts_expression=true 或显式给出字段名即视为「支持」。
pub fn expression_support(extra: &str) -> ExpressionSupport {
    let parsed: Value = serde_json::from_str(extra.trim()).unwrap_or(Value::Null);
    let obj = parsed.as_object();
    let flag = obj.map(|o| truthy(o.get("tts_expression"))).unwrap_or(false);
    let emotion_field = field_name(obj.and_then(|o| o.get("tts_emotion_field")), "emotion");
    let pitch_field = field_name(obj.and_then(|o| o.get("tts_pitch_field")), "pitch");
    let style_field = obj
        .and_then(|o| o.get("tts_style_field"))
        .and_then(|x| x.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .filter(|s| s.chars().all(|c| c.is_ascii_alphanumeric() || c == '_'))
        .map(|s| s.to_string());
    let declared = obj
        .map(|o| {
            o.contains_key("tts_expression")
                || o.contains_key("tts_emotion_field")
                || o.contains_key("tts_pitch_field")
                || o.contains_key("tts_style_field")
        })
        .unwrap_or(false);
    let enabled = (flag && declared) || style_field.is_some() || obj.map(|o| o.contains_key("tts_emotion_field")).unwrap_or(false);
    let note = if enabled {
        format!("通道支持情绪/语气参数：可下发 {emotion_field} / {pitch_field}{}", style_field.as_deref().map(|s| format!(" / {s}")).unwrap_or_default())
    } else {
        MSG_EXPR_UNSUPPORTED.to_string()
    };
    ExpressionSupport { enabled, emotion_field, pitch_field, style_field, note }
}

/// 生成真正要并进 WebSocket 请求体的表达字段；通道不支持时一定是空对象。
pub fn expression_fields(support: &ExpressionSupport, emotion: &str, pitch: Option<f64>, style: &str) -> Value {
    if !support.enabled {
        return json!({});
    }
    let mut out = serde_json::Map::new();
    let emo = emotion.trim();
    if !emo.is_empty() {
        out.insert(support.emotion_field.clone(), json!(emo.chars().take(40).collect::<String>()));
    }
    if let Some(p) = pitch {
        let p = (p.clamp(-12.0, 12.0) * 100.0).round() / 100.0;
        out.insert(support.pitch_field.clone(), json!(p));
    }
    if let Some(f) = &support.style_field {
        let s = style.trim();
        if !s.is_empty() {
            out.insert(f.clone(), json!(s.chars().take(40).collect::<String>()));
        }
    }
    Value::Object(out)
}

/// 本次表达参数的中文留痕（写进返回体、镜头快照与运行日志）。
pub fn expression_note(support: &ExpressionSupport, fields: &Value, emotion: &str, pitch: Option<f64>) -> String {
    if !support.enabled {
        let wanted = wanted_text(emotion, pitch);
        return if wanted.is_empty() {
            MSG_EXPR_UNSUPPORTED.to_string()
        } else {
            format!("{MSG_EXPR_UNSUPPORTED}；本次{wanted}只做记录")
        };
    }
    let keys: Vec<String> = fields
        .as_object()
        .map(|m| m.keys().cloned().collect())
        .unwrap_or_default();
    if keys.is_empty() {
        "通道支持情绪/语气参数，但本次没有可用的情绪/音高值：未下发任何表达字段".to_string()
    } else {
        format!("通道支持情绪/语气参数：已下发 {}", keys.join(" / "))
    }
}

fn wanted_text(emotion: &str, pitch: Option<f64>) -> String {
    let mut parts = Vec::new();
    if !emotion.trim().is_empty() {
        parts.push(format!("情绪「{}」", emotion.trim()));
    }
    if let Some(p) = pitch {
        parts.push(format!("音高 {p:+.2}"));
    }
    parts.join("、")
}

/// 一段对白（未解析音色前的纯文本结构）。
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DialogueSegment {
    pub index: usize,
    pub speaker: String,
    pub text: String,
}

fn strip_brackets(s: &str) -> String {
    let t = s.trim();
    let pairs = [('「', '」'), ('『', '』'), ('"', '"'), ('\'', '\'')];
    for (a, b) in pairs {
        if t.starts_with(a) && t.ends_with(b) && t.chars().count() > 2 {
            return t[a.len_utf8()..t.len() - b.len_utf8()].trim().to_string();
        }
    }
    t.to_string()
}

/// 拆对白：优先按 `——`（拆镜提示词规定的多人分隔）与换行切段，段内按首个冒号取角色名。
/// 无冒号 / 冒号前过长（更像正文里的冒号）时归为「旁白」，不臆造角色。
pub fn split_dialogue(text: &str) -> Vec<DialogueSegment> {
    let normalized = text
        .trim()
        .replace("——", "\n")
        .replace("\r\n", "\n")
        .replace('\r', "\n");
    let mut out = Vec::new();
    for raw in normalized.split('\n') {
        let line = raw.trim();
        if line.is_empty() {
            continue;
        }
        let mut speaker = String::new();
        let mut body = line.to_string();
        let mut prefix_len = 0usize;
        for (i, c) in line.char_indices() {
            prefix_len += 1;
            if c == '：' || c == ':' {
                let prefix = line[..i].trim();
                if !prefix.is_empty() && prefix.chars().count() <= 6 {
                    speaker = strip_brackets(prefix);
                    body = line[i + c.len_utf8()..].trim().to_string();
                }
                break;
            }
            if prefix_len > 13 {
                break;
            }
        }
        body = strip_brackets(&body);
        if body.is_empty() {
            continue;
        }
        if speaker.is_empty() {
            speaker = "旁白".to_string();
        }
        if body.chars().count() > 500 {
            body = body.chars().take(500).collect();
        }
        out.push(DialogueSegment { index: out.len() + 1, speaker, text: body });
    }
    out
}

/// 情绪走向「起始 → 结束」取起始段作为本镜语气（不把箭头整串塞给通道）。
pub fn first_emotion(text: &str) -> String {
    let t = text.trim();
    if t.is_empty() {
        return String::new();
    }
    let mut part = t;
    for sep in ["→", "->", "～", "~"] {
        if let Some(i) = part.find(sep) {
            part = &part[..i];
        }
    }
    part.trim().chars().take(20).collect()
}

/// 逐句时间码：把每段实测时长串成 start/end（口型对齐可选能力的可核对依据）。
pub fn timeline(durations: &[f64]) -> Vec<(f64, f64)> {
    let mut t: f64 = 0.0;
    durations
        .iter()
        .map(|d| {
            let start = (t * 100.0).round() / 100.0;
            t += d.max(0.0);
            let end = (t * 100.0).round() / 100.0;
            (start, end)
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn split_dialogue_parses_multi_role_and_keeps_order() {
        let segs = split_dialogue("林晴：今晚的雨很大——陈小满：订单还在路上——旁白：两人沉默");
        assert_eq!(segs.len(), 3);
        assert_eq!(segs[0], DialogueSegment { index: 1, speaker: "林晴".into(), text: "今晚的雨很大".into() });
        assert_eq!(segs[1], DialogueSegment { index: 2, speaker: "陈小满".into(), text: "订单还在路上".into() });
        assert_eq!(segs[2].speaker, "旁白");
        assert_eq!(segs[2].text, "两人沉默");
        assert_eq!(split_dialogue("  ").len(), 0);
    }

    #[test]
    fn split_dialogue_handles_colons_quotes_and_narration() {
        let segs = split_dialogue("「林晴」:「别走」\n没有冒号的一句旁白");
        assert_eq!(segs.len(), 2);
        assert_eq!(segs[0].speaker, "林晴");
        assert_eq!(segs[0].text, "别走");
        assert_eq!(segs[1].speaker, "旁白");
        // 正文里出现冒号但前缀过长，不误判成角色
        let s = split_dialogue("他忽然想起那句话：今晚的雨很大，订单还在路上，谁也没再开口");
        assert_eq!(s.len(), 1);
        assert_eq!(s[0].speaker, "旁白");
    }

    #[test]
    fn expression_support_disabled_by_default_with_explicit_note() {
        for extra in ["", "   ", "{}", "{\"base\":\"x\"}"] {
            let s = expression_support(extra);
            assert!(!s.enabled, "{extra}");
            assert!(s.note.contains("仅记录、不下发"));
            assert_eq!(expression_fields(&s, "平静", Some(1.0), "低沉"), json!({}));
        }
        assert!(expression_note(&expression_support(""), &json!({}), "愤怒", Some(2.0)).contains("情绪「愤怒」"));
    }

    #[test]
    fn expression_support_enabled_with_custom_fields() {
        let s = expression_support(
            r#"{"tts_expression":true,"tts_emotion_field":"emo","tts_pitch_field":"pi","tts_style_field":"tone"}"#,
        );
        assert!(s.enabled);
        assert_eq!(s.emotion_field, "emo");
        assert_eq!(s.pitch_field, "pi");
        assert_eq!(s.style_field.as_deref(), Some("tone"));
        let f = expression_fields(&s, "焦急", Some(1.5), "压低");
        assert_eq!(f["emo"], "焦急");
        assert_eq!(f["pi"], 1.5);
        assert_eq!(f["tone"], "压低");
        assert!(expression_note(&s, &f, "焦急", Some(1.5)).contains("已下发"));
    }

    #[test]
    fn expression_fields_skip_empty_values_and_clamp_pitch() {
        let s = expression_support(r#"{"tts_expression":"true"}"#);
        assert_eq!(s.emotion_field, "emotion");
        assert_eq!(s.pitch_field, "pitch");
        assert_eq!(expression_fields(&s, "", None, ""), json!({}));
        let f = expression_fields(&s, "  平静  ", Some(99.0), "  ");
        assert_eq!(f["emotion"], "平静");
        assert_eq!(f["pitch"], 12.0);
        assert!(f.get("style").is_none());
    }

    #[test]
    fn first_emotion_and_timeline() {
        assert_eq!(first_emotion("强撑镇定 → 崩不住"), "强撑镇定");
        assert_eq!(first_emotion("平静"), "平静");
        assert_eq!(first_emotion(""), "");
        assert_eq!(timeline(&[1.2, 2.0, 0.8]), vec![(0.0, 1.2), (1.2, 3.2), (3.2, 4.0)]);
    }
}
