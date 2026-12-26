//! 模型输出契约：每个 scene 一份 JSON Schema + 字段级校验。
//!
//! 背景：过去所有阶段都是「prompt 里写一段格式要求，然后把返回文本丢给正则解析」，
//! 一旦模型换写法（表格、全角符号、多余解说）就解析失败，用户只看到一句笼统报错。
//!
//! 这里把契约显式化：
//! - `schema_for` 给 tool calling 用的 JSON Schema（字段名与历史 prompt 保持一致）；
//! - `validate` 做字段级校验，产出结构化错误（missing_fields / field_constraint），
//!   这些错误直接回给模型做一次自纠，而不是让用户重来一遍。
//!
//! 注意：plan / outline / script 三个阶段目前是**文本输出**（竖线行、编号行、纯正文），
//! 它们的 schema 只用于「万一模型给了 JSON」时的校验，不强制 JSON，避免破坏既有解析器。
use serde_json::{json, Value};

pub const SHOT_SIZES: [&str; 7] = ["大远景", "远景", "全景", "中景", "近景", "特写", "大特写"];
pub const CAMERAS: [&str; 7] = ["固定", "推", "拉", "摇", "移", "跟", "升降"];
/// P7-1 机位/视角白名单：与 CAMERAS（运镜）正交，前端下拉框与归一化层共用同一份口径。
pub const CAMERA_POSITIONS: [&str; 9] = [
    "平视正面",
    "平视侧面",
    "过肩",
    "主观视角",
    "背面",
    "俯拍",
    "仰拍",
    "低角度",
    "高角度",
];
pub const ROLES: [&str; 3] = ["主角", "反派", "配角"];

/// 该阶段是否适合用严格 JSON（tool calling / json_object）。
/// `crew_intent` 只要求「一个带 action 的对象」、`shot_cast` 只要求「一个 JSON 数组」，
/// 两者都没有 schema，走 prompt 模式但同样享受解析失败重试与原文落盘，所以算 JSON 场景。
/// 判断是否上 tool 还要看 `schema_for().is_some()`。
pub fn is_json_scene(scene: &str) -> bool {
    matches!(
        scene,
        "setting" | "costume" | "shot" | "shot_fix" | "asset" | "cast" | "crew_intent" | "shot_cast"
    )
}

/// 每个 scene 的 JSON Schema。文本场景也返回 schema，但调用方不会用它强制 JSON。
pub fn schema_for(scene: &str) -> Option<Value> {
    match scene {
        "setting" => Some(json!({
            "type": "object",
            "properties": {
                "world": {"type": "string", "description": "世界观与规则，200-400 字，必须写清金手指的限制与代价"},
                "characters": {
                    "type": "array",
                    "minItems": 2,
                    "items": {
                        "type": "object",
                        "properties": {
                            "name": {"type": "string"}, "gender": {"type": "string", "enum": ["male", "female", "other"]},
                            "role": {"type": "string", "enum": ROLES},
                            "identity": {"type": "string"},
                            "personality": {"type": "string"},
                            "goal": {"type": "string"}
                        },
                        "required": ["name", "role", "personality"]
                    }
                },
                "props": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "name": {"type": "string"},
                            "desc": {"type": "string"},
                            "function": {"type": "string"}
                        },
                        "required": ["name", "function"]
                    }
                },
                "locations": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "name": {"type": "string"},
                            "desc": {"type": "string"},
                            "atmosphere": {"type": "string"}
                        },
                        "required": ["name", "desc"]
                    }
                }
            },
            "required": ["world", "characters"]
        })),
        // 造型阶段：只产出「外观锚点」，一人一条，被下游逐字复用，因此两项都必须非空。
        "costume" => Some(json!({
            "type": "object",
            "properties": {
                "characters": {
                    "type": "array",
                    "minItems": 1,
                    "items": {
                        "type": "object",
                        "properties": {
                            "name": {"type": "string", "description": "必须与出场人物清单里的姓名逐字一致"},
                            "appearance": {"type": "string", "description": "40-70 字，顺序写死：年龄段+体型+发型发色+服装版型颜色+脸型或一处五官特征+标志性细节；禁写情绪/光线/镜头角度/动作"}
                        },
                        "required": ["name", "appearance"]
                    }
                }
            },
            "required": ["characters"]
        })),
        "shot" => Some(json!({
            "type": "array",
            "minItems": 1,
            "items": {
                "type": "object",
                "properties": {
                    "index_no": {"type": "integer"},
                    "scene": {"type": "string"},
                    "shot_size": {"type": "string", "enum": SHOT_SIZES},
                    "camera": {"type": "string", "enum": CAMERAS},
                    // P7-1 新字段：只声明形状，不进 required。
                    // 理由是模型偶尔漏字段，漏了由前端归一化层兜默认值，不该整批判失败。
                    "camera_position": {"type": "string", "enum": CAMERA_POSITIONS},
                    "action": {"type": "string"},
                    "emotion": {"type": "string"},
                    "lighting": {"type": "string"},
                    "scene_note": {"type": "string"},
                    "props": {"type": "array", "items": {"type": "string"}, "description": "本镜出现的道具名，只能来自道具名单"},
                    "cast_state": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "properties": {
                                "id": {"type": "string"},
                                "state": {"type": "string"}
                            },
                            "required": ["id", "state"]
                        }
                    },
                    "duration_sec": {"type": "number"},
                    "description": {"type": "string"},
                    "dialogue": {"type": "string"},
                    "image_prompt": {"type": "string"},
                    "video_prompt": {"type": "string"}
                },
                "required": ["index_no", "description", "image_prompt", "shot_size", "camera", "duration_sec"]
            }
        })),
        "shot_fix" => Some(json!({
            "type": "object",
            "properties": {
                "image_prompt": {"type": "string"},
                "video_prompt": {"type": "string"},
                "note": {"type": "string"}
            },
            "required": ["image_prompt", "video_prompt"]
        })),
        "asset" => Some(json!({
            "type": "object",
            "properties": {
                "anchor": {"type": "string"},
                // G-17：角色必须回传结构化造型（6 项必填），由 llm.rs 严检，缺项阻断落库
                "look": {
                    "type": "object",
                    "properties": {
                        "gender": {"type": "string", "enum": ["male", "female", "other"]},
                        "age": {"type": "string"},
                        "body": {"type": "string"},
                        "face": {"type": "string"},
                        "hair": {"type": "string"},
                        "top": {"type": "string"},
                        "bottom": {"type": "string"},
                        "shoes": {"type": "string"},
                        "extras": {"type": "string"}
                    },
                    "required": ["gender", "age", "hair", "top", "bottom", "shoes"]
                },
                "views": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "key": {"type": "string"},
                            "label": {"type": "string"},
                            "prompt": {"type": "string"}
                        },
                        "required": ["key", "prompt"]
                    }
                }
            },
            "required": ["views"]
        })),
        // 文本场景：字段约定仍写出来，便于模型偶尔给 JSON 时校验
        "plan" => Some(json!({
            "type": "object",
            "properties": {
                "episodes": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "index": {"type": "integer"},
                            "title": {"type": "string"},
                            "plot": {"type": "string"},
                            "hook": {"type": "string"}
                        },
                        "required": ["index", "title"]
                    }
                }
            },
            "required": ["episodes"]
        })),
        "outline" => Some(json!({
            "type": "object",
            "properties": { "beats": {"type": "array", "items": {"type": "string"}} },
            "required": ["beats"]
        })),
        "script" => Some(json!({
            "type": "object",
            "properties": { "script": {"type": "string"} },
            "required": ["script"]
        })),
        _ => None,
    }
}

fn non_empty_str(v: Option<&Value>) -> bool {
    v.and_then(|x| x.as_str()).map(|s| !s.trim().is_empty()).unwrap_or(false)
}

/// 字段级校验：返回结构化错误列表，空数组表示通过。
/// 错误形状刻意保持极简，方便直接塞回给模型：
/// `{"missing_fields":[...]}` 与 `{"field_constraint":[{"field":"shot_size","enum":[...]}]}`。
pub fn validate(scene: &str, v: &Value) -> Vec<Value> {
    let mut errs: Vec<Value> = Vec::new();
    match scene {
        "setting" => {
            if !non_empty_str(v.get("world")) {
                errs.push(json!({"missing_fields": ["world"]}));
            }
            let chars = v.get("characters").and_then(|x| x.as_array()).cloned().unwrap_or_default();
            if chars.is_empty() {
                errs.push(json!({"missing_fields": ["characters"]}));
            }
            for (i, c) in chars.iter().enumerate() {
                if !non_empty_str(c.get("name")) {
                    errs.push(json!({"missing_fields": [format!("characters[{i}].name")]}));
                }
                let role = c.get("role").and_then(|x| x.as_str()).unwrap_or("");
                if !role.is_empty() && !ROLES.contains(&role) {
                    errs.push(json!({"field_constraint": [{"field": format!("characters[{i}].role"), "enum": ROLES}]}));
                }
            }
        }
        // 造型阶段：只校验「一人一条、姓名与外观锚点都非空」。
        // 外观锚点会被下游逐字复制进每一张图和每一镜生视频，空锚点等于没有锚点。
        "costume" => {
            let chars = v.get("characters").and_then(|x| x.as_array()).cloned().unwrap_or_default();
            if chars.is_empty() {
                errs.push(json!({"missing_fields": ["characters"]}));
            }
            for (i, c) in chars.iter().enumerate() {
                if !non_empty_str(c.get("name")) {
                    errs.push(json!({"missing_fields": [format!("characters[{i}].name")]}));
                }
                if !non_empty_str(c.get("appearance")) {
                    errs.push(json!({"missing_fields": [format!("characters[{i}].appearance")]}));
                }
            }
        }
        "shot" => {
            let shots = v.as_array().cloned().unwrap_or_default();
            if shots.is_empty() {
                errs.push(json!({"missing_fields": ["shots"]}));
            }
            for (i, s) in shots.iter().enumerate() {
                if s.get("index_no").and_then(|x| x.as_i64()).unwrap_or(0) <= 0 {
                    errs.push(json!({"missing_fields": [format!("[{i}].index_no")]}));
                }
                if !non_empty_str(s.get("image_prompt")) {
                    errs.push(json!({"missing_fields": [format!("[{i}].image_prompt")]}));
                }
                if !non_empty_str(s.get("description")) {
                    errs.push(json!({"missing_fields": [format!("[{i}].description")]}));
                }
                let size = s.get("shot_size").and_then(|x| x.as_str()).unwrap_or("");
                if !size.is_empty() && !SHOT_SIZES.contains(&size) {
                    errs.push(json!({"field_constraint": [{"field": format!("[{i}].shot_size"), "enum": SHOT_SIZES}]}));
                }
                let cam = s.get("camera").and_then(|x| x.as_str()).unwrap_or("");
                if !cam.is_empty() && !CAMERAS.contains(&cam) {
                    errs.push(json!({"field_constraint": [{"field": format!("[{i}].camera"), "enum": CAMERAS}]}));
                }
            }
        }
        "shot_fix" => {
            if !non_empty_str(v.get("image_prompt")) && !non_empty_str(v.get("video_prompt")) {
                errs.push(json!({"missing_fields": ["image_prompt", "video_prompt"]}));
            }
        }
        "asset" => {
            let views = v.get("views").and_then(|x| x.as_array()).cloned().unwrap_or_default();
            if views.is_empty() {
                errs.push(json!({"missing_fields": ["views"]}));
            }
            for (i, w) in views.iter().enumerate() {
                if !non_empty_str(w.get("prompt")) {
                    errs.push(json!({"missing_fields": [format!("views[{i}].prompt")]}));
                }
            }
        }
        // 文本场景：只在模型给了 JSON 时才校验
        "plan" => {
            let eps = v.get("episodes").and_then(|x| x.as_array()).cloned().unwrap_or_default();
            if eps.is_empty() {
                errs.push(json!({"missing_fields": ["episodes"]}));
            }
        }
        "outline" => {
            if !v.get("beats").is_some() {
                errs.push(json!({"missing_fields": ["beats"]}));
            }
        }
        "script" => {
            if !non_empty_str(v.get("script")) {
                errs.push(json!({"missing_fields": ["script"]}));
            }
        }
        _ => {}
    }
    errs
}

/// 把字段级错误压成一句话，塞回模型做自纠。
pub fn errors_hint(errors: &[Value], schema: Option<&Value>) -> String {
    let mut missing: Vec<String> = Vec::new();
    let mut constraints: Vec<String> = Vec::new();
    for e in errors {
        if let Some(arr) = e.get("missing_fields").and_then(|x| x.as_array()) {
            for f in arr {
                if let Some(s) = f.as_str() {
                    missing.push(s.to_string());
                }
            }
        }
        if let Some(arr) = e.get("field_constraint").and_then(|x| x.as_array()) {
            for c in arr {
                let field = c.get("field").and_then(|x| x.as_str()).unwrap_or("");
                let enums = c
                    .get("enum")
                    .and_then(|x| x.as_array())
                    .map(|a| a.iter().filter_map(|v| v.as_str()).collect::<Vec<_>>().join("/"))
                    .unwrap_or_default();
                constraints.push(format!("{field} 只能是 {enums}"));
            }
        }
    }
    let mut out = String::new();
    if !missing.is_empty() {
        out.push_str(&format!("缺少必填字段：{}。", missing.join("、")));
    }
    if !constraints.is_empty() {
        out.push_str(&format!("字段取值不合法：{}。", constraints.join("；")));
    }
    if let Some(sc) = schema {
        out.push_str(&format!("必须严格满足这个 JSON Schema：{sc}"));
    }
    out.push_str("请只输出修正后的完整 JSON，不要解释。");
    out
}

/// 流式 arguments 修复：未闭合时尽力取出已有字段。
/// 做法与 reveric 的 parseStreamingJson 一致：补尾引号 → 去尾部 , / : → 按栈补闭合括号。
/// 只有修完还是解析不了，才判定为解析失败。
pub fn repair_partial_json(s: &str) -> Option<Value> {
    if let Ok(v) = serde_json::from_str::<Value>(s.trim()) {
        return Some(v);
    }
    let mut stack: Vec<char> = Vec::new();
    let mut in_str = false;
    let mut esc = false;
    for ch in s.chars() {
        if in_str {
            if esc {
                esc = false;
            } else if ch == '\\' {
                esc = true;
            } else if ch == '"' {
                in_str = false;
            }
            continue;
        }
        match ch {
            '"' => in_str = true,
            '{' => stack.push('}'),
            '[' => stack.push(']'),
            '}' | ']' => {
                if stack.last() == Some(&ch) {
                    stack.pop();
                }
            }
            _ => {}
        }
    }
    let mut out = s.trim_end().to_string();
    if in_str {
        out.push('"');
    }
    loop {
        let trimmed = out.trim_end();
        let cut = trimmed.trim_end_matches(|c: char| c == ',' || c == ':' || c.is_whitespace());
        if cut.len() == out.len() {
            break;
        }
        out.truncate(cut.len());
        // 去掉「键但没值」的残尾：  "key":
        if let Some(pos) = out.rfind(':') {
            let tail = &out[pos + 1..];
            if tail.trim().is_empty() {
                let head = &out[..pos];
                if let Some(q) = head.rfind(',') {
                    out.truncate(q);
                }
            }
        }
    }
    for c in stack.into_iter().rev() {
        out.push(c);
    }
    serde_json::from_str::<Value>(&out).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn setting_missing_fields_and_enum_are_reported() {
        // 故意缺 world、缺 name、role 不在枚举里；setting 不再要求 appearance
        let v = json!({
            "characters": [
                {"role": "大反派", "personality": "谨慎"}
            ]
        });
        let errs = validate("setting", &v);
        let flat = serde_json::to_string(&errs).unwrap();
        assert!(flat.contains("missing_fields"), "应报缺字段: {flat}");
        assert!(flat.contains("world"), "应报缺 world");
        assert!(flat.contains("characters[0].name"), "应报缺 name");
        assert!(
            !flat.contains("appearance"),
            "setting 阶段不该再校验 appearance（已剥离到 costume）: {flat}"
        );
        assert!(flat.contains("field_constraint"), "应报枚举不符");
        let hint = errors_hint(&errs, None);
        assert!(hint.contains("缺少必填字段"));
        assert!(hint.contains("只输出修正后的完整 JSON"));
    }

    #[test]
    fn shot_enum_and_missing_prompt_are_reported() {
        let v = json!([
            {"index_no": 1, "description": "a", "shot_size": "超特写", "camera": "无人机"}
        ]);
        let errs = validate("shot", &v);
        let flat = serde_json::to_string(&errs).unwrap();
        assert!(flat.contains("image_prompt"), "应报缺 image_prompt");
        assert!(flat.contains("shot_size"), "应报景别枚举");
        assert!(flat.contains("camera"), "应报运镜枚举");
    }

    #[test]
    fn valid_payload_has_no_errors() {
        let v = json!({
            "world": "双界并存",
            "characters": [{"name": "林渡", "role": "主角", "personality": "谨慎"}]
        });
        assert!(validate("setting", &v).is_empty());
    }

    #[test]
    fn costume_schema_accepts_valid_anchors() {
        let v = json!({
            "characters": [
                {"name": "林渡", "appearance": "二十五岁，精瘦，短发黑，灰色工装夹克洗得发白，方脸，左眉一道旧疤，右手虎口磨出硬茧"},
                {"name": "周晚", "appearance": "三十出头，偏瘦，齐肩卷发栗色，藏青针织衫，鹅蛋脸，眼下有浅褐小痣，耳后别一支旧钢笔"}
            ]
        });
        assert!(validate("costume", &v).is_empty(), "合法造型应零错误");
        assert!(is_json_scene("costume"), "costume 必须走严格 JSON");
        let sc = schema_for("costume").expect("costume 应有 schema");
        assert_eq!(sc["required"], json!(["characters"]));
        assert_eq!(
            sc["properties"]["characters"]["items"]["required"],
            json!(["name", "appearance"])
        );
    }

    #[test]
    fn costume_missing_name_or_appearance_is_reported() {
        let v = json!({
            "characters": [
                {"name": "林渡"},
                {"appearance": "三十岁，高瘦"}
            ]
        });
        let errs = validate("costume", &v);
        let flat = serde_json::to_string(&errs).unwrap();
        assert!(flat.contains("characters[0].appearance"), "应报缺外观锚点: {flat}");
        assert!(flat.contains("characters[1].name"), "应报缺姓名: {flat}");

        // 空数组也要报，否则等于整阶段白跑
        let empty = json!({"characters": []});
        let flat_empty = serde_json::to_string(&validate("costume", &empty)).unwrap();
        assert!(flat_empty.contains("missing_fields"), "空 characters 应报错: {flat_empty}");
    }

    #[test]
    fn partial_json_repair_recovers_truncated_arguments() {
        // 流式 arguments 断在字符串中间
        let broken = "{\"world\": \"双界并存\", \"characters\": [{\"name\": \"林渡\"";
        let v = repair_partial_json(broken).expect("应能尽量修复");
        assert_eq!(v["world"], json!("双界并存"));
    }

    #[test]
    fn schema_covers_all_scenes() {
        for s in ["setting", "costume", "plan", "outline", "script", "shot", "shot_fix", "asset"] {
            assert!(schema_for(s).is_some(), "{s} 应有 schema");
        }
        for s in ["setting", "costume", "shot", "shot_fix", "asset"] {
            assert!(is_json_scene(s), "{s} 应是严格 JSON 场景");
        }
        assert!(!is_json_scene("plan"), "plan 是文本场景，不强制 JSON");
        assert!(!is_json_scene("outline"), "outline 是文本场景，不强制 JSON");
        assert!(!is_json_scene("script"), "script 是文本场景，不强制 JSON");
    }
}
