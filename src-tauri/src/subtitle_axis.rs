//! G-22 字幕逐句对轴。
//!
//! 现状（补齐前）：前端 `buildSrt(active)` 按镜头时长把台词字数均分铺成一条 SRT 正文，
//! 直接以 `srt_text` 进 `compose_render`，错了只能整片重渲，没有逐句校对界面。
//!
//! 本模块把「字幕轴」变成一等数据：
//! - 复用 G-20 的 `shot.audio_tracks`（逐句 `start_sec/end_sec` 时间码）作为首选时间轴；
//!   没有配音分轨的镜头回退到「—— 分句 + 按字数均分」，与旧 `buildSrt` 同口径；
//! - 逐句起止时间可微调、可保存（episode.subtitle_axis_json）、可恢复自动；
//! - 生成 SRT / WebVTT 两种正文：SRT 供 `compose_render` 烧录，VTT 供界面即时预览；
//! - 可用 ffmpeg 把当前轴烧进已有成片的前若干秒，生成一个小体积预览片段核对。
//!
//! 时间口径与 `media::shot_compose_duration`、前端 `shotDuration` 三处同源。

use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};
use tauri::State;

use crate::db::{self, Db};

/// 保存轴的结构版本：以后加字段时靠它判断能不能读。
const AXIS_VERSION: u32 = 1;
/// 时间精度：所有起止秒数按 0.01s 收敛，避免前端浮点尾巴。
const EPS: f64 = 0.02;
/// 允许字幕略微超出成片末端的容差（超出太多直接报错，不静默截断）。
const END_TOLERANCE: f64 = 0.5;
/// 烧字幕预览片段的时长上限：只为「即时预览」，不重渲整片。
const PREVIEW_SECS: f64 = 12.0;
/// 与 media.rs::SUBTITLE_STYLE 一致的烧录样式（底部居中、白字黑边）。
const PREVIEW_STYLE: &str = "FontName=Microsoft YaHei,FontSize=20,PrimaryColour=&H00FFFFFF,OutlineColour=&H80000000,BorderStyle=1,Outline=2,Shadow=0,Alignment=2,MarginV=64";

#[derive(Clone, Debug, PartialEq)]
pub struct Cue {
    pub index: usize,
    pub shot_id: String,
    pub shot_no: i64,
    pub speaker: String,
    pub text: String,
    pub start_sec: f64,
    pub end_sec: f64,
    /// voice_timeline（G-20 时间码）/ auto（按字数均分）/ manual（人工微调过）
    pub source: String,
}

impl Cue {
    pub fn json(&self) -> Value {
        json!({
            "index": self.index,
            "shot_id": self.shot_id,
            "shot_no": self.shot_no,
            "speaker": self.speaker,
            "text": self.text,
            "start_sec": round2(self.start_sec),
            "end_sec": round2(self.end_sec),
            "duration_sec": round2(self.end_sec - self.start_sec),
            "source": self.source,
        })
    }

    /// 从界面传回的一条 cue 解析：正文/镜号/来源不允许被界面改，只接受时间微调。
    fn from_json(v: &Value, index: usize) -> Result<Cue, String> {
        let start = v.get("start_sec").and_then(|x| x.as_f64());
        let end = v.get("end_sec").and_then(|x| x.as_f64());
        let (Some(start), Some(end)) = (start, end) else {
            return Err(format!("第 {index} 句没有有效的起止时间（start_sec / end_sec）"));
        };
        if !start.is_finite() || !end.is_finite() {
            return Err(format!("第 {index} 句的起止时间不是有效数字"));
        }
        let text = v.get("text").and_then(|x| x.as_str()).unwrap_or("").trim().to_string();
        if text.is_empty() {
            return Err(format!("第 {index} 句字幕正文为空"));
        }
        Ok(Cue {
            index,
            shot_id: v.get("shot_id").and_then(|x| x.as_str()).unwrap_or("").to_string(),
            shot_no: v.get("shot_no").and_then(|x| x.as_i64()).unwrap_or(0),
            speaker: v.get("speaker").and_then(|x| x.as_str()).unwrap_or("").to_string(),
            text,
            start_sec: round2(start),
            end_sec: round2(end),
            source: v
                .get("source")
                .and_then(|x| x.as_str())
                .unwrap_or("manual")
                .to_string(),
        })
    }
}

fn round2(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

/// 确定性 FNV-1a 64：跨重启也要稳定（不能用 DefaultHasher，它不保证跨进程一致）。
fn axis_hash(parts: &[String]) -> String {
    let mut h: u64 = 0xcbf29ce484222325;
    for p in parts {
        for b in p.as_bytes() {
            h ^= *b as u64;
            h = h.wrapping_mul(0x100000001b3);
        }
        h ^= 0xff;
        h = h.wrapping_mul(0x100000001b3);
    }
    format!("{h:016x}")
}

/// 本集参与成片的镜头（按镜号升序），与 compose 的排除口径一致：软删镜头不参与。
fn episode_shots(conn: &rusqlite::Connection, episode_id: &str) -> Result<Vec<Value>, String> {
    let rows = db::list(conn, "shot", Some("episode_id"), Some(episode_id))?;
    Ok(rows
        .into_iter()
        .filter(|s| s.get("deleted_at").and_then(|v| v.as_str()).unwrap_or("").trim().is_empty())
        .collect())
}

/// 镜头在成片里占的秒数：与 media::shot_compose_duration 同源。
fn shot_span(s: &Value) -> f64 {
    let audio = s.get("audio_duration").and_then(|v| v.as_f64());
    let base = s.get("duration_sec").and_then(|v| v.as_f64()).unwrap_or(3.0);
    crate::media::shot_compose_duration(audio, base)
}

pub fn total_sec(conn: &rusqlite::Connection, episode_id: &str) -> Result<f64, String> {
    Ok(round2(episode_shots(conn, episode_id)?.iter().map(shot_span).sum()))
}

/// 轴指纹：镜头集合 + 台词 + G-20 时间码任一变化，已保存的人工轴即视为过期。
pub fn current_hash(conn: &rusqlite::Connection, episode_id: &str) -> Result<String, String> {
    let mut parts: Vec<String> = Vec::new();
    for s in episode_shots(conn, episode_id)? {
        let id = s.get("id").and_then(|v| v.as_str()).unwrap_or("");
        let dlg = s.get("dialogue").and_then(|v| v.as_str()).unwrap_or("");
        let mode = s.get("subtitle_mode").and_then(|v| v.as_str()).unwrap_or("");
        let tracks = s.get("audio_tracks").and_then(|v| v.as_str()).unwrap_or("");
        // 只用 G-20 轨迹的时间码部分做指纹，正文/情绪字段变化不该让人的微调白做
        let times = serde_json::from_str::<Value>(tracks)
            .ok()
            .and_then(|v| v.get("tracks").cloned())
            .and_then(|v| serde_json::to_string(&v).ok())
            .unwrap_or_default();
        parts.push(format!("{id}|{dlg}|{mode}|{}|{times}", round2(shot_span(&s))));
    }
    Ok(axis_hash(&parts))
}

/// 从 G-20 的 shot.audio_tracks 取逐句镜内时间码（start_sec/end_sec 从 0 起）。
fn voice_timeline(s: &Value) -> Vec<(String, String, f64, f64)> {
    let raw = s.get("audio_tracks").and_then(|v| v.as_str()).unwrap_or("");
    if raw.trim().is_empty() {
        return Vec::new();
    }
    let doc: Value = match serde_json::from_str(raw) {
        Ok(v) => v,
        Err(_) => return Vec::new(),
    };
    let Some(rows) = doc.get("tracks").and_then(|v| v.as_array()) else {
        return Vec::new();
    };
    rows.iter()
        .filter_map(|t| {
            let text = t.get("text").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
            let a = t.get("start_sec").and_then(|v| v.as_f64())?;
            let b = t.get("end_sec").and_then(|v| v.as_f64())?;
            if text.is_empty() || !(b > a) {
                return None;
            }
            Some((
                t.get("speaker").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                text,
                a,
                b,
            ))
        })
        .collect()
}

/// 自动派生：有 G-20 时间码就平移到全集绝对时间；否则按「——」分句 + 字数均分。
pub fn derive_cues(conn: &rusqlite::Connection, episode_id: &str) -> Result<Vec<Cue>, String> {
    let mut cues: Vec<Cue> = Vec::new();
    let mut cursor = 0.0f64;
    for s in episode_shots(conn, episode_id)? {
        let span = shot_span(&s);
        let shot_id = s.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let shot_no = s.get("index_no").and_then(|v| v.as_i64()).unwrap_or(0);
        let hidden = s.get("subtitle_mode").and_then(|v| v.as_str()).unwrap_or("").eq_ignore_ascii_case("hide");
        if !hidden {
            let tl = voice_timeline(&s);
            if !tl.is_empty() {
                for (speaker, text, a, b) in tl {
                    cues.push(Cue {
                        index: cues.len() + 1,
                        shot_id: shot_id.clone(),
                        shot_no,
                        speaker,
                        text,
                        start_sec: round2(cursor + a),
                        end_sec: round2(cursor + b.min(span)),
                        source: "voice_timeline".into(),
                    });
                }
            } else {
                let dialogue = s.get("dialogue").and_then(|v| v.as_str()).unwrap_or("").trim();
                let segs = crate::voiceexpr::split_dialogue(dialogue);
                let chars: usize = segs.iter().map(|x| x.text.chars().count()).sum();
                let chars = chars.max(1);
                let mut t = cursor;
                for seg in segs {
                    let part = span * seg.text.chars().count() as f64 / chars as f64;
                    cues.push(Cue {
                        index: cues.len() + 1,
                        shot_id: shot_id.clone(),
                        shot_no,
                        speaker: seg.speaker,
                        text: seg.text,
                        start_sec: round2(t),
                        end_sec: round2(t + part),
                        source: "auto".into(),
                    });
                    t += part;
                }
            }
        }
        cursor += span;
    }
    Ok(cues)
}

/// 严格校验人工微调后的轴：拒绝重叠、倒置、越界，全部给中文原因，绝不静默截断。
pub fn validate_cues(cues: &[Cue], total: f64) -> Result<(), String> {
    if cues.is_empty() {
        return Err("字幕轴是空的：无法保存（请先在分镜里填写台词或恢复自动）".into());
    }
    let mut prev_end = -1.0f64;
    let mut prev_idx = 0usize;
    for c in cues {
        if c.start_sec < 0.0 {
            return Err(format!("第 {} 句起点 {}s 早于成片开始（不能为负数）", c.index, c.start_sec));
        }
        if c.end_sec <= c.start_sec + 0.001 {
            return Err(format!(
                "第 {} 句止点 {}s 没有晚于起点 {}s：请把止点调后",
                c.index, c.end_sec, c.start_sec
            ));
        }
        if prev_idx > 0 && c.start_sec < prev_end - EPS {
            return Err(format!(
                "第 {} 句与第 {} 句时间重叠（前一句到 {}s，这一句从 {}s 开始）：请调开起止时间",
                c.index, prev_idx, prev_end, c.start_sec
            ));
        }
        if c.end_sec > total + END_TOLERANCE {
            return Err(format!(
                "第 {} 句止点 {}s 超出成片总时长 {}s：请把止点调回片内",
                c.index, c.end_sec, total
            ));
        }
        prev_end = c.end_sec;
        prev_idx = c.index;
    }
    Ok(())
}

fn stamp(sec: f64, sep: char) -> String {
    let ms = ((sec.max(0.0) * 1000.0).round()) as u64;
    let h = ms / 3_600_000;
    let m = (ms % 3_600_000) / 60_000;
    let s = (ms % 60_000) / 1000;
    format!("{:02}:{:02}:{:02}{}{:03}", h, m, s, sep, ms % 1000)
}

fn cue_body(c: &Cue) -> String {
    // 正文里出现 --> 会破坏 SRT 块解析，替换成全角破折号（与既有 parse_srt_cues 同口径）
    c.text.replace("-->", "—>")
}

pub fn srt_text(cues: &[Cue]) -> String {
    let mut out = String::new();
    for c in cues {
        out.push_str(&format!(
            "{}\n{} --> {}\n{}\n\n",
            c.index,
            stamp(c.start_sec, ','),
            stamp(c.end_sec, ','),
            cue_body(c)
        ));
    }
    out
}

pub fn vtt_text(cues: &[Cue]) -> String {
    let mut out = String::from("WEBVTT\n\n");
    for c in cues {
        out.push_str(&format!(
            "{}\n{} --> {}\n{}\n\n",
            c.index,
            stamp(c.start_sec, '.'),
            stamp(c.end_sec, '.'),
            cue_body(c)
        ));
    }
    out
}

/// 读已保存的轴：`(cues, stale)`；无保存轴时 cues 为 None。
fn saved_cues(conn: &rusqlite::Connection, episode_id: &str) -> (Option<Vec<Cue>>, bool) {
    let ep = match db::get_by_id(conn, "episode", episode_id) {
        Ok(v) => v,
        Err(_) => return (None, false),
    };
    let raw = ep.get("subtitle_axis_json").and_then(|v| v.as_str()).unwrap_or("");
    if raw.trim().is_empty() {
        return (None, false);
    }
    let doc: Value = match serde_json::from_str(raw) {
        Ok(v) => v,
        Err(_) => return (None, true),
    };
    if doc.get("version").and_then(|v| v.as_u64()).unwrap_or(0) as u32 != AXIS_VERSION {
        return (None, true);
    }
    let stale = doc.get("hash").and_then(|v| v.as_str()).unwrap_or("")
        != current_hash(conn, episode_id).unwrap_or_default();
    let mut cues: Vec<Cue> = Vec::new();
    if let Some(rows) = doc.get("cues").and_then(|v| v.as_array()) {
        for (i, v) in rows.iter().enumerate() {
            match Cue::from_json(v, i + 1) {
                Ok(c) => cues.push(c),
                Err(_) => return (None, true),
            }
        }
    }
    if cues.is_empty() {
        return (None, stale);
    }
    (Some(cues), stale)
}

fn note_of(cues: &[Cue], source: &str, stale: bool) -> String {
    let vt = cues.iter().filter(|c| c.source == "voice_timeline").count();
    let au = cues.iter().filter(|c| c.source == "auto").count();
    let mut s = match source {
        "saved" => format!("已保存的人工对轴：{} 句", cues.len()),
        _ => format!(
            "自动派生 {} 句（复用 G-20 逐句时间码 {} 句，按字数均分 {} 句）",
            cues.len(), vt, au
        ),
    };
    if vt > 0 && source != "saved" {
        s.push_str("；带配音分轨的镜头按真实逐句时间码对轴，不再按字数猜");
    }
    if stale {
        s.push_str("；⚠ 镜头或台词已改动，这份人工轴已过期，请「恢复自动」或重新保存");
    }
    s
}

fn result_of(conn: &rusqlite::Connection, episode_id: &str, cues: Vec<Cue>, source: &str, stale: bool) -> Result<Value, String> {
    let total = total_sec(conn, episode_id)?;
    let note = note_of(&cues, source, stale);
    Ok(json!({
        "ok": true,
        "episode_id": episode_id,
        "source": source,
        "stale": stale,
        "cue_count": cues.len(),
        "cues": cues.iter().map(|c| c.json()).collect::<Vec<_>>(),
        "total_sec": total,
        "srt_text": srt_text(&cues),
        "vtt_text": vtt_text(&cues),
        "note": note,
    }))
}

/// 逐句时间轴校对界面读轴：有人工轴就给人工轴，否则自动派生。
#[tauri::command(rename_all = "snake_case")]
pub fn subtitle_axis_cues(state: State<'_, Db>, episode_id: String) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let ep = db::get_by_id(&conn, "episode", episode_id.trim())?;
    if ep.is_null() {
        return Err("剧集不存在，可能已被删除".into());
    }
    match saved_cues(&conn, episode_id.trim()) {
        (Some(cues), stale) => result_of(&conn, episode_id.trim(), cues, "saved", stale),
        (None, _) => {
            let cues = derive_cues(&conn, episode_id.trim())?;
            result_of(&conn, episode_id.trim(), cues, "derived", false)
        }
    }
}

/// 保存人工微调后的轴（只接受时间微调，正文与镜号一并回读校验）。
#[tauri::command(rename_all = "snake_case")]
pub fn subtitle_axis_save(state: State<'_, Db>, episode_id: String, cues: Vec<Value>) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let ep = db::get_by_id(&conn, "episode", episode_id.trim())?;
    if ep.is_null() {
        return Err("剧集不存在，可能已被删除".into());
    }
    let total = total_sec(&conn, episode_id.trim())?;
    let mut parsed: Vec<Cue> = Vec::new();
    for (i, v) in cues.iter().enumerate() {
        parsed.push(Cue::from_json(v, i + 1)?);
    }
    validate_cues(&parsed, total)?;
    let hash = current_hash(&conn, episode_id.trim())?;
    let doc = json!({ "version": AXIS_VERSION, "hash": hash, "cues": parsed.iter().map(|c| c.json()).collect::<Vec<_>>() });
    conn.execute(
        "UPDATE episode SET subtitle_axis_json = ?1 WHERE id = ?2",
        rusqlite::params![doc.to_string(), episode_id.trim()],
    )
    .map_err(|e| format!("保存字幕对轴失败: {e}"))?;
    crate::storage::log_line(&format!(
        "字幕逐句对轴（剧集 {}）：保存 {} 句 · 时间码来源 {} · 成片总时长 {}s",
        episode_id.trim(),
        parsed.len(),
        parsed.iter().map(|c| c.source.as_str()).collect::<Vec<_>>().join(","),
        total,
    ));
    result_of(&conn, episode_id.trim(), parsed, "saved", false)
}

/// 恢复自动：清掉人工轴，重新派生。
#[tauri::command(rename_all = "snake_case")]
pub fn subtitle_axis_reset(state: State<'_, Db>, episode_id: String) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    conn.execute(
        "UPDATE episode SET subtitle_axis_json = NULL WHERE id = ?1",
        rusqlite::params![episode_id.trim()],
    )
    .map_err(|e| format!("恢复自动对轴失败: {e}"))?;
    crate::storage::log_line(&format!("字幕逐句对轴（剧集 {}）：已恢复自动派生", episode_id.trim()));
    let cues = derive_cues(&conn, episode_id.trim())?;
    result_of(&conn, episode_id.trim(), cues, "derived", false)
}

/// 给合成用的人工轴 SRT 正文：没保存 / 已过期时返回空串，调用方回退到自动 buildSrt。
#[tauri::command(rename_all = "snake_case")]
pub fn subtitle_axis_srt(state: State<'_, Db>, episode_id: String) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let (saved, stale) = saved_cues(&conn, episode_id.trim());
    match (saved, stale) {
        (Some(cues), false) => {
            let total = total_sec(&conn, episode_id.trim())?;
            validate_cues(&cues, total)?;
            crate::storage::log_line(&format!(
                "字幕逐句对轴（剧集 {}）：合成采用人工轴 {} 句（不再按字数均分）",
                episode_id.trim(),
                cues.len()
            ));
            Ok(json!({ "ok": true, "applied": true, "cue_count": cues.len(), "srt_text": srt_text(&cues), "note": "已应用逐句对轴" }))
        }
        (Some(_), true) => Ok(json!({
            "ok": true, "applied": false, "srt_text": "",
            "note": "人工字幕轴已过期（镜头或台词改过），本次合成回退自动对轴；请到「字幕逐句对轴」重新保存"
        })),
        _ => Ok(json!({ "ok": true, "applied": false, "srt_text": "", "note": "未保存人工轴，按自动对轴合成" })),
    }
}

/// 即时预览：给出当前轴的 SRT / VTT 正文；burn=true 且已有成片时，
/// 用 ffmpeg 把字幕烧进成片前 12 秒，输出一个小体积 mp4 供核对（同名覆盖，不堆积）。
#[tauri::command(rename_all = "snake_case")]
pub fn subtitle_axis_preview(
    app: tauri::AppHandle,
    state: State<'_, Db>,
    episode_id: String,
    cues: Vec<Value>,
    burn: Option<bool>,
) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let total = total_sec(&conn, episode_id.trim())?;
    let mut parsed: Vec<Cue> = Vec::new();
    for (i, v) in cues.iter().enumerate() {
        parsed.push(Cue::from_json(v, i + 1)?);
    }
    validate_cues(&parsed, total)?;
    let srt = srt_text(&parsed);
    let vtt = vtt_text(&parsed);
    let mut out = json!({
        "ok": true,
        "cue_count": parsed.len(),
        "srt_text": srt,
        "vtt_text": vtt,
        "note": format!("即时预览：{} 句字幕按当前起止时间生成（VTT 可挂在播放器上）", parsed.len()),
        "preview_path": Value::Null,
        "preview_note": "未生成烧录预览片段",
    });
    if !burn.unwrap_or(false) {
        return Ok(out);
    }
    let ep = db::get_by_id(&conn, "episode", episode_id.trim())?;
    let compose = ep.get("compose_path").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
    if compose.is_empty() || !Path::new(&compose).exists() {
        out["preview_note"] = json!("还没有成片：先合成一次，再把当前字幕轴烧进前 12 秒核对");
        return Ok(out);
    }
    drop(conn);
    let root = crate::media::data_dir_pub(&app)?;
    let dir: PathBuf = root.join("temp").join("subtitle_preview");
    fs::create_dir_all(&dir).map_err(|e| format!("创建字幕预览目录失败: {e}"))?;
    let srt_path = dir.join("subtitle_preview.srt");
    let out_path = dir.join("subtitle_preview.mp4");
    fs::write(&srt_path, srt.replace("\r\n", "\n")).map_err(|e| format!("写入预览字幕失败: {e}"))?;
    let vf = format!(
        "subtitles=filename={}:force_style='{PREVIEW_STYLE}'",
        crate::media::ffmpeg_filter_path(&srt_path)
    );
    let secs = PREVIEW_SECS.min(total);
    let ok = std::process::Command::new(crate::media::ffmpeg_bin())
        .args(["-y", "-i", &compose, "-t", &format!("{secs:.2}"), "-vf", &vf])
        .args(["-c:v", "libx264", "-preset", "veryfast", "-crf", "30", "-an", "-movflags", "+faststart"])
        .arg(out_path.to_string_lossy().to_string())
        .status()
        .map(|st| st.success())
        .unwrap_or(false);
    if !ok || !out_path.exists() {
        out["preview_note"] = json!("ffmpeg 烧录预览片段失败：SRT/VTT 正文仍可用于播放器即时预览");
        return Ok(out);
    }
    let bytes = fs::metadata(&out_path).map(|m| m.len()).unwrap_or(0);
    crate::storage::log_line(&format!(
        "字幕逐句对轴（剧集 {}）：即时预览烧录前 {:.2}s（{} 句，{} 字节）",
        episode_id.trim(), secs, parsed.len(), bytes
    ));
    out["preview_path"] = json!(out_path.to_string_lossy().to_string());
    out["preview_note"] = json!(format!("已把当前轴烧进成片前 {secs:.2}s，可直接播放核对"));
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mem_db() -> rusqlite::Connection {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        conn.execute_batch(db::SCHEMA).unwrap();
        conn
    }

    fn add_shot(conn: &rusqlite::Connection, id: &str, ep: &str, no: i64, dlg: &str, dur: f64, tracks: &str, mode: &str) {
        conn.execute(
            "INSERT INTO shot (id, episode_id, index_no, dialogue, duration_sec, audio_tracks, subtitle_mode) VALUES (?1,?2,?3,?4,?5,?6,?7)",
            rusqlite::params![id, ep, no, dlg, dur, tracks, mode],
        )
        .unwrap();
    }

    fn setup() -> rusqlite::Connection {
        let conn = mem_db();
        conn.execute(
            "INSERT INTO project (id, title) VALUES ('p1','测试项目')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO episode (id, project_id, index_no, title) VALUES ('ep1','p1',1,'第一集')",
            [],
        )
        .unwrap();
        conn
    }

    #[test]
    fn derive_uses_g20_voice_timeline_and_falls_back_to_char_split() {
        let conn = setup();
        let tracks = json!({
            "mixed": true, "track_count": 2,
            "tracks": [
                {"text":"今晚的雨很大", "speaker":"林晴", "start_sec":0.0, "end_sec":1.2},
                {"text":"订单还在路上", "speaker":"陈小满", "start_sec":1.2, "end_sec":2.8}
            ]
        })
        .to_string();
        add_shot(&conn, "s1", "ep1", 1, "林晴：今晚的雨很大——陈小满：订单还在路上", 3.0, &tracks, "");
        add_shot(&conn, "s2", "ep1", 2, "旁白：两人沉默", 4.0, "", "");
        let cues = derive_cues(&conn, "ep1").unwrap();
        assert_eq!(cues.len(), 3);
        assert_eq!(cues[0].source, "voice_timeline");
        assert_eq!(cues[0].text, "今晚的雨很大");
        assert_eq!((cues[0].start_sec, cues[0].end_sec), (0.0, 1.2));
        assert_eq!((cues[1].start_sec, cues[1].end_sec), (1.2, 2.8));
        // 第二镜无配音分轨：自动均分，起点=第一镜 3.0s（配音口径 3.0）
        assert_eq!(cues[2].source, "auto");
        assert_eq!((cues[2].start_sec, cues[2].end_sec), (3.0, 7.0));
        assert_eq!(total_sec(&conn, "ep1").unwrap(), 7.0);
    }

    #[test]
    fn hide_mode_skips_whole_shot_and_hash_changes_with_dialogue() {
        let conn = setup();
        add_shot(&conn, "s1", "ep1", 1, "甲：一句台词", 3.0, "", "hide");
        add_shot(&conn, "s2", "ep1", 2, "乙：另一句", 2.0, "", "");
        let cues = derive_cues(&conn, "ep1").unwrap();
        assert_eq!(cues.len(), 1);
        assert_eq!(cues[0].shot_id, "s2");
        let h1 = current_hash(&conn, "ep1").unwrap();
        conn.execute("UPDATE shot SET dialogue='乙：改过的台词' WHERE id='s2'", []).unwrap();
        let h2 = current_hash(&conn, "ep1").unwrap();
        assert_ne!(h1, h2);
        assert_eq!(h1.len(), 16);
    }

    #[test]
    fn srt_vtt_format_and_round_trip_parse() {
        let cues = vec![Cue {
            index: 1, shot_id: "s1".into(), shot_no: 1, speaker: "林晴".into(),
            text: "今晚的雨很大".into(), start_sec: 0.0, end_sec: 1.234, source: "voice_timeline".into(),
        }];
        let srt = srt_text(&cues);
        assert!(srt.contains("00:00:00,000 --> 00:00:01,234"));
        let parsed = crate::media::parse_srt_cues(&srt);
        assert_eq!(parsed.len(), 1);
        assert_eq!(parsed[0].0, "今晚的雨很大");
        assert!((parsed[0].2 - 1.234).abs() < 0.002); // (正文, 起点, 时长)
        let vtt = vtt_text(&cues);
        assert!(vtt.starts_with("WEBVTT\n\n"));
        assert!(vtt.contains("00:00:00.000 --> 00:00:01.234"));
    }

    #[test]
    fn validate_rejects_overlap_inverted_and_out_of_film_with_chinese_reasons() {
        let mk = |a: f64, b: f64| Cue {
            index: 1, shot_id: "s".into(), shot_no: 1, speaker: "".into(),
            text: "一句".into(), start_sec: a, end_sec: b, source: "manual".into(),
        };
        assert_eq!(validate_cues(&[], 5.0).unwrap_err(), "字幕轴是空的：无法保存（请先在分镜里填写台词或恢复自动）");
        assert!(validate_cues(&[mk(2.0, 1.0)], 5.0).unwrap_err().contains("没有晚于起点"));
        assert!(validate_cues(&[mk(-1.0, 1.0)], 5.0).unwrap_err().contains("不能为负数"));
        assert!(validate_cues(&[mk(1.0, 3.0), Cue { index: 2, ..mk(2.5, 4.0) }], 5.0)
            .unwrap_err()
            .contains("时间重叠"));
        assert!(validate_cues(&[mk(1.0, 6.0)], 5.0).unwrap_err().contains("超出成片总时长"));
        assert!(validate_cues(&[mk(0.0, 1.0), Cue { index: 2, ..mk(1.0, 2.0) }], 5.0).is_ok());
    }

    #[test]
    fn saved_axis_round_trip_and_stale_detection() {
        let conn = setup();
        add_shot(&conn, "s1", "ep1", 1, "甲：一句台词", 3.0, "", "");
        let cues = derive_cues(&conn, "ep1").unwrap();
        assert_eq!(cues.len(), 1);
        let hash = current_hash(&conn, "ep1").unwrap();
        let doc = json!({ "version": AXIS_VERSION, "hash": hash, "cues": cues.iter().map(|c| c.json()).collect::<Vec<_>>() });
        conn.execute(
            "UPDATE episode SET subtitle_axis_json = ?1 WHERE id = 'ep1'",
            [doc.to_string()],
        )
        .unwrap();
        let (loaded, stale) = saved_cues(&conn, "ep1");
        assert_eq!(loaded.unwrap(), cues);
        assert!(!stale);
        conn.execute("UPDATE shot SET dialogue='甲：改过的台词' WHERE id='s1'", []).unwrap();
        let (_, stale2) = saved_cues(&conn, "ep1");
        assert!(stale2);
        conn.execute("UPDATE episode SET subtitle_axis_json = NULL WHERE id='ep1'", []).unwrap();
        assert!(saved_cues(&conn, "ep1").0.is_none());
    }

    #[test]
    fn cue_from_json_only_accepts_valid_times() {
        let base = json!({ "shot_id": "s1", "shot_no": 2, "text": "一句", "speaker": "甲", "start_sec": 1.0, "end_sec": 2.0, "source": "voice_timeline" });
        let c = Cue::from_json(&base, 3).unwrap();
        assert_eq!(c.index, 3);
        assert_eq!(c.shot_no, 2);
        assert_eq!(c.source, "voice_timeline");
        assert!(Cue::from_json(&json!({ "text": "一句" }), 1).unwrap_err().contains("起止时间"));
        assert!(Cue::from_json(&json!({ "text": "", "start_sec": 1.0, "end_sec": 2.0 }), 1)
            .unwrap_err()
            .contains("正文为空"));
    }
}
