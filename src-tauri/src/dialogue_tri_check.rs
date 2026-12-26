//! NF-06 台词-字幕-配音三方对齐表（PRD 7.4，最小可用版）。
//!
//! 一张表按**镜头逐行**并列三列：
//! - **台词**：`shot.dialogue`（分句后的正文列表）
//! - **字幕**：`episode.subtitle_axis_json` 里已保存的人工 cue（没有则按 `subtitle_axis`
//!   的自动派生口径取；字幕列为空表示还没出字幕轴）
//! - **配音**：`shot.audio_tracks` 里 G-20 逐句留痕的 `text`（没有配音留痕 → 空）
//!
//! 比对口径（确定性、纯本地、不调外部模型）：
//! - 逐行比较三列规范化文本（去空白 + 去常见标点 + 全角半角归一）；
//! - 任一列与另一列不一致 → 该行标记 `mismatch`，并在 `diff` 里列出差异类型
//!   （台词↔字幕 / 台词↔配音 / 字幕↔配音）；缺席一列也会被标红（如改了台词没重配音）。
//!
//! 只读：本模块不写任何表，纯函数 `rows_of` 供单测与命令共用。

use serde_json::{json, Value};
use tauri::State;

use crate::db::{self, Db};

pub const FORMAT: &str = "f2studio.dialogue_tri_check";
pub const VERSION: u32 = 1;

fn text(v: &Value, k: &str) -> String {
    v.get(k)
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .trim()
        .to_string()
}

/// 规范化：去掉空白、常见中英文标点与成对引号，规避「多了个句号/引号就标红」的假告警。
pub fn normalize(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for ch in s.chars() {
        // 全角字母/数字/符号 → 半角（全角标点也一并转半角）
        let half = if ('\u{FF01}'..='\u{FF5E}').contains(&ch) {
            char::from_u32(ch as u32 - 0xFEE0).unwrap_or(ch)
        } else {
            ch
        };
        if half.is_whitespace() {
            continue;
        }
        let drop = matches!(
            half,
            '.' | ',' | '!' | '?' | ';' | ':' | '"' | '\'' | '(' | ')' | '-' | '~'
                | '。' | '，' | '、' | '！' | '？' | '；' | '：' | '“' | '”' | '‘' | '’'
                | '（' | '）' | '《' | '》' | '「' | '」' | '『' | '』' | '…' | '—' | '·'
        );
        if drop {
            continue;
        }
        out.push(half);
    }
    out
}

/// 台词分句（与 subtitle_axis 的自动派生同口径：`——` 分句、去角色前缀）。
pub fn dialogue_lines(shot: &Value) -> Vec<String> {
    let raw = text(shot, "dialogue");
    if raw.trim().is_empty() {
        return Vec::new();
    }
    crate::voiceexpr::split_dialogue(&raw)
        .into_iter()
        .map(|seg| seg.text)
        .filter(|t| !t.trim().is_empty())
        .collect()
}

struct VoiceTrack {
    text: String,
    start_sec: Option<f64>,
    end_sec: Option<f64>,
}

fn voice_tracks(shot: &Value) -> Vec<VoiceTrack> {
    let raw = text(shot, "audio_tracks");
    if raw.is_empty() {
        return Vec::new();
    }
    let Ok(doc) = serde_json::from_str::<Value>(&raw) else {
        return Vec::new();
    };
    let Some(rows) = doc.get("tracks").and_then(|v| v.as_array()) else {
        return Vec::new();
    };
    rows.iter()
        .filter_map(|t| {
            let txt = t.get("text").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
            if txt.is_empty() {
                return None;
            }
            Some(VoiceTrack {
                text: txt,
                start_sec: t.get("start_sec").and_then(|v| v.as_f64()),
                end_sec: t.get("end_sec").and_then(|v| v.as_f64()),
            })
        })
        .collect()
}

/// 读本集全部台词句子（按镜号升序、软删镜头跳过）。
fn dialogue_rows(shots: &[Value]) -> Vec<Value> {
    let mut out: Vec<Value> = Vec::new();
    for s in shots {
        if !text(s, "deleted_at").is_empty() {
            continue;
        }
        let sid = text(s, "id");
        for line in dialogue_lines(s) {
            out.push(json!({
                "shot_id": sid,
                "text": line,
            }));
        }
    }
    out
}

/// 读本集字幕句子（优先已保存的人工轴，否则按 subtitle_axis 自动派生）。
fn subtitle_rows(conn: &rusqlite::Connection, episode_id: &str) -> (Vec<Value>, String) {
    // 已保存人工轴：直接读 episode.subtitle_axis_json
    if let Ok(ep) = db::get_by_id(conn, "episode", episode_id) {
        let raw = ep.get("subtitle_axis_json").and_then(|v| v.as_str()).unwrap_or("");
        if !raw.trim().is_empty() {
            if let Ok(doc) = serde_json::from_str::<Value>(raw) {
                if let Some(cues) = doc.get("cues").and_then(|v| v.as_array()) {
                    let rows: Vec<Value> = cues
                        .iter()
                        .filter_map(|c| {
                            let t = c.get("text").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
                            if t.is_empty() {
                                return None;
                            }
                            Some(json!({
                                "shot_id": c.get("shot_id").and_then(|v| v.as_str()).unwrap_or(""),
                                "text": t,
                            }))
                        })
                        .collect();
                    if !rows.is_empty() {
                        return (rows, "saved".into());
                    }
                }
            }
        }
    }
    // 否则按自动派生口径
    match crate::subtitle_axis::derive_cues(conn, episode_id) {
        Ok(cues) => {
            let rows: Vec<Value> = cues
                .into_iter()
                .filter_map(|c| {
                    let t = c.text.trim().to_string();
                    if t.is_empty() {
                        return None;
                    }
                    Some(json!({
                        "shot_id": c.shot_id,
                        "text": t,
                    }))
                })
                .collect();
            (rows, "derived".into())
        }
        Err(_) => (Vec::new(), "derived".into()),
    }
}

/// 读本集配音句子（`audio_tracks` 逐句留痕）。
fn voice_rows(shots: &[Value]) -> Vec<Value> {
    let mut out: Vec<Value> = Vec::new();
    for s in shots {
        if !text(s, "deleted_at").is_empty() {
            continue;
        }
        let sid = text(s, "id");
        for t in voice_tracks(s) {
            out.push(json!({
                "shot_id": sid,
                "text": t.text,
                "start_sec": t.start_sec,
                "end_sec": t.end_sec,
            }));
        }
    }
    out
}

/// 差异类型（确定性枚举）。
const DIFF_LABEL: [(&str, &str); 5] = [
    ("dialogue_stale", "台词改了，字幕 / 配音没跟上"),
    ("subtitle_stale", "字幕改了，台词 / 配音没跟上"),
    ("voice_stale", "配音改了，台词 / 字幕没跟上"),
    ("missing_subtitle", "台词有，字幕还没出"),
    ("missing_voice", "台词有，配音还没录"),
];

fn diff_label(code: &str) -> &'static str {
    DIFF_LABEL
        .iter()
        .find(|(c, _)| *c == code)
        .map(|(_, l)| *l)
        .unwrap_or("三列不一致")
}

/// 纯函数：按镜头把三列句子并成一张对齐表。
///
/// 入参是三份已抽好的句子列表（各含 `shot_id` / `text`），这样单测不依赖数据库；
/// 命令层负责把库里数据抽成这三个列表。
pub fn rows_of(dialogue: &[Value], subtitle: &[Value], voice: &[Value]) -> Vec<Value> {
    // 按镜头分组，保持插入顺序（台词句序即镜内顺序）
    let mut shot_order: Vec<String> = Vec::new();
    let mut d_by: std::collections::HashMap<String, Vec<String>> = std::collections::HashMap::new();
    let mut s_by: std::collections::HashMap<String, Vec<String>> = std::collections::HashMap::new();
    let mut v_by: std::collections::HashMap<String, Vec<String>> = std::collections::HashMap::new();
    for (src, key) in [(dialogue, 0usize), (subtitle, 1), (voice, 2)] {
        for item in src {
            let sid = text(item, "shot_id");
            let txt = text(item, "text");
            if sid.is_empty() && txt.is_empty() {
                continue;
            }
            if !shot_order.contains(&sid) {
                shot_order.push(sid.clone());
            }
            let bucket = match key {
                0 => d_by.entry(sid.clone()).or_default(),
                1 => s_by.entry(sid.clone()).or_default(),
                _ => v_by.entry(sid.clone()).or_default(),
            };
            bucket.push(txt);
        }
    }
    let mut out: Vec<Value> = Vec::new();
    for sid in shot_order {
        let d = d_by.get(&sid).cloned().unwrap_or_default();
        let s = s_by.get(&sid).cloned().unwrap_or_default();
        let v = v_by.get(&sid).cloned().unwrap_or_default();
        let maxn = d.len().max(s.len()).max(v.len());
        for i in 0..maxn {
            let dt = d.get(i).cloned().unwrap_or_default();
            let st = s.get(i).cloned().unwrap_or_default();
            let vt = v.get(i).cloned().unwrap_or_default();
            let mut diffs: Vec<String> = Vec::new();
            let dn = normalize(&dt);
            let sn = normalize(&st);
            let vn = normalize(&vt);
            // 台词 ↔ 字幕
            if !dt.is_empty() && st.is_empty() {
                diffs.push("missing_subtitle".to_string());
            } else if dn != sn && !(dt.is_empty() && st.is_empty()) {
                diffs.push(if st.is_empty() { "missing_subtitle".to_string() } else { "dialogue_stale".to_string() });
            }
            // 台词 ↔ 配音
            if !dt.is_empty() && vt.is_empty() {
                diffs.push("missing_voice".to_string());
            } else if dn != vn && !(dt.is_empty() && vt.is_empty()) {
                diffs.push(if vt.is_empty() { "missing_voice".to_string() } else { "voice_stale".to_string() });
            }
            // 字幕 ↔ 配音（只在两者都存在时比较）
            if !sn.is_empty() && !vn.is_empty() && sn != vn {
                let code = if dn == sn { "voice_stale" } else if dn == vn { "subtitle_stale" } else { "dialogue_stale" };
                if !diffs.contains(&code.to_string()) {
                    diffs.push(code.to_string());
                }
            }
            // 去重保持稳定顺序
            let mut uniq: Vec<String> = Vec::new();
            for c in diffs {
                if !uniq.contains(&c) {
                    uniq.push(c);
                }
            }
            let mismatch = !uniq.is_empty();
            out.push(json!({
                "shot_id": sid,
                "line_no": i + 1,
                "dialogue": dt,
                "subtitle": st,
                "voice": vt,
                "mismatch": mismatch,
                "diffs": uniq.iter().map(|c| diff_code_json(c)).collect::<Vec<_>>(),
                "label": if mismatch { uniq.iter().map(|c| diff_label(c)).collect::<Vec<_>>().join("；") } else { String::new() },
            }));
        }
    }
    out
}

fn diff_code_json(code: &str) -> Value {
    json!({
        "code": code,
        "label": diff_label(code),
    })
}

/// 汇总：总行数 / 不一致行数 / 各差异类型计数。
pub fn summary_of(rows: &[Value]) -> Value {
    let total = rows.len();
    let mut mismatch_rows = 0usize;
    let mut counts: std::collections::BTreeMap<String, usize> = std::collections::BTreeMap::new();
    for r in rows {
        if r.get("mismatch").and_then(|v| v.as_bool()).unwrap_or(false) {
            mismatch_rows += 1;
        }
        if let Some(arr) = r.get("diffs").and_then(|v| v.as_array()) {
            for d in arr {
                let code = text(d, "code");
                if !code.is_empty() {
                    *counts.entry(code).or_insert(0) += 1;
                }
            }
        }
    }
    let by_code: Vec<Value> = counts
        .iter()
        .map(|(code, n)| json!({ "code": code, "label": diff_label(code), "count": n }))
        .collect();
    json!({
        "total": total,
        "synced": total - mismatch_rows,
        "mismatch": mismatch_rows,
        "by_code": by_code,
    })
}

/// 命令：台词-字幕-配音三方对齐表（只读，纯本地）。
#[tauri::command(rename_all = "snake_case")]
pub fn dialogue_tri_check(state: State<'_, Db>, episode_id: String) -> Result<Value, String> {
    let eid = episode_id.trim().to_string();
    if eid.is_empty() {
        return Err("episode_id 不能为空".into());
    }
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let shots = db::list(&conn, "shot", Some("episode_id"), Some(&eid))?;
    let d = dialogue_rows(&shots);
    let (s, subtitle_source) = subtitle_rows(&conn, &eid);
    let v = voice_rows(&shots);
    let rows = rows_of(&d, &s, &v);
    let summary = summary_of(&rows);
    Ok(json!({
        "ok": true,
        "episode_id": eid,
        "subtitle_source": subtitle_source,
        "rows": rows,
        "summary": summary,
        "format": FORMAT,
        "version": VERSION,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn it(shot: &str, text: &str) -> Value {
        json!({"shot_id": shot, "text": text})
    }

    #[test]
    fn normalize_strips_punct_and_space_and_width() {
        assert_eq!(normalize("今晚的雨很大。"), "今晚的雨很大");
        assert_eq!(normalize(" 今晚 的雨 很大 "), "今晚的雨很大");
        assert_eq!(normalize("ＡＢＣ１２３"), "ABC123");
        assert_eq!(normalize("「别走」"), "别走");
        // 标点差异不判不一致
        let rows = rows_of(&[it("s1", "你好，世界！")], &[it("s1", "你好世界")], &[it("s1", "你好世界。")]);
        assert_eq!(rows[0]["mismatch"], false);
    }

    #[test]
    fn triple_equal_rows_are_synced() {
        let rows = rows_of(
            &[it("s1", "今晚的雨很大"), it("s1", "我先走了")],
            &[it("s1", "今晚的雨很大"), it("s1", "我先走了")],
            &[it("s1", "今晚的雨很大"), it("s1", "我先走了")],
        );
        assert_eq!(rows.len(), 2);
        for r in &rows {
            assert_eq!(r["mismatch"], false, "三列一致不应标红");
            assert_eq!(r["label"], "");
        }
        let sum = summary_of(&rows);
        assert_eq!(sum["total"], 2);
        assert_eq!(sum["mismatch"], 0);
        assert_eq!(sum["synced"], 2);
    }

    #[test]
    fn dialogue_changed_marks_stale_against_subtitle_and_voice() {
        // 台词改了，字幕与配音还是旧句 → 标红 dialogue_stale（两边都相对台词旧）
        let rows = rows_of(
            &[it("s1", "今晚的雨很大")],
            &[it("s1", "今晚的雨很大啊")],
            &[it("s1", "今晚的雨很大啊")],
        );
        assert_eq!(rows[0]["mismatch"], true);
        let codes: Vec<&str> = rows[0]["diffs"].as_array().unwrap().iter().map(|d| d["code"].as_str().unwrap()).collect();
        assert!(codes.contains(&"dialogue_stale"), "应标出台词相对字幕/配音不一致: {codes:?}");
        assert!(rows[0]["label"].as_str().unwrap().contains("台词改了"));
    }

    #[test]
    fn subtitle_changed_marks_subtitle_stale() {
        // 字幕被改，台词与配音一致 → subtitle_stale
        let rows = rows_of(
            &[it("s1", "今晚的雨很大")],
            &[it("s1", "今晚的雨不大了")],
            &[it("s1", "今晚的雨很大")],
        );
        let codes: Vec<&str> = rows[0]["diffs"].as_array().unwrap().iter().map(|d| d["code"].as_str().unwrap()).collect();
        assert!(codes.contains(&"subtitle_stale"), "字幕被改应标 subtitle_stale: {codes:?}");
    }

    #[test]
    fn voice_changed_marks_voice_stale() {
        // 配音被改，台词与字幕一致 → voice_stale
        let rows = rows_of(
            &[it("s1", "今晚的雨很大")],
            &[it("s1", "今晚的雨很大")],
            &[it("s1", "今晚的雨很小")],
        );
        let codes: Vec<&str> = rows[0]["diffs"].as_array().unwrap().iter().map(|d| d["code"].as_str().unwrap()).collect();
        assert!(codes.contains(&"voice_stale"), "配音被改应标 voice_stale: {codes:?}");
    }

    #[test]
    fn missing_subtitle_or_voice_marks_diffs() {
        // 台词有、字幕没出（字幕列空）
        let rows = rows_of(&[it("s1", "台词一句")], &[], &[it("s1", "台词一句")]);
        let codes: Vec<&str> = rows[0]["diffs"].as_array().unwrap().iter().map(|d| d["code"].as_str().unwrap()).collect();
        assert!(codes.contains(&"missing_subtitle"), "缺字幕应标红: {codes:?}");
        // 台词有、配音没录（配音列空）
        let rows = rows_of(&[it("s1", "台词一句")], &[it("s1", "台词一句")], &[]);
        let codes: Vec<&str> = rows[0]["diffs"].as_array().unwrap().iter().map(|d| d["code"].as_str().unwrap()).collect();
        assert!(codes.contains(&"missing_voice"), "缺配音应标红: {codes:?}");
        // 台词改了、配音还没重录：多出来的台词行 → 有台词无配音无字幕
        let rows = rows_of(
            &[it("s1", "第一句"), it("s1", "第二句")],
            &[it("s1", "第一句")],
            &[it("s1", "第一句")],
        );
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0]["mismatch"], false);
        assert_eq!(rows[1]["mismatch"], true);
        let codes: Vec<&str> = rows[1]["diffs"].as_array().unwrap().iter().map(|d| d["code"].as_str().unwrap()).collect();
        assert!(codes.contains(&"missing_subtitle") && codes.contains(&"missing_voice"));
    }

    #[test]
    fn summary_counts_by_code() {
        let rows = rows_of(
            &[it("s1", "甲"), it("s1", "乙"), it("s2", "丙")],
            &[it("s1", "甲"), it("s1", "乙啊"), it("s2", "丙")],
            &[it("s1", "甲"), it("s1", "乙啊"), it("s2", "丙差")],
        );
        let sum = summary_of(&rows);
        assert_eq!(sum["total"], 3);
        assert_eq!(sum["mismatch"], 2);
        assert_eq!(sum["synced"], 1);
        let by = sum["by_code"].as_array().unwrap();
        assert!(by.iter().any(|x| x["code"] == "dialogue_stale" || x["code"] == "subtitle_stale" || x["code"] == "voice_stale"));
    }
}
