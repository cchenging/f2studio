//! 阶段技能包：把开源短剧产线方法论注入各阶段提示词。
//!
//! 来源：resources/skills/ 下的 `00-common.md`（通用铁律）+ `NN-<stage>.md`（阶段方法），
//! 蒸馏自 zenstory-ai/drama-skills（MIT），详见该目录 SOURCE.md。
//!
//! 设计要点：
//! - 技能文本是纯资源文件，改提示词不用重新编译 Rust；
//! - 加载顺序：打包/开发运行目录优先，回退编译期源码目录（dev 下必定命中）；
//! - 单个阶段拼装结果进内存缓存，避免每次生成都读盘。

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};

static DIR: OnceLock<PathBuf> = OnceLock::new();
static USER_DIR: OnceLock<PathBuf> = OnceLock::new();
static CACHE: OnceLock<Mutex<HashMap<String, String>>> = OnceLock::new();

/// 阶段名与资源文件名的一一对应。
const STAGES: &[(&str, &str)] = &[
    ("topic", "01-topic.md"),
    ("setting", "02-setting.md"),
    ("costume", "02b-costume.md"),
    ("plan", "03-plan.md"),
    ("outline", "04-outline.md"),
    ("script", "05-script.md"),
    ("shot", "06-shot.md"),
    ("image", "07-image.md"),
    ("video", "08-video.md"),
    ("review", "09-review.md"),
    ("asset", "10-asset.md"),
    // 剧组窗口意图解析（spec 2026-12-20 §6）：让 scene=crew_intent 真正注入角色规范，
    // 注入点是 llm.rs 的 scene_system → stage_text(scene)。
    ("crew_intent", "11-crew.md"),
];

fn cache() -> &'static Mutex<HashMap<String, String>> {
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn source_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("resources")
        .join("skills")
}

/// 运行期初始化：传入打包资源目录（<resource_dir>/skills），找不到就回退源码目录。
pub fn init(runtime: Option<PathBuf>) {
    let mut dirs: Vec<PathBuf> = Vec::new();
    // 开发态优先源码目录：构建期会把 resources/skills 拷成 target/debug/skills，
    // 那是构建时的快照，改了源码里的 md 不重新构建就永远读到旧文本。
    if cfg!(debug_assertions) {
        dirs.push(source_dir());
    }
    if let Some(p) = runtime {
        dirs.push(p);
    }
    if !cfg!(debug_assertions) {
        dirs.push(source_dir());
    }
    for d in dirs {
        if d.join("00-common.md").exists() {
            let _ = DIR.set(d);
            return;
        }
    }
}

pub fn dir() -> Option<PathBuf> {
    if let Some(d) = DIR.get() {
        return Some(d.clone());
    }
    let d = source_dir();
    if d.join("00-common.md").exists() {
        Some(d)
    } else {
        None
    }
}

/// 用户安装技能目录（<app_data_dir>/skills），绝不写只读内置资源目录。
pub fn init_user(dir: Option<PathBuf>) {
    if let Some(p) = dir {
        let _ = USER_DIR.set(p);
    }
}

fn user_dir() -> Option<PathBuf> {
    USER_DIR.get().cloned()
}

/// 安装/卸载/启禁后立即清缓存，下一次请求即时生效，无需重启。
pub fn clear_cache() {
    if let Ok(mut g) = cache().lock() {
        g.clear();
    }
}

fn read_text(path: &PathBuf) -> Option<String> {
    std::fs::read_to_string(path)
        .ok()
        .map(|t| t.trim().to_string())
        .filter(|t| !t.is_empty())
}

/// 取某阶段的完整技能提示（通用铁律 + 阶段方法）。未登记的阶段返回空串。
pub fn stage_text(stage: &str) -> String {
    let key = stage.trim().to_ascii_lowercase();
    if key.is_empty() {
        return String::new();
    }
    if let Ok(g) = cache().lock() {
        if let Some(v) = g.get(&key) {
            return v.clone();
        }
    }

    let file = match STAGES.iter().find(|(s, _)| *s == key) {
        Some((_, f)) => *f,
        None => return String::new(),
    };
    let base = match dir() {
        Some(d) => d,
        None => return String::new(),
    };

    let mut parts: Vec<String> = Vec::new();
    if let Some(common) = read_text(&base.join("00-common.md")) {
        parts.push(common);
    }
    if let Some(specific) = read_text(&base.join(file)) {
        parts.push(specific);
    }
    let text = parts.join("\n\n");

    if let Ok(mut g) = cache().lock() {
        g.insert(key, text.clone());
    }
    text
}

/// 解析前端传来的 `skill_off`：逗号分隔字符串 / 字符串数组 / null 都接受。
/// 未登记（含拼错）的 stage 一律忽略，不报错、不中断生成。
pub fn parse_skill_off(v: Option<&serde_json::Value>) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut add = |raw: &str| {
        let k = raw.trim().to_ascii_lowercase();
        if k.is_empty() {
            return;
        }
        if !STAGES.iter().any(|(name, _)| *name == k) {
            return;
        }
        if !out.iter().any(|x| x == &k) {
            out.push(k);
        }
    };
    match v {
        Some(serde_json::Value::String(s)) => {
            for part in s.split(',') {
                add(part);
            }
        }
        Some(serde_json::Value::Array(items)) => {
            for it in items {
                if let Some(s) = it.as_str() {
                    add(s);
                }
            }
        }
        _ => {}
    }
    out
}

/// 该阶段是否被用户禁用（skill_off 命中）
pub fn is_off(stage: &str, off: &[String]) -> bool {
    let k = stage.trim().to_ascii_lowercase();
    !k.is_empty() && off.iter().any(|o| o == &k)
}

/// 取某阶段技能文本；`skill_off` 命中时**只返回 00-common**（通用铁律永远注入）。
/// 未登记阶段返回空串。
pub fn stage_text_with(stage: &str, off: &[String]) -> String {
    let key = stage.trim().to_ascii_lowercase();
    if key.is_empty() || !STAGES.iter().any(|(s, _)| *s == key) {
        return String::new();
    }
    let mut text = if is_off(&key, off) {
        match dir() {
            Some(d) => read_text(&d.join("00-common.md")).unwrap_or_default(),
            None => String::new(),
        }
    } else {
        stage_text(&key)
    };
    // 用户安装技能按提示词分类追加到对应阶段，下一次请求即生效（不写内置只读资源）
    for extra in user_skill_extras(&key) {
        if !text.is_empty() {
            text.push_str("\n\n");
        }
        text.push_str(&extra);
    }
    text
}

/// 技能清单，供前端/设置页展示当前生效的技能包。
pub fn list() -> Vec<serde_json::Value> {
    let base = dir();
    STAGES
        .iter()
        .map(|(stage, file)| {
            let (loaded, title) = match &base {
                Some(d) => match read_text(&d.join(file)) {
                    Some(t) => {
                        let title = t
                            .lines()
                            .find(|l| l.trim_start().starts_with('#'))
                            .map(|l| l.trim_start_matches('#').trim().to_string())
                            .unwrap_or_else(|| file.to_string());
                        (true, title)
                    }
                    None => (false, file.to_string()),
                },
                None => (false, file.to_string()),
            };
            serde_json::json!({
                "stage": stage,
                "file": file,
                "title": title,
                "loaded": loaded,
            })
        })
        .collect()
}

/// 前端可见：当前技能包目录与各阶段加载状态。
#[tauri::command]
pub fn skill_list() -> serde_json::Value {
    serde_json::json!({
        "dir": dir().map(|d| d.to_string_lossy().to_string()).unwrap_or_default(),
        "count": STAGES.len(),
        "items": list(),
    })
}

/// 前端可见：预览某阶段实际注入的提示词全文（排障用）。
#[tauri::command(rename_all = "snake_case")]
pub fn skill_preview(stage: String) -> serde_json::Value {
    let text = stage_text_with(&stage, &[]);
    serde_json::json!({
        "stage": stage,
        "chars": text.chars().count(),
        "text": text,
    })
}

/* ------------------------------------------------------------------ 用户安装技能 */

const USER_CATEGORIES: &[&str] = &["general", "text", "storyboard", "image", "video", "audio", "edit"];

fn safe_id(raw: &str) -> String {
    let s: String = raw
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect();
    let s = if s.starts_with("user-") { s } else { format!("user-{s}") };
    if s.len() <= 5 {
        format!(
            "user-{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_millis()
        )
    } else {
        s
    }
}

fn clean_line(s: &str) -> String {
    s.replace(['\r', '\n'], " ").trim().to_string()
}

fn parse_user_skill(id: &str, raw: &str) -> Option<serde_json::Value> {
    let normalized = raw.replace("\r\n", "\n");
    let (front, body) = if let Some(rest) = normalized.strip_prefix("---\n") {
        match rest.find("\n---") {
            Some(pos) => (&rest[..pos], rest[pos + 4..].trim()),
            None => ("", normalized.as_str()),
        }
    } else {
        ("", normalized.as_str())
    };
    let mut fields: HashMap<String, String> = HashMap::new();
    for line in front.lines() {
        if let Some((k, v)) = line.split_once(':') {
            fields.insert(
                k.trim().to_ascii_lowercase(),
                v.trim().trim_matches('"').trim_matches('\'').to_string(),
            );
        }
    }
    if fields.get("id").map(|s| s.as_str()) != Some(id) {
        return None;
    }
    let heading = body
        .lines()
        .find(|l| l.trim_start().starts_with('#'))
        .map(|l| l.trim_start_matches('#').trim().to_string());
    let name = fields
        .get("name")
        .filter(|s| !s.is_empty())
        .cloned()
        .or(heading)
        .unwrap_or_else(|| id.to_string());
    let intro = fields
        .get("intro")
        .filter(|s| !s.is_empty())
        .cloned()
        .unwrap_or_else(|| "用户安装技能（未填写介绍）".to_string());
    let roles: Vec<String> = fields
        .get("roles")
        .map(|s| s.split(',').map(|x| x.trim().to_string()).filter(|x| !x.is_empty()).collect())
        .unwrap_or_else(|| vec!["all".to_string()]);
    let cat = fields.get("prompt_category").map(|s| s.as_str()).unwrap_or("general");
    let prompt_category = if USER_CATEGORIES.contains(&cat) { cat } else { "general" };
    let enabled = fields.get("enabled").map(|s| s == "true").unwrap_or(true);
    let created_at = fields.get("created_at").cloned().unwrap_or_default();
    let file = fields.get("file").cloned().unwrap_or_else(|| format!("{id}.md"));
    let author = fields.get("author").filter(|s| !s.is_empty()).cloned().unwrap_or_else(|| "本机用户".to_string());
    let origin = fields.get("origin").filter(|s| !s.is_empty()).cloned().unwrap_or_else(|| "用户安装".to_string());
    let icon = fields.get("icon").filter(|s| !s.is_empty()).cloned().unwrap_or_default();
    Some(serde_json::json!({
        "id": id,
        "name": name,
        "intro": intro,
        "roles": roles,
        "prompt_category": prompt_category,
        "author": author,
        "origin": origin,
        "icon": icon,
        "enabled": enabled,
        "source": "user",
        "file": file,
        "created_at": created_at,
        "content": body,
        "chars": body.chars().count(),
    }))
}

fn serialize_user_skill(v: &serde_json::Value) -> String {
    let roles = v["roles"]
        .as_array()
        .map(|a| a.iter().filter_map(|x| x.as_str()).collect::<Vec<_>>().join(","))
        .unwrap_or_else(|| "all".to_string());
    format!(
        "---\nid: {}\nname: {}\nintro: {}\nroles: {}\nprompt_category: {}\nauthor: {}\norigin: {}\nicon: {}\nenabled: {}\nsource: user\ncreated_at: {}\nfile: {}\n---\n\n{}\n",
        clean_line(v["id"].as_str().unwrap_or("")),
        clean_line(v["name"].as_str().unwrap_or("")),
        clean_line(v["intro"].as_str().unwrap_or("")),
        clean_line(&roles),
        clean_line(v["prompt_category"].as_str().unwrap_or("general")),
        clean_line(v["author"].as_str().unwrap_or("本机用户")),
        clean_line(v["origin"].as_str().unwrap_or("用户安装")),
        clean_line(v["icon"].as_str().unwrap_or("")),
        v["enabled"].as_bool().unwrap_or(true),
        clean_line(v["created_at"].as_str().unwrap_or("")),
        clean_line(v["file"].as_str().unwrap_or("")),
        v["content"].as_str().unwrap_or("").trim(),
    )
}

fn user_skill_path(id: &str) -> Option<PathBuf> {
    user_dir().map(|d| d.join(format!("{}.md", safe_id(id))))
}

fn load_user_skills() -> Vec<serde_json::Value> {
    let Some(dir) = user_dir() else { return Vec::new(); };
    let Ok(entries) = std::fs::read_dir(&dir) else { return Vec::new(); };
    let mut out: Vec<serde_json::Value> = Vec::new();
    for e in entries.flatten() {
        let path = e.path();
        if path.extension().and_then(|s| s.to_str()) != Some("md") {
            continue;
        }
        let Some(id) = path.file_stem().and_then(|s| s.to_str()) else { continue; };
        let Ok(raw) = std::fs::read_to_string(&path) else { continue; };
        if let Some(v) = parse_user_skill(id, &raw) {
            out.push(v);
        }
    }
    out.sort_by(|a, b| b["created_at"].as_str().cmp(&a["created_at"].as_str()));
    out
}

fn category_hits(cat: &str, stage: &str) -> bool {
    match cat {
        "video" => matches!(stage, "video" | "shot"),
        "image" => matches!(stage, "image" | "costume" | "asset"),
        "storyboard" => matches!(stage, "shot" | "review"),
        "text" => matches!(stage, "topic" | "setting" | "plan" | "outline" | "script" | "review" | "crew_intent"),
        // general / audio / edit：兜底所有阶段，保证安装后真的生效，不会装了却永不注入
        _ => true,
    }
}

fn user_skill_extras(stage: &str) -> Vec<String> {
    load_user_skills()
        .into_iter()
        .filter(|v| {
            v["enabled"].as_bool().unwrap_or(true)
                && category_hits(v["prompt_category"].as_str().unwrap_or("general"), stage)
        })
        .filter_map(|v| {
            let content = v["content"].as_str().unwrap_or("").trim();
            if content.is_empty() {
                return None;
            }
            let name = v["name"].as_str().unwrap_or("用户技能");
            Some(format!("## 用户安装技能：{name}\n{content}"))
        })
        .collect()
}

fn write_user_skill(v: &serde_json::Value) -> Result<(), String> {
    let path = user_skill_path(v["id"].as_str().unwrap_or("")).ok_or_else(|| "用户技能目录未初始化".to_string())?;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| format!("创建用户技能目录失败: {e}"))?;
    }
    std::fs::write(&path, serialize_user_skill(v)).map_err(|e| format!("写入用户技能失败: {e}"))?;
    clear_cache();
    Ok(())
}

/// 前端可见：用户安装技能清单（含全文，供详情只读查看）。
#[tauri::command]
pub fn skill_user_list() -> serde_json::Value {
    serde_json::json!({
        "dir": user_dir().map(|d| d.to_string_lossy().to_string()).unwrap_or_default(),
        "items": load_user_skills(),
    })
}

/// 安装本地 .md 技能（写用户数据目录，绝不改内置只读资源）；同名按已有 id 更新。
#[tauri::command(rename_all = "snake_case")]
pub fn skill_user_install(
    name: String,
    intro: Option<String>,
    roles: Option<Vec<String>>,
    prompt_category: Option<String>,
    author: Option<String>,
    origin: Option<String>,
    icon: Option<String>,
    content: String,
    file: Option<String>,
) -> serde_json::Value {
    let name = clean_line(&name);
    let content = content.trim().to_string();
    if name.is_empty() {
        return serde_json::json!({ "ok": false, "error": "请填写技能名称" });
    }
    if content.is_empty() {
        return serde_json::json!({ "ok": false, "error": "请选择 .md 文件或粘贴技能内容" });
    }
    let Some(_) = user_dir() else {
        return serde_json::json!({ "ok": false, "error": "用户技能目录未初始化" });
    };
    let mut items = load_user_skills();
    let existed = items.iter().find(|v| v["name"].as_str().unwrap_or("").eq_ignore_ascii_case(&name)).cloned();
    let (id, created_at, enabled, updated) = match &existed {
        Some(v) => (
            v["id"].as_str().unwrap_or("").to_string(),
            v["created_at"].as_str().unwrap_or("").to_string(),
            v["enabled"].as_bool().unwrap_or(true),
            true,
        ),
        None => (
            safe_id(&format!("user-{}", std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis())),
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis().to_string(),
            true,
            false,
        ),
    };
    let roles: Vec<String> = roles
        .unwrap_or_else(|| vec!["all".to_string()])
        .into_iter()
        .map(|r| r.trim().to_string())
        .filter(|r| !r.is_empty())
        .collect();
    let roles = if roles.is_empty() { vec!["all".to_string()] } else { roles };
    let cat = prompt_category.unwrap_or_else(|| "general".to_string());
    let prompt_category = if USER_CATEGORIES.contains(&cat.as_str()) { cat } else { "general".to_string() };
    let intro = clean_line(intro.as_deref().unwrap_or(""));
    let intro = if intro.is_empty() { "用户安装技能（未填写介绍）".to_string() } else { intro };
    let author = clean_line(author.as_deref().unwrap_or(""));
    let author = if author.is_empty() { "本机用户".to_string() } else { author };
    let origin = clean_line(origin.as_deref().unwrap_or(""));
    let origin = if origin.is_empty() { "用户安装".to_string() } else { origin };
    let icon = clean_line(icon.as_deref().unwrap_or(""));
    let skill = serde_json::json!({
        "id": id,
        "name": name,
        "intro": intro,
        "roles": roles,
        "prompt_category": prompt_category,
        "author": author,
        "origin": origin,
        "icon": icon,
        "enabled": enabled,
        "source": "user",
        "file": clean_line(file.as_deref().unwrap_or("")),
        "created_at": created_at,
        "content": content,
        "chars": content.chars().count(),
    });
    if let Err(e) = write_user_skill(&skill) {
        return serde_json::json!({ "ok": false, "error": e });
    }
    if updated {
        items = items.into_iter().map(|v| if v["id"] == skill["id"] { skill.clone() } else { v }).collect();
    } else {
        items.insert(0, skill.clone());
    }
    serde_json::json!({ "ok": true, "updated": updated, "skill": skill, "items": items })
}

/// 修改用户技能的元数据或启禁状态；改动立即清缓存，下一次请求生效。
#[tauri::command(rename_all = "snake_case")]
pub fn skill_user_update(
    id: String,
    name: Option<String>,
    intro: Option<String>,
    roles: Option<Vec<String>>,
    prompt_category: Option<String>,
    author: Option<String>,
    origin: Option<String>,
    icon: Option<String>,
    enabled: Option<bool>,
    content: Option<String>,
) -> serde_json::Value {
    let mut items = load_user_skills();
    let Some(mut skill) = items.iter().find(|v| v["id"].as_str() == Some(id.as_str())).cloned() else {
        return serde_json::json!({ "ok": false, "error": "未找到该用户技能" });
    };
    if let Some(v) = name {
        let v = clean_line(&v);
        if v.is_empty() {
            return serde_json::json!({ "ok": false, "error": "技能名称不能为空" });
        }
        skill["name"] = serde_json::json!(v);
    }
    if let Some(v) = intro {
        skill["intro"] = serde_json::json!(clean_line(&v));
    }
    if let Some(v) = roles {
        let roles: Vec<String> = v.into_iter().map(|x| x.trim().to_string()).filter(|x| !x.is_empty()).collect();
        if !roles.is_empty() {
            skill["roles"] = serde_json::json!(roles);
        }
    }
    if let Some(v) = prompt_category {
        if USER_CATEGORIES.contains(&v.as_str()) {
            skill["prompt_category"] = serde_json::json!(v);
        }
    }
    if let Some(v) = author {
        let v = clean_line(&v);
        if !v.is_empty() {
            skill["author"] = serde_json::json!(v);
        }
    }
    if let Some(v) = origin {
        let v = clean_line(&v);
        if !v.is_empty() {
            skill["origin"] = serde_json::json!(v);
        }
    }
    if let Some(v) = icon {
        skill["icon"] = serde_json::json!(clean_line(&v));
    }
    if let Some(v) = enabled {
        skill["enabled"] = serde_json::json!(v);
    }
    if let Some(v) = content {
        let v = v.trim().to_string();
        if v.is_empty() {
            return serde_json::json!({ "ok": false, "error": "技能内容不能为空" });
        }
        skill["chars"] = serde_json::json!(v.chars().count());
        skill["content"] = serde_json::json!(v);
    }
    if let Err(e) = write_user_skill(&skill) {
        return serde_json::json!({ "ok": false, "error": e });
    }
    items = items.into_iter().map(|v| if v["id"] == skill["id"] { skill.clone() } else { v }).collect();
    serde_json::json!({ "ok": true, "skill": skill, "items": items })
}

/// 卸载用户技能：只删用户数据目录下的文件，立即清缓存。
#[tauri::command(rename_all = "snake_case")]
pub fn skill_user_uninstall(id: String) -> serde_json::Value {
    let Some(path) = user_skill_path(&id) else {
        return serde_json::json!({ "ok": false, "error": "用户技能目录未初始化" });
    };
    if !path.exists() {
        return serde_json::json!({ "ok": false, "error": "未找到该用户技能" });
    }
    if let Err(e) = std::fs::remove_file(&path) {
        return serde_json::json!({ "ok": false, "error": format!("卸载失败: {e}") });
    }
    clear_cache();
    serde_json::json!({ "ok": true, "items": load_user_skills() })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn all_stages_load() {
        init(None);
        assert!(dir().is_some(), "技能包目录未找到");
        for (stage, file) in STAGES {
            let t = stage_text(stage);
            assert!(!t.is_empty(), "{stage}/{file} 读不到内容");
            assert!(
                t.contains("通用铁律"),
                "{stage} 未拼上通用铁律，实际开头：{}",
                t.chars().take(40).collect::<String>()
            );
        }
        // 阶段差异必须存在：主题阶段要带选题方法，视频阶段要带五段式
        assert!(stage_text("topic").contains("核心矛盾引擎"));
        assert!(stage_text("video").contains("五段式"));
        // 未登记阶段返回空串，不能污染提示词
        assert!(stage_text("not_a_stage").is_empty());
        // 清单 9 个阶段全部可加载
        let items = list();
        assert_eq!(items.len(), STAGES.len());
        assert!(items.iter().all(|v| v["loaded"] == true));
    }

    /// 设置里禁用某阶段：该阶段方法段必须消失，但 00-common 通用铁律必须仍在
    #[test]
    fn skill_off_keeps_common_but_drops_stage_method() {
        init(None);
        let full = stage_text("script");
        assert!(full.contains("800-1200"), "script 阶段方法段应存在");

        let off = parse_skill_off(Some(&serde_json::json!("script")));
        assert!(is_off("script", &off));
        let cut = stage_text_with("script", &off);
        assert!(cut.contains("通用铁律"), "禁用后通用铁律仍必须注入");
        assert!(!cut.contains("800-1200"), "被禁用的阶段方法不该出现");

        // 只禁 script，别的阶段照旧
        assert!(stage_text_with("shot", &off).contains("分镜"));
    }

    /// 未知（或拼错）的 skill_off 项一律忽略，不报错、不影响注入
    #[test]
    fn unknown_skill_off_is_ignored() {
        init(None);
        let parsed = parse_skill_off(Some(&serde_json::json!("nope, script , , IMAGE")));
        assert_eq!(parsed, vec!["script".to_string(), "image".to_string()]);
        let none = parse_skill_off(Some(&serde_json::json!(["unknown_stage", ""])));
        assert!(none.is_empty());
        assert!(!is_off("script", &none));
        assert!(stage_text_with("script", &none).contains("800-1200"));
        // 数组形式与逗号串等价
        assert_eq!(
            parse_skill_off(Some(&serde_json::json!(["video", "image"]))),
            parse_skill_off(Some(&serde_json::json!("video,image")))
        );
    }

    /// spec §6：剧组窗口意图解析也是一个「角色」，必须有技能包可注入
    #[test]
    fn crew_intent_stage_loads_role_spec() {
        init(None);
        let t = stage_text("crew_intent");
        assert!(!t.is_empty(), "crew_intent 技能包（11-crew.md）读不到内容");
        assert!(t.contains("剧组窗口意图解析"), "缺 11-crew 的一级标题");
        assert!(t.contains("必须反问"), "缺「必须反问」小节");
        assert!(t.contains("必须确认"), "缺「必须确认」小节");
        assert!(t.contains("通用铁律"), "crew_intent 未拼上 00-common");
        // 清单里也要出现（设置页据此展示）
        assert!(
            list()
                .iter()
                .any(|v| v["stage"] == "crew_intent" && v["loaded"] == true),
            "skill_list 里应能看到 crew_intent"
        );
    }

    /// 未登记的场景必须返回空串，不能污染提示词
    #[test]
    fn unregistered_stage_returns_empty() {
        init(None);
        assert!(stage_text("not_a_stage").is_empty());
        assert!(stage_text("").is_empty());
        // 近似名不能蹭上登记表
        assert!(stage_text("crew").is_empty(), "crew 未登记，应返回空串");
    }

    #[test]
    fn cache_is_stable() {
        init(None);
        let a = stage_text("script");
        let b = stage_text("SCRIPT");
        assert_eq!(a, b, "阶段名大小写不应影响缓存命中");
    }

    #[test]
    fn costume_stage_loads_common_and_method() {
        init(None);
        let t = stage_text("costume");
        assert!(!t.is_empty(), "costume 阶段读不到内容");
        // 必须拼上 00-common 的 P1 锚点段（逐字 / 原样复用）
        assert!(
            t.contains("逐字") || t.contains("原样复用"),
            "costume 未拼上 00-common 的 P1 锚点段，实际开头：{}",
            t.chars().take(80).collect::<String>()
        );
        // 必须带上 02b-costume 的字数硬指标
        assert!(
            t.contains("40-70 字"),
            "costume 未拼上 02b-costume 的「40-70 字」要求"
        );
    }

    /// 用户安装技能：安装即出现、启禁/同名更新/卸载下一次请求即时生效，非法包中文报错
    #[test]
    fn user_skill_install_toggle_inject_and_uninstall() {
        let dir = std::env::temp_dir().join(format!("f2studio_user_skills_test_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        init_user(Some(dir.clone()));
        clear_cache();

        let r = skill_user_install(
            "测试用户技能".into(),
            Some("测试介绍".into()),
            Some(vec!["av".into()]),
            Some("video".into()),
            Some("测试作者".into()),
            Some("测试出处".into()),
            Some("emoji:🎬".into()),
            "# 用户技能\n\n必须写三镜头".into(),
            Some("test.md".into()),
        );
        assert_eq!(r["ok"], true, "安装应成功: {r}");
        let id = r["skill"]["id"].as_str().unwrap().to_string();
        assert_eq!(r["skill"]["source"], "user");
        assert_eq!(r["skill"]["author"], "测试作者");
        assert_eq!(r["skill"]["origin"], "测试出处");
        assert_eq!(r["skill"]["icon"], "emoji:🎬");
        assert_eq!(skill_user_list()["items"].as_array().unwrap().len(), 1);
        let listed = &skill_user_list()["items"][0];
        assert_eq!(listed["author"], "测试作者", "作者应持久化到 frontmatter");
        assert_eq!(listed["origin"], "测试出处", "出处应持久化到 frontmatter");
        assert_eq!(listed["icon"], "emoji:🎬", "图标应持久化到 frontmatter");
        assert!(stage_text_with("video", &[]).contains("必须写三镜头"), "安装后下一次请求应即时生效");

        assert_eq!(
            skill_user_update(id.clone(), None, None, None, None, None, None, None, Some(false), None)["ok"],
            true
        );
        assert!(!stage_text_with("video", &[]).contains("必须写三镜头"), "禁用后应即时消失");
        assert_eq!(
            skill_user_update(id.clone(), None, None, None, None, None, None, None, Some(true), None)["ok"],
            true
        );
        assert!(stage_text_with("video", &[]).contains("必须写三镜头"), "重新启用应即时恢复");

        let bad = skill_user_install("".into(), None, None, None, None, None, None, "x".into(), None);
        assert_eq!(bad["ok"], false);
        assert!(bad["error"].as_str().unwrap().contains("名称"));
        let bad2 = skill_user_install("空内容".into(), None, None, None, None, None, None, "  ".into(), None);
        assert_eq!(bad2["ok"], false);
        assert!(bad2["error"].as_str().unwrap().contains("内容"));

        let up = skill_user_install(
            "测试用户技能".into(),
            None,
            None,
            None,
            None,
            None,
            None,
            "# 新版内容".into(),
            None,
        );
        assert_eq!(up["updated"], true, "同名应更新而非重复安装");
        assert_eq!(up["skill"]["id"], id);
        assert_eq!(skill_user_list()["items"].as_array().unwrap().len(), 1);
        assert!(stage_text_with("video", &[]).contains("# 新版内容"));

        assert_eq!(skill_user_uninstall(id)["ok"], true);
        assert_eq!(skill_user_list()["items"].as_array().unwrap().len(), 0);
        assert!(!stage_text_with("video", &[]).contains("# 新版内容"));
        let _ = std::fs::remove_dir_all(&dir);
        clear_cache();
    }
}
