//! NF-07 分镜模板库（PRD 7.4，最小可用版）。
//!
//! 内置若干**节奏模板**（3 秒钩子型 / 悬念递进型 / 平铺叙事型），套用后往指定集里
//! 追加一份**镜头骨架**：只生成骨架（镜号 / 景别 / 运镜 / 时长 / 情绪 / 动作节拍提示），
//! 不生成台词、不生成提示词、不覆盖既有镜头。
//!
//! 关键约束：
//! - 纯本地：只读/写本地 SQLite，不调外部模型、不新增依赖；
//! - **不覆盖既有镜头**：新镜头一律追加到本集现有最大 index_no 之后，已有 shot 行
//!   的任何一个字段都不改；
//! - 骨架确定性：同一模板 + 同一镜数的产出完全一致（纯函数 `skeleton_of`），
//!   便于单测与复现。

use serde_json::{json, Value};
use tauri::State;

use crate::db::{self, Db};

pub const FORMAT: &str = "f2studio.shot_templates";
pub const VERSION: u32 = 1;

/// 骨架时长档（秒）：模板给默认档，套用时允许被用户覆盖（`duration_scale` 1 = 用模板默认）。
pub const DURATION_MIN: f64 = 1.0;
pub const DURATION_MAX: f64 = 30.0;
/// 单次套用的镜数上限（防止手滑输入 999 把库写爆）。
pub const MAX_SHOTS: usize = 40;

fn text(v: &Value, k: &str) -> String {
    v.get(k)
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .trim()
        .to_string()
}

/// 一个节奏模板（内置常量，纯数据，不落库）。
pub struct Template {
    pub id: &'static str,
    pub name: &'static str,
    pub tagline: &'static str,
    pub beat: &'static str,
    /// 该模板的默认镜数（用户套用时可选别的数量）。
    pub default_shots: usize,
    /// 每个节拍的骨架规格：镜别 / 景别 / 运镜 / 默认秒 / 情绪 / 动作节拍。
    pub slots: &'static [Slot],
    /// 节拍注释（给界面解释「为什么这么排」）。
    pub notes: &'static str,
}

pub struct Slot {
    /// 节拍标签（钩子 / 递进 / 收束…）
    pub beat: &'static str,
    pub shot_size: &'static str,
    pub camera: &'static str,
    pub duration_sec: f64,
    pub emotion: &'static str,
    pub action: &'static str,
}

/// 内置模板清单（顺序即界面展示顺序）。
pub const TEMPLATES: [Template; 3] = [
    Template {
        id: "hook3",
        name: "3 秒钩子型",
        tagline: "开头 3 秒就要抓人：大特写 + 强动作 + 悬念收尾",
        beat: "hook",
        default_shots: 6,
        slots: &[
            Slot {
                beat: "钩子",
                shot_size: "大特写",
                camera: "急推",
                duration_sec: 3.0,
                emotion: "紧张",
                action: "开场 1 秒内抛出一个反常画面，直接打在观众脸上",
            },
            Slot {
                beat: "钩子",
                shot_size: "特写",
                camera: "手持",
                duration_sec: 3.0,
                emotion: "警觉",
                action: "角色对刚才的反常做出第一反应，身体先于台词",
            },
            Slot {
                beat: "定场",
                shot_size: "中景",
                camera: "固定",
                duration_sec: 5.0,
                emotion: "克制",
                action: "交代角色与空间关系，给观众一个落点",
            },
            Slot {
                beat: "推进",
                shot_size: "近景",
                camera: "缓推",
                duration_sec: 4.0,
                emotion: "压迫",
                action: "推动冲突往前走一步：有人靠近、有人躲开",
            },
            Slot {
                beat: "反转",
                shot_size: "中近景",
                camera: "摇镜",
                duration_sec: 4.0,
                emotion: "意外",
                action: "给出一次小反转，把观众的预期打偏",
            },
            Slot {
                beat: "悬念收尾",
                shot_size: "特写",
                camera: "固定",
                duration_sec: 3.0,
                emotion: "悬疑",
                action: "留一个未解的动作或道具，停在这里进下一集",
            },
        ],
        notes: "前 2 镜各 3 秒：钩子必须在开头 3 秒内完成；中段定场把信息铺开，结尾用未解动作吊住。",
    },
    Template {
        id: "suspense",
        name: "悬念递进型",
        tagline: "一镜一压，信息逐层揭开，结尾抖包袱",
        beat: "suspense",
        default_shots: 8,
        slots: &[
            Slot {
                beat: "铺垫",
                shot_size: "远景",
                camera: "固定",
                duration_sec: 5.0,
                emotion: "平静",
                action: "先给环境一个淡淡的异常：光、声音、或一个不该出现的东西",
            },
            Slot {
                beat: "试探",
                shot_size: "中景",
                camera: "缓推",
                duration_sec: 4.0,
                emotion: "疑惑",
                action: "角色察觉异常，停下手里的事",
            },
            Slot {
                beat: "逼近",
                shot_size: "近景",
                camera: "跟移",
                duration_sec: 4.0,
                emotion: "不安",
                action: "角色走向异常源，镜头贴着走",
            },
            Slot {
                beat: "升级",
                shot_size: "特写",
                camera: "手持",
                duration_sec: 3.0,
                emotion: "紧张",
                action: "异常第一次给出明确信号（声响 / 影子 / 打开的缺口）",
            },
            Slot {
                beat: "停顿",
                shot_size: "大特写",
                camera: "固定",
                duration_sec: 3.0,
                emotion: "屏息",
                action: "一个静帧式的停顿，让观众和角色一起憋住气",
            },
            Slot {
                beat: "反转",
                shot_size: "中近景",
                camera: "摇镜",
                duration_sec: 4.0,
                emotion: "惊愕",
                action: "真相反转：观众以为的那件事被推翻",
            },
            Slot {
                beat: "余震",
                shot_size: "中景",
                camera: "固定",
                duration_sec: 4.0,
                emotion: "余韵",
                action: "角色消化反转，动作慢下来",
            },
            Slot {
                beat: "钩子",
                shot_size: "特写",
                camera: "急推",
                duration_sec: 3.0,
                emotion: "悬疑",
                action: "留一个没解决的疑问，推向下一集",
            },
        ],
        notes: "每 2 镜升一级压力：铺垫→试探→逼近→升级→停顿→反转→余震→钩子；单镜不超过 5 秒。",
    },
    Template {
        id: "flat",
        name: "平铺叙事型",
        tagline: "稳定节奏，把一件事讲清楚，不玩花样",
        beat: "flat",
        default_shots: 6,
        slots: &[
            Slot {
                beat: "起",
                shot_size: "全景",
                camera: "固定",
                duration_sec: 5.0,
                emotion: "平静",
                action: "交代地点、时间、谁在场",
            },
            Slot {
                beat: "承",
                shot_size: "中景",
                camera: "固定",
                duration_sec: 5.0,
                emotion: "自然",
                action: "角色进入事件：做一件事、说一句话",
            },
            Slot {
                beat: "承",
                shot_size: "中近景",
                camera: "缓推",
                duration_sec: 4.0,
                emotion: "自然",
                action: "事件的推进：对方的回应或动作变化",
            },
            Slot {
                beat: "转",
                shot_size: "近景",
                camera: "跟移",
                duration_sec: 4.0,
                emotion: "略有波动",
                action: "一个小转折：信息被补充，或立场发生偏移",
            },
            Slot {
                beat: "合",
                shot_size: "中景",
                camera: "固定",
                duration_sec: 5.0,
                emotion: "落定",
                action: "收束这一小段：角色做出决定或离开",
            },
            Slot {
                beat: "留白",
                shot_size: "远景",
                camera: "升降",
                duration_sec: 5.0,
                emotion: "余韵",
                action: "给观众一个呼吸口，画面自己说话",
            },
        ],
        notes: "起承转合四段，每段 1–2 镜，单镜 4–5 秒；不追求反转，只求把事说清楚。",
    },
];

fn find_template(id: &str) -> Option<&'static Template> {
    TEMPLATES.iter().find(|t| t.id == id)
}

/// 模板清单（纯函数，供命令与单测共用）。
pub fn template_list() -> Value {
    let rows: Vec<Value> = TEMPLATES
        .iter()
        .map(|t| {
            json!({
                "id": t.id,
                "name": t.name,
                "tagline": t.tagline,
                "beat": t.beat,
                "default_shots": t.default_shots,
                "beats": t.slots.iter().map(|s| s.beat).collect::<Vec<_>>(),
                "notes": t.notes,
            })
        })
        .collect();
    json!({
        "format": FORMAT,
        "version": VERSION,
        "templates": rows,
        "total": rows.len(),
    })
}

/// 取某模板某个节拍的槽位（按槽位下标取，超出槽位数时循环复用最后一个节拍）。
fn slot_of(t: &'static Template, i: usize) -> &'static Slot {
    let n = t.slots.len();
    if n == 0 {
        return &FALLBACK;
    }
    let idx = i % n;
    &t.slots[idx]
}

static FALLBACK: Slot = Slot {
    beat: "节拍",
    shot_size: "中景",
    camera: "固定",
    duration_sec: 4.0,
    emotion: "自然",
    action: "按模板节拍推进",
};

/// 纯函数：把模板套成 `count` 个镜头的骨架（不碰库、不生成内容）。
/// - `episode_id`：落到哪一集
/// - `start_index`：追加起点（本集现有最大 index_no + 1；不覆盖既有镜头）
/// - `count`：镜数（1..=MAX_SHOTS）
/// - `duration_scale`：时长倍率（1.0 = 用模板默认秒数）
pub fn skeleton_of(
    template_id: &str,
    episode_id: &str,
    start_index: i64,
    count: usize,
    duration_scale: f64,
) -> Result<Vec<Value>, String> {
    let tpl = find_template(template_id)
        .ok_or_else(|| format!("未知的节奏模板：{template_id}"))?;
    let n = if count == 0 { tpl.default_shots } else { count };
    if n > MAX_SHOTS {
        return Err(format!("单次套用最多 {MAX_SHOTS} 个骨架镜头（当前 {n}）"));
    }
    let scale = if duration_scale.is_finite() && duration_scale > 0.0 {
        duration_scale
    } else {
        1.0
    };
    let mut out: Vec<Value> = Vec::with_capacity(n);
    for i in 0..n {
        let slot = slot_of(tpl, i);
        let secs = ((slot.duration_sec * scale).clamp(DURATION_MIN, DURATION_MAX) * 10.0).round() / 10.0;
        out.push(json!({
            "episode_id": episode_id,
            "index_no": start_index + i as i64,
            "shot_size": slot.shot_size,
            "camera": slot.camera,
            "duration_sec": secs,
            "emotion": slot.emotion,
            "action": slot.action,
            "beat": slot.beat,
        }));
    }
    Ok(out)
}

/// 当前集活镜头里的最大镜号（无镜头 → 0）。`shots` 是该集的 shot 行（可含软删）。
pub fn max_index_of(shots: &[Value]) -> i64 {
    let mut mx = 0_i64;
    for s in shots {
        if !text(s, "deleted_at").is_empty() {
            continue;
        }
        let v = s.get("index_no").and_then(|x| x.as_i64()).unwrap_or(0);
        if v > mx {
            mx = v;
        }
    }
    mx
}

/// 套用骨架落库：给每一条骨架补 id / 默认字段后 upsert 到 `shot` 表。
/// 只写新行，**不触碰任何既有 shot**（不 UPDATE、不 DELETE）。
fn persist_skeletons(conn: &rusqlite::Connection, skeletons: &[Value]) -> Result<Vec<String>, String> {
    let now = db::now_iso();
    let mut ids: Vec<String> = Vec::with_capacity(skeletons.len());
    for sk in skeletons {
        let id = db::gen_id("shot");
        let episode_id = text(sk, "episode_id");
        let row = json!({
            "id": id,
            "episode_id": episode_id,
            "scene_id": null,
            "index_no": sk["index_no"],
            // 只生成骨架：描述留空（动作节拍单独记在 action 里，不写 description，避免被误判成「已写内容」）
            "description": "",
            "dialogue": "",
            "shot_size": sk["shot_size"],
            "camera": sk["camera"],
            "duration_sec": sk["duration_sec"],
            "status": "draft",
            // 骨架不预先拼提示词：prompt_auto=1 表示由既有提示词流水线在填写后自动补
            "prompt_auto": 1,
            "video_prompt_auto": 1,
            "emotion": sk["emotion"],
            "action": sk["action"],
            "created_at": now,
            "updated_at": now,
        });
        db::upsert(conn, "shot", &row)?;
        ids.push(id);
    }
    Ok(ids)
}

/// 命令：模板清单（内置只读）。
#[tauri::command(rename_all = "snake_case")]
pub fn shot_template_list() -> Result<Value, String> {
    Ok(template_list())
}

/// 命令：套用节奏模板，往指定集追加镜头骨架。
/// 返回新增骨架（含新 shot id 与镜号），既有镜头一个不改。
#[tauri::command(rename_all = "snake_case")]
pub fn shot_template_apply(
    state: State<'_, Db>,
    episode_id: String,
    template_id: String,
    count: Option<usize>,
    duration_scale: Option<f64>,
) -> Result<Value, String> {
    let eid = episode_id.trim().to_string();
    if eid.is_empty() {
        return Err("episode_id 不能为空".into());
    }
    let tpl = find_template(template_id.trim()).ok_or_else(|| format!("未知的节奏模板：{template_id}"))?;
    let n = count.unwrap_or(0);
    let n = if n == 0 { tpl.default_shots } else { n };
    if n > MAX_SHOTS {
        return Err(format!("单次套用最多 {MAX_SHOTS} 个骨架镜头（当前 {n}）"));
    }
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    // 集必须存在（防手滑写进不存在的 episode_id）
    let ep = db::get_by_id(&conn, "episode", &eid)?;
    if ep.is_null() {
        return Err("剧集不存在，无法套用模板".into());
    }
    let shots = db::list(&conn, "shot", Some("episode_id"), Some(&eid))?;
    let start = max_index_of(&shots) + 1;
    let skeletons = skeleton_of(tpl.id, &eid, start, n, duration_scale.unwrap_or(1.0))?;
    let ids = persist_skeletons(&conn, &skeletons)?;
    crate::storage::log_line(&format!(
        "套用节奏模板「{}」：第 {}~{} 镜共 {} 个骨架镜头（不覆盖既有镜头）",
        tpl.name,
        start,
        start + n as i64 - 1,
        n
    ));
    Ok(json!({
        "ok": true,
        "episode_id": eid,
        "template_id": tpl.id,
        "template_name": tpl.name,
        "start_index": start,
        "created": ids.len(),
        "shot_ids": ids,
        "skeletons": skeletons,
        "existing_kept": shots.len(),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn conn_with_episode() -> rusqlite::Connection {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        conn.execute_batch(crate::db::SCHEMA).unwrap();
        crate::db::ensure_columns(&conn).unwrap();
        let proj = json!({"id": "p1", "title": "测试项目"});
        crate::db::upsert(&conn, "project", &proj).unwrap();
        let ep = json!({"id": "e1", "project_id": "p1", "index_no": 1, "title": "第一集"});
        crate::db::upsert(&conn, "episode", &ep).unwrap();
        conn
    }

    #[test]
    fn template_list_returns_three_builtin_templates() {
        let v = template_list();
        assert_eq!(v["format"], FORMAT);
        let arr = v["templates"].as_array().unwrap();
        assert_eq!(arr.len(), 3, "内置应有三套节奏模板");
        let ids: Vec<&str> = arr.iter().map(|t| t["id"].as_str().unwrap()).collect();
        assert_eq!(ids, vec!["hook3", "suspense", "flat"]);
        // 每套都要有名字 / 一句话 / 节奏说明 / 默认镜数
        for t in arr {
            assert!(!t["name"].as_str().unwrap().is_empty());
            assert!(!t["tagline"].as_str().unwrap().is_empty());
            assert!(!t["notes"].as_str().unwrap().is_empty());
            assert!(t["default_shots"].as_u64().unwrap() >= 3);
        }
        // 3 秒钩子型的前两镜必须是 3 秒
        let hook = arr.iter().find(|t| t["id"] == "hook3").unwrap();
        let sk = skeleton_of("hook3", "e1", 1, 6, 1.0).unwrap();
        assert_eq!(sk[0]["duration_sec"], 3.0);
        assert_eq!(sk[1]["duration_sec"], 3.0);
        assert_eq!(hook["default_shots"], 6);
    }

    #[test]
    fn skeleton_of_is_deterministic_and_respects_scale() {
        let a = skeleton_of("suspense", "e1", 10, 4, 1.0).unwrap();
        let b = skeleton_of("suspense", "e1", 10, 4, 1.0).unwrap();
        assert_eq!(a, b, "同一模板+镜数应产出完全一致的骨架");
        assert_eq!(a[0]["index_no"], 10);
        assert_eq!(a[3]["index_no"], 13);
        assert_eq!(a[0]["beat"], "铺垫");
        // 缩放：默认 5 秒 → ×0.5 = 2.5
        let half = skeleton_of("suspense", "e1", 1, 1, 0.5).unwrap();
        assert_eq!(half[0]["duration_sec"], 2.5);
        // 越界钳制：×100 不超过 DURATION_MAX，×0.001 不低于 DURATION_MIN
        let big = skeleton_of("flat", "e1", 1, 1, 100.0).unwrap();
        assert_eq!(big[0]["duration_sec"], DURATION_MAX);
        let tiny = skeleton_of("flat", "e1", 1, 1, 0.001).unwrap();
        assert_eq!(tiny[0]["duration_sec"], DURATION_MIN);
        // 0 表示用模板默认镜数
        let dflt = skeleton_of("hook3", "e1", 1, 0, 1.0).unwrap();
        assert_eq!(dflt.len(), 6);
        // 未知模板报错
        assert!(skeleton_of("nope", "e1", 1, 3, 1.0).is_err());
        // 超上限报错
        assert!(skeleton_of("flat", "e1", 1, MAX_SHOTS + 1, 1.0).is_err());
    }

    #[test]
    fn max_index_of_ignores_soft_deleted_shots() {
        let shots = vec![
            json!({"id":"s1","index_no":1}),
            json!({"id":"s2","index_no":5}),
            json!({"id":"s3","index_no":9,"deleted_at":"2026-12-26T00:00:00"}),
        ];
        assert_eq!(max_index_of(&shots), 5);
        assert_eq!(max_index_of(&[]), 0);
    }

    #[test]
    fn apply_appends_after_existing_and_never_overwrites() {
        let conn = conn_with_episode();
        // 既有镜头：2 条（镜号 1、2）+ 1 条软删（镜号 9，不参与 max）
        let existing = vec![
            json!({"id":"s1","episode_id":"e1","index_no":1,"description":"原有镜1","prompt":"原提示词"}),
            json!({"id":"s2","episode_id":"e1","index_no":2,"description":"原有镜2","prompt":"原提示词2"}),
            json!({"id":"s3","episode_id":"e1","index_no":9,"deleted_at":"2026-12-26T00:00:00"}),
        ];
        for r in &existing {
            db::upsert(&conn, "shot", r).unwrap();
        }
        let before = db::list(&conn, "shot", Some("episode_id"), Some("e1")).unwrap();
        assert_eq!(before.len(), 3);
        let snapshot = before.clone(); // 套用前的全量快照（含库补的默认列值）

        // 套用「3 秒钩子型」默认 6 镜
        let tpl = find_template("hook3").unwrap();
        let start = max_index_of(&before) + 1;
        assert_eq!(start, 3, "应从既有最大镜号 2 之后开始");
        let sk = skeleton_of(tpl.id, "e1", start, tpl.default_shots, 1.0).unwrap();
        let ids = persist_skeletons(&conn, &sk).unwrap();
        assert_eq!(ids.len(), 6);

        let after = db::list(&conn, "shot", Some("episode_id"), Some("e1")).unwrap();
        assert_eq!(after.len(), 9, "既有 3 条 + 新 6 条");
        // 既有镜头一字未改（与套用前快照逐字段比对，含库补的默认列）
        for old in &snapshot {
            let now = after.iter().find(|r| text(r, "id") == text(old, "id")).unwrap();
            assert_eq!(now, old, "既有镜头不得被覆盖或改字段");
        }
        // 新骨架：镜号 3..8、只写骨架字段、不含内容
        for (i, id) in ids.iter().enumerate() {
            let row = after.iter().find(|r| text(r, "id") == *id).unwrap();
            assert_eq!(row["index_no"], (3 + i) as i64);
            assert_eq!(row["episode_id"], "e1");
            assert_eq!(row["description"], "");
            assert_eq!(row["status"], "draft");
            assert!(row["shot_size"].as_str().map(|s| !s.is_empty()).unwrap_or(false));
            assert!(row["action"].as_str().map(|s| !s.is_empty()).unwrap_or(false));
            assert_eq!(row["prompt_auto"], 1);
            // 骨架不生成内容：不预先写 prompt / dialogue / 提示词
            assert!(row["prompt"].is_null() || row["prompt"] == "");
            assert!(row["dialogue"].is_null() || row["dialogue"] == "");
        }
        // 再套一次不会顶掉上一次：镜号接在 8 之后
        let after2 = db::list(&conn, "shot", Some("episode_id"), Some("e1")).unwrap();
        assert_eq!(max_index_of(&after2), 8);
    }
}
