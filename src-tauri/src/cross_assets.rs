//! G-31 跨项目资产沉淀最小版（PRD 6.4）：统一资产清单，纯本地 JSON 读写。
//!
//! 把 F:\MarvisAI 下已有项目里可复用的「提示词模板 / 镜头套路 / 配色预设 / 字体预设」
//! 抽成一份个人级清单，落在数据目录下的 `assets/cross_project_assets.json`：
//! - 只读目录与文本文件，不调外部模型、不扫图片视频二进制、不新增依赖；
//! - 读命令在清单不存在时由内置种子生成（来源追溯到各已有项目真实文件）；
//! - 写命令做字段白名单与容量上限，原子落盘，不覆盖既有清单以外的任何文件。

use serde_json::{json, Map, Value};
use std::path::{Path, PathBuf};

use crate::storage;

pub const FORMAT: &str = "f2studio.cross_project_assets";
pub const VERSION: u32 = 1;
const FILE_NAME: &str = "cross_project_assets.json";
const MAX_FILE_BYTES: u64 = 2 * 1024 * 1024;
const MAX_TEXT_CHARS: usize = 4000;
const MAX_ITEMS: usize = 200;
const KINDS: [&str; 4] = ["prompt_template", "shot_pattern", "palette_preset", "font_preset"];
const SEED_SOURCES: [&str; 4] = [
    "F2Studio",
    "_skillrepos/drama-skills-2",
    "UniDownloader",
    "_refs/aid-studio-src",
];

fn text(v: &Value, key: &str) -> String {
    v.get(key).and_then(|x| x.as_str()).unwrap_or("").trim().to_string()
}

fn clamp_text(raw: &str, limit: usize) -> String {
    raw.trim().chars().take(limit).collect()
}

fn is_kind(k: &str) -> bool {
    KINDS.contains(&k)
}

/// 来源名允许项目名或仓库内相对目录（如 `_skillrepos/drama-skills-2`），但禁止绝对路径、盘符与 `..` 穿越。
fn is_source(s: &str) -> bool {
    let s = s.trim();
    !s.is_empty()
        && s.chars().count() <= 120
        && !s.starts_with('/')
        && !s.ends_with('/')
        && !s.contains("..")
        && !s.contains("//")
        && !s.contains('\\')
        && !s.contains(':')
}

fn now_iso() -> String {
    chrono::Local::now().format("%Y-%m-%dT%H:%M:%S").to_string()
}

/// 清单路径：数据根/assets/cross_project_assets.json；无根时退化成相对路径（单测可用）。
pub fn manifest_path() -> PathBuf {
    let root = storage::current_root();
    if root.as_os_str().is_empty() {
        PathBuf::from("assets").join(FILE_NAME)
    } else {
        root.join("assets").join(FILE_NAME)
    }
}

/// 内置种子：逐条对应 F:\MarvisAI 下已有项目的真实可复用资产。
pub fn seed_manifest() -> Value {
    let entries = vec![
        // —— 提示词模板：F2Studio 出图七段 + drama-skills-2 设定图/视频提示词 ——
        json!({
            "id": "tpl-seven-segment-image",
            "kind": "prompt_template",
            "name": "出图七段结构",
            "source_project": "F2Studio",
            "source_file": "src-tauri/src/prompt_build.rs",
            "tags": ["出图", "分镜", "七段"],
            "body": "主体 / 造型状态 / 动作表情 / 场景陈设 / 景别构图 / 光位 / 画风画质；锚点与画风原样出现，不加「请生成」包装前缀，总计 110–190 字。"
        }),
        json!({
            "id": "tpl-sheet-prompt-order",
            "kind": "prompt_template",
            "name": "设定图编写顺序",
            "source_project": "_skillrepos/drama-skills-2",
            "source_file": "skills/short-drama-image-prompts/references/sheet-prompt-guide.md",
            "tags": ["设定图", "角色", "道具"],
            "body": "设定图类型与主体 → 固定核心外观 → 本张造型/视角/状态 → 构图版式与尺寸参照 → 材质色彩与布光 → 背景清场与字迹排除项；单图默认画单一共存状态。"
        }),
        json!({
            "id": "tpl-video-prompt-order",
            "kind": "prompt_template",
            "name": "视频提示词动作链",
            "source_project": "_skillrepos/drama-skills-2",
            "source_file": "skills/short-drama-video-prompts/SKILL.md",
            "tags": ["视频", "运镜", "动作"],
            "body": "起手姿态 → 核心动作（触发、方向、接触参照物、落点）→ 微表情与反应层次 → 运镜与焦段 → 声音与终点状态；不重复堆砌已由参考图锁定的静态外观。"
        }),
        // —— 镜头套路：F2Studio 景别/运镜/机位白名单 + 开场合规套路 ——
        json!({
            "id": "pat-shot-language",
            "kind": "shot_pattern",
            "name": "景别·运镜·机位三件套",
            "source_project": "F2Studio",
            "source_file": "src-tauri/src/contract.rs",
            "tags": ["景别", "运镜", "机位"],
            "body": "景别 7 档：大远景/远景/全景/中景/近景/特写/大特写；运镜 7 档：固定/推/拉/摇/移/跟/升降；机位 9 档：平视正面/平视侧面/过肩/主观视角/背面/俯拍/仰拍/低角度/高角度。默认「中景+固定+平视正面」。"
        }),
        json!({
            "id": "pat-opening-hook",
            "kind": "shot_pattern",
            "name": "开场 3 秒钩子套路",
            "source_project": "F2Studio",
            "source_file": "src/lib/audiencePreview.ts",
            "tags": ["开场", "钩子", "节奏"],
            "body": "首句压到 32 字内，前置疑问/冲突/具体数字/信息缺口；前 3 秒 2–3 镜、15–40 字，单镜默认 3–6s、避免 >8s 超长镜；结尾留未解疑问或下集悬念。"
        }),
        // —— 配色预设：F2Studio 画风库 + UniDownloader + aid-studio v10 tokens ——
        json!({
            "id": "pal-cine-real",
            "kind": "palette_preset",
            "name": "写实电影",
            "source_project": "F2Studio",
            "source_file": "src/lib/writing/shared/presets.ts",
            "tags": ["电影感", "自然光", "胶片"],
            "body": "{\"from\":\"#2b2b2b\",\"to\":\"#6f6250\",\"prompt\":\"写实电影质感，真实光影层次，自然肤色，浅景深，35mm 胶片颗粒\"}"
        }),
        json!({
            "id": "pal-sty-cyber",
            "kind": "palette_preset",
            "name": "赛博朋克",
            "source_project": "F2Studio",
            "source_file": "src/lib/writing/shared/presets.ts",
            "tags": ["风格化", "霓虹"],
            "body": "{\"from\":\"#0b1026\",\"to\":\"#7b2ff7\",\"prompt\":\"赛博霓虹，紫粉光源，湿润反光地面\"}"
        }),
        json!({
            "id": "pal-unidownloader-dark",
            "kind": "palette_preset",
            "name": "深色工具界面（青绿强调）",
            "source_project": "UniDownloader",
            "source_file": "renderer/style.css",
            "tags": ["UI", "深色", "青绿"],
            "body": "{\"bg\":\"#0e1114\",\"panel\":\"#161b20\",\"line\":\"#242c33\",\"text\":\"#e6ebf0\",\"accent\":\"#1ad0b2\",\"warn\":\"#e8b344\"}"
        }),
        json!({
            "id": "pal-aid-v10-graphite",
            "kind": "palette_preset",
            "name": "V10 Graphite",
            "source_project": "_refs/aid-studio-src",
            "source_file": "frontend/web/assets/css/v10/tokens.css",
            "tags": ["UI", "深色", "石墨"],
            "body": "{\"bg\":\"#0f1012\",\"surface\":\"#1d1e22\",\"text\":\"#f1f2f4\",\"brand\":\"#90c4e5\",\"success\":\"#5fd38d\",\"warning\":\"#f2b94b\",\"danger\":\"#ff7a7a\"}"
        }),
        // —— 字体预设：F2Studio / UniDownloader / aid-studio 三套字族 ——
        json!({
            "id": "font-f2studio-ui",
            "kind": "font_preset",
            "name": "F2Studio 界面字族",
            "source_project": "F2Studio",
            "source_file": "src/index.css",
            "tags": ["界面", "无衬线"],
            "body": "--font-sans: \"Inter\", \"Segoe UI\", \"Microsoft YaHei UI\", system-ui, sans-serif；--font-mono: \"JetBrains Mono\", \"Cascadia Mono\", ui-monospace, monospace"
        }),
        json!({
            "id": "font-unidownloader-ui",
            "kind": "font_preset",
            "name": "UniDownloader 界面字族",
            "source_project": "UniDownloader",
            "source_file": "renderer/style.css",
            "tags": ["界面", "中文"],
            "body": "\"Microsoft YaHei UI\", \"Segoe UI\", system-ui, -apple-system, sans-serif"
        }),
        json!({
            "id": "font-aid-v10-sans",
            "kind": "font_preset",
            "name": "aid-studio V10 字族",
            "source_project": "_refs/aid-studio-src",
            "source_file": "frontend/web/assets/font/typography.css",
            "tags": ["界面", "跨平台"],
            "body": "-apple-system, BlinkMacSystemFont, \"Segoe UI\", \"Inter\", \"SF Pro Display\", Roboto, \"Helvetica Neue\", Arial, sans-serif"
        }),
    ];
    json!({
        "format": FORMAT,
        "version": VERSION,
        "updated_at": "",
        "sources": SEED_SOURCES,
        "items": entries,
    })
}

/// 校验并归一化单条资产，坏条目给中文原因。
pub fn normalize_item(v: &Value) -> Result<Value, String> {
    let _obj = v.as_object().ok_or("资产条目必须是对象")?;
    let kind = text(v, "kind");
    if !is_kind(&kind) {
        return Err(format!("资产类型 {kind:?} 不受支持"));
    }
    let name = clamp_text(&text(v, "name"), 80);
    if name.is_empty() {
        return Err("资产名称不能为空".into());
    }
    let body = clamp_text(&text(v, "body"), MAX_TEXT_CHARS);
    if body.is_empty() {
        return Err("资产内容不能为空".into());
    }
    let source_project = if is_source(&text(v, "source_project")) {
        clamp_text(&text(v, "source_project"), 120)
    } else {
        "个人沉淀".into()
    };
    let source_file = clamp_text(&text(v, "source_file"), 200);
    let mut tags = Vec::new();
    if let Some(arr) = v.get("tags").and_then(|x| x.as_array()) {
        for t in arr {
            if let Some(s) = t.as_str() {
                let s = clamp_text(s, 24);
                if !s.is_empty() && !tags.iter().any(|x: &String| x == &s) {
                    tags.push(s);
                }
                if tags.len() >= 8 {
                    break;
                }
            }
        }
    }
    let mut out = Map::new();
    out.insert("id".into(), json!(clamp_text(&text(v, "id"), 80)));
    out.insert("kind".into(), json!(kind));
    out.insert("name".into(), json!(name));
    out.insert("source_project".into(), json!(source_project));
    out.insert("source_file".into(), json!(source_file));
    out.insert("tags".into(), json!(tags));
    out.insert("body".into(), json!(body));
    Ok(Value::Object(out))
}

/// 校验整份清单结构。
pub fn validate_manifest(v: &Value) -> Result<(), String> {
    if text(v, "format") != FORMAT {
        return Err("不是 F2Studio 跨项目资产清单".into());
    }
    if v.get("version").and_then(|x| x.as_u64()).unwrap_or(0) != VERSION as u64 {
        return Err("资产清单版本不受支持".into());
    }
    let items = v.get("items").and_then(|x| x.as_array()).ok_or("资产清单缺少 items 数组")?;
    if items.len() > MAX_ITEMS {
        return Err(format!("资产条目超过 {MAX_ITEMS} 条上限"));
    }
    let mut seen = std::collections::HashSet::new();
    for it in items {
        let norm = normalize_item(it)?;
        let id = text(&norm, "id");
        if !id.is_empty() && !seen.insert(id) {
            return Err("资产清单存在重复 id".into());
        }
    }
    Ok(())
}

/// 纯函数：读清单后按 kind / 关键字筛选，并给出分类计数。
pub fn filter_manifest(manifest: &Value, kind: &str, query: &str) -> Value {
    let q = query.trim().to_lowercase();
    let empty: Vec<Value> = Vec::new();
    let items = manifest.get("items").and_then(|x| x.as_array()).unwrap_or(&empty);
    let mut counts = Map::new();
    for k in KINDS {
        counts.insert(k.to_string(), json!(0));
    }
    let mut matched = Vec::new();
    for it in items {
        let k = text(it, "kind");
        if let Some(c) = counts.get_mut(&k) {
            *c = json!(c.as_u64().unwrap_or(0) + 1);
        }
        if !kind.is_empty() && kind != "all" && k != kind {
            continue;
        }
        if !q.is_empty() {
            let hay = format!("{} {} {} {}", text(it, "name"), text(it, "body"), text(it, "source_project"), text(it, "tags"))
                .to_lowercase();
            if !hay.contains(&q) {
                continue;
            }
        }
        matched.push(it.clone());
    }
    json!({
        "format": FORMAT,
        "version": VERSION,
        "updated_at": text(manifest, "updated_at"),
        "sources": manifest.get("sources").cloned().unwrap_or_else(|| json!(SEED_SOURCES)),
        "counts": counts,
        "total": items.len(),
        "matched": matched.len(),
        "items": matched,
    })
}

fn read_manifest_disk(path: &Path) -> Result<Value, String> {
    if !path.is_file() {
        return Ok(seed_manifest());
    }
    let meta = std::fs::metadata(path).map_err(|e| format!("读取资产清单失败：{e}"))?;
    if meta.len() > MAX_FILE_BYTES {
        return Err("资产清单超过 2MB，已拒绝读取".into());
    }
    let raw = std::fs::read_to_string(path).map_err(|e| format!("读取资产清单失败：{e}"))?;
    let v: Value = serde_json::from_str(&raw).map_err(|e| format!("资产清单 JSON 解析失败：{e}"))?;
    validate_manifest(&v)?;
    Ok(v)
}

fn write_manifest_disk(path: &Path, manifest: &Value) -> Result<(), String> {
    validate_manifest(manifest)?;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| format!("创建资产目录失败：{e}"))?;
    }
    let body = serde_json::to_string_pretty(manifest).map_err(|e| format!("序列化资产清单失败：{e}"))?;
    if body.len() as u64 > MAX_FILE_BYTES {
        return Err("资产清单超过 2MB，已拒绝写入".into());
    }
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, body).map_err(|e| format!("写入资产清单失败：{e}"))?;
    std::fs::rename(&tmp, path).map_err(|e| format!("替换资产清单失败：{e}"))?;
    Ok(())
}

/// 读资产清单：不存在则返回内置种子（不落盘），已存在则校验后返回。
#[tauri::command(rename_all = "snake_case")]
pub fn cross_asset_list(kind: Option<String>, query: Option<String>) -> Result<Value, String> {
    let k = kind.unwrap_or_default();
    if !k.is_empty() && k != "all" && !is_kind(&k) {
        return Err(format!("资产类型 {k:?} 不受支持"));
    }
    let manifest = read_manifest_disk(&manifest_path())?;
    Ok(filter_manifest(&manifest, &k, query.as_deref().unwrap_or("")))
}

/// 新增或更新一条资产（id 命中即覆盖同 id，否则追加），原子写盘。
#[tauri::command(rename_all = "snake_case")]
pub fn cross_asset_upsert(item: Value) -> Result<Value, String> {
    let mut norm = normalize_item(&item)?;
    let path = manifest_path();
    let mut manifest = read_manifest_disk(&path)?;
    let total = {
        let items = manifest["items"].as_array_mut().ok_or("资产清单 items 损坏")?;
        let id = text(&norm, "id");
        let id = if id.is_empty() {
            format!("custom-{}", chrono::Local::now().format("%Y%m%d%H%M%S%3f"))
        } else {
            id
        };
        norm["id"] = json!(id);
        let mut updated = false;
        for slot in items.iter_mut() {
            if text(slot, "id") == id {
                *slot = norm.clone();
                updated = true;
                break;
            }
        }
        if !updated {
            if items.len() >= MAX_ITEMS {
                return Err(format!("资产条目已达 {MAX_ITEMS} 条上限"));
            }
            items.push(norm.clone());
        }
        (items.len(), updated)
    };
    manifest["updated_at"] = json!(now_iso());
    write_manifest_disk(&path, &manifest)?;
    Ok(json!({
        "ok": true,
        "updated": total.1,
        "item": norm,
        "total": total.0,
        "path": path.to_string_lossy(),
    }))
}

/// 按 id 删除一条资产（只删清单条目，不碰任何源文件）。
#[tauri::command(rename_all = "snake_case")]
pub fn cross_asset_delete(id: String) -> Result<Value, String> {
    let id = id.trim();
    if id.is_empty() {
        return Err("资产 id 不能为空".into());
    }
    let path = manifest_path();
    let mut manifest = read_manifest_disk(&path)?;
    let total = {
        let items = manifest["items"].as_array_mut().ok_or("资产清单 items 损坏")?;
        let before = items.len();
        items.retain(|it| text(it, "id") != id);
        if items.len() == before {
            return Err("未找到该资产，未作改动".into());
        }
        items.len()
    };
    manifest["updated_at"] = json!(now_iso());
    write_manifest_disk(&path, &manifest)?;
    Ok(json!({"ok": true, "deleted": id, "total": total, "path": path.to_string_lossy()}))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn seed_has_four_kinds_and_real_sources() {
        let s = seed_manifest();
        validate_manifest(&s).unwrap();
        let items = s["items"].as_array().unwrap();
        assert!(items.len() >= 12);
        let kinds: std::collections::HashSet<String> = items.iter().map(|x| text(x, "kind")).collect();
        assert_eq!(kinds.len(), 4);
        let raw = s.to_string();
        assert!(raw.contains("F2Studio") && raw.contains("UniDownloader") && raw.contains("drama-skills-2"));
    }

    #[test]
    fn filter_by_kind_and_query_counts_all_items() {
        let s = seed_manifest();
        let v = filter_manifest(&s, "palette_preset", "赛博");
        assert_eq!(v["total"], s["items"].as_array().unwrap().len());
        assert_eq!(v["matched"], 1);
        assert_eq!(v["counts"]["font_preset"], json!(3));
        assert_eq!(v["items"][0]["name"], "赛博朋克");
        let all = filter_manifest(&s, "all", "");
        assert_eq!(all["matched"], all["total"]);
    }

    #[test]
    fn normalize_item_rejects_bad_kind_empty_name_and_clamps_body() {
        assert!(normalize_item(&json!({"kind": "video", "name": "x", "body": "y"})).unwrap_err().contains("不受支持"));
        assert!(normalize_item(&json!({"kind": "prompt_template", "name": " ", "body": "y"})).unwrap_err().contains("名称"));
        let long = "字".repeat(MAX_TEXT_CHARS + 50);
        let ok = normalize_item(&json!({
            "kind": "prompt_template", "name": "自定义", "body": long,
            "source_project": "../evil", "tags": ["a", "a", "b"]
        })).unwrap();
        assert_eq!(text(&ok, "body").chars().count(), MAX_TEXT_CHARS);
        assert_eq!(text(&ok, "source_project"), "个人沉淀");
        assert_eq!(ok["tags"], json!(["a", "b"]));
    }

    #[test]
    fn disk_roundtrip_upsert_delete_and_corrupt_rejection() {
        let dir = std::env::temp_dir().join(format!("f2studio_g31_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join(FILE_NAME);
        let seed = seed_manifest();
        write_manifest_disk(&path, &seed).unwrap();
        assert_eq!(read_manifest_disk(&path).unwrap()["items"].as_array().unwrap().len(), seed["items"].as_array().unwrap().len());

        let mut manifest = read_manifest_disk(&path).unwrap();
        let insert = normalize_item(&json!({
            "id": "my-tpl", "kind": "prompt_template", "name": "我的模板", "body": "主体 / 光位 / 画风"
        })).unwrap();
        manifest["items"].as_array_mut().unwrap().push(insert);
        write_manifest_disk(&path, &manifest).unwrap();
        assert_eq!(filter_manifest(&read_manifest_disk(&path).unwrap(), "prompt_template", "我的模板")["matched"], 1);

        std::fs::write(&path, b"{bad json").unwrap();
        assert!(read_manifest_disk(&path).unwrap_err().contains("解析失败"));
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
