//! G-26 审片清单外发（PRD 缺口，纯本地、最省积分）。
//!
//! 从某集成片生成一张「带镜头标记的审片清单」：
//! - 每个镜头一行：镜号 / 时间码（起-止）/ 一句话内容摘要 / 可选反馈输入位；
//! - 导出为单个 Markdown 或 HTML 文件，方便发给他人对照成片打勾反馈；
//! - **只读生成 + 导出**：复用 `subtitle_axis` 的镜头时间轴口径（镜头占时 = 配音时长 +
//!   尾巴，与 `media::shot_compose_duration` 同源），不调外部模型、不新增依赖、
//!   不改既有出图/合成链路、不写业务库。
//!
//! 时间码口径：逐镜从 0 秒累加 `shot_span`，得到该镜在成片里的「起-止」；
//! 同一镜内的台词（字幕轴 cue）也一并带出，供审片人对照。

use serde_json::{json, Value};
use tauri::State;

use crate::db::{self, Db};

/// 文件格式标识（对外导出 JSON 契约用）。
pub const FORMAT: &str = "f2studio.review_sheet";
pub const VERSION: u32 = 1;

fn text(v: &Value, k: &str) -> String {
    v.get(k)
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .trim()
        .to_string()
}

fn num(v: &Value, k: &str) -> f64 {
    v.get(k).and_then(|x| x.as_f64()).unwrap_or(0.0)
}

fn round2(x: f64) -> f64 {
    (x * 100.0).round() / 100.0
}

/// 秒 → 时间码：MM:SS（超过一小时 HH:MM:SS），与 review_feedback::format_timecode 同口径。
pub fn format_tc(sec: f64) -> String {
    if !sec.is_finite() || sec < 0.0 {
        return "00:00".into();
    }
    let total = sec.floor() as u64;
    let h = total / 3600;
    let m = (total % 3600) / 60;
    let s = total % 60;
    if h > 0 {
        format!("{h:02}:{m:02}:{s:02}")
    } else {
        format!("{m:02}:{s:02}")
    }
}

/// 一句话内容摘要：优先画面描述 description，其次动作 action，再其次台词；
/// 太长时截断到 60 字以内（中文按字符数），保证每个镜头一行不撑爆清单。
pub fn summary_of(shot: &Value) -> String {
    let mut s = text(shot, "description");
    if s.is_empty() {
        s = text(shot, "action");
    }
    if s.is_empty() {
        s = text(shot, "dialogue");
    }
    let s = s.replace(['\r', '\n'], " ");
    let s = s.trim();
    if s.is_empty() {
        return "（无画面描述）".into();
    }
    let chars: Vec<char> = s.chars().collect();
    if chars.len() <= 60 {
        s.to_string()
    } else {
        format!("{}…", chars[..59].iter().collect::<String>())
    }
}

/// 镜头在成片里占的秒数：与 subtitle_axis::shot_span / media::shot_compose_duration 同源。
fn shot_span(s: &Value) -> f64 {
    let audio = s.get("audio_duration").and_then(|v| v.as_f64());
    let base = s.get("duration_sec").and_then(|v| v.as_f64()).unwrap_or(3.0);
    crate::media::shot_compose_duration(audio, base)
}

/// 纯函数：按镜生成审片清单行。
/// 入参 `shots` 是 `shot` 表行（已按 index_no 排序、未软删），`cues` 是字幕轴 cue（
/// `subtitle_axis::derive_cues` 或已保存人工轴，含 shot_no / text / start_sec / end_sec）。
/// 每行含：镜号、起始秒、结束秒、时间码（起-止）、内容摘要、台词文本、可选反馈输入位。
pub fn build_rows(shots: &[Value], cues: &[Value]) -> Vec<Value> {
    let mut rows: Vec<Value> = Vec::new();
    let mut cursor = 0.0f64;
    for (i, s) in shots.iter().enumerate() {
        if !text(s, "deleted_at").is_empty() {
            continue;
        }
        let span = shot_span(s);
        let start = round2(cursor);
        let end = round2(cursor + span);
        let shot_no = s
            .get("index_no")
            .map(|v| v.as_i64().unwrap_or(0))
            .unwrap_or((i + 1) as i64);
        // 该镜的台词（字幕轴）：按 shot_id 取，避免镜号写错串行
        let sid = text(s, "id");
        let lines: Vec<&Value> = cues
            .iter()
            .filter(|c| text(c, "shot_id") == sid)
            .collect();
        let dialogue = lines
            .iter()
            .map(|c| text(c, "text"))
            .filter(|t| !t.is_empty())
            .collect::<Vec<_>>()
            .join(" / ");
        rows.push(json!({
            "index": rows.len() + 1,
            "shot_no": shot_no,
            "shot_id": sid,
            "start_sec": start,
            "end_sec": end,
            "duration_sec": round2(span),
            "timecode": format!("{}-{}", format_tc(start), format_tc(end)),
            "summary": summary_of(s),
            "dialogue": dialogue,
            "feedback": "",
        }));
        cursor += span;
    }
    rows
}

/// 纯函数：Markdown 版本。每镜一行（表格）＋ 反馈区，方便 Markdown 查看器/邮件粘贴。
pub fn render_markdown(project_title: &str, episode_title: &str, rows: &[Value]) -> String {
    let mut out = String::new();
    out.push_str(&format!("# 审片清单 · {} · {}\n\n", project_title, episode_title));
    out.push_str("> 对照成片逐镜反馈：在每行末尾写下意见即可（可选：通过 / 打回 + 说明）。\n\n");
    out.push_str("| 镜 | 时间码 | 内容摘要 | 台词 | 反馈 |\n");
    out.push_str("| --- | --- | --- | --- | --- |\n");
    for r in rows {
        out.push_str(&format!(
            "| {} | `{}` | {} | {} |  |\n",
            num(r, "shot_no"),
            text(r, "timecode"),
            text(r, "summary").replace('|', "\\|"),
            if text(r, "dialogue").is_empty() { "—".into() } else { text(r, "dialogue").replace('|', "\\|") },
        ));
    }
    out
}

/// 纯函数：HTML 版本。单文件自包含（无外部资源），带可写反馈输入位（textarea），
/// 方便发给他人直接在浏览器/编辑器里填意见后截图或回传。
pub fn render_html(project_title: &str, episode_title: &str, rows: &[Value]) -> String {
    let esc = |s: &str| -> String {
        s.replace('&', "&amp;")
            .replace('<', "&lt;")
            .replace('>', "&gt;")
            .replace('"', "&quot;")
    };
    let mut out = String::new();
    out.push_str("<!doctype html><html lang=\"zh-CN\"><head><meta charset=\"utf-8\">");
    out.push_str("<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">");
    out.push_str(&format!("<title>审片清单 · {} · 第 {} 集</title>", esc(project_title), esc(episode_title)));
    out.push_str("<style>body{font-family:system-ui,'Segoe UI',sans-serif;margin:24px;color:#222;background:#fff}h1{font-size:20px}table{border-collapse:collapse;width:100%;font-size:13px}th,td{border:1px solid #ccc;padding:6px 8px;vertical-align:top}th{background:#f4f4f4;text-align:left}textarea{width:100%;min-height:36px;resize:vertical}p.note{color:#666;font-size:12px}</style>");
    out.push_str("</head><body>");
    out.push_str(&format!("<h1>审片清单 · {} · 第 {} 集</h1>", esc(project_title), esc(episode_title)));
    out.push_str("<p class=\"note\">对照成片逐镜反馈：在「反馈」一栏写意见（通过 / 打回 + 说明）。</p>");
    out.push_str("<table><thead><tr><th>镜</th><th>时间码</th><th>内容摘要</th><th>台词</th><th>反馈</th></tr></thead><tbody>");
    for r in rows {
        out.push_str(&format!(
            "<tr><td>{}</td><td><code>{}</code></td><td>{}</td><td>{}</td><td><textarea aria-label=\"镜{}反馈\"></textarea></td></tr>",
            num(r, "shot_no"),
            esc(&text(r, "timecode")),
            esc(&text(r, "summary")),
            if text(r, "dialogue").is_empty() { "—".into() } else { esc(&text(r, "dialogue")) },
            num(r, "shot_no"),
        ));
    }
    out.push_str("</tbody></table></body></html>");
    out
}

/// 命令：生成审片清单（只读，不写库）。返回结构化数据 + 两种格式正文 + 默认导出路径。
#[tauri::command(rename_all = "snake_case")]
pub fn review_sheet_build(state: State<'_, Db>, episode_id: String) -> Result<Value, String> {
    let eid = episode_id.trim().to_string();
    if eid.is_empty() {
        return Err("episode_id 不能为空".into());
    }
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let ep = db::get_by_id(&conn, "episode", &eid)?;
    if ep.is_null() {
        return Err("剧集不存在，无法生成审片清单".into());
    }
    build_for(&conn, &eid, &ep)
}

/// 核心：读剧集 → 镜头 → 字幕轴 cue → 行 + 两种正文；不改库。
fn build_for(conn: &rusqlite::Connection, eid: &str, ep: &Value) -> Result<Value, String> {
    let project_id = text(ep, "project_id");
    let project = db::get_by_id(conn, "project", &project_id)?;
    let project_title = if project.is_null() {
        "（未命名项目）".to_string()
    } else {
        text(&project, "title")
    };
    let episode_title = format!("{}（第{}集）", text(ep, "title"), ep.get("index_no").and_then(|v| v.as_i64()).unwrap_or(0));
    let mut shots = db::list(conn, "shot", Some("episode_id"), Some(eid))?;
    shots.sort_by_key(|s| s.get("index_no").and_then(|v| v.as_i64()).unwrap_or(0));
    shots.retain(|s| text(s, "deleted_at").is_empty());
    let mut cues: Vec<Value> = Vec::new();
    for c in crate::subtitle_axis::derive_cues(conn, eid).unwrap_or_default() {
        cues.push(c.json());
    }
    let rows = build_rows(&shots, &cues);
    let md = render_markdown(&project_title, &episode_title, &rows);
    let html = render_html(&project_title, &episode_title, &rows);
    Ok(json!({
        "format": FORMAT,
        "version": VERSION,
        "ok": true,
        "episode_id": eid,
        "project_id": project_id,
        "project_title": project_title,
        "episode_title": episode_title,
        "rows": rows,
        "count": rows.len(),
        "total_sec": rows.last().map(|r| num(r, "end_sec")).unwrap_or(0.0),
        "markdown": md,
        "html": html,
        "note": "审片清单：每镜一行（镜号/时间码/内容摘要/台词/反馈位）；纯只读生成，不调用外部模型，不改动任何业务数据。",
    }))
}

/// 命令：把审片清单导出为单个 Markdown 或 HTML 文件到工程根 exports/（重名不覆盖）。
#[tauri::command(rename_all = "snake_case")]
pub fn review_sheet_export(
    state: State<'_, Db>,
    episode_id: String,
    format: Option<String>,
) -> Result<Value, String> {
    let eid = episode_id.trim().to_string();
    if eid.is_empty() {
        return Err("episode_id 不能为空".into());
    }
    let fmt = format.unwrap_or_else(|| "md".to_string()).to_lowercase();
    let ext = if fmt == "html" || fmt == "htm" { "html" } else { "md" };
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let ep = db::get_by_id(&conn, "episode", &eid)?;
    if ep.is_null() {
        return Err("剧集不存在，无法导出审片清单".into());
    }
    let built = build_for(&conn, &eid, &ep)?;
    let body = if ext == "html" {
        built.get("html").and_then(|v| v.as_str()).unwrap_or("").to_string()
    } else {
        built.get("markdown").and_then(|v| v.as_str()).unwrap_or("").to_string()
    };
    let pid = text(&ep, "project_id");
    let project = db::get_by_id(&conn, "project", &pid)?;
    let base = safe_name(&text(&project, "title"));
    let dir = crate::storage::current_root().join("exports");
    let path = write_doc(&dir, &format!("{base}_审片清单"), ext, &body)?;
    let _ = crate::storage::log_line(&format!(
        "审片清单导出（剧集 {}）：{} 镜 → {}",
        eid,
        built.get("count").and_then(|v| v.as_i64()).unwrap_or(0),
        path.display()
    ));
    let mut out = built.clone();
    out["path"] = json!(path.to_string_lossy());
    out["format_ext"] = json!(ext);
    out["ok"] = json!(true);
    Ok(out)
}

/// 过滤文件名危险字符（与 exportdoc::safe_name 同口径，避免路径穿越）。
fn safe_name(s: &str) -> String {
    let mut out = String::new();
    for ch in s.chars() {
        if matches!(ch, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') || (ch as u32) < 0x20 {
            out.push('_');
        } else {
            out.push(ch);
        }
    }
    let out = out.trim().trim_matches('.').to_string();
    if out.is_empty() {
        "未命名项目".to_string()
    } else {
        out.chars().take(48).collect()
    }
}

fn stamp() -> String {
    chrono::Local::now().format("%Y%m%d-%H%M%S").to_string()
}

/// 写文件：同秒重名自动加序号，绝不覆盖既有导出件。
fn write_doc(dir: &std::path::Path, base: &str, ext: &str, body: &str) -> Result<std::path::PathBuf, String> {
    std::fs::create_dir_all(dir).map_err(|e| format!("创建导出目录失败: {e}"))?;
    let stem = format!("{}_{}", base, stamp());
    let mut target = dir.join(format!("{stem}.{ext}"));
    let mut n = 2;
    while target.exists() {
        target = dir.join(format!("{stem}_{n}.{ext}"));
        n += 1;
    }
    std::fs::write(&target, body).map_err(|e| format!("写入审片清单失败: {e}"))?;
    Ok(target)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn shot(id: &str, no: i64, desc: &str, dur: f64) -> Value {
        json!({"id": id, "index_no": no, "description": desc, "duration_sec": dur, "deleted_at": ""})
    }

    #[test]
    fn format_tc_handles_minutes_and_hours() {
        assert_eq!(format_tc(0.0), "00:00");
        assert_eq!(format_tc(65.0), "01:05");
        assert_eq!(format_tc(3725.0), "01:02:05");
        assert_eq!(format_tc(-1.0), "00:00");
    }

    #[test]
    fn build_rows_accumulates_timecode_per_shot() {
        let shots = vec![shot("s1", 1, "主角推门进屋", 3.0), shot("s2", 2, "主角坐下看信", 4.0)];
        let cues = vec![
            json!({"shot_id": "s1", "shot_no": 1, "text": "我回来了", "start_sec": 0.0, "end_sec": 1.5}),
            json!({"shot_id": "s2", "shot_no": 2, "text": "这封信", "start_sec": 3.0, "end_sec": 4.0}),
        ];
        let rows = build_rows(&shots, &cues);
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0]["shot_no"], 1);
        assert_eq!(rows[0]["start_sec"], 0.0);
        assert_eq!(rows[0]["end_sec"], 3.0);
        assert_eq!(rows[0]["timecode"], "00:00-00:03");
        assert_eq!(rows[1]["start_sec"], 3.0);
        assert_eq!(rows[1]["end_sec"], 7.0);
        assert_eq!(rows[1]["timecode"], "00:03-00:07");
        assert_eq!(rows[1]["summary"], "主角坐下看信");
        assert_eq!(rows[0]["dialogue"], "我回来了");
        assert!(rows[0]["feedback"].as_str().unwrap().is_empty());
    }

    #[test]
    fn summary_falls_back_and_truncates() {
        let s = json!({"id": "s1", "index_no": 1, "description": "", "action": "奔跑", "duration_sec": 2.0});
        assert_eq!(summary_of(&s), "奔跑");
        let long = json!({"description": "长".repeat(80), "duration_sec": 2.0});
        let got = summary_of(&long);
        assert!(got.ends_with('…'));
        assert!(got.chars().count() <= 60);
        let empty = json!({"duration_sec": 2.0});
        assert_eq!(summary_of(&empty), "（无画面描述）");
    }

    #[test]
    fn markdown_has_header_table_and_feedback_cells() {
        let shots = vec![shot("s1", 1, "主角推门进屋", 3.0), shot("s2", 2, "主角坐下看信", 4.0)];
        let rows = build_rows(&shots, &[]);
        let md = render_markdown("测试剧", "开场（第1集）", &rows);
        assert!(md.contains("# 审片清单 · 测试剧"));
        assert!(md.contains("| 镜 | 时间码 | 内容摘要 | 台词 | 反馈 |"));
        assert!(md.contains("| 1 | `00:00-00:03` | 主角推门进屋 | — |  |"));
        assert!(md.contains("| 2 | `00:03-00:07` | 主角坐下看信 | — |  |"));
    }

    #[test]
    fn html_is_self_contained_with_textarea_feedback_slots() {
        let shots = vec![shot("s1", 1, "主角推门进屋", 3.0)];
        let rows = build_rows(&shots, &[]);
        let html = render_html("测试剧", "开场（第1集）", &rows);
        assert!(html.starts_with("<!doctype html>"));
        assert!(html.contains("<meta charset=\"utf-8\">"));
        assert!(html.contains("<textarea aria-label=\"镜1反馈\"></textarea>"));
        assert!(html.contains("00:00-00:03"));
        assert!(!html.contains("http://"));
        assert!(!html.contains("https://"));
    }

    #[test]
    fn build_for_reads_db_and_derives_cues() {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        conn.execute_batch(crate::db::SCHEMA).unwrap();
        crate::db::ensure_columns(&conn).unwrap();
        crate::db::upsert(&conn, "project", &json!({"id":"p1","title":"项目X"})).unwrap();
        crate::db::upsert(&conn, "episode", &json!({"id":"e1","project_id":"p1","index_no":1,"title":"第一集"})).unwrap();
        crate::db::upsert(&conn, "shot", &json!({"id":"s1","episode_id":"e1","index_no":1,"description":"推门","dialogue":"我回来了","duration_sec":3})).unwrap();
        crate::db::upsert(&conn, "shot", &json!({"id":"s2","episode_id":"e1","index_no":2,"description":"落座","dialogue":"","duration_sec":2})).unwrap();
        let ep = crate::db::get_by_id(&conn, "episode", "e1").unwrap();
        let out = build_for(&conn, "e1", &ep).unwrap();
        assert_eq!(out["count"], 2);
        assert_eq!(out["rows"][0]["timecode"], "00:00-00:03");
        assert_eq!(out["rows"][1]["timecode"], "00:03-00:05");
        assert_eq!(out["rows"][0]["dialogue"], "我回来了");
        assert!(out["markdown"].as_str().unwrap().contains("审片清单"));
        assert!(out["html"].as_str().unwrap().contains("<textarea"));
    }

    #[test]
    fn write_doc_does_not_overwrite_same_second() {
        let dir = std::env::temp_dir().join(format!("f2_review_sheet_test_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let p1 = write_doc(&dir, "测试_审片清单", "md", "a").unwrap();
        let p2 = write_doc(&dir, "测试_审片清单", "md", "b").unwrap();
        assert_ne!(p1, p2, "同秒重名应自动加序号，不覆盖");
        assert!(p1.exists() && p2.exists());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
