//! NF-12 新手三分钟样片（PRD 7.4，最小可用版）：内置一个可一键跑通的迷你案例（1 集 3 镜）。
//!
//! 入口一：「载入示例项目」→ 建一个全新项目（1 集 / 3 镜 / 2 角色 / 1 场景 / 1 条剧本快照），
//! 载入后用户跟着流程条点就能走完 写剧本 → 定人物 → 拆镜头 → 出片；
//! 入口二：「载入样片」入口一建好之后，额外把字幕逐句轴（人工轴）落好，直接进入合成出片。
//!
//! 关键约束：
//! - 纯本地种子数据，不调外部模型、不新增依赖、不访问网络；
//! - **不覆盖既有项目**：每次载入都生成全新 id；标题重名时自动加「副本」后缀；
//! - 幂等边界：`demo_project` 只建项目，不改任何已有项目与既有行。

use rusqlite::Connection;
use serde_json::{json, Value};
use tauri::State;

use crate::db::{self, Db};

pub const FORMAT: &str = "f2studio.starter_demo";
pub const VERSION: u32 = 1;

/// 样片标题（重名时自动加「副本」后缀，绝不覆盖既有项目）。
pub const DEMO_TITLE: &str = "三分钟样片：雨夜便利店";
const DEMO_LOGINE: &str = "加班女孩雨夜进便利店，用一枚硬币换到一碗热汤面";

/// 样片剧本（1 集 3 镜；镜头台词与剧本里的对白一一对应，方便「跟点」时对上）。
pub const DEMO_SCRIPT: &str = "场景一 便利店外 · 雨夜 · 外\n（雨点砸在卷帘门上，林夏缩着肩膀跑进便利店檐下）\n场景二 便利店 · 收银台\n林夏：老板，来碗热汤面。\n店员：最后一碗，就剩这个了。\n林夏：……走。\n场景三 便利店 · 门外\n（林夏端着面，抬头看雨停了，手机亮起一条加班通知）\n";

fn esc(s: &str) -> String {
    s.replace('\'', "''")
}

fn now() -> String {
    chrono::Local::now().format("%Y-%m-%dT%H:%M:%S").to_string()
}

/// 纯函数：样片种子数据（id 由调用方生成，保证每次载入都是全新项目）。
/// `ep` / `shot1..3` / `char1..2` / `loc` 是本次载入要用的全新 id。
pub fn seed_ids(tag: &str) -> Value {
    json!({
        "project": db::gen_id("proj_demo"),
        "episode": db::gen_id("ep_demo"),
        "character1": db::gen_id("char_demo"),
        "character2": db::gen_id("char_demo"),
        "location": db::gen_id("loc_demo"),
        "shot1": db::gen_id("shot_demo"),
        "shot2": db::gen_id("shot_demo"),
        "shot3": db::gen_id("shot_demo"),
        "script_version": db::gen_id("sv_demo"),
        "tag": tag,
    })
}

/// 纯函数：样片里的三镜（不含 id，由调用方回填）。台词与剧本对白一一对应。
pub fn demo_shots() -> Vec<Value> {
    vec![
        json!({
            "index_no": 1,
            "description": "雨夜，便利店卷帘门前，林夏缩着肩跑进檐下",
            "dialogue": "",
            "shot_size": "中景",
            "camera": "跟拍",
            "duration_sec": 3.0,
            "camera_position": "平视正面",
            "action": "林夏抱紧包跑进檐下",
            "emotion": "疲惫",
            "lighting": "冷色霓虹",
            "scene_note": "便利店外",
        }),
        json!({
            "index_no": 2,
            "description": "便利店收银台前，林夏对着店员开口",
            "dialogue": "林夏：老板，来碗热汤面。\n店员：最后一碗，就剩这个了。\n林夏：……走。",
            "shot_size": "近景",
            "camera": "固定",
            "duration_sec": 6.0,
            "camera_position": "平视正面",
            "action": "林夏掏硬币递给店员",
            "emotion": "犹豫",
            "lighting": "暖白顶灯",
            "scene_note": "收银台",
        }),
        json!({
            "index_no": 3,
            "description": "便利店门外，林夏端着面抬头，雨停了",
            "dialogue": "",
            "shot_size": "全景",
            "camera": "固定",
            "duration_sec": 3.0,
            "camera_position": "平视正面",
            "action": "林夏端着面抬头看天",
            "emotion": "释然",
            "lighting": "雨后微光",
            "scene_note": "便利店外",
        }),
    ]
}

/// 纯函数：把标题做成不撞名的名字（重名时加「副本」后缀）。
fn unique_title(conn: &Connection, base: &str) -> String {
    let mut n = 0usize;
    loop {
        let cand = if n == 0 {
            base.to_string()
        } else {
            format!("{base}（副本{n}）")
        };
        let exists: bool = conn
            .query_row(
                "SELECT 1 FROM project WHERE title = ?1 AND deleted_at IS NULL LIMIT 1",
                [&cand],
                |_| Ok(()),
            )
            .is_ok();
        if !exists {
            return cand;
        }
        n += 1;
        if n > 50 {
            return format!("{base}（副本）");
        }
    }
}

/// 一笔载入：建项目 + 剧集 + 2 角色 + 1 场景 + 3 镜 + 1 条剧本快照。
/// `with_axis` 为真时顺手落字幕逐句轴（人工轴），让用户可直接进「合成出片」。
/// 整个过程在一个事务里，任何一步失败全部回滚，不留半截项目。
pub fn demo_core(conn: &Connection, with_axis: bool) -> Result<Value, String> {
    let ids = seed_ids("demo");
    let title = unique_title(conn, DEMO_TITLE);
    let ts = now();

    let tx = conn
        .unchecked_transaction()
        .map_err(|e| format!("开启事务失败: {e}"))?;

    // ① 项目
    tx.execute(
        "INSERT INTO project (id, title, logline, genre, style_prompt, config_json, status, created_at, updated_at) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'draft', ?7, ?7)",
        rusqlite::params![
            ids["project"].as_str().unwrap(),
            title,
            DEMO_LOGINE,
            "都市温情短片",
            "写实电影感",
            "{\"ratio\":\"9:16\",\"episodeCount\":1}",
            ts,
        ],
    )
    .map_err(|e| format!("建项目失败: {e}"))?;

    // ② 角色 × 2（定人物：角色与场景页直接可见）
    for (cid, name, role, app, voice, identity, persona, goal) in [
        (
            ids["character1"].as_str().unwrap(),
            "林夏",
            "主角",
            "二十五岁女性，齐肩短发，深蓝工装外套，手里抱着一只旧帆布包",
            "清亮女声",
            "加班到深夜的便利店常客",
            "嘴上嫌麻烦、心里软",
            "下雨天也能吃到一碗热汤面",
        ),
        (
            ids["character2"].as_str().unwrap(),
            "店员",
            "配角",
            "三十岁男性，圆脸，便利店蓝白制服，胸口别着名牌",
            "温和男声",
            "便利店夜班店员",
            "话少、做事麻利",
            "把最后一碗热汤面留给熟客",
        ),
    ] {
        tx.execute(
            "INSERT INTO character (id, project_id, name, role, appearance, voice, identity, personality, goal, created_at, updated_at) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10)",
            rusqlite::params![
                cid,
                ids["project"].as_str().unwrap(),
                name,
                role,
                app,
                voice,
                identity,
                persona,
                goal,
                ts,
            ],
        )
        .map_err(|e| format!("建角色失败: {e}"))?;
    }

    // ③ 场景 × 1
    tx.execute(
        "INSERT INTO location (id, project_id, name, appearance, atmosphere, created_at, updated_at) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)",
        rusqlite::params![
            ids["location"].as_str().unwrap(),
            ids["project"].as_str().unwrap(),
            "便利店",
            "街角 24 小时便利店，玻璃门贴着促销海报，门口有旧卷帘门",
            "雨夜、暖光、人间烟火气",
            ts,
        ],
    )
    .map_err(|e| format!("建场景失败: {e}"))?;

    // ④ 剧集（1 集）
    tx.execute(
        "INSERT INTO episode (id, project_id, index_no, title, outline, script, status, created_at, updated_at) \
         VALUES (?1, ?2, 1, ?3, ?4, ?5, 'draft', ?6, ?6)",
        rusqlite::params![
            ids["episode"].as_str().unwrap(),
            ids["project"].as_str().unwrap(),
            "第一集 · 雨夜便利店",
            "雨夜加班，林夏跑进便利店，用硬币换到最后一碗热汤面。",
            DEMO_SCRIPT,
            ts,
        ],
    )
    .map_err(|e| format!("建剧集失败: {e}"))?;

    // ⑤ 三镜（拆镜头：分镜页直接可见）
    let shots = demo_shots();
    let shot_ids = [
        ids["shot1"].as_str().unwrap(),
        ids["shot2"].as_str().unwrap(),
        ids["shot3"].as_str().unwrap(),
    ];
    for (i, s) in shots.iter().enumerate() {
        tx.execute(
            "INSERT INTO shot (id, episode_id, index_no, description, dialogue, shot_size, camera, duration_sec, \
                camera_position, action, emotion, lighting, scene_note, status, created_at, updated_at) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, 'draft', ?14, ?14)",
            rusqlite::params![
                shot_ids[i],
                ids["episode"].as_str().unwrap(),
                s["index_no"].as_i64().unwrap_or((i + 1) as i64),
                s["description"].as_str().unwrap_or(""),
                s["dialogue"].as_str().unwrap_or(""),
                s["shot_size"].as_str().unwrap_or(""),
                s["camera"].as_str().unwrap_or(""),
                s["duration_sec"].as_f64().unwrap_or(5.0),
                s["camera_position"].as_str().unwrap_or("平视正面"),
                s["action"].as_str().unwrap_or(""),
                s["emotion"].as_str().unwrap_or(""),
                s["lighting"].as_str().unwrap_or(""),
                s["scene_note"].as_str().unwrap_or(""),
                ts,
            ],
        )
        .map_err(|e| format!("建镜头失败: {e}"))?;
    }

    // ⑥ 一条剧本快照（历史版本抽屉里可见；不进既有项目的版本列表）
    let char_count = DEMO_SCRIPT.chars().filter(|c| !c.is_whitespace()).count() as i64;
    tx.execute(
        "INSERT INTO script_version (id, project_id, episode_id, episode_no, title, kind, outline, script, char_count, source, note, created_at, updated_at) \
         VALUES (?1, ?2, ?3, 1, ?4, 'working', ?5, ?6, ?7, 'import', ?8, ?9, ?9)",
        rusqlite::params![
            ids["script_version"].as_str().unwrap(),
            ids["project"].as_str().unwrap(),
            ids["episode"].as_str().unwrap(),
            "样片首版 · 雨夜便利店",
            "雨夜加班，林夏跑进便利店，用硬币换到最后一碗热汤面。",
            DEMO_SCRIPT,
            char_count,
            "新手三分钟样片内置种子",
            ts,
        ],
    )
    .map_err(|e| format!("建剧本快照失败: {e}"))?;

    tx.commit().map_err(|e| format!("提交事务失败: {e}"))?;

    // ⑦ 可选：字幕逐句轴（自动派生 → 保存为人工轴，供合成页即看）
    let mut axis_saved = false;
    if with_axis {
        if let Ok(cues) = crate::subtitle_axis::derive_cues(conn, ids["episode"].as_str().unwrap()) {
            if !cues.is_empty() {
                if let Ok(hash) = crate::subtitle_axis::current_hash(conn, ids["episode"].as_str().unwrap()) {
                    if crate::subtitle_axis::validate_cues(
                        &cues,
                        crate::subtitle_axis::total_sec(conn, ids["episode"].as_str().unwrap()).unwrap_or(0.0),
                    )
                    .is_ok()
                    {
                        let doc = json!({
                            "version": 1,
                            "hash": hash,
                            "cues": cues.iter().map(|c| c.json()).collect::<Vec<_>>(),
                        });
                        let _ = conn.execute(
                            "UPDATE episode SET subtitle_axis_json = ?1, updated_at = ?2 WHERE id = ?3",
                            rusqlite::params![doc.to_string(), ts, ids["episode"].as_str().unwrap()],
                        );
                        axis_saved = true;
                    }
                }
            }
        }
    }

    Ok(json!({
        "format": FORMAT,
        "version": VERSION,
        "ok": true,
        "project_id": ids["project"],
        "episode_id": ids["episode"],
        "title": title,
        "shot_ids": shot_ids,
        "script_version_id": ids["script_version"],
        "character_ids": [ids["character1"], ids["character2"]],
        "location_id": ids["location"],
        "stats": { "episodes": 1, "shots": 3, "characters": 2, "locations": 1 },
        "axis_saved": axis_saved,
        "next_steps": [
            { "step": "writing", "label": "写剧本", "hint": "去「剧本创作」看这集正文，改两句再定稿" },
            { "step": "casting", "label": "定人物", "hint": "去「角色与场景」给两个角色配图" },
            { "step": "storyboard", "label": "拆镜头", "hint": "去「分镜制作」看 3 个镜头，调一调再生成" },
            { "step": "compose", "label": "出片", "hint": "去「合成出片」把 3 个镜头合成成片" }
        ],
    }))
}

/// 命令：载入示例项目（1 集 3 镜），不覆盖既有项目。
#[tauri::command(rename_all = "snake_case")]
pub fn demo_project_seed(state: State<'_, Db>, with_axis: Option<bool>) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    demo_core(&conn, with_axis.unwrap_or(false))
}

/// 命令：只是列样片说明（给入口按钮的文案用，不写库）。
#[tauri::command(rename_all = "snake_case")]
pub fn demo_project_info() -> Result<Value, String> {
    Ok(json!({
        "ok": true,
        "format": FORMAT,
        "version": VERSION,
        "title": DEMO_TITLE,
        "logline": DEMO_LOGINE,
        "episodes": 1,
        "shots": 3,
        "characters": 2,
        "locations": 1,
        "script_preview": DEMO_SCRIPT.chars().take(60).collect::<String>(),
    }))
}

/// 内部：测试里用来确认「不覆盖既有项目」的辅助（未注册命令）。
#[allow(dead_code)]
fn _esc_noop() -> String {
    esc("x")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mem() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(db::SCHEMA).unwrap();
        db::ensure_columns(&conn).unwrap();
        conn
    }

    fn count(conn: &Connection, table: &str, extra: &str) -> i64 {
        conn.query_row(&format!("SELECT COUNT(*) FROM {table} {extra}"), [], |r| r.get(0))
            .unwrap()
    }

    #[test]
    fn seed_ids_are_unique_and_prefixed() {
        let a = seed_ids("x");
        let b = seed_ids("x");
        for k in ["project", "episode", "character1", "character2", "location", "shot1", "shot2", "shot3", "script_version"] {
            let va = a[k].as_str().unwrap();
            let vb = b[k].as_str().unwrap();
            assert_ne!(va, vb, "{k} 两次生成必须不同（不覆盖旧数据）");
            assert!(!va.is_empty());
        }
        // 一次载入内 9 个 id 互不相同
        let mut all: Vec<&str> = ["project", "episode", "character1", "character2", "location", "shot1", "shot2", "shot3", "script_version"]
            .iter()
            .map(|k| a[*k].as_str().unwrap())
            .collect();
        all.sort_unstable();
        all.dedup();
        assert_eq!(all.len(), 9);
    }

    #[test]
    fn demo_shots_have_three_shots_with_matching_dialogue() {
        let shots = demo_shots();
        assert_eq!(shots.len(), 3);
        assert_eq!(shots[0]["index_no"], 1);
        assert_eq!(shots[2]["index_no"], 3);
        // 第 2 镜的台词必须出现在样片剧本里（跟点教学要对得上）
        let dlg = shots[1]["dialogue"].as_str().unwrap();
        assert!(dlg.contains("林夏：老板，来碗热汤面。"));
        assert!(DEMO_SCRIPT.contains("林夏：老板，来碗热汤面。"));
        assert!(DEMO_SCRIPT.contains("店员：最后一碗，就剩这个了。"));
        assert!(DEMO_SCRIPT.contains("林夏：……走。"));
        for s in &shots {
            assert!(s["duration_sec"].as_f64().unwrap() > 0.0, "每镜时长必须为正");
        }
    }

    #[test]
    fn load_creates_full_mini_case() {
        let conn = mem();
        let out = demo_core(&conn, false).unwrap();
        assert_eq!(out["ok"], true);
        let pid = out["project_id"].as_str().unwrap();
        let eid = out["episode_id"].as_str().unwrap();
        assert!(pid.starts_with("proj_demo"));
        assert!(eid.starts_with("ep_demo"));
        assert_eq!(count(&conn, "project", ""), 1);
        assert_eq!(count(&conn, "project", "WHERE deleted_at IS NULL"), 1);
        assert_eq!(count(&conn, "episode", ""), 1);
        assert_eq!(count(&conn, "character", ""), 2);
        assert_eq!(count(&conn, "location", ""), 1);
        assert_eq!(count(&conn, "shot", ""), 3);
        assert_eq!(count(&conn, "script_version", ""), 1);
        assert_eq!(out["stats"]["shots"], 3);
        // 剧集挂在项目下，镜头挂在剧集下
        let ep_proj: String = conn.query_row("SELECT project_id FROM episode WHERE id = ?1", [eid], |r| r.get(0)).unwrap();
        assert_eq!(ep_proj, pid);
        let shot_eps: i64 = conn
            .query_row("SELECT COUNT(*) FROM shot WHERE episode_id = ?1", [eid], |r| r.get(0))
            .unwrap();
        assert_eq!(shot_eps, 3);
        // 剧本落盘，且能直接展示
        let script: String = conn.query_row("SELECT script FROM episode WHERE id = ?1", [eid], |r| r.get(0)).unwrap();
        assert!(script.contains("便利店"));
    }

    #[test]
    fn loading_twice_never_overwrites_existing_project() {
        let conn = mem();
        let a = demo_core(&conn, false).unwrap();
        let b = demo_core(&conn, false).unwrap();
        assert_ne!(a["project_id"], b["project_id"]);
        assert_eq!(count(&conn, "project", ""), 2, "两次载入两个独立项目");
        assert_eq!(count(&conn, "shot", ""), 6, "3 镜 × 2");
        assert_eq!(count(&conn, "character", ""), 4, "2 角色 × 2");
        // 标题重名自动加「副本」后缀，不覆盖旧项目
        assert_eq!(a["title"], DEMO_TITLE);
        assert_ne!(b["title"], DEMO_TITLE);
        assert!(b["title"].as_str().unwrap().contains("副本"));
        // 旧项目的剧集/镜头原样还在
        let old_shots: i64 = conn
            .query_row("SELECT COUNT(*) FROM shot WHERE episode_id = ?1", [a["episode_id"].as_str().unwrap()], |r| r.get(0))
            .unwrap();
        assert_eq!(old_shots, 3);
    }

    #[test]
    fn existing_user_project_is_untouched() {
        let conn = mem();
        conn.execute(
            "INSERT INTO project (id, title, logline, status, created_at, updated_at) VALUES ('proj_user_1', '我的项目', '用户自己的', 'draft', '2026-01-01', '2026-01-01')",
            [],
        )
        .unwrap();
        let out = demo_core(&conn, false).unwrap();
        assert_ne!(out["project_id"], "proj_user_1");
        assert_eq!(count(&conn, "project", ""), 2);
        // 用户项目没被改名/删除
        let (title, deleted): (String, Option<String>) = conn
            .query_row("SELECT title, deleted_at FROM project WHERE id = 'proj_user_1'", [], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap();
        assert_eq!(title, "我的项目");
        assert!(deleted.is_none());
    }

    #[test]
    fn with_axis_saves_subtitle_axis_and_validates() {
        let conn = mem();
        let out = demo_core(&conn, true).unwrap();
        assert_eq!(out["axis_saved"], true);
        let eid = out["episode_id"].as_str().unwrap();
        let axis: Option<String> = conn
            .query_row("SELECT subtitle_axis_json FROM episode WHERE id = ?1", [eid], |r| r.get(0))
            .unwrap();
        let doc: Value = serde_json::from_str(&axis.unwrap()).unwrap();
        assert_eq!(doc["version"], 1);
        assert!(doc["hash"].as_str().unwrap().len() > 0);
        assert!(!doc["cues"].as_array().unwrap().is_empty(), "字幕轴至少一句");
        // 轴与当前镜头一致（指纹对得上），合成页可直接读到
        let hash = crate::subtitle_axis::current_hash(&conn, eid).unwrap();
        assert_eq!(doc["hash"], hash);
    }

    #[test]
    fn demo_project_info_is_read_only_and_describes_three_shots() {
        let info = demo_project_info().unwrap();
        assert_eq!(info["ok"], true);
        assert_eq!(info["shots"], 3);
        assert_eq!(info["episodes"], 1);
        assert!(info["title"].as_str().unwrap().contains("样片"));
        assert!(!info["script_preview"].as_str().unwrap().is_empty());
        let _ = _esc_noop();
    }
}
