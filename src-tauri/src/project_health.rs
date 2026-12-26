//! NF-03 项目健康分（PRD 7.4）：按五步流程加权给出 0-100 分与失分原因清单，可点击跳到失分处。
//!
//! 口径全部复用现有真源，本模块只做「加权 + 归并 + 排序」，不另写判定：
//! - 五步流程：`shot_panel::production_plan` 的 `stats` + `steps`（逐镜缺口）；
//! - 角色门禁：`assets::episode_readiness`（缺角色绑定 / 缺参考图）；
//! - 脏节点：`shot_panel::staleness_report`（`stale_keys` / `node.detail`）；
//! - 状态词：`health` 词表（6 个词，不另造同义黑话）。
//!
//! 纯本地计算，不调外部模型、不新增依赖、只读不写库。

use crate::db::{self, Db};
use serde_json::{json, Value};
use tauri::State;

pub const FORMAT: &str = "f2studio.project_health";
pub const VERSION: u32 = 1;

/// 失分原因最多给几条（界面一屏能看完，避免刷屏）
const MAX_REASONS: usize = 12;

/// 一条失分原因（纯函数入参，便于单测）。
#[derive(Clone, Debug)]
pub struct Reason {
    /// 原因码：`step_<key>` / `stale_<key>` / `gate_*` / `no_script`
    pub code: String,
    /// 归属的五步流程（writing / casting / storyboard / shoot / compose）
    pub step: String,
    /// 一句话原因（不含同义黑话，状态词从 health 词表取）
    pub detail: String,
    /// 扣了多少分（正数，最多扣到该步权重）
    pub deduct: f64,
    /// 点这里跳到哪（工作区 key，交给前端 f2-goto 归一）
    pub goto: String,
    /// 可选：本集第几镜（点它时带到对应镜头）
    pub shot_no: Option<i64>,
}

fn num_of(v: &Value, k: &str) -> i64 {
    v.get(k).and_then(|x| x.as_i64()).or_else(|| v.get(k).and_then(|x| x.as_f64()).map(|f| f as i64)).unwrap_or(0)
}

fn text_of(v: &Value, k: &str) -> String {
    v.get(k).and_then(|x| x.as_str()).unwrap_or("").trim().to_string()
}

/// 五步流程权重（合计 100）。顺序即展示顺序，越靠后越接近成片，权重越高。
pub const STEP_WEIGHTS: [(&str, &str, f64); 5] = [
    ("writing", "编剧部 · 剧本与分镜文本", 15.0),
    ("casting", "角色与场景 · 定妆与参考", 20.0),
    ("storyboard", "分镜 · 绑定与提示词", 25.0),
    ("shoot", "拍摄 · 出图 / 配音 / 视频", 25.0),
    ("compose", "合成 · 成片与一致性", 15.0),
];

/// 步骤键 → 工作区跳转 key（与前端 `FlowStepKey` / 工作区名对齐）
pub fn step_goto(step: &str) -> &'static str {
    match step {
        "writing" => "writing",
        "casting" => "casting",
        // 分镜页承载出图 / 配音 / 生视频（「拍摄」不是一个独立工作区），统一跳分镜
        "storyboard" => "storyboard",
        "shoot" => "storyboard",
        "compose" => "compose",
        _ => "storyboard",
    }
}

fn clamp01(v: f64) -> f64 {
    if v < 0.0 {
        0.0
    } else if v > 1.0 {
        1.0
    } else {
        v
    }
}

/// 纯函数：按统计口径算健康分（0-100，保留 1 位小数）+ 失分原因清单 + 分步明细。
///
/// `stats` / `gate` / `staleness` 均直接取现有命令的返回（缺字段按 0 / 空处理）。
pub fn score_of(stats: &Value, gate: &Value, staleness: &Value) -> Value {
    let total = num_of(stats, "total"); // 本集未软删镜头数
    let scripted = num_of(stats, "scripted");
    let bound = num_of(stats, "bound");
    let cast_ready = num_of(stats, "cast_ready");
    let image_ok = num_of(stats, "image_ok");
    let image_draft = num_of(stats, "image_draft");
    let no_image = num_of(stats, "no_image");
    let audio_ok = num_of(stats, "audio_ok");
    let video_ok = num_of(stats, "video_ok");
    let can_compose = num_of(stats, "can_compose");

    let gate_unbound = (gate.get("unbound_shots").and_then(|x| x.as_array()).map(|a| a.len() as i64)).unwrap_or(0);
    let bad_chars: Vec<String> = (gate.get("characters").and_then(|x| x.as_array()))
        .map(|arr| {
            arr.iter()
                .filter(|c| c.get("ready").and_then(|x| x.as_bool()).unwrap_or(false) == false)
                .filter_map(|c| {
                    let n = text_of(c, "name");
                    if n.is_empty() {
                        None
                    } else {
                        Some(n)
                    }
                })
                .collect()
        })
        .unwrap_or_default();
    let stale_keys: Vec<String> = (staleness.get("stale_keys").and_then(|x| x.as_array()))
        .map(|arr| arr.iter().filter_map(|x| x.as_str()).map(|s| s.to_string()).collect())
        .unwrap_or_default();
    let has_compose = staleness.get("nodes").and_then(|x| x.as_array())
        .map(|arr| arr.iter().any(|n| n.get("key").map(|k| k.as_str() == Some("compose")) == Some(true) && n.get("state").map(|s| s.as_str() == Some("fresh")) == Some(true)))
        .unwrap_or(false)
        || staleness.get("compose_ok").and_then(|x| x.as_bool()).unwrap_or(false);

    // 各步「完成度」：0.0 ~ 1.0（分母为 0 时按 0，避免除零；此时该步一定进原因清单）
    let ratio = |part: i64, whole: i64| -> f64 {
        if whole <= 0 {
            0.0
        } else {
            clamp01(part as f64 / whole as f64)
        }
    };

    // ① 编剧部：本集有没有正文 + 分镜文本是否齐
    let writing_ratio = if total <= 0 {
        if scripted > 0 { 1.0 } else { 0.0 }
    } else {
        ratio(scripted, total)
    };

    // ② 角色与场景：绑定的角色是否都定妆；没绑定的镜头也归这里（跨镜一致性无从判定）
    let casting_ratio = if total <= 0 {
        0.0
    } else {
        let cast_ok = if cast_ready <= 0 { 0.0 } else { clamp01(cast_ready as f64 / total as f64) };
        let bound_ok = clamp01(bound as f64 / total as f64);
        clamp01(cast_ok * 0.6 + bound_ok * 0.4)
    };

    // ③ 分镜：镜头是否都绑了角色、是否都填了提示词（用 scripted 覆盖 bind+prompt）
    let storyboard_ratio = if total <= 0 {
        0.0
    } else {
        clamp01(bound as f64 / total as f64 * 0.5 + scripted as f64 / total as f64 * 0.5)
    };

    // ④ 拍摄：静帧（非草案）/ 配音 / 视频三项覆盖
    let shoot_ratio = if total <= 0 {
        0.0
    } else {
        let img = clamp01((image_ok as f64 + image_draft as f64 * 0.4) / total as f64);
        let aud = clamp01(audio_ok as f64 / total as f64);
        let vid = clamp01(video_ok as f64 / total as f64);
        clamp01(img * 0.4 + aud * 0.25 + vid * 0.35)
    };

    // ⑤ 合成：满足合成的镜数 + 有没有成片 + 脏节点
    let stale_hit = stale_keys.len() as f64;
    let compose_base = if total <= 0 {
        0.0
    } else {
        ratio(can_compose, total)
    };
    let compose_penalty = clamp01(stale_hit * 0.25);
    let compose_ratio = clamp01(compose_base * 0.7 + (if has_compose { 0.3 } else { 0.0 }) - compose_penalty * 0.4);

    let ratios = [
        ("writing", writing_ratio),
        ("casting", casting_ratio),
        ("storyboard", storyboard_ratio),
        ("shoot", shoot_ratio),
        ("compose", compose_ratio),
    ];

    let mut raw_score = 0.0_f64;
    let mut steps: Vec<Value> = Vec::new();
    for (key, label, weight) in STEP_WEIGHTS {
        let r = ratios.iter().find(|(k, _)| *k == key).map(|(_, v)| *v).unwrap_or(0.0);
        let earned = weight * r;
        raw_score += earned;
        steps.push(json!({
            "key": key,
            "label": label,
            "weight": weight,
            "ratio": (r * 1000.0).round() / 1000.0,
            "earned": (earned * 10.0).round() / 10.0,
            "lost": ((weight - earned) * 10.0).round() / 10.0,
        }));
    }
    let score = ((raw_score * 10.0).round() / 10.0).max(0.0).min(100.0);

    // 失分原因清单（按扣分从大到小；同分按五步顺序）
    let mut reasons: Vec<Reason> = Vec::new();
    let mut push = |code: &str, step: &str, detail: String, deduct: f64, goto: &str, shot_no: Option<i64>| {
        if deduct > 0.0 {
            reasons.push(Reason {
                code: code.to_string(),
                step: step.to_string(),
                detail,
                deduct: (deduct * 10.0).round() / 10.0,
                goto: goto.to_string(),
                shot_no,
            });
        }
    };

    if total <= 0 {
        push("no_shots", "writing", "本集还没有分镜：先写正文并拆镜头".into(), 15.0, step_goto("writing"), None);
    } else {
        let miss_script = total - scripted;
        if miss_script > 0 {
            push(
                "step_writing",
                "writing",
                format!("{} 镜的剧本文本不齐（缺景别 / 机位 / 动作 / 提示词 / 时长）", miss_script),
                15.0 * (miss_script as f64 / total as f64),
                "storyboard",
                None,
            );
        }
        let unbound_n = bound.max(0).min(total);
        let miss_bind = total - unbound_n;
        if miss_bind > 0 || gate_unbound > 0 {
            let n = miss_bind.max(gate_unbound);
            push(
                "gate_unbound",
                "casting",
                format!("缺角色绑定：{} 个镜头没绑定角色，跨镜一致性无法判定", n),
                20.0 * (n as f64 / total as f64) * 0.4,
                "storyboard",
                None,
            );
        }
        let miss_cast = total - cast_ready;
        if miss_cast > 0 {
            push(
                "gate_no_ref",
                "casting",
                format!("缺参考图：{} 个镜头的角色还没定妆", miss_cast),
                20.0 * (miss_cast as f64 / total as f64) * 0.6,
                "casting",
                None,
            );
        }
        if !bad_chars.is_empty() {
            push(
                "gate_chars",
                "casting",
                format!("{} 个角色还没就绪（缺设定 / 缺参考图）", bad_chars.len()),
                20.0 * 0.2,
                "casting",
                None,
            );
        }
        if miss_bind > 0 {
            push(
                "step_storyboard_bind",
                "storyboard",
                format!("{} 镜还没绑定角色", miss_bind),
                25.0 * (miss_bind as f64 / total as f64) * 0.5,
                "storyboard",
                None,
            );
        }
        if miss_script > 0 {
            push(
                "step_storyboard_prompt",
                "storyboard",
                format!("{} 镜的剧本文本不齐", miss_script),
                25.0 * (miss_script as f64 / total as f64) * 0.5,
                "storyboard",
                None,
            );
        }
        if no_image > 0 || image_draft > 0 {
            let n = no_image + image_draft;
            push(
                "step_shoot_image",
                "shoot",
                if image_draft > 0 {
                    format!("{} 镜缺静帧或图为草案（{} 镜无图 / {} 镜草案）", n, no_image, image_draft)
                } else {
                    format!("{} 镜还没有静帧", n)
                },
                25.0 * (n as f64 / total as f64) * 0.4,
                "storyboard",
                None,
            );
        }
        if audio_ok < total {
            let n = total - audio_ok;
            push(
                "step_shoot_audio",
                "shoot",
                format!("缺音色：{} 镜有台词但还没配音", n),
                25.0 * (n as f64 / total as f64) * 0.25,
                "storyboard",
                None,
            );
        }
        if video_ok < total {
            let n = total - video_ok;
            push(
                "step_shoot_video",
                "shoot",
                format!("缺视频：{} 镜还没有视频", n),
                25.0 * (n as f64 / total as f64) * 0.35,
                "storyboard",
                None,
            );
        }
        if can_compose < total {
            let n = total - can_compose;
            push(
                "step_compose",
                "compose",
                format!("{} 镜还不能进合成（缺静帧 / 静帧是草案 / 缺视频）", n),
                15.0 * (n as f64 / total as f64) * 0.7,
                "compose",
                None,
            );
        }
        if !stale_keys.is_empty() {
            let detail = staleness
                .get("nodes")
                .and_then(|x| x.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter(|n| n.get("state").and_then(|s| s.as_str()) == Some("stale"))
                        .filter_map(|n| n.get("detail").and_then(|d| d.as_str()))
                        .collect::<Vec<_>>()
                        .join("；")
                })
                .unwrap_or_default();
            push(
                "stale_nodes",
                "compose",
                if detail.is_empty() {
                    format!("{} 处节点已过期（上游改过）", stale_keys.len())
                } else {
                    format!("{} 处节点已过期：{}", stale_keys.len(), detail)
                },
                15.0 * stale_hit.min(4.0) * 0.075,
                "compose",
                None,
            );
        }
        if !has_compose {
            push("no_compose", "compose", "还没有成片：素材齐了再合成".into(), 15.0 * 0.3, "compose", None);
        }
    }

    // 扣分不能超过总分权重（简单封顶，保证 score 落在 0-100）
    reasons.sort_by(|a, b| b.deduct.partial_cmp(&a.deduct).unwrap_or(std::cmp::Ordering::Equal));
    reasons.truncate(MAX_REASONS);

    json!({
        "format": FORMAT,
        "version": VERSION,
        "score": score,
        "band": band_of(score),
        "steps": steps,
        "reasons": reasons.iter().map(|r| json!({
            "code": r.code,
            "step": r.step,
            "detail": r.detail,
            "deduct": r.deduct,
            "goto": r.goto,
            "shot_no": r.shot_no,
        })).collect::<Vec<Value>>(),
        "shots": {
            "total": total,
            "scripted": scripted,
            "bound": bound,
            "cast_ready": cast_ready,
            "image_ok": image_ok,
            "image_draft": image_draft,
            "no_image": no_image,
            "audio_ok": audio_ok,
            "video_ok": video_ok,
            "can_compose": can_compose,
        },
        "gate": {
            "blocked": gate.get("blocked").and_then(|x| x.as_bool()).unwrap_or(false),
            "unbound_shots": gate_unbound,
            "not_ready": gate.get("not_ready").cloned().unwrap_or(json!([])),
        },
        "stale_keys": stale_keys,
    })
}

/// 分数段：优秀 / 良好 / 待改进 / 有阻塞。
pub fn band_of(score: f64) -> &'static str {
    if score >= 90.0 {
        "优秀"
    } else if score >= 75.0 {
        "良好"
    } else if score >= 50.0 {
        "待改进"
    } else {
        "有阻塞"
    }
}

/// 命令：项目健康分（只读）。episode_id 为空时取项目下最近更新的一集。
#[tauri::command(rename_all = "snake_case")]
pub fn project_health_score(
    state: State<'_, Db>,
    project_id: Option<String>,
    episode_id: Option<String>,
) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    project_health_core(&conn, project_id.as_deref(), episode_id.as_deref())
}

/// 核心实现（命令与单测共用）。
pub fn project_health_core(
    conn: &rusqlite::Connection,
    project_id: Option<&str>,
    episode_id: Option<&str>,
) -> Result<Value, String> {
    let pid_in = project_id.unwrap_or("").trim().to_string();
    let mut eid = episode_id.unwrap_or("").trim().to_string();

    let mut project = Value::Null;
    if !pid_in.is_empty() {
        project = db::get_by_id(conn, "project", &pid_in)?;
        if project.is_null() {
            return Err("项目不存在".into());
        }
    }

    if eid.is_empty() {
        // 取本项目最近的一集（与前端默认选集同口径：updated_at 倒序）
        let mut eps: Vec<Value> = db::list(conn, "episode", Some("project_id"), if pid_in.is_empty() { None } else { Some(&pid_in) })?
            .into_iter()
            .filter(|e| text_of(e, "deleted_at").is_empty())
            .collect();
        eps.sort_by(|a, b| text_of(b, "updated_at").cmp(&text_of(a, "updated_at")));
        if let Some(first) = eps.first() {
            eid = text_of(first, "id");
        }
    }

    if eid.is_empty() {
        return Err("没有可评分的剧集：请先在编剧部新建分镜".into());
    }

    let plan = crate::shot_panel::production_plan(conn, &eid)?;
    let gate = crate::assets::episode_readiness(conn, &eid)?;
    let staleness = crate::shot_panel::staleness_report(conn, &eid)?;

    let stats = plan.get("stats").cloned().unwrap_or(json!({}));
    let mut out = score_of(&stats, &gate, &staleness);
    if let Some(obj) = out.as_object_mut() {
        obj.insert("ok".into(), json!(true));
        obj.insert("project_id".into(), json!(pid_in));
        obj.insert("episode_id".into(), json!(eid));
        obj.insert("project_title".into(), json!(text_of(&project, "title")));
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mem() -> rusqlite::Connection {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        conn.execute_batch(db::SCHEMA).unwrap();
        db::ensure_columns(&conn).unwrap();
        conn
    }

    fn stats(over: Value) -> Value {
        let mut base = json!({
            "total": 4, "scripted": 4, "bound": 4, "cast_ready": 4,
            "image_ok": 4, "image_draft": 0, "no_image": 0,
            "audio_ok": 4, "video_ok": 4, "can_compose": 4, "unbound": 0,
        });
        if let (Some(b), Some(o)) = (base.as_object_mut(), over.as_object()) {
            for (k, v) in o {
                b.insert(k.clone(), v.clone());
            }
        }
        base
    }

    fn gate(over: Value) -> Value {
        let mut base = json!({
            "ok": true,
            "episode_id": "e1",
            "project_id": "p1",
            "shot_count": 4,
            "characters": [],
            "not_ready": [],
            "unbound_shots": [],
            "blocked": false,
        });
        if let (Some(b), Some(o)) = (base.as_object_mut(), over.as_object()) {
            for (k, v) in o {
                b.insert(k.clone(), v.clone());
            }
        }
        base
    }

    fn fresh_staleness() -> Value {
        json!({
            "ok": true,
            "nodes": [
                {"key": "setting", "state": "fresh"},
                {"key": "outline", "state": "fresh"},
                {"key": "script", "state": "fresh"},
                {"key": "shots", "state": "fresh"},
                {"key": "images", "state": "fresh"},
                {"key": "videos", "state": "fresh"},
                {"key": "compose", "state": "fresh"},
            ],
            "stale_keys": [],
            "unknown_keys": [],
        })
    }

    #[test]
    fn full_score_when_everything_ready() {
        let s = score_of(&stats(json!({})), &gate(json!({})), &fresh_staleness());
        assert_eq!(s["score"], json!(100.0));
        assert_eq!(s["band"], json!("优秀"));
        assert!(s["reasons"].as_array().unwrap().is_empty(), "无缺项时不应有失分原因");
        assert_eq!(s["steps"].as_array().unwrap().len(), 5);
    }

    #[test]
    fn missing_assets_deduct_and_list_reasons_with_goto() {
        let s = score_of(
            &stats(json!({
                "scripted": 2, "bound": 2, "cast_ready": 1,
                "image_ok": 1, "no_image": 3, "video_ok": 1, "audio_ok": 2, "can_compose": 1
            })),
            &gate(json!({
                "blocked": true,
                "unbound_shots": [3, 4],
                "characters": [{"id": "c1", "name": "小林", "ready": false}],
                "not_ready": ["小林"]
            })),
            &json!({
                "nodes": [
                    {"key": "compose", "state": "stale", "detail": "镜头素材已变：成片需要重做"}
                ],
                "stale_keys": ["compose"]
            }),
        );
        let score = s["score"].as_f64().unwrap();
        assert!(score > 0.0 && score < 100.0, "有缺项时分数应在 0~100 之间，实际 {score}");
        let reasons = s["reasons"].as_array().unwrap();
        assert!(!reasons.is_empty(), "缺项应产出失分原因");
        // 每条原因都带跳转 target（goto），且扣分为正
        for r in reasons {
            assert!(!r["goto"].as_str().unwrap().is_empty(), "原因应带 goto：{}", r);
            assert!(r["deduct"].as_f64().unwrap() > 0.0, "原因应带正扣分：{}", r);
        }
        // 至少有一个原因能跳到对应步骤
        assert!(reasons.iter().any(|r| r["goto"] == json!("casting")));
        assert!(reasons.iter().any(|r| r["goto"] == json!("storyboard")));
        assert!(reasons.iter().any(|r| r["goto"] == json!("compose")));
        // 五步里「拍摄」在工作区上就是分镜页（出图 / 配音 / 生视频都在那里）
        assert!(reasons.iter().any(|r| r["step"] == json!("shoot")));
        assert!(reasons.iter().filter(|r| r["step"] == json!("shoot")).all(|r| r["goto"] == json!("storyboard")));
        // 失分原因按扣分从大到小
        let mut prev = f64::MAX;
        for r in reasons {
            let d = r["deduct"].as_f64().unwrap();
            assert!(d <= prev + 1e-9, "原因应按扣分降序");
            prev = d;
        }
    }

    #[test]
    fn empty_episode_scores_zero_with_guidance() {
        let s = score_of(
            &stats(json!({
                "total": 0, "scripted": 0, "bound": 0, "cast_ready": 0,
                "image_ok": 0, "image_draft": 0, "no_image": 0,
                "audio_ok": 0, "video_ok": 0, "can_compose": 0, "unbound": 0
            })),
            &gate(json!({"shot_count": 0})),
            &json!({"nodes": [], "stale_keys": []}),
        );
        assert_eq!(s["score"], json!(0.0));
        assert_eq!(s["band"], json!("有阻塞"));
        let reasons = s["reasons"].as_array().unwrap();
        assert!(reasons.iter().any(|r| r["code"] == json!("no_shots")));
    }

    #[test]
    fn band_of_boundaries() {
        assert_eq!(band_of(100.0), "优秀");
        assert_eq!(band_of(90.0), "优秀");
        assert_eq!(band_of(89.9), "良好");
        assert_eq!(band_of(75.0), "良好");
        assert_eq!(band_of(49.9), "有阻塞");
        assert_eq!(band_of(0.0), "有阻塞");
    }

    #[test]
    fn core_reads_real_episode_and_resolves_default_episode() {
        let conn = mem();
        conn.execute(
            "INSERT INTO project (id,title,created_at,updated_at) VALUES ('p1','测试项目','2026-01-01T00:00:00','2026-01-01T00:00:00')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO episode (id,project_id,index_no,title,created_at,updated_at) VALUES ('e1','p1',1,'第一集','2026-01-01T00:00:00','2026-01-02T00:00:00'),('e2','p1',2,'第二集','2026-01-01T00:00:00','2026-01-01T00:00:00')",
            [],
        )
        .unwrap();
        let out = project_health_core(&conn, Some("p1"), None).unwrap();
        assert_eq!(out["ok"], json!(true));
        assert_eq!(out["episode_id"], json!("e1"), "未指定集时应取最近更新的一集");
        assert_eq!(out["project_title"], json!("测试项目"));
        assert_eq!(out["score"], json!(0.0), "空集无分镜应为 0 分");
        assert!(out["reasons"].as_array().unwrap().iter().any(|r| r["code"] == json!("no_shots")));
        // 指定不存在的集报错
        assert!(project_health_core(&conn, Some("p1"), Some("no-such")).is_err());
    }
}
