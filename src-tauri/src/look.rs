//! G-17 角色造型结构化字段（look）—— 与前端 `src/lib/look.ts` 同一口径。
//!
//! IP 级角色一致性靠三条硬约束：
//! 1. 造型拆成九项（含性别），其中六项必填：性别 / 年龄段 / 发型发色 / 上装 / 下装 / 鞋；
//! 2. 锚点生成时缺项即阻断（前端提交 + `llm.rs` 解析都会校验，不齐不落库）；
//! 3. 所有出图/生视频管线都从同一个 `canonical_anchor(row)` 取造型段落，
//!    同一角色跨集、跨管线逐字一致（不各自拼装、不各自截断）。
//!
//! 背景：旧数据只有一条 `appearance`，模型常只写上装，下装与鞋空白——实测出过没裤子的图。
use serde_json::Value;

/// 六项必填（与前端 `LOOK_REQUIRED` 同序）
pub const REQUIRED: [&str; 6] = ["gender", "age", "hair", "top", "bottom", "shoes"];

/// 拼锚点的固定顺序（与前端 `LOOK_ORDER` 同序，不许调换）
pub const ORDER: [&str; 9] = [
    "gender", "age", "body", "face", "hair", "top", "bottom", "shoes", "extras",
];

/// 字段 → 文本（有序映射，拼锚点顺序由 ORDER 决定）
pub type Look = std::collections::BTreeMap<String, String>;

/// 字段中文名（给阻断语用）
pub fn label_of(key: &str) -> &'static str {
    match key {
        "gender" => "性别",
        "age" => "年龄段",
        "body" => "体型",
        "face" => "脸型五官",
        "hair" => "发型发色",
        "top" => "上装",
        "bottom" => "下装",
        "shoes" => "鞋",
        "extras" => "配饰细节",
        _ => "",
    }
}

/// 性别归一：male / female / other，认不出返回空串
pub fn normalize_gender(raw: &str) -> String {
    let t = raw.trim().to_lowercase();
    match t.as_str() {
        "male" | "m" | "男" | "男性" => "male".to_string(),
        "female" | "f" | "女" | "女性" => "female".to_string(),
        "other" | "其他" | "中性" => "other".to_string(),
        _ => String::new(),
    }
}

/// 锚点里性别的读法
pub fn gender_word(raw: &str) -> &'static str {
    match normalize_gender(raw).as_str() {
        "male" => "男性",
        "female" => "女性",
        "other" => "其他",
        _ => "",
    }
}

/// 把任意 JSON 对象归一成 Look（非字符串当空、性别收码）
pub fn normalize_look(raw: Option<&Value>) -> Look {
    let mut out: Look = Look::new();
    for k in ORDER {
        let v = raw
            .and_then(|o| o.get(k))
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        out.insert(k.to_string(), v);
    }
    let g = out.get("gender").cloned().unwrap_or_default();
    out.insert("gender".to_string(), normalize_gender(&g));
    out
}

/// 解析库里存的 look_json；脏数据当空
pub fn parse_look_json(raw: &str) -> Look {
    let text = raw.trim();
    if text.is_empty() {
        return normalize_look(None);
    }
    match serde_json::from_str::<Value>(text) {
        Ok(v) => normalize_look(Some(&v)),
        Err(_) => normalize_look(None),
    }
}

/// 角色行 → Look：look_json 优先，性别空时用 character.gender 兜底
pub fn row_look(row: &Value) -> Look {
    let raw = row.get("look_json").and_then(|v| v.as_str()).unwrap_or("");
    let mut look = parse_look_json(raw);
    if look.get("gender").map(|s| s.is_empty()).unwrap_or(true) {
        let g = row.get("gender").and_then(|v| v.as_str()).unwrap_or("");
        let g = normalize_gender(g);
        if !g.is_empty() {
            look.insert("gender".to_string(), g);
        }
    }
    look
}

/// 还缺哪些必填项（中文标签）
pub fn gaps(look: &Look) -> Vec<&'static str> {
    REQUIRED
        .iter()
        .filter(|k| {
            let v = look.get(**k).map(|s| s.trim()).unwrap_or("");
            if **k == "gender" {
                normalize_gender(v).is_empty()
            } else {
                v.is_empty()
            }
        })
        .map(|k| label_of(k))
        .collect()
}

/// 角色行的必填缺口
pub fn row_gaps(row: &Value) -> Vec<&'static str> {
    gaps(&row_look(row))
}

/// 锚点生成/保存前的阻断语（缺项即阻断）
pub fn gate_message(gaps: &[&str]) -> String {
    format!(
        "造型不完整（还缺 {}）：先在「造型」补齐 6 项必填（性别 / 年龄段 / 发型发色 / 上装 / 下装 / 鞋）再生成锚点或出定妆图",
        gaps.join("、")
    )
}

/// 按固定顺序把 Look 拼成锚点（同一份 look 永远得到逐字相同的一段话）
pub fn anchor_from_look(look: &Look) -> String {
    let mut parts: Vec<String> = Vec::new();
    for k in ORDER {
        let v = look.get(k).map(|s| s.trim()).unwrap_or("");
        if v.is_empty() {
            continue;
        }
        if k == "gender" {
            let g = gender_word(v);
            if !g.is_empty() {
                parts.push(g.to_string());
            }
        } else {
            parts.push(v.to_string());
        }
    }
    parts.join("，")
}

/// 角色造型段落（唯一事实源）：`sheet_prompt` 优先，空则退 `appearance`，再空则从完整 look 现拼。
///
/// 所有出图/生视频/多视角管线都必须走这里取角色外观段，保证同一角色跨 3 集逐字一致。
pub fn canonical_anchor(row: &Value) -> String {
    let sheet = row.get("sheet_prompt").and_then(|v| v.as_str()).unwrap_or("").trim();
    if !sheet.is_empty() {
        return sheet.to_string();
    }
    let appearance = row.get("appearance").and_then(|v| v.as_str()).unwrap_or("").trim();
    if !appearance.is_empty() {
        return appearance.to_string();
    }
    anchor_from_look(&row_look(row))
}

#[cfg(test)]
mod look_tests {
    use super::*;
    use serde_json::json;

    fn full_look() -> Value {
        json!({
            "gender": "male",
            "age": "二十七八岁",
            "body": "偏瘦、肩窄",
            "face": "窄长脸、左眉尾旧疤",
            "hair": "短寸黑发",
            "top": "洗白的深灰冲锋衣",
            "bottom": "黑色工装裤，膝部补丁",
            "shoes": "旧跑鞋，鞋头开裂",
            "extras": "右手工兵铲"
        })
    }

    #[test]
    fn six_required_fields_include_gender_outfit_and_shoes() {
        assert_eq!(
            REQUIRED,
            ["gender", "age", "hair", "top", "bottom", "shoes"],
            "6 项必填口径锁死：性别/年龄段/发型发色/上装/下装/鞋"
        );
        let mut look = normalize_look(Some(&json!({
            "gender": "男",
            "age": "",
            "hair": "短寸黑发",
            "top": "",
            "bottom": "",
            "shoes": "旧跑鞋"
        })));
        assert_eq!(look.get("gender").map(String::as_str), Some("male"));
        assert_eq!(gaps(&look), vec!["年龄段", "上装", "下装"]);
        look.insert("age".into(), "三十岁".into());
        look.insert("top".into(), "风衣".into());
        look.insert("bottom".into(), "工装裤".into());
        assert!(gaps(&look).is_empty());
        let msg = gate_message(&["上装", "下装"]);
        assert!(msg.contains("造型不完整"));
        assert!(msg.contains("上装、下装"));
        assert!(msg.contains("6 项必填"));
    }

    #[test]
    fn anchor_follows_fixed_order_and_renders_gender_in_chinese() {
        let look = normalize_look(Some(&full_look()));
        let anchor = anchor_from_look(&look);
        assert_eq!(
            anchor,
            "男性，二十七八岁，偏瘦、肩窄，窄长脸、左眉尾旧疤，短寸黑发，洗白的深灰冲锋衣，黑色工装裤，膝部补丁，旧跑鞋，鞋头开裂，右手工兵铲"
        );
        // 性别编码不许漏进中文提示词
        assert!(!anchor.contains("male"));
        // 同一份 look 重复拼装逐字一致
        assert_eq!(anchor, anchor_from_look(&normalize_look(Some(&full_look()))));
    }

    #[test]
    fn legacy_rows_without_look_report_all_six_gaps() {
        let row = json!({ "id": "c1", "name": "林渡", "appearance": "黑发，灰外套", "sheet_prompt": "" });
        assert_eq!(row_gaps(&row), vec!["性别", "年龄段", "发型发色", "上装", "下装", "鞋"]);
        // 只有 character.gender 时性别不再报缺
        let row2 = json!({ "appearance": "黑发，灰外套", "gender": "female" });
        assert_eq!(row_gaps(&row2), vec!["年龄段", "发型发色", "上装", "下装", "鞋"]);
        // 缺项时 canonical 仍可退回旧 appearance（读路径不崩），但写/出图闸门会拦
        assert_eq!(canonical_anchor(&row), "黑发，灰外套");
    }

    #[test]
    fn same_character_anchor_is_verbatim_identical_across_three_episodes() {
        // 同一角色行（库里只有一行）被 3 集镜头引用：造型段落必须逐字相同
        let char_row = json!({
            "id": "c_lin",
            "name": "林渡",
            "look_json": full_look().to_string(),
            "sheet_prompt": anchor_from_look(&normalize_look(Some(&full_look()))),
            "appearance": "旧描述，不应再被出图读到",
        });
        let want = anchor_from_look(&normalize_look(Some(&full_look())));
        assert_eq!(canonical_anchor(&char_row), want, "有锚点时以锚点原句为唯一来源");
        for ep in ["ep1", "ep2", "ep3"] {
            // 每集上下文各自不同，但角色造型段落只取决于角色行
            let shot = json!({ "id": format!("s_{ep}"), "episode_id": ep, "character_ids": "[\"c_lin\"]" });
            assert_eq!(canonical_anchor(&char_row), want, "{ep} 造型段落漂移");
            assert!(shot.get("character_ids").is_some());
        }
        // 三种拼装来源（锚点 / 完整 look）一致
        assert_eq!(anchor_from_look(&row_look(&char_row)), want);
        // 逐字一致率 100%
        let samples = [want.clone(), canonical_anchor(&char_row), anchor_from_look(&row_look(&char_row))];
        let same = samples.iter().filter(|s| **s == want).count();
        assert_eq!(same, samples.len());
    }

    #[test]
    fn gender_word_maps_codes_and_chinese() {
        assert_eq!(gender_word("male"), "男性");
        assert_eq!(gender_word("女"), "女性");
        assert_eq!(gender_word("other"), "其他");
        assert_eq!(gender_word(""), "");
        assert_eq!(normalize_gender("unspecified"), "", "未指定不算选了性别");
    }
}
