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
    ("plan", "03-plan.md"),
    ("outline", "04-outline.md"),
    ("script", "05-script.md"),
    ("shot", "06-shot.md"),
    ("image", "07-image.md"),
    ("video", "08-video.md"),
    ("review", "09-review.md"),
    ("asset", "10-asset.md"),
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

    #[test]
    fn cache_is_stable() {
        init(None);
        let a = stage_text("script");
        let b = stage_text("SCRIPT");
        assert_eq!(a, b, "阶段名大小写不应影响缓存命中");
    }
}
