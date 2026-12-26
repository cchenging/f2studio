// G-30 观众视角预演：对成片脚本做纯本地启发式评估，输出评分与中文改进建议。
// 不调外部模型、不新增依赖；与前端 src/lib/audiencePreview.ts 同口径。

use serde_json::{json, Value};

const HOOK_Q: &[&str] = &["？", "?", "吗", "为什么", "怎么", "谁", "是不是", "凭什么", "哪来"];
const HOOK_CONFLICT: &[&str] = &[
    "但", "却", "突然", "竟然", "居然", "被", "追", "杀", "背叛", "反转", "危机", "失控", "逼", "打", "抢", "夺", "消失", "威胁",
];
const HOOK_NUMBER: &[&str] = &["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "一", "二", "三", "十", "百", "千", "万", "亿", "年", "天", "秒"];
const HOOK_SUSPENSE: &[&str] = &[
    "秘密", "真相", "原来", "没人", "背后", "谜", "到底", "隐", "暗", "失踪", "不该", "不可能", "第一次", "最后一次", "竟然",
];
const ENDING_HOOK: &[&str] = &[
    "？", "?", "下集", "待续", "未完", "究竟", "会怎样", "为什么", "竟", "居然", "原来", "真相", "秘密", "反转", "猜", "关注", "评论", "下一秒", "还没",
];
const FLAT_ENDING: &[&str] = &["剧终", "完", "结束", "就此结束", "平静地"];
const OVERLONG_SEC: f64 = 8.0;
const TARGET_3S_CHARS: f64 = 26.0;

fn round1(v: f64) -> f64 {
    (v * 10.0).round() / 10.0
}

fn clean(s: &str) -> String {
    s.chars().filter(|c| !c.is_whitespace()).collect()
}

fn hits(s: &str, words: &[&str]) -> Vec<String> {
    words.iter().filter(|w| s.contains(**w)).map(|w| (*w).to_string()).collect()
}

fn lines_of(script: &str) -> Vec<String> {
    script
        .split(|c| c == '\n' || c == '。' || c == '！' || c == '？' || c == ';' || c == '；')
        .map(|l| l.trim().trim_start_matches(|c| c == '-' || c == '*' || c == '#' || c == '[').trim())
        .filter(|l| !l.is_empty())
        .map(|l| l.to_string())
        .collect()
}

/// 无分镜表时按剧本行本地估时（与前端 shots.ts 的 estimateDuration 同口径）。
fn shots_from_script(script: &str) -> Vec<Value> {
    let mut out = Vec::new();
    let mut idx = 0;
    for line in lines_of(script) {
        let c = clean(&line);
        let chars = c.chars().count() as f64;
        let by_speech = if c.contains('：') || c.contains(':') { chars / 4.2 } else { 0.0 };
        let raw = by_speech.max(if chars > 0.0 { 2.6 } else { 1.8 });
        let dur = raw.max(1.5).min(8.0) * 2.0;
        idx += 1;
        out.push(json!({"index_no": idx, "description": line, "dialogue": "", "duration_sec": round1(dur / 2.0)}));
    }
    out
}

fn norm_shots(shots: &[Value]) -> Vec<(usize, String, f64)> {
    let mut out = Vec::new();
    for (i, s) in shots.iter().enumerate() {
        let no = s.get("index_no").and_then(|v| v.as_u64()).map(|v| v as usize).unwrap_or(i + 1);
        let text = format!(
            "{} {}",
            s.get("description").and_then(|v| v.as_str()).unwrap_or(""),
            s.get("dialogue").and_then(|v| v.as_str()).unwrap_or("")
        );
        let audio = s.get("audio_duration").and_then(|v| v.as_f64()).unwrap_or(0.0);
        let dur = if audio > 0.0 {
            (audio + 0.15).clamp(0.5, 30.0)
        } else {
            s.get("duration_sec")
                .and_then(|v| v.as_f64())
                .unwrap_or(5.0)
                .clamp(0.5, 12.0)
        };
        out.push((no, text, dur));
    }
    out
}

/// 钩子强度：首句疑问 / 冲突 / 数字 / 悬念词命中。
fn hook_eval(first: &str) -> Value {
    let q = hits(first, HOOK_Q);
    let conflict = hits(first, HOOK_CONFLICT);
    let number = hits(first, HOOK_NUMBER);
    let suspense = hits(first, HOOK_SUSPENSE);
    let kinds = [!q.is_empty(), !conflict.is_empty(), !number.is_empty(), !suspense.is_empty()]
        .iter()
        .filter(|x| **x)
        .count();
    let chars = clean(first).chars().count() as f64;
    let brevity = if chars > 0.0 && chars <= 32.0 { 12.0 } else if chars <= 50.0 { 5.0 } else { 0.0 };
    let score = (25 + kinds as i32 * 17) as f64 + brevity;
    let score = score.clamp(0.0, 100.0);
    let mut advice = Vec::new();
    if q.is_empty() {
        advice.push("首句加一个反问或悬念提问，给观众一个必须看下去的理由".to_string());
    }
    if conflict.is_empty() {
        advice.push("把冲突前置到第一句：用「但 / 却 / 突然 / 竟然」制造反转或危机".to_string());
    }
    if number.is_empty() {
        advice.push("塞入一个具体数字（时间 / 金额 / 人数），比形容词更抓眼球".to_string());
    }
    if suspense.is_empty() {
        advice.push("埋一个信息缺口（真相 / 秘密 / 背后 / 没人知道），不要在开场交代太满".to_string());
    }
    if brevity == 0.0 {
        advice.push("首句压到 32 字以内，开场信息别铺太满".to_string());
    }
    json!({
        "score": round1(score),
        "hits": {"question": q, "conflict": conflict, "number": number, "suspense": suspense},
        "advice": advice,
    })
}

/// 前 3 秒信息量：字数与镜头切换密度。
fn opening_eval(shots: &[(usize, String, f64)]) -> Value {
    let mut text = String::new();
    let mut cuts = 0usize;
    let mut elapsed = 0.0_f64;
    for (_, t, d) in shots {
        // 前 3 秒覆盖到的镜头；至少取 2 镜以便评估切镜密度（短开场也能给建议）
        if elapsed >= 3.0 && cuts >= 2 {
            break;
        }
        text.push_str(t);
        cuts += 1;
        elapsed += *d;
    }
    let chars = clean(&text).chars().count();
    let density = chars as f64 / 3.0;
    let char_score = if density >= 5.0 && density <= 14.0 {
        60.0_f64
    } else if density >= 3.0 && density <= 18.0 {
        45.0
    } else if density < 3.0 {
        25.0
    } else {
        35.0
    };
    let cut_score = if cuts >= 2 && cuts <= 3 {
        40.0
    } else if cuts == 1 {
        28.0
    } else {
        18.0
    };
    let score = (char_score + cut_score).clamp(0.0, 100.0);
    let mut advice = Vec::new();
    if density < 5.0 {
        advice.push("前 3 秒信息偏空：把关键动作或台词提到开场，控制在 15–40 字".to_string());
    } else if density > 14.0 {
        advice.push("前 3 秒台词过密：压缩到 40 字以内，给画面留呼吸".to_string());
    }
    if cuts < 2 {
        advice.push("前 3 秒只有一个镜头：加一次快切（2 镜/3 秒）提高开场节奏".to_string());
    } else if cuts > 3 {
        advice.push("前 3 秒切得太碎：合并到 2–3 镜，别让观众来不及读信息".to_string());
    }
    json!({
        "score": round1(score),
        "chars": chars,
        "cuts": cuts,
        "text": text.chars().take(80).collect::<String>(),
        "advice": advice,
    })
}

/// 节奏：各镜时长方差与超长镜标记（>8s）。
fn pace_eval(shots: &[(usize, String, f64)]) -> Value {
    let n = shots.len();
    if n == 0 {
        return json!({"score": 0.0, "variance": 0.0, "overlong_shots": [], "advice": ["还没有镜头：先拆镜再评估节奏"]});
    }
    let mean = shots.iter().map(|x| x.2).sum::<f64>() / n as f64;
    let variance = shots.iter().map(|x| (x.2 - mean) * (x.2 - mean)).sum::<f64>() / n as f64;
    let sd = variance.sqrt();
    let overlong: Vec<Value> = shots
        .iter()
        .filter(|x| x.2 > OVERLONG_SEC)
        .map(|x| json!({"shot_no": format!("S{:02}", x.0), "duration_sec": round1(x.2)}))
        .collect();
    let mut score = 100.0 - (sd - 1.2).max(0.0) * 14.0 - overlong.len() as f64 * 12.0;
    if mean > 7.0 {
        score -= (mean - 7.0) * 6.0;
    }
    let score = score.clamp(0.0, 100.0);
    let mut advice = Vec::new();
    if !overlong.is_empty() {
        advice.push(format!("标记 {} 个超长镜（>8s）：拆成两镜或压短台词", overlong.len()));
    }
    if sd > 2.0 {
        advice.push("镜头时长忽长忽短：把 majority 镜控制在 3–6s，单镜差异不超过 2s".to_string());
    }
    if mean > 7.0 {
        advice.push("平均镜长偏慢：每 3–4 秒给一次画面或信息变化".to_string());
    }
    if advice.is_empty() {
        advice.push("节奏稳定：保持当前镜长分布，重点打磨钩子与结尾".to_string());
    }
    json!({
        "score": round1(score),
        "mean_sec": round1(mean),
        "variance": round1(variance),
        "overlong_shots": overlong,
        "advice": advice,
    })
}

/// 结尾引导：末句是否留钩子 / 互动引导，避免平淡收尾。
fn ending_eval(script: &str) -> Value {
    let ls = lines_of(script);
    let tail = ls.iter().rev().take(2).cloned().collect::<Vec<_>>().join(" ");
    let hook = hits(&tail, ENDING_HOOK);
    let flat = hits(&tail, FLAT_ENDING);
    let mut score = 25.0 + hook.len() as f64 * 25.0;
    if flat.iter().any(|w| w == "剧终" || w == "完" || w == "结束") && hook.is_empty() {
        score = 15.0;
    }
    let score = score.clamp(0.0, 100.0);
    let mut advice = Vec::new();
    if hook.is_empty() {
        advice.push("结尾留一个未解疑问或下集悬念（「究竟…」「下一秒…」）".to_string());
        advice.push("加一句互动引导：让观众猜后续或评论立场".to_string());
    }
    if !flat.is_empty() {
        advice.push("避免「剧终 / 完」式平收：把最后一镜停在悬念动作上".to_string());
    }
    json!({"score": round1(score), "hits": hook, "flat": flat, "advice": advice})
}

/// 纯函数评估：script 为成片脚本，shots 可传镜头表（空则从脚本本地估时）。
pub fn evaluate_value(script: &str, shots: &[Value]) -> Value {
    let script = script.trim();
    let norm = if shots.is_empty() {
        shots_from_script(script)
    } else {
        shots.to_vec()
    };
    let norm = norm_shots(&norm);
    let first = lines_of(script).into_iter().next().unwrap_or_default();
    let hook = hook_eval(&first);
    let opening = opening_eval(&norm);
    let pace = pace_eval(&norm);
    let ending = ending_eval(script);
    let total = round1(
        hook["score"].as_f64().unwrap_or(0.0) * 0.35
            + opening["score"].as_f64().unwrap_or(0.0) * 0.25
            + pace["score"].as_f64().unwrap_or(0.0) * 0.20
            + ending["score"].as_f64().unwrap_or(0.0) * 0.20,
    );
    let grade = if total >= 80.0 {
        "优秀"
    } else if total >= 65.0 {
        "良好"
    } else if total >= 50.0 {
        "及格"
    } else {
        "待改"
    };
    let mut suggestions: Vec<String> = Vec::new();
    for src in [&hook, &opening, &pace, &ending] {
        if let Some(arr) = src["advice"].as_array() {
            for a in arr {
                if let Some(s) = a.as_str() {
                    if !suggestions.iter().any(|x| x == s) {
                        suggestions.push(s.to_string());
                    }
                }
            }
        }
    }
    let top: Vec<String> = suggestions.into_iter().take(3).collect();
    json!({
        "total": total,
        "grade": grade,
        "shot_count": norm.len(),
        "hook": hook,
        "opening_3s": opening,
        "pace": pace,
        "ending": ending,
        "suggestions": top,
        "disclaimer": "本地启发式预演，非观众实测；仅供生成前自查",
    })
}

#[tauri::command(rename_all = "snake_case")]
pub fn audience_preview(script: String, shots: Option<Vec<Value>>) -> Result<Value, String> {
    if script.trim().is_empty() && shots.as_ref().map(|v| v.is_empty()).unwrap_or(true) {
        return Err("脚本为空，无法预演".into());
    }
    Ok(evaluate_value(&script, shots.as_deref().unwrap_or(&[])))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hook_hits_four_signals() {
        let v = hook_eval("为什么凌晨三点，他竟然还活着？只剩最后 10 秒，真相没人知道。");
        assert_eq!(v["hits"]["question"].as_array().unwrap().len() > 0, true);
        assert_eq!(v["hits"]["conflict"].as_array().unwrap().len() > 0, true);
        assert_eq!(v["hits"]["number"].as_array().unwrap().len() > 0, true);
        assert_eq!(v["hits"]["suspense"].as_array().unwrap().len() > 0, true);
        assert!(v["score"].as_f64().unwrap() >= 80.0);
    }

    #[test]
    fn flat_hook_produces_advice() {
        let v = hook_eval("小明早上起床，吃了早餐，去上学。");
        assert!(v["score"].as_f64().unwrap() < 50.0);
        assert!(v["advice"].as_array().unwrap().len() >= 3);
    }

    #[test]
    fn opening_3s_counts_chars_and_cuts() {
        let shots = vec![
            json!({"index_no":1,"description":"门突然被撞开","duration_sec":1.0}),
            json!({"index_no":2,"description":"他手里的箱子裂开，露出一份秘密文件","duration_sec":1.0}),
            json!({"index_no":3,"description":"慢镜头里时钟指向三点","duration_sec":1.0}),
        ];
        let v = opening_eval(&norm_shots(&shots));
        assert_eq!(v["cuts"], json!(3));
        assert!(v["chars"].as_u64().unwrap() > 10);
        assert!(v["score"].as_f64().unwrap() >= 85.0);
    }

    #[test]
    fn pace_marks_overlong_and_penalizes_variance() {
        let uniform = vec![
            json!({"index_no":1,"duration_sec":4.0}),
            json!({"index_no":2,"duration_sec":4.5}),
            json!({"index_no":3,"duration_sec":4.0}),
        ];
        let uneven = vec![
            json!({"index_no":1,"duration_sec":1.5}),
            json!({"index_no":2,"duration_sec":11.0}),
            json!({"index_no":3,"duration_sec":2.0}),
        ];
        let a = pace_eval(&norm_shots(&uniform));
        let b = pace_eval(&norm_shots(&uneven));
        assert_eq!(b["overlong_shots"].as_array().unwrap().len(), 1);
        assert_eq!(b["overlong_shots"][0]["shot_no"], json!("S02"));
        assert!(a["score"].as_f64().unwrap() > b["score"].as_f64().unwrap());
    }

    #[test]
    fn ending_hooks_and_flat_endings() {
        let good = ending_eval("他推开门，发现座位上坐着另一个自己。这到底是怎么回事？下集揭晓。");
        let flat = ending_eval("他推开门，然后剧终。");
        assert!(good["score"].as_f64().unwrap() > flat["score"].as_f64().unwrap());
    }

    #[test]
    fn evaluate_full_is_deterministic_and_returns_three_suggestions() {
        let s = "为什么他会在凌晨三点回来？门被撞开，只剩 10 秒。\n他掏出秘密文件，真相没人知道。\n镜头切到空房间。\n究竟是谁关掉了灯？下集待续。";
        let a = evaluate_value(s, &[]);
        let b = evaluate_value(s, &[]);
        assert_eq!(a, b);
        assert_eq!(a["suggestions"].as_array().unwrap().len(), 3);
        assert!(a["total"].as_f64().unwrap() >= 0.0 && a["total"].as_f64().unwrap() <= 100.0);
    }
}
