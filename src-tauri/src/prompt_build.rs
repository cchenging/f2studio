//!
//! P7-2 提示词组装器。
//!
//! 分镜字段（P7-1 拆出来的 action / emotion / lighting / scene_note / cast_state / camera_position）
//! 只是素材，真正投喂模型的是把它们排成七段结构的一段话。本模块就是这一步：
//!
//! ①主体+锁定词 ②造型状态 ③动作表情 ④场景陈设 ⑤景别构图 ⑥光位 ⑦画风画质
//!
//! 纯函数 `build` 只吃「镜头行 + 角色行 + 场景行 + 画风」，给同样的输入永远给同样的文本，
//! 所以能直接单测；命令层只负责读库 / 写回。
//!
//! 三条硬规则（STORYBOARD_REDESIGN §4.3，出图链后端还会再判一次重复）：
//! 1. 锚点（`character.sheet_prompt`，空则退 `appearance`）与画风必须**原样**出现，
//!    不改写、不加括号说明 —— 后端 `media.rs` 用 `contains` 判重，改了就会重复叠加；
//! 2. 不在这里加任何包装前缀（风格与锚点前置由后端负责，这里加了就是两遍）；
//! 3. 宁可偏短也不灌水：低于下限只报体检问题，绝不自动补字。
//!
//! 体检口径刻意与前端 `src/lib/promptcheck.ts` 对齐（阈值、归一化、禁词表都抄同一份），
//! 免得后端说「通过」、前端飘红。两处口径要改就一起改。

use rusqlite::Connection;
use serde_json::{json, Map, Value};
use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use tauri::State;

use crate::assets;
use crate::db::{self, Db};

/* ------------------------------------------------------------------ *
 * 字数口径
 * ------------------------------------------------------------------ */

/// 出图提示词要求区间（STORYBOARD_REDESIGN §4.1：七段合计 110–190 字）
pub const IMAGE_MIN: usize = 110;
pub const IMAGE_MAX: usize = 190;
/// 生视频提示词要求区间（2026-12-27 升级：五段式动作链要展开，60–120 太薄；
/// 上限放到 280 是为了给「动作先后链 + 运镜节奏 + 终态」留空间，仍低于出图上限）
pub const VIDEO_MIN: usize = 100;
pub const VIDEO_MAX: usize = 260;

/// 体检判据（与 promptcheck.LEN_LIMIT 的 min/max 一致，留容差以免差几个字就一片飘红）
const IMAGE_CHECK: (usize, usize) = (100, 210);
const VIDEO_CHECK: (usize, usize) = (90, 300);

/// 裁剪时各段至少留这么多字，免得把一段剪成半个词
const MIN_KEEP: usize = 8;

fn clen(s: &str) -> usize {
    s.chars().count()
}

/// 超上限时的裁剪顺序（§4.2：场景陈设 > 光位 > 造型状态；主体与画风是锁定词，永不裁剪）
const IMAGE_TRIM_ORDER: [&str; 3] = ["scene", "light", "cast"];
/// 视频同理：先剪时长与运镜这类「可省」信息，绝不剪动作
const VIDEO_TRIM_ORDER: [&str; 3] = ["duration", "camera", "emotion"];

/* ------------------------------------------------------------------ *
 * 素材读取（纯函数，不碰数据库）
 * ------------------------------------------------------------------ */

fn text(row: &Value, key: &str) -> String {
    row.get(key)
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string()
}

/// 取值优先级：overrides 显式给了就用它（含显式空串 = 清空），否则读镜头行。
fn pick(overrides: Option<&Value>, row: &Value, key: &str) -> String {
    if let Some(o) = overrides {
        if let Some(v) = o.get(key) {
            return match v {
                Value::String(s) => s.trim().to_string(),
                Value::Null => String::new(),
                other => other.to_string(),
            };
        }
    }
    text(row, key)
}

/// 镜头素材快照（七段里除角色/场景/画风之外的原始字段）
#[derive(Debug, Clone, PartialEq)]
struct Facts {
    shot_size: String,
    camera_position: String,
    camera: String,
    action: String,
    emotion: String,
    lighting: String,
    scene_note: String,
    cast_state: String,
    description: String,
    dialogue: String,
    duration: f64,
}

impl Facts {
    fn read(shot: &Value, overrides: Option<&Value>) -> Facts {
        let duration = overrides
            .and_then(|o| o.get("duration_sec"))
            .and_then(|v| v.as_f64())
            .or_else(|| shot.get("duration_sec").and_then(|v| v.as_f64()))
            .unwrap_or(0.0);
        Facts {
            shot_size: pick(overrides, shot, "shot_size"),
            camera_position: pick(overrides, shot, "camera_position"),
            camera: pick(overrides, shot, "camera"),
            action: pick(overrides, shot, "action"),
            emotion: pick(overrides, shot, "emotion"),
            lighting: pick(overrides, shot, "lighting"),
            scene_note: pick(overrides, shot, "scene_note"),
            cast_state: pick(overrides, shot, "cast_state"),
            description: pick(overrides, shot, "description"),
            dialogue: pick(overrides, shot, "dialogue"),
            duration,
        }
    }
}

/// 一段提示词（key 是稳定标识，前端分段视图按它渲染）
#[derive(Debug, Clone)]
struct Part {
    key: &'static str,
    label: &'static str,
    text: String,
    sources: Vec<String>,
    /// 锁定词段（主体锚点 / 画风）：永远不参与裁剪
    locked: bool,
    /// 该段用的是回退素材（老镜头字段为空时的兜底），前端可以打淡色提示
    fallback: bool,
}

impl Part {
    fn new(key: &'static str, label: &'static str, text: String, sources: Vec<&str>) -> Part {
        Part {
            key,
            label,
            text: text.trim().to_string(),
            sources: sources.into_iter().map(|s| s.to_string()).collect(),
            locked: false,
            fallback: false,
        }
    }

    fn locked(mut self) -> Part {
        self.locked = true;
        self
    }

    fn fallback(mut self, on: bool) -> Part {
        self.fallback = on;
        self
    }

    fn to_json(&self) -> Value {
        json!({
            "key": self.key,
            "label": self.label,
            "text": self.text,
            "len": clen(&self.text),
            "sources": self.sources,
            "fallback": self.fallback,
        })
    }
}

/* ------------------------------------------------------------------ *
 * 文本工具
 * ------------------------------------------------------------------ */

/// 锚点原句里角色名之后的短造型短语（视频提示词用：60–120 字塞不下 38 字的整句锚点）
///
/// 取「姓名之后的第一个非空分句」而不是重写锚点：既保证和锚点同源（不是自己编的造型），
/// 又不会被「姓名，姓名」这种重复开头浪费字数。
fn short_anchor(anchor: &str, name: &str, max: usize) -> String {
    let a = anchor.trim();
    let head = a
        .split(|c: char| matches!(c, '，' | '。' | '；' | '、' | ',' | '.' | ';'))
        .map(|s| s.trim())
        .find(|s| !s.is_empty() && *s != name.trim())
        .unwrap_or(a);
    head.chars().take(max).collect::<String>().trim().to_string()
}

/// 取「起手姿态」：有箭头就取箭头前，没有就整句（不做语义猜测，避免截错）
fn first_half(s: &str) -> String {
    let t = s.trim();
    for sep in ["→", "->", "—>"] {
        if let Some(i) = t.find(sep) {
            return t[..i].trim().to_string();
        }
    }
    t.to_string()
}

/// 取「终态」候选：正文的最后一个分句（按 ，。；！? 切），且不能与动作段相同。
/// 纯字面规则，不做语义判断；切不出增量就返回 None（终态段留空）。
fn tail_clause(description: &str, action: &str) -> Option<String> {
    let t = description.trim();
    if t.is_empty() {
        return None;
    }
    let mut parts: Vec<&str> = t
        .split(|c: char| matches!(c, '，' | '。' | '；' | '！' | '？' | ',' | ';' | '!' | '?'))
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .collect();
    if parts.len() < 2 {
        return None;
    }
    let tail = parts.pop()?.trim().to_string();
    let a = action.trim();
    if tail == a || (!a.is_empty() && (tail.contains(a) || a.contains(&tail))) {
        return None;
    }
    Some(tail)
}

fn split_arrow(s: &str) -> Option<(String, String)> {
    let t = s.trim();
    for sep in ["→", "->", "—>"] {
        if let Some(i) = t.find(sep) {
            let a = t[..i].trim().to_string();
            let b = t[i + sep.len()..].trim().to_string();
            if !a.is_empty() && !b.is_empty() {
                return Some((a, b));
            }
        }
    }
    None
}

/// 视频的情绪段：写成走向而不是两个词并排（模型对「从 A 转到 B」更稳）
fn emotion_trend(s: &str) -> String {
    match split_arrow(s) {
        Some((a, b)) => format!("情绪从{a}转到{b}"),
        None => s.trim().to_string(),
    }
}

/// 秒数去掉多余的 .0：6 → "6"，6.5 → "6.5"
fn sec_text(d: f64) -> String {
    if (d.fract()).abs() < f64::EPSILON {
        format!("{}", d as i64)
    } else {
        format!("{d:.1}")
    }
}

/// 按名字找造型状态：cast_state 是 `[{"id","state"}]`，非 JSON 时当纯文本用
fn cast_state_text(raw: &str, characters: &[Value]) -> String {
    let raw = raw.trim();
    if raw.is_empty() {
        return String::new();
    }
    if let Ok(Value::Array(items)) = serde_json::from_str::<Value>(raw) {
        let mut out: Vec<String> = Vec::new();
        for it in items {
            let state = it.get("state").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
            if state.is_empty() {
                continue;
            }
            let id = it.get("id").and_then(|v| v.as_str()).unwrap_or("").trim();
            let name = characters
                .iter()
                .find(|c| text(c, "id") == id)
                .map(|c| text(c, "name"))
                .unwrap_or_default();
            out.push(if name.is_empty() {
                state
            } else if state.starts_with(&name) {
                state
            } else {
                format!("{name}，{state}")
            });
        }
        return out.join("；");
    }
    raw.replace('\n', "，").replace('\r', "，")
}

/* ------------------------------------------------------------------ *
 * 锚点归一化（与 promptcheck.normAnchor 同一份字符集）
 * ------------------------------------------------------------------ */

/// 比对前去掉空白与标点：锚点原句自带句末标点，模型缝进句子常把「。」改成「，」，
/// 逐字连标点比会把本来锁住的脸判成缺锚点。词序仍需连续，所以照样能拦住换脸。
fn norm_anchor(s: &str) -> String {
    const STRIP: [char; 28] = [
        '，', '。', '；', '：', '、', '！', '？', '“', '”', '‘', '’', '（', '）', '(', ')', '《', '》',
        '【', '】', '〈', '〉', '—', '…', '·', ',', '.', '!', '?',
    ];
    s.chars()
        .filter(|c| {
            let ch = *c;
            !ch.is_whitespace()
                && !STRIP.contains(&ch)
                && !matches!(ch, ';' | ':' | '"' | '\'' | '`' | '~' | '-')
        })
        .collect()
}

/* ------------------------------------------------------------------ *
 * 组装
 * ------------------------------------------------------------------ */

fn assemble(parts: &[Part]) -> String {
    parts
        .iter()
        .map(|p| p.text.trim())
        .filter(|t| !t.is_empty())
        .collect::<Vec<&str>>()
        .join("，")
}

/// 把超长的段落剪到达标长度，返回（剪后总长, 裁剪记录）
fn trim_to_fit(parts: &mut [Part], target: usize, order: &[&str]) -> (usize, Vec<Value>) {
    let mut trimmed: Vec<Value> = Vec::new();
    let mut total = clen(&assemble(parts));
    if total <= target {
        return (total, trimmed);
    }
    for key in order {
        if total <= target {
            break;
        }
        let idx = match parts.iter().position(|p| p.key == *key && !p.locked) {
            Some(i) => i,
            None => continue,
        };
        let cur = clen(&parts[idx].text);
        if cur <= MIN_KEEP {
            continue;
        }
        let need = total - target;
        let take = need.min(cur - MIN_KEEP);
        if take == 0 {
            continue;
        }
        let kept: String = parts[idx].text.chars().take(cur - take).collect();
        // 剪口别停在标点上，否则会留下「，。」这种尾巴
        let kept = kept
            .trim_end_matches(|c: char| matches!(c, '，' | '。' | '；' | '、' | '：' | ',' | '.' | ';'))
            .trim()
            .to_string();
        let from = cur;
        let to = clen(&kept);
        parts[idx].text = kept;
        total = clen(&assemble(parts));
        trimmed.push(json!({
            "key": parts[idx].key,
            "from": from,
            "to": to,
            "dropped": from - to,
        }));
    }
    (total, trimmed)
}

/// 素材指纹：镜头字段 / 角色锚点 / 场景 / 画风任一变动，指纹就变 → 提示词过期。
///
/// 用 `DefaultHasher`（固定种子，同一次编译内稳定）；库里的快照只做「和现在比」，
/// 不跨版本比对，所以不需要更稳的哈希。
fn lens_digest(facts: &Facts, characters: &[Value], location: &Value, style: &str) -> String {
    let mut canon = String::new();
    for f in [
        &facts.shot_size,
        &facts.camera_position,
        &facts.camera,
        &facts.action,
        &facts.emotion,
        &facts.lighting,
        &facts.scene_note,
        &facts.cast_state,
        &facts.description,
        &facts.dialogue,
        &sec_text(facts.duration),
    ] {
        canon.push_str(f);
        canon.push('\u{1f}');
    }
    for c in characters {
        canon.push_str(&text(c, "id"));
        canon.push('/');
        canon.push_str(&text(c, "name"));
        canon.push('/');
        canon.push_str(&text(c, "sheet_prompt"));
        canon.push('/');
        canon.push_str(&text(c, "appearance"));
        canon.push('\u{1f}');
    }
    canon.push_str(&text(location, "id"));
    canon.push('/');
    canon.push_str(&text(location, "appearance"));
    canon.push('/');
    canon.push_str(&text(location, "atmosphere"));
    canon.push('\u{1f}');
    canon.push_str(style);
    let mut h = DefaultHasher::new();
    canon.hash(&mut h);
    format!("{:016x}", h.finish())
}

/// 组装结果（prompt / parts / len / checks / trimmed / anchors / style_applied + 元信息）
///
/// - `shot`：镜头行（`db::get_by_id("shot")` 的结果，未命中的列是 Null）
/// - `characters`：已按出场顺序排好的角色行（主角在前，调用方保证）
/// - `location`：场景行，没有绑场景时传 `Value::Null`
/// - `style`：项目画风锚点（`project.style_prompt`）
/// - `overrides`：前端改了几个字段但还没入库时的临时覆盖；显式空串 = 该段清空
pub fn build(
    target: &str,
    shot: &Value,
    characters: &[Value],
    location: &Value,
    style: &str,
    overrides: Option<&Value>,
    // 用户在设置里禁用的技能包（stage 名）：命中则该阶段方法论不注入，但 00-common 仍在
    skill_off: &[String],
) -> Value {
    let video = target == "video";
    let facts = Facts::read(shot, overrides);
    let style_text = match overrides.and_then(|o| o.get("style_prompt")) {
        Some(Value::String(s)) => s.trim().to_string(),
        Some(Value::Null) => String::new(),
        _ => style.trim().to_string(),
    };
    let loc_name = text(location, "name");
    let loc_appearance = pick(overrides, location, "appearance");
    let loc_atmosphere = pick(overrides, location, "atmosphere");

    // ---- 锚点清单：缺锚点的角色要单独列出来，前端才知道该去补哪个人 ----
    let mut anchors: Vec<Value> = Vec::new();
    let mut missing_anchor: Vec<Value> = Vec::new();
    let mut subject_bits: Vec<String> = Vec::new();
    let mut video_subject_bits: Vec<String> = Vec::new();
    for c in characters {
        let name = text(c, "name");
        // G-17：唯一事实源，与出图后端 media.rs 取同一段造型锚点
        let anchor = crate::look::canonical_anchor(c);
        if anchor.is_empty() {
            if !name.is_empty() {
                missing_anchor.push(json!(name));
                subject_bits.push(name.clone());
                video_subject_bits.push(name);
            }
            continue;
        }
        anchors.push(json!({ "name": name, "anchor": anchor }));
        // §4.3：姓名之后紧跟锚点原句，原样不改写
        subject_bits.push(if name.is_empty() {
            anchor.clone()
        } else {
            format!("{name}，{anchor}")
        });
        // 视频用锚点的短造型短语（不锁脸，锁的是同一套造型描述）；区间放宽后给到 24 字
        let short = short_anchor(&anchor, &name, 24);
        video_subject_bits.push(if name.is_empty() { short } else { format!("{name}，{short}") });
    }

    let mut parts: Vec<Part> = Vec::new();

    if video {
        // ---- 视频五段式（resources/skills/08-video.md）：
        // 起手与主体 → 场景 → 核心动作链（含情绪落点）→ 运镜与时长节奏 → 终态 ----
        // 方法论全文仍不进模型，这里只是把它的段落骨架落成字段。
        let mut subject = Part::new("subject", "主体", video_subject_bits.join("；"), vec!["character.name", "character.sheet_prompt|appearance"])
            .locked();
        if characters.is_empty() && !facts.description.is_empty() {
            subject = Part::new("subject", "主体", facts.description.clone(), vec!["shot.description"]).locked().fallback(true);
        }
        parts.push(subject);

        // 场景段：文生视频必须交代场景；图生视频时参考图已承载背景，这里只写地点名 +  scene_note 的氛围增量
        let mut scene_bits: Vec<String> = Vec::new();
        if !loc_name.is_empty() {
            scene_bits.push(loc_name.clone());
        }
        for s in [loc_atmosphere.clone(), facts.scene_note.clone()] {
            let s = s.trim().to_string();
            if !s.is_empty() && !scene_bits.iter().any(|x| x == &s) && !loc_appearance.contains(&s) {
                scene_bits.push(s);
            }
        }
        if !scene_bits.is_empty() {
            parts.push(Part::new("scene", "场景", scene_bits.join("，"), vec!["location.name", "location.atmosphere", "shot.scene_note"]));
        }

        // 动作链：action 为主体，description 在 action 为空时兜底；情绪不再单独成段，
        // 按 08-video.md 第 4 条折进动作的收尾（「…，情绪从X转到Y」），让表演可见。
        let action_core = if facts.action.trim().is_empty() {
            facts.description.clone()
        } else {
            facts.action.clone()
        };
        let emo = emotion_trend(&facts.emotion);
        let action_text = if emo.is_empty() {
            action_core
        } else if action_core.is_empty() {
            emo.clone()
        } else {
            format!("{action_core}，{emo}")
        };
        let mut action = Part::new("action", "动作", action_text, vec!["shot.action", "shot.description", "shot.emotion"]);
        if facts.action.trim().is_empty() && !facts.description.is_empty() {
            action = action.fallback(true);
        }
        parts.push(action);

        let mut camera = facts.camera.clone();
        if camera.is_empty() {
            camera = facts.camera_position.clone();
        } else if !facts.camera_position.is_empty() && !facts.camera_position.starts_with(&camera) {
            // 运镜 + 机位：先「怎么动」再「从哪儿拍」
            camera = format!("{}{}", facts.camera_position, facts.camera);
        }
        if !camera.is_empty() {
            parts.push(Part::new("camera", "运镜", camera, vec!["shot.camera", "shot.camera_position"]));
        }

        if facts.duration > 0.0 {
            parts.push(Part::new(
                "duration",
                "时长",
                format!("时长约{}秒", sec_text(facts.duration)),
                vec!["shot.duration_sec"],
            ));
        }
        // 终态段：镜头收在哪一帧。没有单独字段就从 description 的尾句取（不做语义猜测）；
        // 取不到就留空，宁缺勿灌。
        if let Some(end) = tail_clause(&facts.description, &facts.action) {
            parts.push(Part::new("ending", "终态", end, vec!["shot.description"]).fallback(true));
        }
        // 视频提示词允许写排除项（静帧那边反而是违规词，所以只在视频这里加）
        parts.push(Part::new("exclude", "排除项", "画面不要分屏，也不要字幕".to_string(), vec!["固定排除项"]).locked());
    } else {
        // ---- 出图七段：主体 / 造型状态 / 动作表情 / 场景陈设 / 景别构图 / 光位 / 画风 ----
        let mut subject = Part::new("subject", "主体", subject_bits.join("；"), vec!["character.name", "character.sheet_prompt|appearance"])
            .locked();
        if characters.is_empty() && !facts.description.is_empty() {
            // 空镜没有角色锚点，用画面描述当主体（老镜头也能组装，不至于吐空）
            subject = Part::new("subject", "主体", facts.description.clone(), vec!["shot.description"]).locked().fallback(true);
        }
        parts.push(subject);

        parts.push(Part::new("cast", "造型状态", cast_state_text(&facts.cast_state, characters), vec!["shot.cast_state"]));

        let a = first_half(&facts.action);
        let e = first_half(&facts.emotion);
        let mut action_text = [a, e]
            .into_iter()
            .filter(|s| !s.is_empty())
            .collect::<Vec<String>>()
            .join("，");
        let mut action_fallback = false;
        if action_text.is_empty() && !facts.description.is_empty() {
            action_text = facts.description.clone();
            action_fallback = true;
        }
        parts.push(Part::new("action", "动作表情", action_text, vec!["shot.action", "shot.emotion"]).fallback(action_fallback));

        let mut scene_bits: Vec<String> = Vec::new();
        if !loc_name.is_empty() && !loc_appearance.contains(&loc_name) {
            scene_bits.push(loc_name.clone());
        }
        for s in [loc_appearance, loc_atmosphere, facts.scene_note.clone()] {
            let s = s.trim().to_string();
            if !s.is_empty() && !scene_bits.iter().any(|x| x == &s) {
                scene_bits.push(s);
            }
        }
        parts.push(Part::new(
            "scene",
            "场景陈设",
            scene_bits.join("，"),
            vec!["location.name", "location.appearance", "location.atmosphere", "shot.scene_note"],
        ));

        let framing = [facts.shot_size.clone(), facts.camera_position.clone()]
            .into_iter()
            .filter(|s| !s.is_empty())
            .collect::<Vec<String>>()
            .join("，");
        parts.push(Part::new("framing", "景别构图", framing, vec!["shot.shot_size", "shot.camera_position"]));

        parts.push(Part::new("light", "光位", facts.lighting.clone(), vec!["shot.lighting"]));

        parts.push(Part::new("style", "画风画质", style_text.clone(), vec!["project.style_prompt"]).locked());
    }

    // ---- 长度控制：只剪不灌 ----
    let (band_min, band_max, trim_order) = if video {
        (VIDEO_MIN, VIDEO_MAX, &VIDEO_TRIM_ORDER[..])
    } else {
        (IMAGE_MIN, IMAGE_MAX, &IMAGE_TRIM_ORDER[..])
    };
    let cut_target = (band_max as f64 * 0.95) as usize;
    let (_, trimmed) = trim_to_fit(&mut parts, cut_target, trim_order);
    let prompt = assemble(&parts);
    let len = clen(&prompt);
    let (check_min, check_max) = if video { VIDEO_CHECK } else { IMAGE_CHECK };

    // ---- 体检（口径同 promptcheck.ts）----
    let mut issues: Vec<String> = Vec::new();
    let mut warnings: Vec<String> = Vec::new();
    if prompt.trim().is_empty() {
        issues.push("空".into());
    } else {
        if len < check_min {
            issues.push(format!("偏短 {len} 字"));
        }
        if len > check_max {
            issues.push(format!("偏长 {len} 字"));
        }
        let rules: [(&[&str], &str); 2] = [
            (
                &["同上", "同前", "如上", "见上", "见其他视角", "保持一致", "保持不变"],
                "跨镜指代",
            ),
            (&["精致", "高级感", "氛围感", "质感拉满"], "空泛形容词"),
        ];
        for (pat, tag) in rules {
            if pat.iter().any(|p| prompt.contains(p)) {
                issues.push(tag.to_string());
            }
        }
        if !video && ["三视图", "多视角拼", "拼版", "分屏", "画中画", "九宫格", "四宫格"]
            .iter()
            .any(|p| prompt.contains(p))
        {
            issues.push("多视图词".into());
        }
        let latin = prompt.chars().filter(|c| c.is_ascii_alphabetic()).count();
        if latin >= 2 {
            issues.push("含英文".into());
        }
        let emoji = prompt.chars().any(|c| {
            let u = c as u32;
            (0x1F300..=0x1FAFF).contains(&u) || (0x2600..=0x27BF).contains(&u) || u == 0xFE0F
        });
        if emoji {
            issues.push("含表情符号".into());
        }
        // 锚点逐字（归一化后）必须都在 —— 这是唯一的防换脸手段
        let np = norm_anchor(&prompt);
        for a in &anchors {
            let name = a.get("name").and_then(|v| v.as_str()).unwrap_or("");
            let anchor = a.get("anchor").and_then(|v| v.as_str()).unwrap_or("");
            let na = norm_anchor(anchor);
            if !na.is_empty() && !np.contains(&na) {
                issues.push(format!("缺提示词·{name}"));
            }
        }
    }

    // ---- 软告警：不判失败，但值得用户看一眼 ----
    if !video {
        if characters.len() > 2 {
            warnings.push(format!("角色数 {}：参考集只拼前 2 人", characters.len()));
        }
        if facts.lighting.is_empty() {
            warnings.push("缺光位".into());
        }
        if facts.camera_position.is_empty() {
            warnings.push("缺机位".into());
        }
        if facts.action.matches('→').count() > 1 {
            warnings.push("动作含多个转折，建议一镜一个动作".into());
        }
        if style_text.is_empty() {
            warnings.push("项目未设画风提示词".into());
        }
    } else if facts.action.is_empty() && facts.description.is_empty() {
        warnings.push("缺动作描述".into());
    }
    let ok = issues.is_empty();

    // 阶段技能包（resources/skills/07-image.md / 08-video.md）：出图与生视频的方法论段。
    // 只作为 `prompt_method` 附带返回，**不写进 prompt 主段** —— 主段要过字数硬指标
    // （出图 160-300 / 视频 60-120 字），也不能把方法论喂给图像/视频模型；
    // 既有字段与主段结构一字不改，这里纯属附加信息。
    let skill_stage = if video { "video" } else { "image" };
    let skill_disabled = crate::skills::is_off(skill_stage, skill_off);
    let method = if skill_disabled {
        String::new()
    } else {
        crate::skills::stage_text_with(skill_stage, skill_off)
    };
    let method_chars = method.chars().count();

    let meta = json!({
        "target": if video { "video" } else { "image" },
        "version": 1,
        "lens": lens_digest(&facts, characters, location, &style_text),
        "len": len,
        "band": { "min": band_min, "max": band_max },
        "parts": parts.iter().map(|p| p.to_json()).collect::<Vec<Value>>(),
        "anchors": anchors.clone(),
        "missing_anchor": missing_anchor.clone(),
        "style_applied": !style_text.is_empty(),
        "trimmed": trimmed.clone(),
        "skill_stage": if skill_disabled { "disabled" } else { skill_stage },
        "skill_chars": method_chars,
    });

    json!({
        "ok": ok,
        "target": if video { "video" } else { "image" },
        "prompt": prompt,
        "parts": parts.iter().map(|p| p.to_json()).collect::<Vec<Value>>(),
        "len": len,
        "band": { "min": band_min, "max": band_max },
        "checks": {
            "len": len,
            "min": check_min,
            "max": check_max,
            "issues": issues,
            "warnings": warnings,
            "ok": ok,
        },
        "trimmed": trimmed,
        "anchors": anchors,
        "missing_anchor": missing_anchor,
        "style_applied": !style_text.is_empty(),
        // 方法论段（技能包全文）：主段不变，方法论单独一节随结果返回
        "prompt_method": method,
        "meta": meta,
    })
}

/* ------------------------------------------------------------------ *
 * 库内上下文（角色 / 场景 / 画风）
 * ------------------------------------------------------------------ */

fn parse_ids(raw: &str) -> Vec<String> {
    serde_json::from_str::<Value>(raw)
        .ok()
        .and_then(|v| v.as_array().cloned())
        .map(|a| {
            a.iter()
                .filter_map(|x| x.as_str().map(|s| s.trim().to_string()))
                .filter(|s| !s.is_empty())
                .collect()
        })
        .unwrap_or_default()
}

/// 出场角色：按 `character_ids` 取（改名不影响已拆镜头），主角排在前（参考集只拼前 2 人）
fn load_characters(conn: &Connection, shot: &Value, overrides: Option<&Value>) -> Result<Vec<Value>, String> {
    let mut ids = match overrides.and_then(|o| o.get("character_ids")) {
        Some(Value::Array(a)) => a
            .iter()
            .filter_map(|x| x.as_str().map(|s| s.trim().to_string()))
            .filter(|s| !s.is_empty())
            .collect::<Vec<String>>(),
        Some(Value::String(s)) => parse_ids(s),
        Some(Value::Null) => Vec::new(),
        _ => assets::character_ids(shot),
    };
    let mut seen: Vec<String> = Vec::new();
    ids.retain(|id| {
        if seen.contains(id) {
            false
        } else {
            seen.push(id.clone());
            true
        }
    });
    let mut out: Vec<Value> = Vec::new();
    for id in ids {
        let ch = db::get_by_id(conn, "character", &id)?;
        if !ch.is_null() {
            out.push(ch);
        }
    }
    // 稳定排序：主角在前，其余保持 character_ids 里的原始顺序
    out.sort_by_key(|c| {
        let role = text(c, "role");
        if role.contains("主角") || role.eq_ignore_ascii_case("main") {
            0
        } else {
            1
        }
    });
    Ok(out)
}

fn load_location(conn: &Connection, shot: &Value, overrides: Option<&Value>) -> Result<Value, String> {
    let explicit = overrides
        .and_then(|o| o.get("location_id"))
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let id = match explicit {
        Some(id) => Some(id),
        None => {
            let sid = text(shot, "scene_id");
            if sid.is_empty() {
                None
            } else {
                Some(sid)
            }
        }
    };
    match id {
        Some(id) => {
            let row = db::get_by_id(conn, "location", &id)?;
            Ok(row)
        }
        None => Ok(Value::Null),
    }
}

fn load_style(conn: &Connection, shot: &Value) -> Result<String, String> {
    let ep_id = text(shot, "episode_id");
    if ep_id.is_empty() {
        return Ok(String::new());
    }
    let ep = db::get_by_id(conn, "episode", &ep_id)?;
    let proj_id = text(&ep, "project_id");
    if proj_id.is_empty() {
        return Ok(String::new());
    }
    let proj = db::get_by_id(conn, "project", &proj_id)?;
    let mut style = text(&proj, "style_prompt");
    // 项目词典 L3：原画风锚点在前，词典 style_terms / appearance_terms 在后。
    let glossary_raw = proj.get("glossary").and_then(|v| v.as_str()).unwrap_or("");
    let extra = glossary_terms(glossary_raw);
    if !extra.is_empty() {
        if !style.is_empty() {
            style.push('，');
        }
        style.push_str(&extra);
    }
    Ok(style)
}

/// 从项目词典 JSON 中取 style_terms / appearance_terms（字符串数组），按「，」拼成一段。
/// 空 / 坏 JSON / 字段缺失都返回空串，绝不 panic。
fn glossary_terms(glossary_json: &str) -> String {
    if glossary_json.trim().is_empty() {
        return String::new();
    }
    let g: Value = match serde_json::from_str(glossary_json) {
        Ok(v) => v,
        Err(_) => return String::new(),
    };
    let mut out: Vec<String> = Vec::new();
    for key in ["style_terms", "appearance_terms"] {
        if let Some(arr) = g.get(key).and_then(|v| v.as_array()) {
            for item in arr {
                if let Some(s) = item.as_str() {
                    let s = s.trim();
                    if !s.is_empty() {
                        out.push(s.to_string());
                    }
                }
            }
        }
    }
    out.join("，")
}

/// 读取镜头所属项目的 glossary 原始 JSON 字符串（供 apply_glossary 用）。
/// 任何一步失败都返回空串（= 词典未配置），绝不 panic。
fn load_glossary_raw(conn: &Connection, shot: &Value) -> String {
    let ep_id = text(shot, "episode_id");
    if ep_id.is_empty() {
        return String::new();
    }
    let ep = match db::get_by_id(conn, "episode", &ep_id) {
        Ok(v) => v,
        Err(_) => return String::new(),
    };
    let proj_id = text(&ep, "project_id");
    if proj_id.is_empty() {
        return String::new();
    }
    let proj = match db::get_by_id(conn, "project", &proj_id) {
        Ok(v) => v,
        Err(_) => return String::new(),
    };
    proj.get("glossary").and_then(|v| v.as_str()).unwrap_or("").to_string()
}

/// 项目词典纯函数：对已组装好的 prompt 依次应用 rewrite_rules（字面替换）与
/// banned_terms（删除并清理多余逗号）。glossary 为空 / 坏 JSON → 原样返回 text，绝不 panic。
pub fn apply_glossary(text: &str, glossary_json: &str) -> String {
    if glossary_json.trim().is_empty() {
        return text.to_string();
    }
    let g: Value = match serde_json::from_str(glossary_json) {
        Ok(v) => v,
        Err(_) => return text.to_string(),
    };
    let mut out = text.to_string();

    // 1) rewrite_rules：按数组顺序逐条字面替换
    if let Some(rules) = g.get("rewrite_rules").and_then(|v| v.as_array()) {
        for rule in rules {
            let intent = rule.get("intent").and_then(|v| v.as_str()).unwrap_or("");
            let render = rule.get("render").and_then(|v| v.as_str()).unwrap_or("");
            if intent.is_empty() || intent == render {
                continue;
            }
            out = out.replace(intent, render);
        }
    }

    // 2) banned_terms：删除所有出现的禁用词，再做简单逗号清理
    if let Some(banned) = g.get("banned_terms").and_then(|v| v.as_array()) {
        let mut changed = false;
        for term in banned {
            if let Some(t) = term.as_str() {
                if !t.is_empty() && out.contains(t) {
                    out = out.replace(t, "");
                    changed = true;
                }
            }
        }
        if changed {
            out = clean_commas(&out);
        }
    }

    out
}

/// 删除禁用词后的简单逗号清理：折叠连续「，」，去掉行首 / 行尾多余逗号。
/// 只处理中文逗号，保持换行原样，不做过度改写。
fn clean_commas(s: &str) -> String {
    let chars: Vec<char> = s.chars().collect();
    let mut collapsed: Vec<char> = Vec::with_capacity(chars.len());
    for &ch in &chars {
        if ch == '，' {
            if collapsed.last() == Some(&'，') {
                continue;
            }
            // 行首（串首或紧跟换行）逗号直接丢掉
            if collapsed.last().map_or(true, |c| *c == '\n' || *c == '\r') {
                continue;
            }
        }
        collapsed.push(ch);
    }
    // 行尾（串尾或紧接换行前）逗号丢掉
    let mut res: Vec<char> = Vec::with_capacity(collapsed.len());
    for (i, &ch) in collapsed.iter().enumerate() {
        if ch == '，' {
            let next_is_break = collapsed.get(i + 1).map_or(true, |c| *c == '\n' || *c == '\r');
            if next_is_break {
                continue;
            }
        }
        res.push(ch);
    }
    res.into_iter().collect()
}

/* ------------------------------------------------------------------ *
 * 写回（prompt_auto=1 + 快照落 prompt_meta；手改过的绝不覆盖）
 * ------------------------------------------------------------------ */

/// 库里该目标已有的快照指纹（没有快照 / 解析失败都返回空串）
fn stored_lens(shot: &Value, target: &str) -> String {
    let raw = text(shot, "prompt_meta");
    if raw.is_empty() {
        return String::new();
    }
    serde_json::from_str::<Value>(&raw)
        .ok()
        .and_then(|v| v.get(target).cloned())
        .and_then(|v| v.get("lens").and_then(|x| x.as_str()).map(|s| s.to_string()))
        .unwrap_or_default()
}

fn target_prompt(shot: &Value, target: &str) -> String {
    if target == "video" {
        text(shot, "video_prompt")
    } else {
        text(shot, "prompt")
    }
}

fn target_auto(shot: &Value, target: &str) -> i64 {
    let key = if target == "video" { "video_prompt_auto" } else { "prompt_auto" };
    shot.get(key).and_then(|v| v.as_i64()).unwrap_or(1)
}

/// 写回提示词：`prompt_auto=1`（系统产出，可被下次重装覆盖）+ 快照合并进 `prompt_meta`
///
/// 返回 false 表示没写（`prompt_auto=0` 的手改稿不覆盖，这是 D3 的修复点）。
fn write_back(conn: &Connection, shot_id: &str, target: &str, prompt: &str, meta: &Value) -> Result<bool, String> {
    let cur = db::get_by_id(conn, "shot", shot_id)?;
    if cur.is_null() {
        return Err("镜头不存在，可能已被删除".into());
    }
    // 手改保留：有文本且标记为人工 → 不覆盖（重建镜头后也不会被组装器冲掉）
    if target_auto(&cur, target) == 0 && !target_prompt(&cur, target).is_empty() {
        return Ok(false);
    }
    let mut root: Map<String, Value> = {
        let raw = text(&cur, "prompt_meta");
        if raw.is_empty() {
            Map::new()
        } else {
            serde_json::from_str::<Value>(&raw)
                .ok()
                .and_then(|v| v.as_object().cloned())
                .unwrap_or_default()
        }
    };
    let mut snap = meta.as_object().cloned().unwrap_or_default();
    snap.insert("built_at".into(), json!(db::now_iso()));
    snap.insert("prompt_len".into(), json!(clen(prompt)));
    root.insert(target.to_string(), Value::Object(snap));
    let meta_text = Value::Object(root).to_string();

    let rec = if target == "video" {
        json!({ "id": shot_id, "video_prompt": prompt, "video_prompt_auto": 1, "prompt_meta": meta_text })
    } else {
        json!({ "id": shot_id, "prompt": prompt, "prompt_auto": 1, "prompt_meta": meta_text })
    };
    db::upsert(conn, "shot", &rec)?;
    Ok(true)
}

/* ------------------------------------------------------------------ *
 * 命令层
 * ------------------------------------------------------------------ */

fn norm_target(t: &str) -> Result<String, String> {
    let t = t.trim().to_lowercase();
    match t.as_str() {
        "image" | "video" => Ok(t),
        "" => Err("缺少 target（image / video）".into()),
        other => Err(format!("不支持的 target：{other}（只支持 image / video）")),
    }
}

fn norm_mode(m: &str) -> Result<String, String> {
    let m = m.trim().to_lowercase();
    match m.as_str() {
        "dry_run" | "write" => Ok(m),
        "" => Ok("dry_run".into()),
        other => Err(format!("不支持的 mode：{other}（只支持 dry_run / write）")),
    }
}

fn norm_only(o: &str) -> Result<String, String> {
    let o = o.trim().to_lowercase();
    match o.as_str() {
        "missing" | "all" | "stale" => Ok(o),
        "" => Ok("missing".into()),
        other => Err(format!("不支持的 only：{other}（只支持 missing / all / stale）")),
    }
}

/// 单镜组装（命令 `shot_prompt_build` 与批量命令共用同一路径，保证两者结果一字不差）
pub fn build_shot(
    conn: &Connection,
    shot_id: &str,
    target: &str,
    mode: &str,
    overrides: Option<&Value>,
    skill_off: &[String],
) -> Result<Value, String> {
    let t = norm_target(target)?;
    let m = norm_mode(mode)?;
    let shot = db::get_by_id(conn, "shot", shot_id.trim())?;
    if shot.is_null() {
        return Err("镜头不存在，可能已被删除".into());
    }
    let characters = load_characters(conn, &shot, overrides)?;
    let location = load_location(conn, &shot, overrides)?;
    let style = load_style(conn, &shot)?;

    let mut out = build(&t, &shot, &characters, &location, &style, overrides, skill_off);

    // 项目词典 L3：字数检查 / 裁剪已在 build() 内完成，此处再做字面改写，
    // 避免替换影响裁剪口径。只对最终 prompt 字段生效（build 只产出 prompt，无 video_prompt）。
    let glossary_raw = load_glossary_raw(conn, &shot);
    if !glossary_raw.is_empty() {
        if let Some(prompt) = out.get("prompt").and_then(|v| v.as_str()) {
            let applied = apply_glossary(prompt, &glossary_raw);
            out.as_object_mut().unwrap().insert("prompt".into(), json!(applied));
        }
    }

    let lens = out
        .get("meta")
        .and_then(|v| v.get("lens"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let stored = stored_lens(&shot, &t);
    // 过期 = 没组装过 / 快照指纹与当前素材对不上（字段改过却还没重装）
    let stale = stored.is_empty() || stored != lens;

    let mut written = false;
    let mut skipped = String::new();
    if m == "write" {
        let prompt = out.get("prompt").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let meta = out.get("meta").cloned().unwrap_or(Value::Null);
        written = write_back(conn, shot_id.trim(), &t, &prompt, &meta)?;
        if !written {
            skipped = "手改保留（prompt_auto=0，组装器不覆盖）".to_string();
        }
    }

    if let Some(obj) = out.as_object_mut() {
        obj.insert("shot_id".into(), json!(shot_id.trim()));
        obj.insert("index_no".into(), shot.get("index_no").cloned().unwrap_or(Value::Null));
        obj.insert("mode".into(), json!(m));
        obj.insert("stale".into(), json!(if written { false } else { stale }));
        obj.insert("written".into(), json!(written));
        obj.insert("prompt_auto".into(), json!(if written { 1 } else { target_auto(&shot, &t) }));
        if !skipped.is_empty() {
            obj.insert("skipped".into(), json!(skipped));
        }
        obj.insert("prompt_empty".into(), json!(target_prompt(&shot, &t).is_empty()));
    }
    Ok(out)
}

/// 本集批量组装：逐镜走同一条单镜路径，单镜失败不影响其他镜
pub fn build_episode(
    conn: &Connection,
    episode_id: &str,
    target: &str,
    mode: &str,
    only: &str,
    skill_off: &[String],
) -> Result<Value, String> {
    let t = norm_target(target)?;
    let m = norm_mode(mode)?;
    let only = norm_only(only)?;
    let ep_id = episode_id.trim();
    let ep = db::get_by_id(conn, "episode", ep_id)?;
    if ep.is_null() {
        return Err("分集不存在，可能已被删除".into());
    }
    let shots = db::list(conn, "shot", Some("episode_id"), Some(ep_id))?;

    let mut rows: Vec<Value> = Vec::new();
    let mut total = 0usize;
    let mut deleted = 0usize;
    let mut skipped = 0usize;
    let mut skipped_manual = 0usize;
    let mut failed = 0usize;
    let mut written = 0usize;
    let mut ok_count = 0usize;
    let mut in_range = 0usize;
    let mut len_sum = 0usize;
    let mut len_max = 0usize;
    let mut len_min = usize::MAX;
    let (band_min, band_max) = if t == "video" {
        (VIDEO_MIN, VIDEO_MAX)
    } else {
        (IMAGE_MIN, IMAGE_MAX)
    };

    for shot in &shots {
        if !text(shot, "deleted_at").is_empty() {
            deleted += 1;
            continue;
        }
        total += 1;
        let sid = text(shot, "id");
        let probe = match build_shot(conn, &sid, &t, "dry_run", None, skill_off) {
            Ok(v) => v,
            Err(e) => {
                failed += 1;
                rows.push(json!({
                    "shot_id": sid,
                    "index_no": shot.get("index_no").cloned().unwrap_or(Value::Null),
                    "ok": false,
                    "len": 0,
                    "issues": [e],
                    "written": false,
                }));
                continue;
            }
        };
        let stale = probe.get("stale").and_then(|v| v.as_bool()).unwrap_or(true);
        let empty = target_prompt(shot, &t).is_empty();

        // 手改稿（prompt_auto=0 且已有文本）不参与批量组装：组出来也写不进去，
        // 列进「待处理」只会让用户白等一轮，所以单独计数并在结果里说明。
        if target_auto(shot, &t) == 0 && !empty {
            skipped += 1;
            skipped_manual += 1;
            continue;
        }

        let hit = match only.as_str() {
            "all" => true,
            "stale" => stale,
            _ => empty, // missing：目标提示词还是空的才补
        };
        if !hit {
            skipped += 1;
            continue;
        }

        let mut row = probe.clone();
        let mut row_written = false;
        let mut row_skipped = String::new();
        if m == "write" {
            match build_shot(conn, &sid, &t, "write", None, skill_off) {
                Ok(v) => {
                    row_written = v.get("written").and_then(|x| x.as_bool()).unwrap_or(false);
                    row_skipped = v.get("skipped").and_then(|x| x.as_str()).unwrap_or("").to_string();
                    if !row_written && row_skipped.is_empty() {
                        row_skipped = "未写入".to_string();
                    }
                    row = v;
                }
                Err(e) => {
                    failed += 1;
                    rows.push(json!({
                        "shot_id": sid,
                        "index_no": shot.get("index_no").cloned().unwrap_or(Value::Null),
                        "ok": false,
                        "len": 0,
                        "issues": [e],
                        "written": false,
                    }));
                    continue;
                }
            }
        }
        if row_written {
            written += 1;
        }
        let ok = row.get("ok").and_then(|v| v.as_bool()).unwrap_or(false);
        if ok {
            ok_count += 1;
        }
        let len = row.get("len").and_then(|v| v.as_u64()).unwrap_or(0) as usize;
        if len >= band_min && len <= band_max {
            in_range += 1;
        }
        len_sum += len;
        len_max = len_max.max(len);
        len_min = len_min.min(len);
        let issues = row
            .get("checks")
            .and_then(|c| c.get("issues"))
            .cloned()
            .unwrap_or_else(|| json!([]));
        let warnings = row
            .get("checks")
            .and_then(|c| c.get("warnings"))
            .cloned()
            .unwrap_or_else(|| json!([]));
        rows.push(json!({
            "shot_id": sid,
            "index_no": shot.get("index_no").cloned().unwrap_or(Value::Null),
            "ok": ok,
            "len": len,
            "issues": issues,
            "warnings": warnings,
            "stale": stale,
            "written": row_written,
            "skipped": if row_skipped.is_empty() { Value::Null } else { json!(row_skipped) },
            "prompt": row.get("prompt").cloned().unwrap_or(Value::Null),
        }));
    }

    let processed = rows.len();
    if processed == 0 {
        len_min = 0;
    }
    let ratio = if processed == 0 {
        0.0
    } else {
        in_range as f64 / processed as f64
    };
    Ok(json!({
        "ok": failed == 0,
        "episode_id": ep_id,
        "target": t,
        "mode": m,
        "only": only,
        "rows": rows,
        "stats": {
            "total": total,
            "processed": processed,
            "ok": ok_count,
            "failed": failed,
            "written": written,
            "skipped": skipped,
            "skipped_manual": skipped_manual,
            "skipped_deleted": deleted,
            "in_range": in_range,
            "in_range_ratio": (ratio * 100.0).round() / 100.0,
            "len_min": len_min,
            "len_max": len_max,
            "len_avg": if processed == 0 { 0 } else { len_sum / processed },
            "band": { "min": band_min, "max": band_max },
        },
    }))
}

/// 单镜组装提示词（`mode=write` 时写回 `shot.prompt` + `prompt_auto=1` + `prompt_meta` 快照）
#[tauri::command(rename_all = "snake_case")]
pub fn shot_prompt_build(
    state: State<'_, Db>,
    shot_id: String,
    target: String,
    mode: String,
    overrides: Option<Value>,
    // 设置里禁用的技能包（逗号串或数组，未登记项忽略）
    skill_off: Option<Value>,
) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let off = crate::skills::parse_skill_off(skill_off.as_ref());
    build_shot(&conn, &shot_id, &target, &mode, overrides.as_ref(), &off)
}

/// 本集批量组装（`only=missing|all|stale`，逐镜报告，单镜失败不拦其他镜）
#[tauri::command(rename_all = "snake_case")]
pub fn shot_prompt_build_episode(
    state: State<'_, Db>,
    episode_id: String,
    target: String,
    mode: String,
    only: String,
    // 设置里禁用的技能包（逗号串或数组，未登记项忽略）
    skill_off: Option<Value>,
) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let off = crate::skills::parse_skill_off(skill_off.as_ref());
    build_episode(&conn, &episode_id, &target, &mode, &only, &off)
}

/* ------------------------------------------------------------------ *
 * 单测（纯函数 + 内存库）
 * ------------------------------------------------------------------ */

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn mem() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(db::SCHEMA).unwrap();
        conn
    }

    const ANCHOR: &str = "林渡，二十七八岁男性，窄长脸，单眼皮，眉骨高，短发略乱，常穿深灰立领外套。";
    const STYLE: &str = "国漫厚重线条，水墨冷灰调，低饱和，胶片颗粒感";

    fn character(name: &str, anchor: &str) -> Value {
        json!({ "id": format!("ch_{name}"), "name": name, "sheet_prompt": anchor, "role": "主角" })
    }

    fn location() -> Value {
        json!({ "id": "lo_1", "name": "山门", "appearance": "青石阶湿滑，两侧石狮斑驳", "atmosphere": "夜雨，雾气贴地" })
    }

    fn shot_row() -> Value {
        json!({
            "id": "sh_1",
            "episode_id": "ep_1",
            "index_no": 3,
            "description": "林渡在雨里停步，抬眼看向山门",
            "shot_size": "中景",
            "camera_position": "平视侧面",
            "camera": "缓推",
            "action": "从石阶下跨上两级 → 停在门檐下侧身",
            "emotion": "警惕 → 冷硬",
            "lighting": "侧逆光，门灯从左后来，雨丝打亮",
            "scene_note": "檐角滴水成线",
            "cast_state": "[{\"id\":\"ch_林渡\",\"state\":\"外套肩头湿透\"}]",
            "duration_sec": 5,
        })
    }

    #[test]
    fn image_parts_follow_seven_segments() {
        let shot = shot_row();
        let chars = vec![character("林渡", ANCHOR)];
        let out = build("image", &shot, &chars, &location(), STYLE, None, &[]);
        let keys: Vec<String> = out["parts"]
            .as_array()
            .unwrap()
            .iter()
            .map(|p| p["key"].as_str().unwrap_or("").to_string())
            .collect();
        assert_eq!(keys, vec!["subject", "cast", "action", "scene", "framing", "light", "style"]);

        let prompt = out["prompt"].as_str().unwrap();
        // 硬规则 1：锚点与画风原样出现
        assert!(prompt.contains(ANCHOR), "锚点必须逐字出现：{prompt}");
        assert!(prompt.contains(STYLE), "画风必须逐字出现：{prompt}");
        // 硬规则 2：不加包装前缀（后端已负责前置，这里再加就重复）
        assert!(prompt.starts_with("林渡，"), "主体段必须在最前：{prompt}");
        assert!(!prompt.contains("请生成") && !prompt.contains("画面内容："));
        // 七段里该有的素材都得进文本
        for needle in ["外套肩头湿透", "跨上两级", "青石阶湿滑", "中景", "侧逆光"] {
            assert!(prompt.contains(needle), "缺 {needle}：{prompt}");
        }
        assert_eq!(out["style_applied"], json!(true));
    }

    #[test]
    fn image_length_falls_in_band_for_typical_shot() {
        let shot = shot_row();
        let chars = vec![character("林渡", ANCHOR)];
        let out = build("image", &shot, &chars, &location(), STYLE, None, &[]);
        let len = out["len"].as_u64().unwrap() as usize;
        assert!(len >= IMAGE_MIN && len <= IMAGE_MAX, "字数 {len} 应落在 {IMAGE_MIN}-{IMAGE_MAX}");
        assert_eq!(out["checks"]["ok"], json!(true), "体检应通过：{}", out["checks"]);
        assert_eq!(out["trimmed"].as_array().unwrap().len(), 0);
    }

    #[test]
    fn overlong_scene_gets_trimmed_not_watered() {
        let mut shot = shot_row();
        // 造一个超长的场景陈设 + 造型状态：必须按 场景陈设 > 光位 > 造型状态 剪到达标
        shot["scene_note"] = json!("檐角滴水成线，石阶上积着薄薄一层水光，远处灯笼在雨雾里发虚，门框木纹被雨水浸得发暗，墙角长着青苔，碎石缝里积了落叶，风把雨丝吹成斜线");
        shot["cast_state"] = json!("[{\"id\":\"ch_林渡\",\"state\":\"外套肩头湿透、袖口滴着水、鞋面溅满泥点、发梢贴在额前，领口微微敞开，露出里面的深色衣领与一小截锁骨\"}]");
        shot["lighting"] = json!("侧逆光，门灯从左后方打来，雨丝被照成一束一束的亮线，地面反光明显");
        let chars = vec![character("林渡", ANCHOR)];
        let out = build("image", &shot, &chars, &location(), STYLE, None, &[]);
        let len = out["len"].as_u64().unwrap() as usize;
        assert!(len <= IMAGE_MAX, "剪后仍超上限：{len}");
        let trimmed = out["trimmed"].as_array().unwrap();
        assert!(!trimmed.is_empty(), "超长必须留下裁剪记录");
        assert_eq!(trimmed[0]["key"], json!("scene"), "第一刀必须剪场景陈设");
        // 锁定段不许被剪
        let prompt = out["prompt"].as_str().unwrap();
        assert!(prompt.contains(ANCHOR) && prompt.contains(STYLE));
    }

    #[test]
    fn short_shot_reports_issue_without_padding() {
        let shot = json!({ "id": "sh_2", "shot_size": "特写", "action": "抬眼", "lighting": "顺光", "camera_position": "平视正面" });
        let chars = vec![character("林渡", ANCHOR)];
        let out = build("image", &shot, &chars, &Value::Null, "", None, &[]);
        let prompt = out["prompt"].as_str().unwrap().to_string();
        let issues = out["checks"]["issues"].as_array().unwrap();
        assert!(issues.iter().any(|v| v.as_str().unwrap_or("").starts_with("偏短")), "应报偏短：{issues:?}");
        assert_eq!(out["checks"]["ok"], json!(false));
        // 不灌水：文本里不能出现任何填充句
        assert_eq!(prompt, prompt.trim());
        assert!(!prompt.contains("材质与结构交代清楚"));
    }

    #[test]
    fn video_prompt_follows_five_stage_skeleton() {
        // 夹具按真实镜头素材给足信息量（动作链 + 场景备注 + 灯光），
        // shot_row 的极简字段只够验证结构，不够验证字数区间。
        let mut shot = shot_row();
        shot["description"] = json!("雨夜山门外，林渡按剑立于石阶下，雨水顺着刀鞘滴落，抬眼望向门檐匾额");
        shot["action"] = json!("从石阶下缓步跨上两级，右手按紧剑柄 → 停在门檐下侧身，目光钉在匾额上");
        shot["scene_note"] = json!("檐角滴水成线，石阶泛着水光");
        let chars = vec![character("林渡", ANCHOR)];
        let out = build("video", &shot, &chars, &location(), STYLE, None, &[]);
        let prompt = out["prompt"].as_str().unwrap();
        let len = clen(prompt);
        assert!(len >= VIDEO_MIN && len <= VIDEO_MAX, "视频字数 {len} 应落在 {VIDEO_MIN}-{VIDEO_MAX}：{prompt}");
        // 视频允许「不要分屏」这类排除项，体检不得因此判违规
        assert!(prompt.contains("不要分屏"));
        let issues = out["checks"]["issues"].as_array().unwrap();
        assert!(!issues.iter().any(|v| v.as_str() == Some("多视图词")), "视频不该判多视图词：{issues:?}");
        // 视频不塞整句锚点，只用短造型短语
        assert!(!prompt.contains(ANCHOR));
        assert!(prompt.contains("林渡，"));
        // 五段式骨架：主体 / 场景 / 动作链（情绪折进收尾）/ 运镜与时长 / 终态
        for needle in ["山门", "夜雨，雾气贴地", "情绪从警惕转到冷硬", "缓推", "时长约5秒", "抬眼望向门檐匾额"] {
            assert!(prompt.contains(needle), "缺 {needle}：{prompt}");
        }
        let keys: Vec<&str> = out["parts"].as_array().unwrap().iter().filter_map(|p| p["key"].as_str()).collect();
        for k in ["subject", "scene", "action", "camera", "duration", "exclude"] {
            assert!(keys.contains(&k), "缺段 {k}：{keys:?}");
        }
    }

    #[test]
    fn tail_clause_only_takes_distinct_last_clause() {
        // 尾句与动作重复 → 不出终态段
        assert!(tail_clause("林渡停步，抬眼看向山门", "抬眼看向山门").is_none());
        // 只有一句 → 切不出增量
        assert!(tail_clause("林渡在雨里停步", "").is_none());
        // 正常增量 → 取尾句
        assert_eq!(tail_clause("林渡在雨里停步，抬眼看向山门", "").as_deref(), Some("抬眼看向山门"));
    }

    #[test]
    fn missing_anchor_is_listed_not_invented() {
        let shot = shot_row();
        let chars = vec![character("林渡", "")];
        let out = build("image", &shot, &chars, &location(), STYLE, None, &[]);
        assert_eq!(out["missing_anchor"], json!(["林渡"]));
        assert_eq!(out["anchors"].as_array().unwrap().len(), 0);
        // 缺锚点不能因此判「缺锚点·林渡」重复报错（根本没锚点可缺）
        let issues = out["checks"]["issues"].as_array().unwrap();
        assert!(!issues.iter().any(|v| v.as_str().unwrap_or("").starts_with("缺提示词")));
        assert!(out["checks"]["warnings"].is_array());
    }

    #[test]
    fn anchor_tolerates_punctuation_shift() {
        let mut shot = shot_row();
        shot["cast_state"] = Value::Null;
        let chars = vec![character("林渡", ANCHOR)];
        let out = build("image", &shot, &chars, &location(), STYLE, None, &[]);
        // 锚点被原样带入 → 必然命中
        let issues = out["checks"]["issues"].as_array().unwrap();
        assert!(!issues.iter().any(|v| v.as_str().unwrap_or("").starts_with("缺提示词")));
        // 归一化：句末标点被换成逗号也算命中
        let norm = norm_anchor("林渡，二十七八岁男性，窄长脸，单眼皮，眉骨高，短发略乱，常穿深灰立领外套，");
        assert!(norm_anchor(ANCHOR).is_empty() == false);
        assert!(norm.contains(&norm_anchor(ANCHOR).chars().take(10).collect::<String>()));
    }

    #[test]
    fn overrides_win_and_empty_string_clears_segment() {
        let shot = shot_row();
        let chars = vec![character("林渡", ANCHOR)];
        let ov = json!({ "lighting": "", "shot_size": "全景", "style_prompt": "美漫硬阴影，高对比" });
        let out = build("image", &shot, &chars, &location(), STYLE, Some(&ov), &[]);
        let prompt = out["prompt"].as_str().unwrap();
        assert!(prompt.contains("全景"));
        assert!(!prompt.contains("侧逆光"), "overrides 空串必须清空该段：{prompt}");
        assert!(prompt.contains("美漫硬阴影，高对比"));
        assert!(!prompt.contains(STYLE));
        // 光位被清空后应报软告警
        let warns = out["checks"]["warnings"].as_array().unwrap();
        assert!(warns.iter().any(|v| v.as_str() == Some("缺光位")));
    }

    #[test]
    fn same_input_same_text_and_digest() {
        let shot = shot_row();
        let chars = vec![character("林渡", ANCHOR)];
        let a = build("image", &shot, &chars, &location(), STYLE, None, &[]);
        let b = build("image", &shot, &chars, &location(), STYLE, None, &[]);
        assert_eq!(a["prompt"], b["prompt"]);
        assert_eq!(a["meta"]["lens"], b["meta"]["lens"]);

        // 改一个字段 → 指纹必变（过期感知的基础）
        let mut changed = shot.clone();
        changed["lighting"] = json!("顶光，冷白");
        let c = build("image", &changed, &chars, &location(), STYLE, None, &[]);
        assert_ne!(a["meta"]["lens"], c["meta"]["lens"]);
    }

    #[test]
    fn write_marks_auto_and_stores_snapshot() {
        let conn = mem();
        let p = db::upsert(&conn, "project", &json!({"title": "测试", "style_prompt": STYLE})).unwrap();
        let e = db::upsert(&conn, "episode", &json!({"project_id": p["id"], "index_no": 1})).unwrap();
        let ch = db::upsert(&conn, "character", &json!({
            "project_id": p["id"], "name": "林渡", "role": "主角", "sheet_prompt": ANCHOR
        })).unwrap();
        let lo = db::upsert(&conn, "location", &json!({
            "project_id": p["id"], "name": "山门", "appearance": "青石阶湿滑，两侧石狮斑驳", "atmosphere": "夜雨，雾气贴地"
        })).unwrap();
        let sh = db::upsert(&conn, "shot", &json!({
            "episode_id": e["id"], "index_no": 3, "description": "林渡在雨里停步",
            "shot_size": "中景", "camera_position": "平视侧面", "action": "跨上两级 → 停在门檐下",
            "emotion": "警惕 → 冷硬", "lighting": "侧逆光，门灯从左后来",
            "scene_note": "檐角滴水成线",
            "cast_state": format!("[{{\"id\":\"{}\",\"state\":\"外套肩头湿透\"}}]", ch["id"].as_str().unwrap()),
            "character_ids": format!("[\"{}\"]", ch["id"].as_str().unwrap()),
            "scene_id": lo["id"],
            "duration_sec": 5,
        })).unwrap();
        let sid = sh["id"].as_str().unwrap().to_string();

        let dry = build_shot(&conn, &sid, "image", "dry_run", None, &[]).unwrap();
        assert_eq!(dry["written"], json!(false));
        assert_eq!(dry["stale"], json!(true), "首次组装前应视为过期");
        let prompt = dry["prompt"].as_str().unwrap().to_string();
        assert!(prompt.contains(ANCHOR) && prompt.contains(STYLE));

        let wrote = build_shot(&conn, &sid, "image", "write", None, &[]).unwrap();
        assert_eq!(wrote["written"], json!(true));
        let after = db::get_by_id(&conn, "shot", &sid).unwrap();
        assert_eq!(after["prompt"].as_str().unwrap(), prompt);
        assert_eq!(after["prompt_auto"].as_i64().unwrap(), 1);
        let meta_raw = after["prompt_meta"].as_str().unwrap();
        let meta: Value = serde_json::from_str(meta_raw).unwrap();
        assert_eq!(meta["image"]["target"], json!("image"));
        assert_eq!(meta["image"]["parts"].as_array().unwrap().len(), 7);
        assert!(meta["image"]["built_at"].as_str().unwrap().len() > 10);

        // 写完再查 → 不过期
        let again = build_shot(&conn, &sid, "image", "dry_run", None, &[]).unwrap();
        assert_eq!(again["stale"], json!(false));

        // 字段改了 → 立刻过期
        db::upsert(&conn, "shot", &json!({ "id": sid, "lighting": "顶光，冷白" })).unwrap();
        let dirty = build_shot(&conn, &sid, "image", "dry_run", None, &[]).unwrap();
        assert_eq!(dirty["stale"], json!(true));
    }

    #[test]
    fn manual_edit_is_never_overwritten() {
        let conn = mem();
        let p = db::upsert(&conn, "project", &json!({"title": "测试", "style_prompt": STYLE})).unwrap();
        let e = db::upsert(&conn, "episode", &json!({"project_id": p["id"], "index_no": 1})).unwrap();
        let sh = db::upsert(&conn, "shot", &json!({
            "episode_id": e["id"], "index_no": 1, "shot_size": "中景",
            "action": "抬眼", "lighting": "顺光", "camera_position": "平视正面",
            "prompt": "我自己手写的一句话提示词，不想被覆盖",
            "prompt_auto": 0,
        })).unwrap();
        let sid = sh["id"].as_str().unwrap().to_string();
        let res = build_shot(&conn, &sid, "image", "write", None, &[]).unwrap();
        assert_eq!(res["written"], json!(false));
        assert!(res["skipped"].as_str().unwrap().contains("手改保留"));
        let after = db::get_by_id(&conn, "shot", &sid).unwrap();
        assert_eq!(after["prompt"], json!("我自己手写的一句话提示词，不想被覆盖"));
        assert_eq!(after["prompt_auto"].as_i64().unwrap(), 0);
        assert_eq!(after["prompt_meta"], json!(Value::Null));
    }

    #[test]
    fn episode_batch_respects_only_and_reports_stats() {
        let conn = mem();
        let p = db::upsert(&conn, "project", &json!({"title": "测试", "style_prompt": STYLE})).unwrap();
        let e = db::upsert(&conn, "episode", &json!({"project_id": p["id"], "index_no": 1})).unwrap();
        let eid = e["id"].as_str().unwrap().to_string();
        let ch = db::upsert(&conn, "character", &json!({
            "project_id": p["id"], "name": "林渡", "role": "主角", "sheet_prompt": ANCHOR
        })).unwrap();
        let mut ids: Vec<String> = Vec::new();
        for i in 1..=3 {
            let sh = db::upsert(&conn, "shot", &json!({
                "episode_id": eid, "index_no": i, "description": "林渡在雨里停步，抬眼看向山门，脚下石阶湿滑，远处灯笼发虚",
                "shot_size": "中景", "camera_position": "平视侧面", "action": "从石阶下跨上两级 → 停在门檐下侧身",
                "emotion": "警惕 → 冷硬", "lighting": "侧逆光，门灯从左后方打来，雨丝打亮",
                "scene_note": "檐角滴水成线，地上积水反光",
                "character_ids": format!("[\"{}\"]", ch["id"].as_str().unwrap()),
            })).unwrap();
            ids.push(sh["id"].as_str().unwrap().to_string());
        }
        // 三号镜软删 → 不参与
        db::upsert(&conn, "shot", &json!({ "id": ids[2], "deleted_at": "2026-12-09T00:00:00Z" })).unwrap();
        // 一号镜已手改 → write 时被保留
        db::upsert(&conn, "shot", &json!({ "id": ids[0], "prompt": "手写稿", "prompt_auto": 0 })).unwrap();

        // dry_run + missing：只有 2 号镜没有提示词
        let dry = build_episode(&conn, &eid, "image", "dry_run", "missing", &[]).unwrap();
        assert_eq!(dry["stats"]["total"], json!(2));
        assert_eq!(dry["stats"]["processed"], json!(1));
        assert_eq!(dry["stats"]["skipped"], json!(1));
        assert_eq!(dry["stats"]["skipped_deleted"], json!(1));
        assert_eq!(dry["rows"][0]["shot_id"], json!(ids[1]));

        // write + all：2 号写入，1 号手改保留（不参与组装，单独计数）
        let w = build_episode(&conn, &eid, "image", "write", "all", &[]).unwrap();
        assert_eq!(w["stats"]["written"], json!(1));
        assert_eq!(w["stats"]["ok"], json!(1), "只有 2 号进了组装：{}", w["rows"]);
        assert_eq!(w["stats"]["skipped_manual"], json!(1));
        let kept = db::get_by_id(&conn, "shot", &ids[0]).unwrap();
        assert_eq!(kept["prompt"], json!("手写稿"));
        let built = db::get_by_id(&conn, "shot", &ids[1]).unwrap();
        assert!(built["prompt"].as_str().unwrap().contains(ANCHOR));

        // 全部装完再跑 stale → 0 条
        let stale_after = build_episode(&conn, &eid, "image", "dry_run", "stale", &[]).unwrap();
        assert_eq!(stale_after["stats"]["processed"], json!(0), "已组装过且字段没变，不该再判过期");

        // 改字段 → 2 号重新过期（1 号是手改稿，永远不进待处理）
        db::upsert(&conn, "shot", &json!({ "id": ids[1], "lighting": "顶光，冷白" })).unwrap();
        let stale_again = build_episode(&conn, &eid, "image", "dry_run", "stale", &[]).unwrap();
        assert_eq!(stale_again["stats"]["processed"], json!(1));
        assert_eq!(stale_again["rows"][0]["shot_id"], json!(ids[1]));
    }

    #[test]
    fn invalid_arguments_are_rejected() {
        let conn = mem();
        let p = db::upsert(&conn, "project", &json!({"title": "测试"})).unwrap();
        let e = db::upsert(&conn, "episode", &json!({"project_id": p["id"], "index_no": 1})).unwrap();
        let eid = e["id"].as_str().unwrap().to_string();
        assert!(build_shot(&conn, "no_such_shot", "image", "dry_run", None, &[]).is_err());
        assert!(build_episode(&conn, "no_such_ep", "image", "dry_run", "all", &[]).is_err());
        let sh = db::upsert(&conn, "shot", &json!({ "episode_id": eid, "index_no": 1 })).unwrap();
        let sid = sh["id"].as_str().unwrap().to_string();
        assert!(build_shot(&conn, &sid, "audio", "dry_run", None, &[]).unwrap_err().contains("target"));
        assert!(build_shot(&conn, &sid, "image", "wipe", None, &[]).unwrap_err().contains("mode"));
        assert!(build_episode(&conn, &eid, "image", "dry_run", "weird", &[]).unwrap_err().contains("only"));
        // 空 mode 默认 dry_run，空 only 默认 missing
        assert_eq!(build_shot(&conn, &sid, "image", "", None, &[]).unwrap()["mode"], json!("dry_run"));
        assert_eq!(build_episode(&conn, &eid, "image", "", "", &[]).unwrap()["only"], json!("missing"));
    }

    // ---------------- 项目词典 L3 ----------------

    #[test]
    fn apply_glossary_rewrite_rules_replace_literally() {
        let text = "一名性感的女性角色站在雨中，表情性感。";
        let g = json!({
            "rewrite_rules": [{"intent": "性感", "render": "修身剪裁，腰线流畅，锁骨与肩颈线条清晰", "note": "写可见的形体线条"}]
        })
        .to_string();
        let out = apply_glossary(text, &g);
        assert!(out.contains("修身剪裁，腰线流畅，锁骨与肩颈线条清晰"));
        assert!(!out.contains("性感"), "所有 intent 都应被替换");
        assert!(out.contains("站在雨中"), "无关内容保持不变");
    }

    #[test]
    fn apply_glossary_banned_terms_removed_and_commas_cleaned() {
        let text = "精致，高级感，画面写实，氛围感，低饱和。";
        let g = json!({"banned_terms": ["精致", "高级感", "氛围感"]}).to_string();
        let out = apply_glossary(text, &g);
        assert!(!out.contains("精致"));
        assert!(!out.contains("高级感"));
        assert!(!out.contains("氛围感"));
        assert!(out.contains("画面写实"));
        assert!(out.contains("低饱和"));
        assert!(!out.contains("，，"), "连续逗号应被清理：{out}");
        assert!(!out.starts_with('，'), "行首逗号应被清理：{out}");
    }

    #[test]
    fn apply_glossary_empty_or_broken_json_passthrough() {
        let text = "原始提示词，保持不变。";
        assert_eq!(apply_glossary(text, ""), text);
        assert_eq!(apply_glossary(text, "   "), text);
        assert_eq!(apply_glossary(text, "{not json"), text);
        assert_eq!(apply_glossary(text, "[]"), text, "非对象 JSON 也应原样返回");
    }

    #[test]
    fn apply_glossary_multiple_rules_apply_in_order() {
        let text = "性感高级感登场";
        let g = json!({
            "rewrite_rules": [
                {"intent": "性感", "render": "修身剪裁", "note": ""},
                {"intent": "修身剪裁", "render": "腰线流畅", "note": "二次替换验证顺序"},
                {"intent": "登场", "render": "入画", "note": ""}
            ]
        })
        .to_string();
        let out = apply_glossary(text, &g);
        assert_eq!(out, "腰线流畅高级感入画", "按顺序替换：性感→修身剪裁→腰线流畅");
    }

    #[test]
    fn load_style_includes_glossary_terms_after_style_prompt() {
        let conn = mem();
        let glossary = json!({
            "style_terms": ["写实国漫，厚涂质感，低饱和冷调"],
            "appearance_terms": ["修身剪裁", "锁骨线条清晰"],
            "banned_terms": ["精致"]
        })
        .to_string();
        let p = db::upsert(
            &conn,
            "project",
            &json!({"title": "测试", "style_prompt": STYLE, "glossary": glossary}),
        )
        .unwrap();
        let e = db::upsert(&conn, "episode", &json!({"project_id": p["id"], "index_no": 1})).unwrap();
        let sh = db::upsert(
            &conn,
            "shot",
            &json!({"episode_id": e["id"], "index_no": 1, "description": "测试镜头"}),
        )
        .unwrap();
        let style = load_style(&conn, &sh).unwrap();
        assert!(style.starts_with(STYLE), "原画风锚点必须在前：{style}");
        assert!(style.contains("写实国漫，厚涂质感，低饱和冷调"), "style_terms 应拼入：{style}");
        assert!(style.contains("修身剪裁"), "appearance_terms 应拼入：{style}");
        assert!(style.contains("锁骨线条清晰"));
        // 不含词典里的 banned_terms 字段内容本身（那只是配置，不是词项）
        assert!(!style.contains("banned_terms"));
    }

    #[test]
    fn build_shot_applies_glossary_to_final_prompt_after_trim() {
        let conn = mem();
        let glossary = json!({
            "rewrite_rules": [{"intent": "性感", "render": "修身剪裁，腰线流畅", "note": ""}],
            "banned_terms": ["精致"]
        })
        .to_string();
        let p = db::upsert(
            &conn,
            "project",
            &json!({"title": "测试", "style_prompt": STYLE, "glossary": glossary}),
        )
        .unwrap();
        let e = db::upsert(&conn, "episode", &json!({"project_id": p["id"], "index_no": 1})).unwrap();
        let ch = db::upsert(&conn, "character", &json!({
            "project_id": p["id"], "name": "林渡", "sheet_prompt": ANCHOR
        })).unwrap();
        let lo = db::upsert(&conn, "location", &json!({
            "project_id": p["id"], "name": "山门", "appearance": "青石阶湿滑", "atmosphere": "夜雨"
        })).unwrap();
        let sh = db::upsert(&conn, "shot", &json!({
            "episode_id": e["id"], "index_no": 3, "description": "性感角色，精致妆容站在雨里",
            "shot_size": "中景", "camera_position": "平视",
            "lighting": "侧逆光", "scene_note": "檐角滴水成线",
            "cast_state": format!("[{{\"id\":\"{}\",\"state\":\"外套湿透\"}}]", ch["id"].as_str().unwrap()),
            "character_ids": format!("[\"{}\"]", ch["id"].as_str().unwrap()),
            "scene_id": lo["id"],
        })).unwrap();
        let sid = sh["id"].as_str().unwrap().to_string();
        let out = build_shot(&conn, &sid, "image", "dry_run", None, &[]).unwrap();
        let prompt = out["prompt"].as_str().unwrap();
        assert!(!prompt.contains("性感"), "rewrite_rules 应替换：{prompt}");
        assert!(prompt.contains("修身剪裁，腰线流畅"), "render 应出现：{prompt}");
        assert!(!prompt.contains("精致"), "banned_terms 应删除：{prompt}");
        // parts 段（裁剪依据）保留原始文本，证明改写发生在裁剪之后
        let parts = out["parts"].as_array().unwrap().to_vec();
        let joined = serde_json::to_string(&parts).unwrap();
        assert!(joined.contains("性感"), "parts 快照应保留原词，确认改写只在最终 prompt：{joined}");
    }

    /// B1：视频提示词走的是 build("video") 产出的 out["prompt"]（build 无独立
    /// video_prompt 键），target=video 时 build_shot 的词典调用必须同样作用到它。
    /// 构造镜头时把可拍化形容词放进会进入视频提示词的字段（camera/情绪），
    /// 并放入一个 banned_term（场景描述），验证 dry_run 与 write 两条路都生效。
    fn video_glossary_shot(glossary: &str) -> (Connection, String) {
        let conn = mem();
        let p = db::upsert(
            &conn,
            "project",
            &json!({"title": "测试", "style_prompt": STYLE, "glossary": glossary}),
        )
        .unwrap();
        let e = db::upsert(&conn, "episode", &json!({"project_id": p["id"], "index_no": 1})).unwrap();
        let sh = db::upsert(&conn, "shot", &json!({
            "episode_id": e["id"],
            "index_no": 1,
            "description": "林渡在雨里停步",
            "action": "抬眼看向山门",
            "emotion": "性感 → 警惕",
            "camera": "精致性感特写",
            "scene_note": "檐角滴水成线",
            "duration_sec": 5,
        }))
        .unwrap();
        (conn, sh["id"].as_str().unwrap().to_string())
    }

    #[test]
    fn build_shot_applies_glossary_to_video_prompt() {
        let glossary = json!({
            "rewrite_rules": [{"intent": "性感", "render": "身形挺拔，肩颈线条清晰", "note": ""}],
            "banned_terms": ["精致"]
        })
        .to_string();
        let (conn, sid) = video_glossary_shot(&glossary);
        let out = build_shot(&conn, &sid, "video", "dry_run", None, &[]).unwrap();
        let prompt = out["prompt"].as_str().unwrap();
        // target=video 时，视频提示词文本就是 out["prompt"]，没有 video_prompt 键
        assert!(out.get("video_prompt").is_none(), "build 不应产出镜像 video_prompt 字段");
        assert!(!prompt.contains("性感"), "rewrite_rules 应替换视频提示词：{prompt}");
        assert!(prompt.contains("身形挺拔，肩颈线条清晰"), "render 应出现在视频提示词：{prompt}");
        assert!(!prompt.contains("精致"), "banned_terms 应从视频提示词删除：{prompt}");
        // parts 快照保留原始词汇，证明改写发生在裁剪之后
        let parts = serde_json::to_string(out["parts"].as_array().unwrap()).unwrap();
        assert!(parts.contains("性感"), "parts 快照应保留原词：{parts}");
    }

    #[test]
    fn build_shot_video_bad_glossary_json_passthrough() {
        let (conn, sid) = video_glossary_shot("{not json");
        let out = build_shot(&conn, &sid, "video", "dry_run", None, &[]).unwrap();
        let prompt = out["prompt"].as_str().unwrap();
        assert!(prompt.contains("性感"), "坏 JSON 时视频提示词应原样保留：{prompt}");
        assert!(prompt.contains("精致"), "坏 JSON 时 banned_terms 不应生效：{prompt}");
    }

    #[test]
    fn build_shot_write_video_prompt_has_glossary_applied() {
        let glossary = json!({
            "rewrite_rules": [{"intent": "性感", "render": "身形挺拔，肩颈线条清晰", "note": ""}],
            "banned_terms": ["精致"]
        })
        .to_string();
        let (conn, sid) = video_glossary_shot(&glossary);
        let out = build_shot(&conn, &sid, "video", "write", None, &[]).unwrap();
        assert_eq!(out["written"], json!(true));
        let after = db::get_by_id(&conn, "shot", &sid).unwrap();
        let stored = after["video_prompt"].as_str().unwrap_or("");
        assert!(!stored.contains("性感"), "写回的 video_prompt 应被 rewrite_rules 替换：{stored}");
        assert!(stored.contains("身形挺拔，肩颈线条清晰"), "写回的 video_prompt 应含 render：{stored}");
        assert!(!stored.contains("精致"), "写回的 video_prompt 应清除 banned_terms：{stored}");
        assert_eq!(after["video_prompt_auto"], json!(1));
    }

    /// 出图提示词要带上 07-image 技能包的方法论段（spec §2：只追加，不改主段）
    #[test]
    fn image_prompt_carries_image_skill_method() {
        let shot = shot_row();
        let chars = vec![character("林渡", ANCHOR)];
        let out = build("image", &shot, &chars, &location(), STYLE, None, &[]);
        let method = out["prompt_method"].as_str().unwrap_or("");
        assert!(!method.is_empty(), "出图技能包没拼进来");
        assert!(method.contains("通用铁律"), "技能包缺 00-common");
        assert!(
            method.contains("锁定词不改写"),
            "缺 07-image 的方法段，实际开头：{}",
            method.chars().take(60).collect::<String>()
        );
        assert_eq!(out["meta"]["skill_stage"], json!("image"));
        assert!(out["meta"]["skill_chars"].as_u64().unwrap_or(0) > 0);
        // 主段必须一字不改：方法论不许混进 prompt，长度仍落在硬指标内
        let prompt = out["prompt"].as_str().unwrap();
        assert!(!prompt.contains("锁定词不改写"), "方法论不该进 prompt 主段");
        assert!(prompt.chars().count() <= IMAGE_MAX, "主段仍须满足字数硬指标");
    }

    /// 生视频提示词要带上 08-video 技能包的方法论段，主段同样保持原样
    #[test]
    fn video_prompt_carries_video_skill_method() {
        let shot = shot_row();
        let chars = vec![character("林渡", ANCHOR)];
        let out = build("video", &shot, &chars, &location(), STYLE, None, &[]);
        let method = out["prompt_method"].as_str().unwrap_or("");
        assert!(!method.is_empty(), "生视频技能包没拼进来");
        assert!(method.contains("五段式"), "缺 08-video 的方法段");
        assert_eq!(out["meta"]["skill_stage"], json!("video"));
        let prompt = out["prompt"].as_str().unwrap();
        assert!(!prompt.contains("五段式"), "方法论不该进 prompt 主段");
        assert!(prompt.chars().count() <= VIDEO_MAX, "主段仍须满足字数硬指标");
    }

    /// 禁用 image 技能包：prompt_method 为空、meta.skill_stage 标 disabled，主段一字不改
    #[test]
    fn skill_off_disables_image_method_without_touching_prompt() {
        let shot = shot_row();
        let chars = vec![character("林渡", ANCHOR)];
        let on = build("image", &shot, &chars, &location(), STYLE, None, &[]);
        let off = vec!["image".to_string()];
        let out = build("image", &shot, &chars, &location(), STYLE, None, &off);
        assert_eq!(out["prompt_method"].as_str().unwrap_or("x"), "", "禁用后方法论段应为空串");
        assert_eq!(out["meta"]["skill_stage"], json!("disabled"));
        assert_eq!(out["prompt"], on["prompt"], "主段提示词不许变");
        assert_eq!(out["parts"], on["parts"], "七段结构不许变");
        assert!(out["len"].as_u64().unwrap_or(9999) <= IMAGE_MAX as u64);
        // 未知 stage 忽略：方法论照旧注入
        let junk = vec!["no_such_stage".to_string()];
        let keep = build("image", &shot, &chars, &location(), STYLE, None, &junk);
        assert!(!keep["prompt_method"].as_str().unwrap_or("").is_empty());
        assert_eq!(keep["meta"]["skill_stage"], json!("image"));
    }
}
