//! G-28 自然语言单镜返工最小版（PRD 6.4）。
//!
//! 镜头内输入一句话（如「把这镜改成黄昏」），解析成现有提示词组装器可识别的
//! 单镜字段覆盖（lighting / scene_note / camera_position / shot_size / emotion），
//! 复用 `prompt_build::build_shot` 只重建该镜 `prompt`；其余镜头不动、不新建服务与依赖。

use rusqlite::Connection;
use serde_json::{json, Map, Value};
use tauri::State;

use crate::db::{self, Db};
use crate::prompt_build;
use crate::skills;

const MAX_INSTRUCTION: usize = 200;

/// 时段 → 光位 / 场景备注（直接落在 prompt_build 的七段口径上）
const TIME_RULES: &[(&str, &str, &str)] = &[
    ("黄昏", "黄昏暖橙侧逆光，低角度斜照，长影", "黄昏时分，天边暖橙渐暗"),
    ("傍晚", "傍晚暖橙侧逆光，低角度斜照，长影", "傍晚时分，暮色渐起"),
    ("日落", "日落金红低角度逆光，长影", "日落时分，余晖铺满地面"),
    ("清晨", "清晨冷白柔光，薄雾微透", "清晨薄雾，光线清透"),
    ("早晨", "清晨柔光，微微暖调", "早晨空气清亮"),
    ("正午", "正午顶光，高对比硬影", "正午日光强烈"),
    ("中午", "正午顶光，高对比硬影", "正午日光强烈"),
    ("夜", "夜景低照度冷蓝月光，局部暖灯点缀", "夜色深沉，环境暗调"),
    ("雨", "阴雨天漫射柔光，地面湿滑反光", "雨幕与湿地面反光"),
    ("雪", "雪地高反照冷白漫射光", "飘雪与积雪环境"),
    ("雾", "雾天低对比漫射光，远景虚化", "薄雾弥漫，层次渐隐"),
];

const SIZE_RULES: &[(&str, &str)] = &[
    ("特写", "特写"),
    ("近景", "近景"),
    ("中景", "中景"),
    ("全景", "全景"),
    ("远景", "远景"),
];

const CAMERA_RULES: &[(&str, &str)] = &[
    ("俯拍", "俯拍"),
    ("仰拍", "仰拍"),
    ("平视", "平视正面"),
    ("背面", "背面"),
    ("过肩", "过肩"),
    ("主观", "主观视角"),
];

const MOOD_RULES: &[(&str, &str)] = &[
    ("紧张", "紧张 → 紧绷"),
    ("压抑", "压抑 → 沉重"),
    ("温暖", "松弛 → 温暖"),
    ("欢快", "轻快 → 明朗"),
    ("悲伤", "低落 → 怅然"),
    ("诡异", "警惕 → 不安"),
];

fn first_time<'a>(instr: &str, rules: &'a [(&'a str, &'a str, &'a str)]) -> Option<&'a (&'a str, &'a str, &'a str)> {
    rules.iter().find(|(k, _, _)| instr.contains(k))
}

fn first_hit<'a, T>(instr: &str, rules: &'a [(&str, T)]) -> Option<&'a T> {
    rules.iter().find(|(k, _)| instr.contains(k)).map(|(_, v)| v)
}

/// 纯函数：一句话指令 → 只含命中项的单镜覆盖；空覆盖表示未识别任何可映射词。
pub fn parse_instruction(instruction: &str) -> Value {
    let s = instruction.trim();
    let mut ov = Map::new();
    if let Some((_, light, scene)) = first_time(s, TIME_RULES) {
        ov.insert("lighting".into(), json!(light));
        ov.insert("scene_note".into(), json!(scene));
    }
    if let Some(size) = first_hit(s, SIZE_RULES) {
        ov.insert("shot_size".into(), json!(size));
    }
    if let Some(cam) = first_hit(s, CAMERA_RULES) {
        ov.insert("camera_position".into(), json!(cam));
    }
    if let Some(mood) = first_hit(s, MOOD_RULES) {
        ov.insert("emotion".into(), json!(mood));
    }
    Value::Object(ov)
}

/// 纯逻辑：生成该镜的返工报告，其余镜头不进入结果。
pub fn rework_report(shot_id: &str, instruction: &str, built: &Value) -> Value {
    let ov = parse_instruction(instruction);
    let matched: Vec<&str> = ov.as_object().map(|o| o.keys().map(|k| k.as_str()).collect()).unwrap_or_default();
    json!({
        "ok": true,
        "shot_id": shot_id,
        "instruction": instruction.trim(),
        "overrides": ov,
        "fields": matched,
        "prompt": built.get("prompt").cloned().unwrap_or(json!("")),
        "written": built.get("written").cloned().unwrap_or(json!(false)),
        "skipped": built.get("skipped").cloned().unwrap_or(json!("")),
        "message": if matched.is_empty() {
            "这句话没有匹配到可改的画面项（可试：黄昏 / 清晨 / 夜 / 雨 / 特写 / 俯拍 / 温暖）".to_string()
        } else if built.get("written").and_then(|v| v.as_bool()).unwrap_or(false) {
            format!("已按「{}」重建该镜提示词并只重出该镜图，其余镜头未动", instruction.trim())
        } else {
            format!("已解析「{}」，但本镜是手改稿，组装器未覆盖提示词", instruction.trim())
        },
    })
}

/// 底层入口：一句话 → 解析覆盖 → 复用 `prompt_build::build_shot(write)` 只写该镜提示词。
/// 出图由前端随后单镜调用 `imageGenerate(shot_id, ..., adopt=true)`，不触碰其它镜头。
pub fn single_shot_rework_value(
    conn: &Connection,
    shot_id: &str,
    instruction: &str,
    skill_off: &[String],
) -> Result<Value, String> {
    let sid = shot_id.trim();
    if sid.is_empty() {
        return Err("shot_id 不能为空".into());
    }
    let instr = instruction.trim();
    if instr.is_empty() {
        return Err("返工指令不能为空".into());
    }
    if instr.chars().count() > MAX_INSTRUCTION {
        return Err(format!("返工指令最多 {MAX_INSTRUCTION} 字"));
    }
    let ov = parse_instruction(instr);
    if ov.as_object().map(|o| o.is_empty()).unwrap_or(true) {
        return Err("这句话没有匹配到可改的画面项（可试：黄昏 / 清晨 / 夜 / 雨 / 特写 / 俯拍 / 温暖）".into());
    }
    let built = prompt_build::build_shot(conn, sid, "image", "write", Some(&ov), skill_off)?;
    Ok(rework_report(sid, instr, &built))
}

/// G-28：一句话单镜返工（只重建该镜提示词；前端随后只重出该镜图）。
#[tauri::command(rename_all = "snake_case")]
pub fn shot_rework_prompt(
    state: State<'_, Db>,
    shot_id: String,
    instruction: String,
    skill_off: Option<Value>,
) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let off = skills::parse_skill_off(skill_off.as_ref());
    single_shot_rework_value(&conn, &shot_id, &instruction, &off)
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::Connection;

    fn mem() -> Connection {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch(db::SCHEMA).unwrap();
        db::ensure_columns(&c).unwrap();
        c
    }

    #[test]
    fn parse_instruction_maps_natural_language_to_prompt_fields() {
        let ov = parse_instruction("把这镜改成黄昏，用特写俯拍，气氛温暖点");
        assert_eq!(ov["lighting"].as_str().unwrap(), "黄昏暖橙侧逆光，低角度斜照，长影");
        assert_eq!(ov["scene_note"].as_str().unwrap(), "黄昏时分，天边暖橙渐暗");
        assert_eq!(ov["shot_size"], "特写");
        assert_eq!(ov["camera_position"], "俯拍");
        assert_eq!(ov["emotion"], "松弛 → 温暖");
        assert!(parse_instruction("随便改改").as_object().unwrap().is_empty());
    }

    #[test]
    fn rework_rebuilds_only_target_shot_prompt() {
        let c = mem();
        db::upsert(&c, "project", &json!({"id": "p1", "title": "剧", "style_prompt": "写实电影感"})).unwrap();
        db::upsert(&c, "episode", &json!({"id": "e1", "project_id": "p1", "index_no": 1})).unwrap();
        db::upsert(&c, "shot", &json!({"id": "s1", "episode_id": "e1", "index_no": 1, "description": "人物站在门前", "shot_size": "中景", "prompt": "旧提示词", "prompt_auto": 1})).unwrap();
        db::upsert(&c, "shot", &json!({"id": "s2", "episode_id": "e1", "index_no": 2, "description": "另一镜", "prompt": "不该被改"})).unwrap();

        let r = single_shot_rework_value(&c, "s1", "把这镜改成黄昏，特写", &[]).unwrap();
        assert_eq!(r["shot_id"], "s1");
        assert_eq!(r["written"], true);
        assert!(r["prompt"].as_str().unwrap().contains("黄昏"));
        assert!(r["message"].as_str().unwrap().contains("其余镜头未动"));
        let s1 = db::get_by_id(&c, "shot", "s1").unwrap();
        let s2 = db::get_by_id(&c, "shot", "s2").unwrap();
        assert_eq!(s1["prompt"], r["prompt"]);
        assert_eq!(s2["prompt"], "不该被改");
    }

    #[test]
    fn rejects_empty_unknown_and_oversized_instruction() {
        let c = mem();
        assert!(single_shot_rework_value(&c, "s1", "", &[]).is_err());
        assert!(single_shot_rework_value(&c, "s1", "改一改", &[]).is_err());
        assert!(single_shot_rework_value(&c, "s1", &"黄".repeat(MAX_INSTRUCTION + 1), &[]).is_err());
        assert!(single_shot_rework_value(&c, "", "改成黄昏", &[]).is_err());
    }

    #[test]
    fn manual_prompt_is_not_overwritten() {
        let c = mem();
        db::upsert(&c, "project", &json!({"id": "p1", "title": "剧", "style_prompt": "写实"})).unwrap();
        db::upsert(&c, "episode", &json!({"id": "e1", "project_id": "p1"})).unwrap();
        db::upsert(&c, "shot", &json!({"id": "s1", "episode_id": "e1", "index_no": 1, "description": "人物", "prompt": "手改稿", "prompt_auto": 0})).unwrap();
        let r = single_shot_rework_value(&c, "s1", "改成黄昏", &[]).unwrap();
        assert_eq!(r["written"], false);
        assert_eq!(db::get_by_id(&c, "shot", "s1").unwrap()["prompt"], "手改稿");
    }
}
