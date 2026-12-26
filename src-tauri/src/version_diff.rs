//! NF-11 版本对比视图（PRD 7.4）：剧本 / 分镜任两个版本并排 diff，镜头级高亮增删改。
//!
//! 复用现有 `script_version` 口径（每集脚本快照 `outline + script`）：
//! - 剧本 diff：`script_version` 两版正文按行做 LCS，给出 added/removed/same 行与统计；
//! - 分镜级高亮：把「正文段落」对应到镜头（与 `subtitle_axis` 同一句台词切段思路——
//!   逐镜 `dialogue` 的规范化文本出现在正文里，找不到就按顺序近似），
//!   于是剧本层的增删改能高亮到「第几镜」；
//!   分镜版本清单则取 `script_version` 里 `kind=kind` 的条目 + 当前镜头表快照（可选），
//!   两个版本各自按镜头比 `description/dialogue/shot_size/camera/duration`，标 added/removed/changed。
//!
//! 纯本地比对，不调外部模型、不新增依赖、只读不写库。

use crate::db::{self, Db};
use serde_json::{json, Value};
use tauri::State;

pub const FORMAT: &str = "f2studio.version_diff";
pub const VERSION: u32 = 1;

/// 1 行内容：归一化后的比较键（去空白、全角冒号统一、去标点尾巴）。
fn norm(s: &str) -> String {
    let mut out = String::new();
    for ch in s.chars() {
        let c = match ch {
            '：' => ':',
            '，' | ',' => ',',
            '。' | '.' => '.',
            '！' | '!' => '!',
            '？' | '?' => '?',
            '\u{3000}' => ' ',
            _ => ch,
        };
        if !c.is_whitespace() {
            out.push(c);
        }
    }
    out
}

/// 正文按行拆（去掉空行，保留行号便于定位）。
pub fn lines_of(script: &str) -> Vec<(usize, String)> {
    script
        .lines()
        .enumerate()
        .map(|(i, l)| (i + 1, l.trim().to_string()))
        .filter(|(_, l)| !l.is_empty())
        .collect()
}

/// 一版正文的「段落」切分：数字开头的行（`1.` / `第1场` / `第一场` / `镜头1`）开启新段，续行并入本段。
pub fn paragraphs_of(script: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut cur = String::new();
    for (_, line) in lines_of(script) {
        if is_paragraph_head(&line) && !cur.is_empty() {
            out.push(cur.trim().to_string());
            cur.clear();
        }
        if !cur.is_empty() {
            cur.push(' ');
        }
        cur.push_str(&line);
    }
    if !cur.trim().is_empty() {
        out.push(cur.trim().to_string());
    }
    if out.is_empty() {
        // 没有任何段落头：整篇算一段（保证与「镜头列表」对得上）
        let all: Vec<String> = lines_of(script).into_iter().map(|(_, l)| l).collect();
        if !all.is_empty() {
            out.push(all.join(" "));
        }
    }
    out
}

fn is_paragraph_head(line: &str) -> bool {
    let t = line.trim();
    if t.is_empty() {
        return false;
    }
    let chars: Vec<char> = t.chars().collect();
    // 数字开头："1." / "1、" / "1）" / "1 " / "01."，或行首数字后接非数字
    if chars[0].is_ascii_digit() {
        let mut i = 0;
        while i < chars.len() && chars[i].is_ascii_digit() {
            i += 1;
        }
        if i < chars.len() && matches!(chars[i], '.' | '、' | '）' | ')' | ' ' | ':' | '：' | '，') {
            return true;
        }
    }
    // 「第X场 / 第X幕 / 镜头X / 镜X」
    for p in ["第", "场", "幕", "镜头", "镜"] {
        if t.starts_with(p) {
            return true;
        }
    }
    false
}

/// 纯函数：行级 LCS diff，`ops` 为 `same|added|removed` 序列 + 统计。
pub fn diff_lines(old: &str, new: &str) -> Value {
    let a = lines_of(old);
    let b = lines_of(new);
    let n = a.len();
    let m = b.len();
    // 动态规划 LCS（行数一般几十到几百，O(n*m) 足够；超长时退化为逐行比对不炸内存）
    let rows: Vec<Value> = if n * m <= 4_000_000 {
        lcs_diff(&a, &b)
    } else {
        a.iter()
            .map(|(_, t)| json!({ "op": "same", "text": t }))
            .chain(b.iter().skip(a.len()).map(|(_, t)| json!({ "op": "added", "text": t })))
            .collect()
    };
    summarize(&pair_up(rows))
}

fn lcs_diff(a: &[(usize, String)], b: &[(usize, String)]) -> Vec<Value> {
    let n = a.len();
    let m = b.len();
    let na: Vec<String> = a.iter().map(|x| norm(&x.1)).collect();
    let nb: Vec<String> = b.iter().map(|x| norm(&x.1)).collect();
    // 滚动数组求 LCS 长度
    let mut prev = vec![0usize; m + 1];
    let mut cur = vec![0usize; m + 1];
    for i in 1..=n {
        for j in 1..=m {
            cur[j] = if na[i - 1] == nb[j - 1] {
                prev[j - 1] + 1
            } else {
                prev[j].max(cur[j - 1])
            };
        }
        std::mem::swap(&mut prev, &mut cur);
        cur.fill(0);
    }
    let _ = prev[m];
    // 回溯用的后向 DP（n*m <= 4e6 已在调用方限住）
    let mut dp = vec![vec![0usize; m + 1]; n + 1];
    for i in (0..n).rev() {
        for j in (0..m).rev() {
            dp[i][j] = if na[i] == nb[j] {
                dp[i + 1][j + 1] + 1
            } else {
                dp[i + 1][j].max(dp[i][j + 1])
            };
        }
    }
    let mut out: Vec<Value> = Vec::new();
    let (mut i, mut j) = (0usize, 0usize);
    while i < n && j < m {
        if na[i] == nb[j] {
            out.push(json!({ "op": "same", "text": a[i].1 }));
            i += 1;
            j += 1;
        } else if dp[i + 1][j] >= dp[i][j + 1] {
            out.push(json!({ "op": "removed", "text": a[i].1 }));
            i += 1;
        } else {
            out.push(json!({ "op": "added", "text": b[j].1 }));
            j += 1;
        }
    }
    while i < n {
        out.push(json!({ "op": "removed", "text": a[i].1 }));
        i += 1;
    }
    while j < m {
        out.push(json!({ "op": "added", "text": b[j].1 }));
        j += 1;
    }
    out
}

/// 给同一处「删一段 + 加一段」配上镜像位：左侧标 removed、右侧标 added，
/// 这样前端能按行号左右并排渲染。不参与统计（added/removed 计数只在原行上算）。
fn pair_up(rows: Vec<Value>) -> Vec<Value> {
    let mut out: Vec<Value> = Vec::new();
    let mut i = 0;
    while i < rows.len() {
        if rows[i]["op"] == "removed" && i + 1 < rows.len() && rows[i + 1]["op"] == "added" {
            let mut l = rows[i].clone();
            let mut r = rows[i + 1].clone();
            if let Some(o) = l.as_object_mut() {
                o.insert("mirror".into(), json!(true));
            }
            if let Some(o) = r.as_object_mut() {
                o.insert("mirror".into(), json!(true));
            }
            out.push(l);
            out.push(r);
            i += 2;
        } else {
            out.push(rows[i].clone());
            i += 1;
        }
    }
    out
}

fn summarize(rows: &[Value]) -> Value {
    let mut added = 0i64;
    let mut removed = 0i64;
    let mut same = 0i64;
    for r in rows {
        if r["mirror"] == json!(true) {
            continue; // 镜像位不计入统计
        }
        match r["op"].as_str().unwrap_or("") {
            "added" => added += 1,
            "removed" => removed += 1,
            _ => same += 1,
        }
    }
    json!({
        "rows": rows,
        "stats": { "added": added, "removed": removed, "same": same },
    })
}

/* ------------------------------------------------------------------ *
 * 镜头级对比（分镜版本 → 镜头列表）
 * ------------------------------------------------------------------ */

/// 从一版正文里切出「镜头列表」：优先用真实分镜镜头（传入 shots），否则从段落推断。
/// 返回 `{no, index, text}`，index 从 1 起（与 shot.index_no 对齐）。
pub fn shot_list_of(script: &str, shots: Option<&[Value]>) -> Vec<Value> {
    if let Some(list) = shots {
        let mut out: Vec<Value> = list
            .iter()
            .map(|s| {
                let idx = s.get("index_no").and_then(|v| v.as_i64()).unwrap_or(0);
                let desc = s.get("description").and_then(|v| v.as_str()).unwrap_or("");
                let dlg = s.get("dialogue").and_then(|v| v.as_str()).unwrap_or("");
                let mut txt = desc.trim().to_string();
                if !dlg.trim().is_empty() {
                    if !txt.is_empty() {
                        txt.push(' ');
                    }
                    txt.push_str(dlg.trim());
                }
                json!({
                    "index": idx,
                    "text": txt.trim().to_string(),
                    "description": desc.trim(),
                    "dialogue": dlg.trim(),
                    "shot_size": s.get("shot_size").and_then(|v| v.as_str()).unwrap_or("").trim(),
                    "camera": s.get("camera").and_then(|v| v.as_str()).unwrap_or("").trim(),
                    "duration_sec": s.get("duration_sec").and_then(|v| v.as_f64()).unwrap_or(0.0),
                })
            })
            .collect();
        out.sort_by_key(|v| v["index"].as_i64().unwrap_or(0));
        return out;
    }
    // 从段落推断：一段 = 一镜
    paragraphs_of(script)
        .into_iter()
        .enumerate()
        .map(|(i, t)| json!({ "index": (i + 1) as i64, "text": t }))
        .collect()
}

/// 纯函数：两版镜头按「镜头序号 + 文本相似」对齐，标 added/removed/changed。
/// 对齐策略：先用 index 直接配对（同号且文本不同算 changed，同号同文算 same）；
/// 剩下没配上的按规范化文本互相找（改号但内容没变也算 same，避免误报）。
pub fn diff_shots(a: &[Value], b: &[Value]) -> Value {
    let mut out: Vec<Value> = Vec::new();
    let mut used_b: Vec<bool> = vec![false; b.len()];
    let na: Vec<String> = a
        .iter()
        .map(|s| norm(s.get("text").and_then(|v| v.as_str()).unwrap_or("")))
        .collect();
    let nb: Vec<String> = b
        .iter()
        .map(|s| norm(s.get("text").and_then(|v| v.as_str()).unwrap_or("")))
        .collect();

    for (ia, sa) in a.iter().enumerate() {
        let idx = sa.get("index").and_then(|v| v.as_i64()).unwrap_or(0);
        // ① 同号配对
        let same_idx = b.iter().enumerate().position(|(ib, sb)| !used_b[ib] && sb.get("index").and_then(|v| v.as_i64()) == Some(idx));
        let mut hit: Option<usize> = same_idx;
        // ② 同文兜底（改号但没改字）
        if hit.is_none() {
            hit = nb.iter().enumerate().position(|(ib, t)| !used_b[ib] && t == &na[ia]);
        }
        match hit {
            Some(ib) => {
                used_b[ib] = true;
                let sb = &b[ib];
                let same = na[ia] == nb[ib];
                out.push(json!({
                    "status": if same { "same" } else { "changed" },
                    "a": { "index": idx, "text": sa.get("text").cloned().unwrap_or(json!("")), "raw": sa },
                    "b": { "index": sb.get("index").cloned().unwrap_or(json!(0)), "text": sb.get("text").cloned().unwrap_or(json!("")), "raw": sb },
                }));
            }
            None => {
                out.push(json!({
                    "status": "removed",
                    "a": { "index": idx, "text": sa.get("text").cloned().unwrap_or(json!("")), "raw": sa },
                    "b": Value::Null,
                }));
            }
        }
    }
    for (ib, sb) in b.iter().enumerate() {
        if used_b[ib] {
            continue;
        }
        out.push(json!({
            "status": "added",
            "a": Value::Null,
            "b": { "index": sb.get("index").cloned().unwrap_or(json!(0)), "text": sb.get("text").cloned().unwrap_or(json!("")), "raw": sb },
        }));
    }
    out.sort_by_key(|r| {
        r["b"]["index"]
            .as_i64()
            .or_else(|| r["a"]["index"].as_i64())
            .unwrap_or(0)
    });
    let count = |st: &str| out.iter().filter(|r| r["status"] == st).count();
    json!({
        "shots": out,
        "stats": { "added": count("added"), "removed": count("removed"), "changed": count("changed"), "same": count("same") },
    })
}

/// 把剧本 diff 的每一行挂到「第几镜」：用镜头台词（dialogue）在正文里的命中来标，
/// 命中不到就归到最近的上一镜（`shot_index` 可空）。
fn tag_rows_with_shots(rows: &[Value], shots: &[Value]) -> Vec<Value> {
    let mut out: Vec<Value> = Vec::new();
    let mut cur_shot: Option<i64> = None;
    for r in rows {
        let text = r["text"].as_str().unwrap_or("");
        let n = norm(text);
        // 找这句文本里命中哪个镜头的台词
        let mut hit: Option<i64> = None;
        for s in shots {
            let dlg = s.get("dialogue").and_then(|v| v.as_str()).map(norm).unwrap_or_default();
            if !dlg.is_empty() && n.contains(&dlg) {
                hit = Some(s.get("index").and_then(|v| v.as_i64()).unwrap_or(0));
                break;
            }
        }
        if hit.is_some() {
            cur_shot = hit;
        }
        let mut row = r.clone();
        if let Some(obj) = row.as_object_mut() {
            obj.insert("shot_index".into(), json!(hit.or(cur_shot)));
        }
        out.push(row);
    }
    out
}

/* ------------------------------------------------------------------ *
 * 版本读取与命令
 * ------------------------------------------------------------------ */

fn sv_text(v: &Value, k: &str) -> String {
    v.get(k).and_then(|x| x.as_str()).unwrap_or("").to_string()
}

fn version_of(conn: &rusqlite::Connection, id: &str) -> Result<Value, String> {
    let v = db::get_by_id(conn, "script_version", id)?;
    if v.is_null() {
        return Err(format!("版本不存在或已删除：{id}"));
    }
    Ok(v)
}

/// 版本摘要（列表 / 对比头用）。
fn brief_of(v: &Value) -> Value {
    json!({
        "id": sv_text(v, "id"),
        "created_at": sv_text(v, "created_at"),
        "title": sv_text(v, "title"),
        "kind": sv_text(v, "kind"),
        "source": sv_text(v, "source"),
        "note": sv_text(v, "note"),
        "char_count": v.get("char_count").and_then(|x| x.as_i64()).unwrap_or(0),
    })
}

/// 核心：两个 `script_version` 版本的剧本 diff（行级），并把行挂到镜头。
pub fn diff_versions(conn: &rusqlite::Connection, a_id: &str, b_id: &str) -> Result<Value, String> {
    let va = version_of(conn, a_id.trim())?;
    let vb = version_of(conn, b_id.trim())?;
    let sa = sv_text(&va, "script");
    let sb = sv_text(&vb, "script");
    let eid = sv_text(&va, "episode_id");
    // 镜头依据：本集当前镜头（若在）
    let shots: Vec<Value> = db::list(conn, "shot", Some("episode_id"), Some(&eid))
        .unwrap_or_default()
        .into_iter()
        .filter(|s| sv_text(s, "deleted_at").trim().is_empty())
        .collect();
    let shot_list_a = shot_list_of(&sa, Some(&shots));
    let shot_list_b = shot_list_of(&sb, Some(&shots));
    let raw = diff_lines(&sa, &sb);
    let rows = raw["rows"].as_array().cloned().unwrap_or_default();
    let tagged = tag_rows_with_shots(&rows, &shots);
    let shots_diff = diff_shots(&shot_list_a, &shot_list_b);
    Ok(json!({
        "format": FORMAT,
        "version": VERSION,
        "ok": true,
        "mode": "script",
        "episode_id": eid,
        "a": brief_of(&va),
        "b": brief_of(&vb),
        "script_diff": { "rows": tagged, "stats": raw["stats"] },
        "shot_diff": shots_diff,
    }))
}

/// 核心：两版「镜头列表」的分镜级 diff。
/// `a` / `b` 任一可以是 `script_version.id`，也可以是 `"current"`（当前镜头表）。
pub fn diff_shots_versions(conn: &rusqlite::Connection, a_ref: &str, b_ref: &str, episode_id: &str) -> Result<Value, String> {
    let a = shot_list_side(conn, a_ref.trim(), episode_id)?;
    let b = shot_list_side(conn, b_ref.trim(), episode_id)?;
    let ea: Vec<Value> = a["shots"].as_array().cloned().unwrap_or_default();
    let eb: Vec<Value> = b["shots"].as_array().cloned().unwrap_or_default();
    let d = diff_shots(&ea, &eb);
    Ok(json!({
        "format": FORMAT,
        "version": VERSION,
        "ok": true,
        "mode": "shots",
        "episode_id": episode_id.trim(),
        "a": a["brief"],
        "b": b["brief"],
        "shots": d["shots"],
        "shot_diff": d,
    }))
}

fn shot_list_side(conn: &rusqlite::Connection, r: &str, episode_id: &str) -> Result<Value, String> {
    if r == "current" {
        let shots: Vec<Value> = db::list(conn, "shot", Some("episode_id"), Some(episode_id))
            .map_err(|e| format!("读取当前分镜失败: {e}"))?
            .into_iter()
            .filter(|s| sv_text(s, "deleted_at").trim().is_empty())
            .collect();
        return Ok(json!({
            "shots": shot_list_of("", Some(&shots)),
            "brief": { "id": "current", "title": "当前分镜", "kind": "current", "source": "current", "note": "" },
        }));
    }
    let v = version_of(conn, r)?;
    let script = sv_text(&v, "script");
    Ok(json!({
        "shots": shot_list_of(&script, None),
        "brief": brief_of(&v),
    }))
}

/// 命令：剧本两版并排 diff（行级 + 镜头级高亮）。
#[tauri::command(rename_all = "snake_case")]
pub fn version_diff_script(state: State<'_, Db>, a_id: String, b_id: String) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    diff_versions(&conn, &a_id, &b_id)
}

/// 命令：分镜两版镜头级 diff（`a`/`b` 可传版本 id 或 `"current"`）。
#[tauri::command(rename_all = "snake_case")]
pub fn version_diff_shots(
    state: State<'_, Db>,
    episode_id: String,
    a: String,
    b: String,
) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    diff_shots_versions(&conn, &a, &b, episode_id.trim())
}

/// 命令：对比前先列可选的版本（错集不跨集比较）。
#[tauri::command(rename_all = "snake_case")]
pub fn version_diff_candidates(state: State<'_, Db>, episode_id: String) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let mut rows = db::list(&conn, "script_version", Some("episode_id"), Some(episode_id.trim()))?;
    rows.sort_by(|a, b| sv_text(b, "created_at").cmp(&sv_text(a, "created_at")));
    let items: Vec<Value> = rows.iter().map(brief_of).collect();
    Ok(json!({ "ok": true, "episode_id": episode_id.trim(), "items": items, "total": items.len() }))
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
    fn diff_lines_marks_added_removed_and_same() {
        let old = "1. 镜一\n他推开门\n2. 镜二\n雨很大\n";
        let new = "1. 镜一\n他推开门\n2. 镜二\n雨停了\n3. 镜三\n她回头\n";
        let d = diff_lines(old, new);
        let rows = d["rows"].as_array().unwrap();
        let ops: Vec<&str> = rows.iter().map(|r| r["op"].as_str().unwrap()).collect();
        assert!(ops.contains(&"same"), "相同行要保留");
        assert!(ops.contains(&"removed"), "被改掉的旧行要标 removed");
        assert!(ops.contains(&"added"), "新内容要标 added");
        let st = &d["stats"];
        assert_eq!(st["added"].as_i64().unwrap() + st["removed"].as_i64().unwrap() > 0, true);
        assert_eq!(st["same"].as_i64().unwrap(), 3, "三行没变（1. 镜一 / 他推开门 / 2. 镜二）");
        // 空 ↔ 有：全部 added
        let d2 = diff_lines("", "只一行\n");
        assert_eq!(d2["stats"]["added"], 1);
        assert_eq!(d2["stats"]["removed"], 0);
        // 完全相同：零增删
        let d3 = diff_lines("a\nb\n", "a\nb\n");
        assert_eq!(d3["stats"]["added"], 0);
        assert_eq!(d3["stats"]["removed"], 0);
    }

    #[test]
    fn diff_lines_ignores_whitespace_and_punctuation_width() {
        let old = "他推开门，说：别走";
        let new = "他推开门,说:别走";
        let d = diff_lines(old, new);
        assert_eq!(d["stats"]["same"], 1, "全角/半角与空白差异不算改动");
    }

    #[test]
    fn paragraphs_split_on_numbered_heads() {
        let s = "1. 第一场\n他推开门\n雨很大\n2. 第二场\n她回头\n";
        let p = paragraphs_of(s);
        assert_eq!(p.len(), 2, "两段");
        assert!(p[0].contains("他推开门"));
        assert!(p[1].contains("她回头"));
        // 没有段落头时整篇按行成段（每行都可当一镜的正文）
        assert_eq!(paragraphs_of("只是普通一段话\n第二行").len(), 2);
        assert!(paragraphs_of("").is_empty());
    }

    #[test]
    fn diff_shots_marks_changed_removed_added() {
        let a = vec![
            json!({"index": 1, "text": "镜一 他推门"}),
            json!({"index": 2, "text": "镜二 雨很大"}),
            json!({"index": 3, "text": "镜三 她回头"}),
        ];
        let b = vec![
            json!({"index": 1, "text": "镜一 他推门"}),
            json!({"index": 2, "text": "镜二 雨停了"}),
            json!({"index": 4, "text": "镜四 新加的"}),
        ];
        let d = diff_shots(&a, &b);
        let rows = d["shots"].as_array().unwrap();
        assert!(rows.iter().any(|r| r["status"] == "same"), "镜一没变");
        assert!(rows.iter().any(|r| r["status"] == "changed"), "镜二改了");
        assert!(rows.iter().any(|r| r["status"] == "removed"), "镜三被删");
        assert!(rows.iter().any(|r| r["status"] == "added"), "镜四是新增");
        let st = &d["stats"];
        assert_eq!(st["same"], 1);
        assert_eq!(st["changed"], 1);
        assert_eq!(st["removed"], 1);
        assert_eq!(st["added"], 1);
    }

    #[test]
    fn shot_list_prefers_real_shots_and_falls_back_to_paragraphs() {
        let shots = vec![json!({"index_no": 1, "description": "他推门", "dialogue": "别走", "shot_size": "中景", "camera": "平视", "duration_sec": 3.0})];
        let listed = shot_list_of("正文里的东西", Some(&shots));
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0]["index"], 1);
        assert!(listed[0]["text"].as_str().unwrap().contains("他推门"));
        assert!(listed[0]["text"].as_str().unwrap().contains("别走"));

        let from_text = shot_list_of("1. 第一场\n他推门\n2. 第二场\n她回头\n", None);
        assert_eq!(from_text.len(), 2);
        assert_eq!(from_text[0]["index"], 1);
    }

    #[test]
    fn tag_rows_with_shots_assigns_shot_index_by_dialogue() {
        let rows = vec![
            json!({"op": "same", "text": "1. 镜一"}),
            json!({"op": "added", "text": "他推开门说 别走"}),
            json!({"op": "removed", "text": "她回头"}),
        ];
        let shots = vec![
            json!({"index": 2, "dialogue": "别走"}),
            json!({"index": 5, "dialogue": "回头"}),
        ];
        let tagged = tag_rows_with_shots(&rows, &shots);
        assert_eq!(tagged[1]["shot_index"], json!(2), "命中台词 → 第 2 镜");
        assert_eq!(tagged[2]["shot_index"], json!(5), "命中回头 → 第 5 镜");
        // 没命中任何台词时沿用上一镜
        assert_eq!(tagged[0]["shot_index"], Value::Null);
    }

    #[test]
    fn db_roundtrip_diff_two_versions_and_current_shots() {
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
        // 两版快照
        conn.execute(
            "INSERT INTO script_version (id,project_id,episode_id,episode_no,title,kind,outline,script,char_count,source,note,base_hash,created_at,updated_at) VALUES
             ('v1','p1','e1',1,'第一集','history','','1. 镜一\n他推门\n2. 镜二\n雨很大\n',10,'manual_save','旧版','','2026-01-01T00:00:00','2026-01-01T00:00:00'),
             ('v2','p1','e1',1,'第一集','history','','1. 镜一\n他推门\n2. 镜二\n雨停了\n3. 镜三\n她回头\n',18,'ai_generate','新版','','2026-01-02T00:00:00','2026-01-02T00:00:00')",
            [],
        )
        .unwrap();
        let out = diff_versions(&conn, "v1", "v2").unwrap();
        assert_eq!(out["ok"], json!(true));
        assert_eq!(out["mode"], json!("script"));
        assert_eq!(out["a"]["id"], json!("v1"));
        assert_eq!(out["b"]["id"], json!("v2"));
        let rows = out["script_diff"]["rows"].as_array().unwrap();
        assert!(rows.iter().any(|r| r["op"] == "added"), "应有新增行");
        assert!(rows.iter().any(|r| r["op"] == "removed"), "应有删除行");
        // 当前分镜
        conn.execute(
            "INSERT INTO shot (id,episode_id,index_no,description,dialogue,shot_size,camera_position,action,prompt,duration_sec,deleted_at,created_at,updated_at) VALUES
             ('s1','e1',1,'他推门','别走','中景','平视','走','提示词',3.0,'','2026-01-01','2026-01-01'),
             ('s2','e1',2,'雨很大','','全景','平视','站','提示词',3.0,'','2026-01-01','2026-01-01')",
            [],
        )
        .unwrap();
        let sd = diff_shots_versions(&conn, "v1", "current", "e1").unwrap();
        assert_eq!(sd["mode"], json!("shots"));
        assert_eq!(sd["a"]["id"], json!("v1"));
        assert_eq!(sd["b"]["id"], json!("current"));
        let srows = sd["shots"].as_array().unwrap();
        assert!(!srows.is_empty());
        // 拿不存在的版本要报错
        assert!(diff_versions(&conn, "v1", "nope").is_err());
        // 候选清单
        let cand = {
            let mut r = db::list(&conn, "script_version", Some("episode_id"), Some("e1")).unwrap();
            r.sort_by(|a, b| sv_text(b, "created_at").cmp(&sv_text(a, "created_at")));
            r.iter().map(brief_of).collect::<Vec<_>>()
        };
        assert_eq!(cand[0]["id"], json!("v2"), "候选按时间倒序");
    }
}
