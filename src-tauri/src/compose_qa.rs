//! NF-14 成片质量自检报告（PRD 7.4）：渲染后用 ffprobe / ffmpeg 自动输出质检报告。
//!
//! 四项检查，逐项可跳转（时间点 + 工作区）：
//! - 时长：ffprobe 实测时长 vs 时间轴预期时长（`subtitle_axis::total_sec` 同口径），偏差过大报警；
//! - 黑帧：`ffmpeg -vf blackdetect` 检测纯黑片段；
//! - 静音段：`ffmpeg -af silencedetect` 检测长时间静音（首尾留白 / 中间断音）；
//! - 字幕越界：复用 `subtitle_axis` 的逐句时间轴，挑出超片尾 / 负起点 / 重叠 / 过短 / 过长的句子。
//!
//! 全部复用现有 `media::ffmpeg_bin()` / `media::ffprobe_bin()` 与字幕对轴口径；
//! 纯本地、不调外部模型、不新增依赖、只读不写库。

use crate::db::{self, Db};
use serde_json::{json, Value};
use std::path::Path;
use std::process::Command;
use tauri::State;

pub const FORMAT: &str = "f2studio.compose_qa";
pub const VERSION: u32 = 1;

/// 黑帧最短持续秒数（更短的闪黑不算问题）。
const BLACK_MIN_SEC: f64 = 0.4;
/// 黑帧像素亮度阈值（ffmpeg 默认值，压低一点减少误报）。
const BLACK_PIXEL_TH: &str = "0.10";
/// 静音最短持续秒数（更短的停顿是正常换气）。
const SILENCE_MIN_SEC: f64 = 1.5;
/// 静音音量阈值（dB）。
const SILENCE_NOISE_DB: &str = "-35dB";
/// 时长偏差报警阈值（秒）：ffprobe 实测与时间轴预期差多少算「对不上」。
const DURATION_TOLERANCE_SEC: f64 = 1.0;
/// 字幕比片尾长出多少算越界（与 subtitle_axis::END_TOLERANCE 同口径）。
const SUB_END_TOLERANCE: f64 = 0.5;
/// 单句字幕过短 / 过长的判定（秒）。
const SUB_MIN_DUR: f64 = 0.4;
const SUB_MAX_DUR: f64 = 12.0;
/// 重叠容差（与 subtitle_axis::EPS 同口径）。
const OVERLAP_EPS: f64 = 0.02;

fn round2(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

/* ------------------------------------------------------------------ *
 * 解析：黑帧 / 静音（纯函数，便于单测）
 * ------------------------------------------------------------------ */

/// 从 `blackdetect` 的 stderr 解析黑帧区间 `(start, end)`，只保留持续 ≥ `min_sec` 的。
pub fn parse_blackdetect(stderr: &str, min_sec: f64) -> Vec<(f64, f64)> {
    let mut out: Vec<(f64, f64)> = Vec::new();
    for line in stderr.lines() {
        if !line.contains("black_start:") {
            continue;
        }
        let g = |key: &str| -> Option<f64> {
            line.split(key).nth(1).and_then(|s| {
                let tok = s.split_whitespace().next().unwrap_or("");
                tok.trim().parse::<f64>().ok()
            })
        };
        let (Some(start), Some(end)) = (g("black_start:"), g("black_end:")) else {
            continue;
        };
        if end > start && end - start >= min_sec {
            out.push((round2(start), round2(end)));
        }
    }
    out
}

/// 从 `silencedetect` 的 stderr 解析静音区间 `(start, end)`。
/// `silence_start: x` 与 `silence_end: x | silence_duration: d` 成对出现；缺 end 的（文件末尾静音）不补。
pub fn parse_silencedetect(stderr: &str, min_sec: f64) -> Vec<(f64, f64)> {
    let mut out: Vec<(f64, f64)> = Vec::new();
    let mut pending: Option<f64> = None;
    for line in stderr.lines() {
        if let Some(v) = line.split("silence_start:").nth(1) {
            if let Ok(s) = v.trim().split_whitespace().next().unwrap_or("").parse::<f64>() {
                pending = Some(s);
            }
        }
        if let Some(v) = line.split("silence_end:").nth(1) {
            if let Ok(e) = v.trim().split_whitespace().next().unwrap_or("").parse::<f64>() {
                if let Some(s) = pending.take() {
                    if e > s && e - s >= min_sec {
                        out.push((round2(s), round2(e)));
                    }
                }
            }
        }
    }
    out
}

/* ------------------------------------------------------------------ *
 * 字幕越界（复用 subtitle_axis 的逐句轴）
 * ------------------------------------------------------------------ */

/// 从字幕轴挑出越界的句子。返回 `(code, label, cue_index, shot_no, start, end, detail)`。
pub fn subtitle_issues(cues: &[Value], total: f64) -> Vec<Value> {
    let mut out: Vec<Value> = Vec::new();
    let mut prev_end = -1.0f64;
    let mut prev_idx = 0usize;
    for c in cues {
        let idx = c.get("index").and_then(|x| x.as_u64()).unwrap_or(0) as usize;
        let shot_no = c.get("shot_no").and_then(|x| x.as_i64()).unwrap_or(0);
        let text = c.get("text").and_then(|x| x.as_str()).unwrap_or("").to_string();
        let start = c.get("start_sec").and_then(|x| x.as_f64()).unwrap_or(0.0);
        let end = c.get("end_sec").and_then(|x| x.as_f64()).unwrap_or(0.0);
        let mut push = |code: &str, detail: String| {
            out.push(json!({
                "code": code,
                "cue_index": idx,
                "shot_no": shot_no,
                "start_sec": round2(start),
                "end_sec": round2(end),
                "text": text,
                "detail": detail,
            }));
        };
        if start < 0.0 {
            push("sub_early", format!("字幕第 {idx} 句起点 {start}s 早于成片开始"));
        }
        if end <= start + 0.001 {
            push("sub_invalid", format!("字幕第 {idx} 句止点 {end}s 没有晚于起点 {start}s"));
        }
        if prev_idx > 0 && start < prev_end - OVERLAP_EPS {
            push("sub_overlap", format!("字幕第 {idx} 句与第 {prev_idx} 句时间重叠（前一句到 {prev_end}s）"));
        }
        if total > 0.0 && end > total + SUB_END_TOLERANCE {
            push("sub_beyond", format!("字幕第 {idx} 句止点 {end}s 超出成片时长 {total}s"));
        }
        if end > start && end - start < SUB_MIN_DUR {
            push("sub_too_short", format!("字幕第 {idx} 句只停留 {:.2}s，观众来不及看", end - start));
        }
        if end > start && end - start > SUB_MAX_DUR {
            push("sub_too_long", format!("字幕第 {idx} 句停留 {:.1}s 过长，可能盖住后面的画面", end - start));
        }
        prev_end = end;
        prev_idx = idx;
    }
    out
}

/* ------------------------------------------------------------------ *
 * 质量报告聚合（纯函数）
 * ------------------------------------------------------------------ */

/// 一条可跳转的检查项。
fn issue(code: &str, category: &str, label: &str, start: f64, end: Option<f64>, detail: String, shot_no: Option<i64>) -> Value {
    json!({
        "code": code,
        "category": category,
        "label": label,
        "start_sec": round2(start),
        "end_sec": end.map(round2),
        "detail": detail,
        "goto": "compose",
        "shot_no": shot_no,
    })
}

/// 汇总四项检查，产出 `issues`（按时间升序）与 `summary`。
pub fn report_of(
    video_path: &str,
    probe_duration: f64,
    expected_duration: f64,
    black_frames: &[(f64, f64)],
    silences: &[(f64, f64)],
    sub_issues: &[Value],
) -> Value {
    let mut issues: Vec<Value> = Vec::new();

    // ① 时长偏差
    let dur_diff = if expected_duration > 0.0 {
        (probe_duration - expected_duration).abs()
    } else {
        0.0
    };
    let duration_ok = probe_duration > 0.0 && dur_diff <= DURATION_TOLERANCE_SEC;
    if probe_duration <= 0.0 {
        issues.push(issue(
            "duration_unknown",
            "duration",
            "成片时长读不出来",
            0.0,
            None,
            "ffprobe 没有返回成片时长：文件可能损坏或还没渲染完".into(),
            None,
        ));
    } else if expected_duration > 0.0 && dur_diff > DURATION_TOLERANCE_SEC {
        issues.push(issue(
            "duration_mismatch",
            "duration",
            "成片时长与时间轴不一致",
            0.0,
            Some(probe_duration),
            format!(
                "实测 {:.1}s，时间轴预期 {:.1}s，差 {:.1}s（可能是转场叠化、尾帧补齐或镜头时长不一致）",
                probe_duration, expected_duration, dur_diff
            ),
            None,
        ));
    }

    // ② 黑帧
    for (s, e) in black_frames {
        issues.push(issue(
            "black_frame",
            "black",
            "黑帧",
            *s,
            Some(*e),
            format!("{:.1}s ~ {:.1}s 出现纯黑画面（持续 {:.1}s）", s, e, e - s),
            None,
        ));
    }

    // ③ 静音段
    for (s, e) in silences {
        let at_tail = probe_duration > 0.0 && *e >= probe_duration - 0.15;
        issues.push(issue(
            "silence",
            "audio",
            if at_tail { "片尾静音" } else { "静音段" },
            *s,
            Some(*e),
            if at_tail {
                format!("{:.1}s ~ {:.1}s 片尾静音（持续 {:.1}s）", s, e, e - s)
            } else {
                format!("{:.1}s ~ {:.1}s 长时间静音（持续 {:.1}s），可能漏了配音或 BGM", s, e, e - s)
            },
            None,
        ));
    }

    // ④ 字幕越界
    for sub in sub_issues {
        let start = sub.get("start_sec").and_then(|x| x.as_f64()).unwrap_or(0.0);
        let end = sub.get("end_sec").and_then(|x| x.as_f64()).unwrap_or(0.0);
        let code = sub.get("code").and_then(|x| x.as_str()).unwrap_or("sub");
        let detail = sub.get("detail").and_then(|x| x.as_str()).unwrap_or("").to_string();
        let shot_no = sub.get("shot_no").and_then(|x| x.as_i64());
        issues.push(issue(
            code,
            "subtitle",
            "字幕越界",
            start,
            Some(end),
            detail,
            shot_no,
        ));
    }

    issues.sort_by(|a, b| {
        a["start_sec"]
            .as_f64()
            .unwrap_or(0.0)
            .partial_cmp(&b["start_sec"].as_f64().unwrap_or(0.0))
            .unwrap_or(std::cmp::Ordering::Equal)
    });

    let count = |cat: &str| issues.iter().filter(|i| i["category"] == cat).count();
    let summary = json!({
        "total": issues.len(),
        "duration": count("duration"),
        "black": count("black"),
        "audio": count("audio"),
        "subtitle": count("subtitle"),
    });

    json!({
        "format": FORMAT,
        "version": VERSION,
        "ok": true,
        "path": video_path,
        "duration_sec": round2(probe_duration),
        "expected_duration_sec": round2(expected_duration),
        "duration_diff_sec": round2(dur_diff),
        "duration_ok": duration_ok,
        "black_min_sec": BLACK_MIN_SEC,
        "silence_min_sec": SILENCE_MIN_SEC,
        "silence_noise_db": SILENCE_NOISE_DB,
        "subtitle_tolerance_sec": SUB_END_TOLERANCE,
        "issues": issues,
        "summary": summary,
    })
}

/* ------------------------------------------------------------------ *
 * ffprobe / ffmpeg 采样
 * ------------------------------------------------------------------ */

fn probe_duration_of(path: &str) -> Option<f64> {
    let out = Command::new(crate::media::ffprobe_bin())
        .args(["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1"])
        .arg(path)
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let txt = String::from_utf8_lossy(&out.stdout);
    let d = txt.trim().lines().next()?.trim().parse::<f64>().ok()?;
    if d.is_finite() && d > 0.0 {
        Some(d)
    } else {
        None
    }
}

fn detect_black(path: &str) -> Vec<(f64, f64)> {
    let out = match Command::new(crate::media::ffmpeg_bin())
        .arg("-hide_banner")
        .args(["-i", path])
        .args([
            "-vf",
            &format!("blackdetect=d={BLACK_MIN_SEC}:pic_th=0.98:pix_th={BLACK_PIXEL_TH}"),
            "-an",
            "-f",
            "null",
            "-",
        ])
        .output()
    {
        Ok(o) => o,
        Err(_) => return Vec::new(),
    };
    parse_blackdetect(&String::from_utf8_lossy(&out.stderr), BLACK_MIN_SEC)
}

fn detect_silence(path: &str) -> Vec<(f64, f64)> {
    let out = match Command::new(crate::media::ffmpeg_bin())
        .arg("-hide_banner")
        .args(["-i", path])
        .args([
            "-af",
            &format!("silencedetect=noise={SILENCE_NOISE_DB}:d={SILENCE_MIN_SEC}"),
            "-f",
            "null",
            "-",
        ])
        .output()
    {
        Ok(o) => o,
        Err(_) => return Vec::new(),
    };
    parse_silencedetect(&String::from_utf8_lossy(&out.stderr), SILENCE_MIN_SEC)
}

/// 一集的字幕轴（人工轴优先，否则自动派生），与 `subtitle_axis` 同口径。
fn cues_of(conn: &rusqlite::Connection, eid: &str) -> Vec<Value> {
    let ep = db::get_by_id(conn, "episode", eid.trim()).unwrap_or(Value::Null);
    let raw = ep.get("subtitle_axis_json").and_then(|v| v.as_str()).unwrap_or("");
    if let Ok(doc) = serde_json::from_str::<Value>(raw) {
        if doc.get("version").and_then(|v| v.as_u64()).unwrap_or(0) == 1 {
            let hash = doc.get("hash").and_then(|v| v.as_str()).unwrap_or("");
            let now = crate::subtitle_axis::current_hash(conn, eid.trim()).unwrap_or_default();
            if !hash.is_empty() && hash == now {
                if let Some(arr) = doc.get("cues").and_then(|v| v.as_array()) {
                    let mut out = Vec::new();
                    for (i, c) in arr.iter().enumerate() {
                        let mut o = c.clone();
                        if let Some(m) = o.as_object_mut() {
                            m.entry("index".to_string()).or_insert(json!(i + 1));
                        }
                        out.push(o);
                    }
                    if !out.is_empty() {
                        return out;
                    }
                }
            }
        }
    }
    crate::subtitle_axis::derive_cues(conn, eid.trim())
        .map(|cues| cues.iter().map(|c| c.json()).collect::<Vec<_>>())
        .unwrap_or_default()
}

/* ------------------------------------------------------------------ *
 * 核心 + 命令
 * ------------------------------------------------------------------ */

/// 核心实现（命令与单测共用；`report_only` 供单测直接喂解析结果，不真的跑 ffmpeg）。
pub fn qa_core(
    conn: &rusqlite::Connection,
    episode_id: &str,
    video_path: Option<&str>,
    black_frames: Option<Vec<(f64, f64)>>,
    silences: Option<Vec<(f64, f64)>>,
) -> Result<Value, String> {
    let eid = episode_id.trim();
    if eid.is_empty() {
        return Err("episode_id 不能为空".into());
    }
    let ep = db::get_by_id(conn, "episode", eid)?;
    if ep.is_null() {
        return Err("剧集不存在，可能已被删除".into());
    }
    let path = video_path
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| {
            ep.get("compose_path")
                .and_then(|v| v.as_str())
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
        })
        .unwrap_or_default();
    if path.is_empty() {
        return Err("这一集还没有成片：先在合成页渲染一次再质检".into());
    }
    if !Path::new(&path).exists() {
        return Err(format!("成片文件不存在：{path}"));
    }

    let expected = crate::subtitle_axis::total_sec(conn, eid).unwrap_or(0.0);
    let cues = cues_of(conn, eid);
    let sub_issues = subtitle_issues(&cues, expected);

    let probe_dur = probe_duration_of(&path).unwrap_or(0.0);
    let blacks = black_frames.unwrap_or_else(|| detect_black(&path));
    let sils = silences.unwrap_or_else(|| detect_silence(&path));

    let mut out = report_of(&path, probe_dur, expected, &blacks, &sils, &sub_issues);
    if let Some(obj) = out.as_object_mut() {
        obj.insert("episode_id".into(), json!(eid));
        obj.insert("project_id".into(), json!(ep.get("project_id").and_then(|v| v.as_str()).unwrap_or("")));
        obj.insert("checked_at".into(), json!(chrono::Local::now().format("%Y-%m-%dT%H:%M:%S").to_string()));
        obj.insert("black_ranges".into(), json!(blacks.len()));
        obj.insert("silence_ranges".into(), json!(sils.len()));
    }
    Ok(out)
}

/// 命令：成片质量自检报告（只读）。渲染后由前端主动调用，或合成页打开时按成片路径刷新。
#[tauri::command(rename_all = "snake_case")]
pub fn compose_qa_report(
    state: State<'_, Db>,
    episode_id: String,
    video_path: Option<String>,
) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    qa_core(&conn, &episode_id, video_path.as_deref(), None, None)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mem() -> rusqlite::Connection {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        conn.execute_batch(db::SCHEMA).unwrap();
        db::ensure_columns(&conn).unwrap();
        conn
    }

    #[test]
    fn parse_blackdetect_keeps_only_long_enough_ranges() {
        let stderr = "\
[blackdetect @ 0x1] black_start:0 black_end:2.5 black_duration:2.5
[blackdetect @ 0x1] black_start:10.2 black_end:10.5 black_duration:0.3
[blackdetect @ 0x1] black_start:20 black_end:21 black_duration:1
";
        let v = parse_blackdetect(stderr, 0.4);
        assert_eq!(v.len(), 2, "太短的黑帧不算");
        assert_eq!(v[0], (0.0, 2.5));
        assert_eq!(v[1], (20.0, 21.0));
        assert!(parse_blackdetect("no black", 0.4).is_empty());
    }

    #[test]
    fn parse_silencedetect_pairs_start_and_end() {
        let stderr = "\
[silencedetect @ 0x1] silence_start: 1.25
[silencedetect @ 0x1] silence_end: 3.5 | silence_duration: 2.25
[silencedetect @ 0x1] silence_start: 8
[silencedetect @ 0x1] silence_end: 8.5 | silence_duration: 0.5
";
        let v = parse_silencedetect(stderr, 1.5);
        assert_eq!(v.len(), 1, "太短的静音不算");
        assert_eq!(v[0], (1.25, 3.5));
        // 只有 start 没有 end：不补尾（避免误报）
        assert!(parse_silencedetect("[silencedetect] silence_start: 9\n", 1.5).is_empty());
    }

    #[test]
    fn subtitle_issues_flags_beyond_overlap_and_short() {
        let cues = vec![
            json!({"index": 1, "shot_no": 1, "text": "第一句", "start_sec": 0.0, "end_sec": 2.0}),
            json!({"index": 2, "shot_no": 1, "text": "第二句", "start_sec": 1.8, "end_sec": 4.0}),
            json!({"index": 3, "shot_no": 2, "text": "第三句", "start_sec": 4.0, "end_sec": 4.2}),
            json!({"index": 4, "shot_no": 3, "text": "第四句", "start_sec": 5.0, "end_sec": 12.0}),
        ];
        let v = subtitle_issues(&cues, 10.0);
        let codes: Vec<String> = v.iter().map(|x| x["code"].as_str().unwrap_or("").to_string()).collect();
        assert!(codes.contains(&"sub_overlap".to_string()), "应标重叠：{codes:?}");
        assert!(codes.contains(&"sub_too_short".to_string()), "应标过短：{codes:?}");
        assert!(codes.contains(&"sub_beyond".to_string()), "应标超片尾：{codes:?}");
        // 第 1 句在 10s 片长内正常，不应被标越界
        assert!(!v.iter().any(|x| x["cue_index"] == json!(1) && x["code"] == json!("sub_beyond")));
        assert!(subtitle_issues(&[], 10.0).is_empty());
    }

    #[test]
    fn report_aggregates_issues_sorted_by_time() {
        let subs = vec![json!({"code": "sub_beyond", "cue_index": 4, "shot_no": 3, "start_sec": 5.0, "end_sec": 12.0, "text": "x", "detail": "字幕第 4 句止点 12s 超出成片时长 10s"})];
        let r = report_of(
            "/tmp/out.mp4",
            10.5,
            10.0,
            &[(2.0, 3.0)],
            &[(6.0, 8.0)],
            &subs,
        );
        assert_eq!(r["format"], json!("f2studio.compose_qa"));
        assert_eq!(r["duration_ok"], json!(true), "差 0.5s 在容差内");
        let issues = r["issues"].as_array().unwrap();
        let cats: Vec<&str> = issues.iter().map(|i| i["category"].as_str().unwrap()).collect();
        assert_eq!(cats, vec!["black", "subtitle", "audio"], "按时间升序：黑帧 2s / 字幕 5s / 静音 6s");
        assert_eq!(r["summary"]["total"], json!(3));
        assert_eq!(r["summary"]["black"], json!(1));
        assert_eq!(r["summary"]["audio"], json!(1));
        assert_eq!(r["summary"]["subtitle"], json!(1));
        // 每条都可跳转
        assert!(issues.iter().all(|i| i["goto"] == json!("compose")));
        assert!(issues.iter().all(|i| !i["detail"].as_str().unwrap_or("").is_empty()));
    }

    #[test]
    fn report_flags_duration_mismatch_and_tail_silence() {
        let r = report_of("/tmp/out.mp4", 30.0, 12.0, &[], &[(28.0, 30.0)], &[]);
        assert_eq!(r["duration_ok"], json!(false));
        let issues = r["issues"].as_array().unwrap();
        assert!(issues.iter().any(|i| i["code"] == json!("duration_mismatch")));
        let sil = issues.iter().find(|i| i["code"] == json!("silence")).unwrap();
        assert_eq!(sil["label"], json!("片尾静音"), "结束贴片尾的静音应标片尾静音");
    }

    #[test]
    fn core_reports_for_real_episode_and_rejects_missing_compose() {
        let conn = mem();
        conn.execute(
            "INSERT INTO project (id,title,created_at,updated_at) VALUES ('p1','测试项目','2026-01-01T00:00:00','2026-01-01T00:00:00')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO episode (id,project_id,index_no,title,created_at,updated_at) VALUES ('e1','p1',1,'第一集','2026-01-01T00:00:00','2026-01-01T00:00:00')",
            [],
        )
        .unwrap();
        // 还没有成片 → 明确报错
        let err = qa_core(&conn, "e1", None, Some(vec![]), Some(vec![])).unwrap_err();
        assert!(err.contains("还没有成片"), "应提示还没合成：{err}");

        // 造一个真实存在的文件路径 + 一句超片尾字幕
        let dir = std::env::temp_dir().join("f2studio_nf14_test");
        std::fs::create_dir_all(&dir).unwrap();
        let vid = dir.join("qa_fake.mp4");
        std::fs::write(&vid, b"not-a-real-mp4").unwrap();
        conn.execute(
            "UPDATE episode SET compose_path = ?1 WHERE id = 'e1'",
            rusqlite::params![vid.to_string_lossy().to_string()],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO shot (id,episode_id,index_no,description,dialogue,shot_size,camera_position,action,prompt,duration_sec,created_at,updated_at) VALUES ('s1','e1',1,'画面','这一句台词','中景','平视','走','提示词',3.0,'2026-01-01','2026-01-01')",
            [],
        )
        .unwrap();
        // 让字幕轴派生出一句越界的：把镜头时长放大到 20s（字幕会超出 expected=20s? 不会，所以直接改总时长为 1s 再塞一句长字幕）
        let out = qa_core(&conn, "e1", None, Some(vec![(1.0, 2.0)]), Some(vec![])).unwrap();
        assert_eq!(out["ok"], json!(true));
        assert_eq!(out["episode_id"], json!("e1"));
        assert_eq!(out["project_id"], json!("p1"));
        // 假文件 ffprobe 读不出时长 → 应有一条 duration_unknown，而不是瞎报 0 分
        assert!(out["issues"].as_array().unwrap().iter().any(|i| i["code"] == json!("duration_unknown")));
        let _ = std::fs::remove_file(&vid);
    }
}
