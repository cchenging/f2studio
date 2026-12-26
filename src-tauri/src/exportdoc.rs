//! 过程产物导出（G-05）：剧本（md）/ 分镜表（csv）/ 资产清单（csv）。
//!
//! 口径：与成片导出统一落在 `<工程根>/exports/`；只读库，不改任何业务数据；
//! 文件名带时间戳，重名不覆盖。CSV 带 UTF-8 BOM，Excel 双击不乱码。
//!
//! 拆成纯函数（script_md / storyboard_csv / asset_csv / csv_cell）+ 一个聚合命令，
//! 内容生成可单测，不依赖 Tauri 运行时。

use std::path::{Path, PathBuf};

use serde_json::{json, Value};
use tauri::State;

use crate::db::{self, Db};
use crate::storage;

fn text(v: &Value, key: &str) -> String {
    v.get(key)
        .map(|x| match x {
            Value::String(s) => s.clone(),
            Value::Null => String::new(),
            other => other.to_string(),
        })
        .unwrap_or_default()
        .trim()
        .to_string()
}

fn alive(v: &Value) -> bool {
    text(v, "deleted_at").is_empty()
}

/// 过滤文件名里的路径分隔符与控制字符，防止标题把文件写到 exports 之外。
fn safe_name(s: &str) -> String {
    let mut out = String::new();
    for ch in s.chars() {
        if matches!(ch, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|')
            || (ch as u32) < 0x20
        {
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

fn csv_cell(s: &str) -> String {
    let s = s.replace("\r\n", "\n");
    if s.contains(',') || s.contains('"') || s.contains('\n') || s.contains('\r') {
        format!("\"{}\"", s.replace('"', "\"\""))
    } else {
        s
    }
}

fn csv_row(cells: &[String]) -> String {
    format!("{}\n", cells.iter().map(|c| csv_cell(c)).collect::<Vec<_>>().join(","))
}

fn stamp() -> String {
    chrono::Local::now().format("%Y%m%d-%H%M%S").to_string()
}

/// 剧本 Markdown：项目信息 + 每集大纲 / 正文 / 场数。
pub fn script_md(project: &Value, episodes: &[Value]) -> String {
    let title = text(project, "title");
    let mut out = String::new();
    out.push_str(&format!("# {} · 剧本\n\n", title));
    let logline = text(project, "logline");
    if !logline.is_empty() {
        out.push_str(&format!("> {logline}\n\n"));
    }
    let world = text(project, "world");
    if !world.is_empty() {
        out.push_str(&format!("## 世界观\n\n{world}\n\n"));
    }
    let style = text(project, "style_prompt");
    if !style.is_empty() {
        out.push_str(&format!("## 画风\n\n{style}\n\n"));
    }
    if episodes.is_empty() {
        out.push_str("（暂无剧集正文）\n");
        return out;
    }
    for ep in episodes {
        let no = text(ep, "index_no");
        let name = text(ep, "title");
        out.push_str(&format!("---\n\n## 第 {} 集 {} \n\n", no, name));
        let outline = text(ep, "outline");
        if !outline.is_empty() {
            out.push_str(&format!("### 本集大纲\n\n{outline}\n\n"));
        }
        let script = text(ep, "script");
        out.push_str(&format!("### 剧本正文\n\n{}\n\n", if script.is_empty() { "（未写正文）" } else { &script }));
    }
    out
}

/// 分镜表 CSV：按集号、镜号排序；只导未软删镜头。
pub fn storyboard_csv(episodes: &[Value], shots: &[Value]) -> String {
    let ep_no: std::collections::HashMap<String, String> = episodes
        .iter()
        .map(|e| (text(e, "id"), text(e, "index_no")))
        .collect();
    let mut out = String::new();
    out.push_str(&csv_row(&[
        "集号".into(),
        "镜号".into(),
        "时长(秒)".into(),
        "景别".into(),
        "镜头运动".into(),
        "机位".into(),
        "画面描述".into(),
        "台词".into(),
        "动作/情绪".into(),
        "画面状态".into(),
        "参考图".into(),
        "视频".into(),
    ]));
    let mut rows: Vec<&Value> = shots.iter().filter(|s| alive(s)).collect();
    rows.sort_by(|a, b| {
        let ea = ep_no.get(&text(a, "episode_id")).cloned().unwrap_or_default();
        let eb = ep_no.get(&text(b, "episode_id")).cloned().unwrap_or_default();
        ea.cmp(&eb).then_with(|| text(a, "index_no").cmp(&text(b, "index_no")))
    });
    for s in rows {
        let action = text(s, "action");
        let emotion = text(s, "emotion");
        let state = if !text(s, "video_path").is_empty() {
            "已生视频"
        } else if !text(s, "image_path").is_empty() {
            if text(s, "image_draft") == "1" { "草案图" } else { "正式图" }
        } else {
            "缺图"
        };
        out.push_str(&csv_row(&[
            ep_no.get(&text(s, "episode_id")).cloned().unwrap_or_default(),
            text(s, "index_no"),
            text(s, "duration_sec"),
            text(s, "shot_size"),
            text(s, "camera"),
            text(s, "camera_position"),
            text(s, "description"),
            text(s, "dialogue"),
            vec![action, emotion].into_iter().filter(|x| !x.is_empty()).collect::<Vec<_>>().join(" / "),
            state.into(),
            text(s, "image_path"),
            text(s, "video_path"),
        ]));
    }
    out
}

/// 资产清单 CSV：角色 / 场景 / 道具三类，含锚点提示词与采用图路径。
pub fn asset_csv(chars: &[Value], locs: &[Value], props: &[Value]) -> String {
    let mut out = String::new();
    out.push_str(&csv_row(&[
        "类别".into(),
        "名称".into(),
        "定位/功能".into(),
        "描述".into(),
        "外观锚点".into(),
        "参考图".into(),
    ]));
    let groups: [(&str, &[Value]); 3] = [("角色", chars), ("场景", locs), ("道具", props)];
    for (kind, rows) in groups {
        for r in rows.iter().filter(|r| alive(r)) {
            let extra = match kind {
                "角色" => text(r, "role"),
                "场景" => text(r, "atmosphere"),
                _ => text(r, "func_desc"),
            };
            out.push_str(&csv_row(&[
                kind.into(),
                text(r, "name"),
                extra,
                text(r, "appearance"),
                text(r, "sheet_prompt"),
                text(r, "casting_ref"),
            ]));
        }
    }
    out
}

/// 写文件：CSV 带 BOM；同秒重名自动加序号，绝不覆盖已有导出件。
fn write_doc(dir: &Path, base: &str, ext: &str, body: &str) -> Result<PathBuf, String> {
    std::fs::create_dir_all(dir).map_err(|e| format!("创建导出目录失败: {e}"))?;
    let stem = format!("{}_{}", base, stamp());
    let mut target = dir.join(format!("{stem}.{ext}"));
    let mut n = 2;
    while target.exists() {
        target = dir.join(format!("{stem}_{n}.{ext}"));
        n += 1;
    }
    let content = if ext == "csv" {
        format!("\u{FEFF}{body}")
    } else {
        body.to_string()
    };
    std::fs::write(&target, content).map_err(|e| format!("写入导出文件失败: {e}"))?;
    Ok(target)
}

/// 一键导出三类过程产物，返回每类文件路径与内容行数。
#[tauri::command(rename_all = "snake_case")]
pub fn export_process_docs(
    db: State<'_, Db>,
    project_id: String,
    episode_id: Option<String>,
) -> Result<Value, String> {
    let conn = db.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let project = db::get_by_id(&conn, "project", &project_id)?;
    if project.is_null() {
        return Err("项目不存在".into());
    }
    let mut episodes: Vec<Value> = db::list(&conn, "episode", Some("project_id"), Some(&project_id))?;
    if let Some(eid) = episode_id.as_deref().filter(|s| !s.trim().is_empty()) {
        episodes.retain(|e| text(e, "id") == eid);
    }
    let ep_ids: Vec<String> = episodes.iter().map(|e| text(e, "id")).filter(|s| !s.is_empty()).collect();
    let mut shots = Vec::new();
    for eid in &ep_ids {
        shots.extend(db::list(&conn, "shot", Some("episode_id"), Some(eid))?);
    }
    let chars = db::list(&conn, "character", Some("project_id"), Some(&project_id))?;
    let locs = db::list(&conn, "location", Some("project_id"), Some(&project_id))?;
    let props = db::list(&conn, "prop", Some("project_id"), Some(&project_id))?;

    let dir = storage::current_root().join("exports");
    let base = safe_name(&text(&project, "title"));
    let script = script_md(&project, &episodes);
    let board = storyboard_csv(&episodes, &shots);
    let assets = asset_csv(&chars, &locs, &props);

    let p_script = write_doc(&dir, &format!("{base}_剧本"), "md", &script)?;
    let p_board = write_doc(&dir, &format!("{base}_分镜表"), "csv", &board)?;
    let p_assets = write_doc(&dir, &format!("{base}_资产清单"), "csv", &assets)?;

    Ok(json!({
        "ok": true,
        "dir": dir.to_string_lossy(),
        "script": p_script.to_string_lossy(),
        "storyboard": p_board.to_string_lossy(),
        "assets": p_assets.to_string_lossy(),
        "episodes": episodes.len(),
        "shots": shots.iter().filter(|s| alive(s)).count(),
        "assets_count": chars.iter().filter(|r| alive(r)).count()
            + locs.iter().filter(|r| alive(r)).count()
            + props.iter().filter(|r| alive(r)).count(),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn safe_name_blocks_path_traversal() {
        assert_eq!(safe_name("../../evil/name"), "_.._evil_name");
        assert_eq!(safe_name("   "), "未命名项目");
        assert_eq!(safe_name("a".repeat(100).as_str()).len(), 48);
    }

    #[test]
    fn csv_cell_quotes_commas_quotes_and_newlines() {
        assert_eq!(csv_cell("普通"), "普通");
        assert_eq!(csv_cell("a,b"), "\"a,b\"");
        assert_eq!(csv_cell("说\"你好\""), "\"说\"\"你好\"\"\"");
        assert_eq!(csv_cell("a\nb"), "\"a\nb\"");
    }

    #[test]
    fn script_md_contains_project_and_episode_text() {
        let p = json!({"title": "测试剧", "logline": "一句话", "world": "架空都市", "style_prompt": "国漫厚涂"});
        let eps = vec![json!({"id": "e1", "index_no": "1", "title": "开场", "outline": "钩子", "script": "主角登场"})];
        let md = script_md(&p, &eps);
        assert!(md.contains("# 测试剧 · 剧本"));
        assert!(md.contains("## 第 1 集 开场"));
        assert!(md.contains("主角登场"));
        assert!(script_md(&p, &[]).contains("暂无剧集正文"));
    }

    #[test]
    fn storyboard_csv_sorts_by_episode_and_shot_and_marks_draft() {
        let eps = vec![json!({"id": "e1", "index_no": "1"}), json!({"id": "e2", "index_no": "2"})];
        let shots = vec![
            json!({"episode_id": "e2", "index_no": "1", "description": "第二集第一镜"}),
            json!({"episode_id": "e1", "index_no": "2", "description": "草案", "image_path": "a.jpg", "image_draft": 1}),
            json!({"episode_id": "e1", "index_no": "1", "description": "正式", "image_path": "b.jpg", "image_draft": 0}),
            json!({"episode_id": "e1", "index_no": "3", "description": "已删", "deleted_at": "2026-01-01"}),
        ];
        let csv = storyboard_csv(&eps, &shots);
        let lines: Vec<&str> = csv.lines().collect();
        assert_eq!(lines.len(), 4, "表头 + 3 条未删镜头");
        assert!(lines[1].contains("正式") && lines[1].contains("正式图"));
        assert!(lines[2].contains("草案") && lines[2].contains("草案图"));
        assert!(lines[3].contains("第二集第一镜"));
    }

    #[test]
    fn asset_csv_covers_three_kinds_and_skips_deleted() {
        let chars = vec![json!({"name": "林渡", "role": "主角", "appearance": "黑发", "sheet_prompt": "锚点", "casting_ref": "c.jpg"})];
        let locs = vec![json!({"name": "天台", "atmosphere": "雨夜", "deleted_at": "2026-01-01"})];
        let props = vec![json!({"name": "伞", "func_desc": "挡雨"})];
        let csv = asset_csv(&chars, &locs, &props);
        assert!(csv.contains("角色,林渡,主角"));
        assert!(csv.contains("道具,伞,挡雨"));
        assert!(!csv.contains("天台"), "软删资产不导出");
    }
}
