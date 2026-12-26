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
    if is_off(&key, off) {
        return match dir() {
            Some(d) => read_text(&d.join("00-common.md")).unwrap_or_default(),
            None => String::new(),
        };
    }
    stage_text(&key)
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
    let text = stage_text(&stage);
    serde_json::json!({
        "stage": stage,
        "chars": text.chars().count(),
        "text": text,
    })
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
}
