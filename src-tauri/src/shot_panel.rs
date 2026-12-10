//! P7-3 / P7-5 / P7-6：分镜页的「聚合读」与「场景绑定」。
//!
//! 设计原则（对齐 docs/STORYBOARD_REDESIGN.md §5.1）：新命令只做聚合读与计算，
//! 不引入新的写语义（唯一的写是 `shot_scene_bind` 写 `shot.scene_id`）。
//!
//! - `cast_panel`：一次请求拿到本镜角色条 + 定妆状态 + 照片墙 + 场景信息（避免 N 角色 × N 请求）；
//! - `reference_preview`：与 `refimage::build_reference_set` 同口径，把「这次出图真正会用的图」摆出来，
//!   并把被丢弃的原因、场景命中方式一并给出，再生成一张拼图供界面直接预览；
//! - `production_plan`：本集每镜的七维状态 + 缺口项 + can_compose，供本集生产向导使用；
//! - `scene_bind`：把镜头绑到具体 `location`（写 `shot.scene_id`）。

use crate::db::{self, Db};
use crate::refimage;
use rusqlite::Connection;
use serde_json::{json, Value};
use std::path::Path;
use tauri::State;

fn text(row: &Value, key: &str) -> String {
    row.get(key).and_then(|v| v.as_str()).unwrap_or("").trim().to_string()
}

fn as_i64(row: &Value, key: &str) -> i64 {
    row.get(key).and_then(|v| v.as_i64()).unwrap_or(0)
}

fn exists(p: &str) -> bool {
    !p.trim().is_empty() && Path::new(p.trim()).exists()
}

/// 一镜的 episode → project
fn project_of_shot(conn: &Connection, shot: &Value) -> Result<(String, String), String> {
    let ep_id = text(shot, "episode_id");
    if ep_id.is_empty() {
        return Ok((String::new(), String::new()));
    }
    let ep = db::get_by_id(conn, "episode", &ep_id)?;
    if ep.is_null() {
        return Ok((ep_id, String::new()));
    }
    Ok((ep_id, text(&ep, "project_id")))
}

/* ------------------------------------------------------------------ *
 * ① shot_cast_panel：角色条 / 定妆灯 / 照片墙 + 场景信息
 * ------------------------------------------------------------------ */

/// 场景信息（P7-6 口径：scene_id 优先，回退文案匹配）
fn scene_info(conn: &Connection, shot: &Value) -> Result<Value, String> {
    let bound_id = text(shot, "scene_id");
    let (hit, note) = refimage::resolve_scene(conn, shot)?;
    let mut out = json!({
        "bound": !bound_id.is_empty(),
        "scene_id": bound_id,
        "id": "",
        "name": "",
        "appearance": "",
        "atmosphere": "",
        "matched_by": "none",
        "note": note,
        "ref_path": "",
        "ref_exists": false,
        "photo_count": 0,
        "fallback": Value::Null,
    });
    if let Some(h) = hit {
        let loc = h.row;
        let lid = text(&loc, "id");
        let (cand, why) = crate::assets::reference_photos(conn, "location", &lid, &loc, 1);
        let path = cand.first().cloned().unwrap_or_default();
        let (count, _adopted) =
            crate::assets::photo_stats(conn, "location", &lid).unwrap_or((0, false));
        out = json!({
            "bound": !bound_id.is_empty(),
            "scene_id": bound_id,
            "id": lid,
            "name": text(&loc, "name"),
            "appearance": text(&loc, "appearance"),
            "atmosphere": text(&loc, "atmosphere"),
            "matched_by": h.matched_by,
            "note": "",
            "ref_path": path,
            "ref_exists": exists(&path),
            "photo_count": count,
            "fallback": why.map(|w| json!(w)).unwrap_or(Value::Null),
        });
    }
    Ok(out)
}

/// 本镜角色条：按 `character_ids` 原顺序（不做主角重排——那是参考集拼图的规则）。
pub fn cast_panel(conn: &Connection, shot_id: &str) -> Result<Value, String> {
    let sid = shot_id.trim();
    let shot = db::get_by_id(conn, "shot", sid)?;
    if shot.is_null() {
        return Err("镜头不存在，可能已被删除".into());
    }
    let (episode_id, project_id) = project_of_shot(conn, &shot)?;
    let ids = crate::assets::character_ids(&shot);

    let mut characters: Vec<Value> = Vec::new();
    let mut not_ready: Vec<String> = Vec::new();
    let mut missing_anchor: Vec<String> = Vec::new();
    for (i, id) in ids.iter().enumerate() {
        let ch = db::get_by_id(conn, "character", id)?;
        if ch.is_null() {
            characters.push(json!({
                "order": i + 1, "id": id, "name": "", "role": "", "exists": false,
                "ready": false, "prompt_ready": false, "casting_adopted": false,
                "photo_count": 0, "adopted_path": "", "missing": ["deleted"],
                "anchor": "", "anchor_len": 0, "photos": [], "ref_paths": [],
            }));
            continue;
        }
        let name = text(&ch, "name");
        let role = text(&ch, "role");
        let st = crate::assets::readiness(conn, "character", &ch)?;
        let ready = st.get("ready").and_then(|v| v.as_bool()).unwrap_or(false);
        let sheet_prompt = text(&ch, "sheet_prompt");
        let anchor = if sheet_prompt.is_empty() { text(&ch, "appearance") } else { sheet_prompt };
        if anchor.is_empty() {
            missing_anchor.push(name.clone());
        }
        if !ready {
            not_ready.push(if name.is_empty() { id.clone() } else { name.clone() });
        }
        let photos: Vec<Value> = crate::assets::photos(conn, "character", id)
            .unwrap_or_default()
            .iter()
            .map(|p| {
                json!({
                    "id": text(p, "id"),
                    "path": text(p, "path"),
                    "name": text(p, "name"),
                    "view_key": text(p, "view_key"),
                    "adopted": as_i64(p, "adopted") == 1,
                    "source": text(p, "source"),
                    "source_shot_id": text(p, "source_shot_id"),
                })
            })
            .collect();
        let ref_paths: Vec<String> = photos
            .iter()
            .map(|p| p.get("path").and_then(|v| v.as_str()).unwrap_or("").to_string())
            .filter(|s| !s.is_empty())
            .collect();
        characters.push(json!({
            "order": i + 1,
            "id": id,
            "name": name,
            "role": role,
            "exists": true,
            "ready": ready,
            "prompt_ready": st.get("prompt_ready").cloned().unwrap_or(json!(false)),
            "casting_adopted": st.get("casting_adopted").cloned().unwrap_or(json!(false)),
            "photo_count": st.get("photo_count").cloned().unwrap_or(json!(0)),
            "adopted_path": st.get("adopted_path").cloned().unwrap_or(json!("")),
            "missing": st.get("missing").cloned().unwrap_or(json!([])),
            "anchor": anchor,
            "anchor_len": anchor.chars().count(),
            "photos": photos,
            "ref_paths": ref_paths,
        }));
    }

    Ok(json!({
        "ok": true,
        "shot_id": sid,
        "index_no": shot.get("index_no").cloned().unwrap_or(json!(0)),
        "episode_id": episode_id,
        "project_id": project_id,
        "characters": characters,
        "character_count": characters.len(),
        "unbound": ids.is_empty(),
        "not_ready": not_ready,
        "missing_anchor": missing_anchor,
        "all_ready": !characters.is_empty() && not_ready.is_empty(),
        "scene": scene_info(conn, &shot)?,
    }))
}

/* ------------------------------------------------------------------ *
 * ② shot_reference_preview：这次出图真正会用的参考图 + 拼图
 * ------------------------------------------------------------------ */

/// 参考图来源口径（与 `assets::reference_photos` 一一对应，只用于界面措辞）：
/// - `adopted`：用的就是定妆照（`reference_photos` 没给回退原因）
/// - `first`：没有定妆照，回退第一张照片
/// - `legacy`：照片表里还没有这张图，回退了旧字段（casting_ref / ref_images）
/// - `none`：一张都取不到
fn used_kind(imgs: &[String], why: &Option<String>) -> &'static str {
    if imgs.is_empty() {
        return "none";
    }
    match why {
        None => "adopted",
        Some(w) if w.contains("旧字段") => "legacy",
        Some(_) => "first",
    }
}

pub fn reference_preview(store: &Db, root: &Path, shot_id: &str) -> Result<Value, String> {
    let sid = shot_id.trim();
    // 与出图完全同一条路径（同一口径的唯一真源）
    let set = refimage::build_reference_set(store, root, sid)?;

    let conn = store.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let shot = db::get_by_id(&conn, "shot", sid)?;
    if shot.is_null() {
        return Err("镜头不存在，可能已被删除".into());
    }
    let (episode_id, project_id) = project_of_shot(&conn, &shot)?;
    let ids = crate::assets::character_ids(&shot);

    let mut characters: Vec<Value> = Vec::new();
    for id in ids.iter() {
        let ch = db::get_by_id(&conn, "character", id)?;
        if ch.is_null() {
            characters.push(json!({
                "id": id, "name": "", "role": "", "ready": false,
                "used": "none", "path": "", "photos": 0, "note": "角色已删除", "in_set": false,
            }));
            continue;
        }
        let name = text(&ch, "name");
        let role = text(&ch, "role");
        let st = crate::assets::readiness(&conn, "character", &ch)?;
        let (imgs, why) = crate::assets::reference_photos(&conn, "character", id, &ch, 3);
        let used = used_kind(&imgs, &why);
        let in_set = set.labels.iter().any(|l| l == &format!("角色:{name}"));
        characters.push(json!({
            "id": id,
            "name": name,
            "role": role,
            "ready": st.get("ready").cloned().unwrap_or(json!(false)),
            "used": used,
            "path": imgs.first().cloned().unwrap_or_default(),
            "photos": imgs.len(),
            "note": why.map(|w| json!(w)).unwrap_or(Value::Null),
            "in_set": in_set,
        }));
    }

    // 场景：命中方式取 build_reference_set 的记录，取不到再看 resolve_scene 的原因
    let scene_path = set
        .paths
        .iter()
        .zip(set.labels.iter())
        .find(|(_, l)| l.starts_with("场景:"))
        .map(|(p, _)| p.clone())
        .unwrap_or_default();
    let scene_name = set
        .labels
        .iter()
        .find(|l| l.starts_with("场景:"))
        .map(|l| l.trim_start_matches("场景:").to_string())
        .unwrap_or_default();
    let scene = json!({
        "id": text(&shot, "scene_id"),
        "name": scene_name,
        "matched": if set.scene_matched_by.is_empty() { "none".to_string() } else { set.scene_matched_by.clone() },
        "path": scene_path,
        "note": if set.scene_note.is_empty() { Value::Null } else { json!(set.scene_note) },
    });

    let can_go = !set.paths.is_empty();
    let block_reason = if can_go {
        Value::Null
    } else if ids.is_empty() {
        json!("参考集为空（该镜没有关联角色，也没有命中场景）")
    } else {
        json!("参考集为空（关联角色还没有定妆图）")
    };
    // 这一镜出图会不会被标成草案（与 media::draft_reason_of 同口径：有角色却一张参考图都没有）
    let draft_reason = if !ids.is_empty() && set.paths.is_empty() {
        json!("参考待绑定")
    } else {
        Value::Null
    };

    let (sheet_path, sheet_w, sheet_h, sheet_bytes, sheet_err) =
        match refimage::build_preview_composite(root, sid, &set.paths) {
            Ok((p, w, h, b)) => (p, w, h, b, Value::Null),
            Err(e) => (String::new(), 0, 0, 0, json!(e)),
        };

    Ok(json!({
        "ok": true,
        "shot_id": sid,
        "index_no": shot.get("index_no").cloned().unwrap_or(json!(0)),
        "episode_id": episode_id,
        "project_id": project_id,
        "mode": "preview",
        "can_go": can_go,
        "block_reason": block_reason,
        "draft_reason": draft_reason,
        "characters": characters,
        "location": scene,
        "paths": set.paths,
        "labels": set.labels,
        "sheets": set.sheets,
        "dropped": set.dropped,
        "fallback": set.fallback,
        "sheet": {
            "path": sheet_path,
            "width": sheet_w,
            "height": sheet_h,
            "bytes": sheet_bytes,
            "error": sheet_err,
        },
    }))
}

/* ------------------------------------------------------------------ *
 * ③ episode_production_plan：本集每镜七维状态 + 缺口 + can_compose
 * ------------------------------------------------------------------ */

/// 单镜七维状态（纯函数，便于单测）：口径见 docs/STORYBOARD_REDESIGN.md §7.1
#[allow(clippy::too_many_arguments)]
fn shot_dims(
    description: &str,
    shot_size: &str,
    camera_position: &str,
    action: &str,
    prompt: &str,
    dialogue: &str,
    duration_sec: f64,
    lens_ok: bool,
    stale: bool,
    bound: bool,
    cast_ready: Option<bool>,
    image_draft: bool,
    video_ok: bool,
    image_ok: bool,
    audio_ok: bool,
    adopted_from_task: bool,
) -> Value {
    let required_ok = !description.is_empty()
        && !shot_size.is_empty()
        && !camera_position.is_empty()
        && !action.is_empty()
        && !prompt.is_empty()
        && duration_sec > 0.0
        && lens_ok;
    let any_field = !description.is_empty()
        || !shot_size.is_empty()
        || !action.is_empty()
        || !prompt.is_empty()
        || !dialogue.is_empty();
    let content = if stale {
        "stale"
    } else if required_ok {
        "scripted"
    } else if any_field {
        "partial"
    } else {
        "empty"
    };
    let casting = match cast_ready {
        None => "n/a",
        Some(true) => "cast_ready",
        Some(false) => "cast_missing",
    };
    let image = if !image_ok && !image_draft {
        "no_image"
    } else if image_draft {
        "image_draft"
    } else {
        "image_ok"
    };
    let audio = if dialogue.is_empty() {
        "n/a"
    } else if audio_ok {
        "audio_ok"
    } else {
        "no_audio"
    };
    json!({
        "content": content,
        "binding": if bound { "bound" } else { "unbound" },
        "casting": casting,
        "image": image,
        "adopt": if adopted_from_task { "manual" } else { "auto" },
        "audio": audio,
        "video": if video_ok { "video_ok" } else { "no_video" },
    })
}

pub fn production_plan(conn: &Connection, episode_id: &str) -> Result<Value, String> {
    let eid = episode_id.trim();
    let ep = db::get_by_id(conn, "episode", eid)?;
    if ep.is_null() {
        return Err("剧集不存在".into());
    }
    let project_id = text(&ep, "project_id");
    let ep_hash = text(&ep, "script_hash");

    let mut shots: Vec<Value> = db::list(conn, "shot", Some("episode_id"), Some(eid))?
        .into_iter()
        .filter(|s| text(s, "deleted_at").is_empty())
        .collect();
    shots.sort_by_key(|s| as_i64(s, "index_no"));

    let mut rows: Vec<Value> = Vec::new();
    let mut steps_rebind: Vec<i64> = Vec::new();
    let mut steps_anchor: Vec<String> = Vec::new();
    let mut steps_casting: Vec<String> = Vec::new();
    let mut cnt = json!({
        "total": 0, "scripted": 0, "bound": 0, "cast_ready": 0,
        "image_ok": 0, "image_draft": 0, "no_image": 0,
        "audio_ok": 0, "video_ok": 0, "can_compose": 0, "unbound": 0,
    });
    let mut need_image: Vec<i64> = Vec::new();
    let mut need_audio: Vec<i64> = Vec::new();
    let mut need_video: Vec<i64> = Vec::new();
    let mut can_compose_all = true;

    for s in &shots {
        let sid = text(s, "id");
        let idx = as_i64(s, "index_no");
        let desc = text(s, "description");
        let shot_size = text(s, "shot_size");
        let cam_pos = text(s, "camera_position");
        let action = text(s, "action");
        let prompt = text(s, "prompt");
        let dialogue = text(s, "dialogue");
        let dur = s.get("duration_sec").and_then(|v| v.as_f64()).unwrap_or(0.0);
        // 快照里有没有 image.lens：决定「scripted」还是「partial」
        let lens_ok = s
            .get("prompt_meta")
            .and_then(|v| v.as_str())
            .and_then(|raw| serde_json::from_str::<Value>(raw).ok())
            .and_then(|v| {
                v.get("image")
                    .and_then(|i| i.get("lens"))
                    .and_then(|x| x.as_str())
                    .map(|x| !x.is_empty())
            })
            .unwrap_or(false);
        let src_hash = text(s, "source_script_hash");
        let stale = !src_hash.is_empty() && !ep_hash.is_empty() && src_hash != ep_hash;
        let ids = crate::assets::character_ids(s);
        let bound = !ids.is_empty();

        // 角色就绪：任一未就绪即 cast_missing；没有角色则 n/a
        let mut cast_ready: Option<bool> = None;
        if bound {
            let mut all = true;
            for id in &ids {
                let ch = db::get_by_id(conn, "character", id)?;
                if ch.is_null() {
                    all = false;
                    continue;
                }
                let st = crate::assets::readiness(conn, "character", &ch)?;
                let name = text(&ch, "name");
                let sheet = text(&ch, "sheet_prompt");
                let anchor_ok = !sheet.is_empty() || !text(&ch, "appearance").is_empty();
                if !anchor_ok && !name.is_empty() && !steps_anchor.contains(&name) {
                    steps_anchor.push(name.clone());
                }
                if !st.get("casting_adopted").and_then(|v| v.as_bool()).unwrap_or(false)
                    && !name.is_empty()
                    && !steps_casting.contains(&name)
                {
                    steps_casting.push(name.clone());
                }
                if !st.get("ready").and_then(|v| v.as_bool()).unwrap_or(false) {
                    all = false;
                }
            }
            cast_ready = Some(all);
        }
        if !bound {
            steps_rebind.push(idx);
        }

        let ip = text(s, "image_path");
        let vp = text(s, "video_path");
        let ap = text(s, "audio_path");
        let image_ok = exists(&ip);
        let video_ok = exists(&vp);
        let audio_ok = exists(&ap);
        let is_draft = as_i64(s, "image_draft") == 1;
        let adopted_from_task = !text(s, "adopted_from_task_id").is_empty();

        let dims = shot_dims(
            &desc,
            &shot_size,
            &cam_pos,
            &action,
            &prompt,
            &dialogue,
            dur,
            lens_ok,
            stale,
            bound,
            cast_ready,
            is_draft && image_ok,
            video_ok,
            image_ok,
            audio_ok,
            adopted_from_task,
        );

        // 可进合成：与 media::compose_render 的取源逻辑同口径（有视频优先；静帧草案不参与）
        let can_compose = video_ok || (image_ok && !is_draft);
        if !can_compose {
            can_compose_all = false;
        }

        // 缺口项（人能读的一句话清单）
        let mut gaps: Vec<String> = Vec::new();
        if prompt.is_empty() {
            gaps.push("缺出图提示词".into());
        }
        if shot_size.is_empty() {
            gaps.push("缺景别".into());
        }
        if cam_pos.is_empty() {
            gaps.push("缺机位".into());
        }
        if action.is_empty() {
            gaps.push("缺动作".into());
        }
        if dur <= 0.0 {
            gaps.push("缺时长".into());
        }
        if !bound {
            gaps.push("未绑定角色".into());
        } else if cast_ready == Some(false) {
            gaps.push("角色未定妆".into());
        }
        if !image_ok && !video_ok {
            gaps.push("无静帧/无视频".into());
        } else if image_ok && is_draft && !video_ok {
            gaps.push("静帧是草案（参考待绑定）".into());
        }
        if !dialogue.is_empty() && !audio_ok && !video_ok {
            gaps.push("缺配音".into());
        }
        if !video_ok {
            gaps.push("无视频".into());
        }
        if stale {
            gaps.push("分镜已过期（正文改过）".into());
        }

        if !image_ok || (is_draft && !video_ok) {
            need_image.push(idx);
        }
        if !dialogue.is_empty() && !audio_ok && !video_ok {
            need_audio.push(idx);
        }
        if !video_ok {
            need_video.push(idx);
        }

        // 统计
        cnt["total"] = json!(as_i64(&cnt, "total") + 1);
        if dims["content"] == json!("scripted") {
            cnt["scripted"] = json!(as_i64(&cnt, "scripted") + 1);
        }
        if bound {
            cnt["bound"] = json!(as_i64(&cnt, "bound") + 1);
        } else {
            cnt["unbound"] = json!(as_i64(&cnt, "unbound") + 1);
        }
        if cast_ready == Some(true) {
            cnt["cast_ready"] = json!(as_i64(&cnt, "cast_ready") + 1);
        }
        if image_ok && !is_draft {
            cnt["image_ok"] = json!(as_i64(&cnt, "image_ok") + 1);
        } else if image_ok && is_draft {
            cnt["image_draft"] = json!(as_i64(&cnt, "image_draft") + 1);
        } else {
            cnt["no_image"] = json!(as_i64(&cnt, "no_image") + 1);
        }
        if audio_ok {
            cnt["audio_ok"] = json!(as_i64(&cnt, "audio_ok") + 1);
        }
        if video_ok {
            cnt["video_ok"] = json!(as_i64(&cnt, "video_ok") + 1);
        }
        if can_compose {
            cnt["can_compose"] = json!(as_i64(&cnt, "can_compose") + 1);
        }

        rows.push(json!({
            "shot_id": sid,
            "index_no": idx,
            "duration_sec": dur,
            "dims": dims,
            "gaps": gaps,
            "can_compose": can_compose,
            "draft_reason": if image_ok && is_draft && !video_ok { json!("参考待绑定") } else { Value::Null },
            "characters": ids,
            "scene_id": text(s, "scene_id"),
        }));
    }

    let blocked = !steps_casting.is_empty() || !steps_anchor.is_empty() || !steps_rebind.is_empty();
    let steps = json!([
        {
            "kind": "rebind",
            "label": "补齐镜头角色关联",
            "count": steps_rebind.len(),
            "blocked": false,
            "items": steps_rebind,
        },
        {
            "kind": "anchor",
            "label": "补齐角色外观锚点",
            "count": steps_anchor.len(),
            "blocked": false,
            "items": steps_anchor,
        },
        {
            "kind": "casting",
            "label": "生成并采用定妆照",
            "count": steps_casting.len(),
            "blocked": false,
            "items": steps_casting,
        },
        {
            "kind": "image",
            "label": "按镜出图",
            "count": need_image.len(),
            "blocked": !steps_casting.is_empty(),
            "reason": if steps_casting.is_empty() {
                Value::Null
            } else {
                json!(format!(
                    "有 {} 个角色未定妆，现在出的图会标「草案 · 参考待绑定」",
                    steps_casting.len()
                ))
            },
            "items": need_image,
        },
        {
            "kind": "audio",
            "label": "按镜配音",
            "count": need_audio.len(),
            "blocked": false,
            "items": need_audio,
        },
        {
            "kind": "video",
            "label": "按镜生视频",
            "count": need_video.len(),
            "blocked": false,
            "items": need_video,
        },
    ]);

    Ok(json!({
        "ok": true,
        "episode_id": eid,
        "project_id": project_id,
        "script_hash": ep_hash,
        "shots": rows,
        "stats": cnt,
        "steps": steps,
        "blocked": blocked,
        "can_compose": !rows.is_empty() && can_compose_all,
    }))
}

/* ------------------------------------------------------------------ *
 * ④ shot_scene_bind：把镜头绑到具体场景（写 shot.scene_id）
 * ------------------------------------------------------------------ */

pub fn scene_bind(conn: &Connection, shot_id: &str, location_id: &str) -> Result<Value, String> {
    let sid = shot_id.trim();
    let shot = db::get_by_id(conn, "shot", sid)?;
    if shot.is_null() {
        return Err("镜头不存在，可能已被删除".into());
    }
    let (_ep, project_id) = project_of_shot(conn, &shot)?;
    let lid = location_id.trim();

    if lid.is_empty() {
        // 显式空串 = 解绑（db::upsert 里 null 会真正清列）
        let saved = db::upsert(conn, "shot", &json!({ "id": sid, "scene_id": Value::Null }))?;
        return Ok(json!({
            "ok": true,
            "shot_id": sid,
            "scene_id": "",
            "unbound": true,
            "location": Value::Null,
            "shot_updated_at": saved.get("updated_at").cloned().unwrap_or(Value::Null),
        }));
    }

    let loc = db::get_by_id(conn, "location", lid)?;
    if loc.is_null() {
        return Err("场景不存在，可能已被删除".into());
    }
    let lpid = text(&loc, "project_id");
    if !lpid.is_empty() && !project_id.is_empty() && lpid != project_id {
        return Err(format!(
            "场景「{}」不属于本项目（scene.project_id={lpid}），不能绑定",
            text(&loc, "name")
        ));
    }

    let saved = db::upsert(conn, "shot", &json!({ "id": sid, "scene_id": lid }))?;
    let (cand, why) = crate::assets::reference_photos(conn, "location", lid, &loc, 1);
    let path = cand.first().cloned().unwrap_or_default();
    Ok(json!({
        "ok": true,
        "shot_id": sid,
        "scene_id": lid,
        "unbound": false,
        "location": {
            "id": lid,
            "name": text(&loc, "name"),
            "appearance": text(&loc, "appearance"),
            "atmosphere": text(&loc, "atmosphere"),
            "ref_path": path,
            "ref_exists": exists(&path),
            "fallback": why.map(|w| json!(w)).unwrap_or(Value::Null),
        },
        "shot_updated_at": saved.get("updated_at").cloned().unwrap_or(Value::Null),
    }))
}

/* ------------------------------------------------------------------ *
 * ⑤ 脏标记过期报告（只读）：逐节点 fresh / stale / unknown
 * ------------------------------------------------------------------ */

fn node(key: &str, label: &str, state: &str, detail: String) -> Value {
    json!({ "key": key, "label": label, "state": state, "detail": detail })
}

fn parse_snapshot(raw: &str) -> Value {
    if raw.trim().is_empty() {
        return Value::Null;
    }
    serde_json::from_str::<Value>(raw).unwrap_or(Value::Null)
}

/// 本集逐节点的过期报告（施工计划 T0-2）。
///
/// 三态语义（**指纹为 NULL 一律 unknown，绝不按「一致」兜底**）：
/// - `fresh`：上游指纹与当前值一致（或该节点是源头）
/// - `stale`：上游已变更 / 文本改过但指纹没同步 → 该节点内容可能过期，**需人工决定是否重算**
/// - `unknown`：还没有产物，或指纹缺失（老库补列后为 NULL）→ 需确认
///
/// 节点顺序：setting → outline → script → shots → images → videos → compose。
pub fn staleness_report(conn: &Connection, episode_id: &str) -> Result<Value, String> {
    let eid = episode_id.trim();
    let ep = db::get_by_id(conn, "episode", eid)?;
    if ep.is_null() {
        return Err("剧集不存在".into());
    }
    let pid = text(&ep, "project_id");
    let proj = if pid.is_empty() { Value::Null } else { db::get_by_id(conn, "project", &pid)? };

    let setting_now = if pid.is_empty() {
        String::new()
    } else {
        crate::fingerprint::project_setting_hash(conn, &pid)?
    };
    let setting_recorded = text(&proj, "setting_hash");
    let outline = text(&ep, "outline");
    let script = text(&ep, "script");
    let outline_recorded = text(&ep, "outline_hash");
    let script_recorded = text(&ep, "script_hash");
    let script_now = if script.is_empty() {
        String::new()
    } else {
        crate::fingerprint::content_hash(&script)
    };

    let mut nodes: Vec<Value> = Vec::new();

    // ① 设定（源头）
    let setting_state = if proj.is_null() {
        node("setting", "设定", "unknown", "项目不存在".into())
    } else if setting_now.is_empty() {
        node("setting", "设定", "unknown", "还没有任何设定内容".into())
    } else if setting_recorded.is_empty() {
        node(
            "setting",
            "设定",
            "unknown",
            format!("设定指纹缺失（NULL，老库补列后如此）：需人工确认一次。当前算出 {setting_now}"),
        )
    } else {
        node(
            "setting",
            "设定",
            "fresh",
            format!("设定版本 {setting_recorded}（世界/风格 + 全部角色道具场景外观的摘要）"),
        )
    };
    nodes.push(setting_state);

    // ② 大纲（← project.setting_hash 快照）
    let outline_state = if outline.is_empty() {
        node("outline", "大纲", "unknown", "还没有大纲".into())
    } else if outline_recorded.is_empty() {
        node("outline", "大纲", "unknown", "大纲指纹缺失（NULL）：不知道它是照哪一版设定写的 → 需确认".into())
    } else if setting_now.is_empty() {
        node("outline", "大纲", "unknown", "设定指纹缺失，无法判断大纲是否过期".into())
    } else if outline_recorded != setting_now {
        node(
            "outline",
            "大纲",
            "stale",
            format!("设定已变更（大纲记录 {outline_recorded} ≠ 当前 {setting_now}）：大纲可能需要重做"),
        )
    } else {
        node("outline", "大纲", "fresh", format!("与设定版本一致（{outline_recorded}）"))
    };
    nodes.push(outline_state);

    // ③ 正文（自指纹；正文是分镜的上游）
    let script_state = if script.is_empty() {
        node("script", "正文", "unknown", "还没有正文".into())
    } else if script_recorded.is_empty() {
        node("script", "正文", "unknown", "正文指纹缺失（NULL）：需确认正文改没改".into())
    } else if script_now != script_recorded {
        node(
            "script",
            "正文",
            "stale",
            format!("正文改过但指纹没同步（记录 {script_recorded} ≠ 当前 {script_now}）：分镜需要重做"),
        )
    } else {
        node(
            "script",
            "正文",
            "fresh",
            format!("正文指纹一致（{script_recorded}）；大纲改写这一跳没有独立快照，改过大纲请人工确认"),
        )
    };
    nodes.push(script_state);

    // 镜头清单（活着的）
    let mut shots: Vec<Value> = db::list(conn, "shot", Some("episode_id"), Some(eid))?
        .into_iter()
        .filter(|s| text(s, "deleted_at").is_empty())
        .collect();
    shots.sort_by_key(|s| as_i64(s, "index_no"));

    // ④ 分镜（← episode.script_hash + 角色外观快照）
    let shots_state = if shots.is_empty() {
        node("shots", "分镜", "unknown", "还没有分镜".into())
    } else {
        let mut stale: Vec<String> = Vec::new();
        let mut unknown: Vec<String> = Vec::new();
        for s in &shots {
            let idx = as_i64(s, "index_no");
            let src = text(s, "source_script_hash");
            if script_recorded.is_empty() {
                unknown.push(format!("第{idx}镜正文指纹缺失"));
            } else if src.is_empty() {
                unknown.push(format!("第{idx}镜没有正文指纹（NULL）"));
            } else if src != script_now {
                stale.push(format!("第{idx}镜基于旧正文"));
            }
            let meta = parse_snapshot(&text(s, "prompt_meta"));
            let recorded_app = meta.get("appearance_hash").and_then(|v| v.as_str()).unwrap_or("");
            let (_, app_now, _) = crate::fingerprint::shot_param_hashes(conn, s, "");
            if recorded_app.is_empty() {
                unknown.push(format!("第{idx}镜外观快照缺失"));
            } else if recorded_app != app_now {
                stale.push(format!("第{idx}镜角色外观已变"));
            }
        }
        let brief = |v: &Vec<String>| v.iter().take(5).cloned().collect::<Vec<_>>().join("；");
        if !stale.is_empty() {
            node("shots", "分镜", "stale", format!("{} 处过期：{}{}", stale.len(), brief(&stale), if stale.len() > 5 { " …" } else { "" }))
        } else if !unknown.is_empty() {
            node("shots", "分镜", "unknown", format!("{} 处无法判定：{}{}", unknown.len(), brief(&unknown), if unknown.len() > 5 { " …" } else { "" }))
        } else {
            node("shots", "分镜", "fresh", format!("{} 镜与当前正文/外观一致", shots.len()))
        }
    };
    nodes.push(shots_state);

    // ⑤ 静帧（← shot_assets.params_snapshot 里的 anchor/appearance/prompt 三段指纹）
    let with_image: Vec<&Value> = shots.iter().filter(|s| !text(s, "image_path").is_empty()).collect();
    let images_state = if with_image.is_empty() {
        node("images", "静帧", "unknown", "还没有静帧".into())
    } else {
        let mut stale: Vec<String> = Vec::new();
        let mut unknown: Vec<String> = Vec::new();
        for s in &with_image {
            let idx = as_i64(s, "index_no");
            let sid = text(s, "id");
            let adopted = db::list(conn, "shot_assets", Some("shot_id"), Some(&sid))
                .unwrap_or_default()
                .into_iter()
                .find(|a| text(a, "kind") == "image" && as_i64(a, "adopted") == 1);
            let Some(asset) = adopted else {
                unknown.push(format!("第{idx}镜的静帧不在候选里（老数据）"));
                continue;
            };
            let snap = parse_snapshot(&text(&asset, "params_snapshot"));
            let rec_anchor = snap.get("anchor_hash").and_then(|v| v.as_str()).unwrap_or("");
            let rec_app = snap.get("appearance_hash").and_then(|v| v.as_str()).unwrap_or("");
            let rec_prompt = snap.get("prompt_hash").and_then(|v| v.as_str()).unwrap_or("");
            if rec_anchor.is_empty() || rec_app.is_empty() || rec_prompt.is_empty() {
                unknown.push(format!("第{idx}镜的出图快照缺指纹（NULL）"));
                continue;
            }
            let prompt_used = text(&asset, "prompt");
            let (anchor_now, app_now, _) = crate::fingerprint::shot_param_hashes(conn, s, "");
            let prompt_ok = crate::fingerprint::content_hash(&prompt_used) == rec_prompt;
            if rec_anchor != anchor_now {
                stale.push(format!("第{idx}镜锚点已改"));
            } else if rec_app != app_now {
                stale.push(format!("第{idx}镜外观已改"));
            } else if !prompt_ok {
                stale.push(format!("第{idx}镜提示词与出图时不一致"));
            }
        }
        let brief = |v: &Vec<String>| v.iter().take(5).cloned().collect::<Vec<_>>().join("；");
        if !stale.is_empty() {
            node("images", "静帧", "stale", format!("{} 处过期：{}{}", stale.len(), brief(&stale), if stale.len() > 5 { " …" } else { "" }))
        } else if !unknown.is_empty() {
            node("images", "静帧", "unknown", format!("{} 处无法判定：{}{}", unknown.len(), brief(&unknown), if unknown.len() > 5 { " …" } else { "" }))
        } else {
            node("images", "静帧", "fresh", format!("{} 张静帧与当前锚点/外观/提示词一致", with_image.len()))
        }
    };
    nodes.push(images_state);

    // ⑥ 视频（← 源静帧 size+mtime）
    let with_video: Vec<&Value> = shots.iter().filter(|s| !text(s, "video_path").is_empty()).collect();
    let videos_state = if with_video.is_empty() {
        node("videos", "视频", "unknown", "还没有视频".into())
    } else {
        let mut stale: Vec<String> = Vec::new();
        let mut unknown: Vec<String> = Vec::new();
        for s in &with_video {
            let idx = as_i64(s, "index_no");
            let rec = text(s, "video_source_hash");
            let src = text(s, "image_path");
            if rec.is_empty() {
                unknown.push(format!("第{idx}镜视频指纹缺失（NULL）"));
                continue;
            }
            if src.is_empty() {
                unknown.push(format!("第{idx}镜源静帧已不存在，无法比对"));
                continue;
            }
            match crate::fingerprint::file_stamp_hash(&src) {
                Some(now) if now != rec => stale.push(format!("第{idx}镜源静帧已更换")),
                Some(_) => {}
                None => unknown.push(format!("第{idx}镜源静帧文件缺失")),
            }
        }
        let brief = |v: &Vec<String>| v.iter().take(5).cloned().collect::<Vec<_>>().join("；");
        if !stale.is_empty() {
            node("videos", "视频", "stale", format!("{} 处过期：{}{}", stale.len(), brief(&stale), if stale.len() > 5 { " …" } else { "" }))
        } else if !unknown.is_empty() {
            node("videos", "视频", "unknown", format!("{} 处无法判定：{}{}", unknown.len(), brief(&unknown), if unknown.len() > 5 { " …" } else { "" }))
        } else {
            node("videos", "视频", "fresh", format!("{} 条视频与各自源静帧一致", with_video.len()))
        }
    };
    nodes.push(videos_state);

    // ⑦ 成片（← episode.compose_hash）
    let compose_path = text(&ep, "compose_path");
    let compose_recorded = text(&ep, "compose_hash");
    let compose_now = crate::fingerprint::episode_compose_hash(conn, eid).unwrap_or_default();
    let compose_state = if compose_path.is_empty() {
        node("compose", "成片", "unknown", "还没有成片".into())
    } else if compose_recorded.is_empty() {
        node("compose", "成片", "unknown", "成片指纹缺失（NULL）：需确认素材是否变过".into())
    } else if compose_recorded != compose_now {
        node(
            "compose",
            "成片",
            "stale",
            format!("镜头素材已变（记录 {compose_recorded} ≠ 当前 {compose_now}）：成片需要重做"),
        )
    } else {
        node("compose", "成片", "fresh", format!("与当前素材一致（{compose_recorded}）"))
    };
    nodes.push(compose_state);

    let count = |st: &str| nodes.iter().filter(|n| n["state"] == json!(st)).count();
    Ok(json!({
        "ok": true,
        "episode_id": eid,
        "project_id": pid,
        "checked_at": chrono::Local::now().format("%Y-%m-%dT%H:%M:%S").to_string(),
        "nodes": nodes,
        "summary": {
            "fresh": count("fresh"),
            "stale": count("stale"),
            "unknown": count("unknown"),
        },
        "stale_keys": nodes.iter().filter(|n| n["state"] == json!("stale")).map(|n| n["key"].clone()).collect::<Vec<Value>>(),
        "unknown_keys": nodes.iter().filter(|n| n["state"] == json!("unknown")).map(|n| n["key"].clone()).collect::<Vec<Value>>(),
    }))
}

/* ------------------------------------------------------------------ *
 * Tauri 命令壳
 * ------------------------------------------------------------------ */

/// 本镜角色条 / 定妆灯 / 照片墙 + 场景信息（只读聚合）
#[tauri::command(rename_all = "snake_case")]
pub fn shot_cast_panel(state: State<'_, Db>, shot_id: String) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    cast_panel(&conn, &shot_id)
}

/// 参考集预览：这次出图真正会用的图 + 丢弃原因 + 预览拼图（只读，不写库）
#[tauri::command(rename_all = "snake_case")]
pub fn shot_reference_preview(
    app: tauri::AppHandle,
    state: State<'_, Db>,
    shot_id: String,
) -> Result<Value, String> {
    let root = crate::media::data_dir_pub(&app)?;
    reference_preview(state.inner(), &root, &shot_id)
}

/// 本集生产向导：每镜七维状态 + 缺口 + can_compose（只读）
#[tauri::command(rename_all = "snake_case")]
pub fn episode_production_plan(state: State<'_, Db>, episode_id: String) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    production_plan(&conn, &episode_id)
}

/// 脏标记过期报告（只读）：本集逐节点 fresh / stale / unknown
#[tauri::command(rename_all = "snake_case")]
pub fn episode_staleness_report(state: State<'_, Db>, episode_id: String) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    staleness_report(&conn, &episode_id)
}

/// 场景绑定：写 `shot.scene_id`（传空串 = 解绑）
#[tauri::command(rename_all = "snake_case")]
pub fn shot_scene_bind(
    state: State<'_, Db>,
    shot_id: String,
    location_id: String,
) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    scene_bind(&conn, &shot_id, &location_id)
}

/* ------------------------------------------------------------------ *
 * 单测
 * ------------------------------------------------------------------ */

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::Connection;

    /// 用真实文件 + `db::open`：走 SCHEMA + ensure_columns 的完整迁移，
    /// 这样 `episode.script_hash` 这类「补列才有」的字段在单测里也存在（内存库只有初始 SCHEMA）。
    fn tmp(tag: &str) -> Connection {
        let dir = std::env::temp_dir().join(format!("f2_shot_panel_{}_{tag}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("project.db");
        let _ = std::fs::remove_file(&p);
        db::open(&p).unwrap()
    }

    fn seed(conn: &Connection) -> (String, String, String) {
        let p = db::upsert(conn, "project", &json!({ "title": "测试", "style_prompt": "厚涂" })).unwrap();
        let pid = p["id"].as_str().unwrap().to_string();
        let e = db::upsert(
            conn,
            "episode",
            &json!({ "project_id": pid, "index_no": 1, "title": "第一集", "script_hash": "h1" }),
        )
        .unwrap();
        let eid = e["id"].as_str().unwrap().to_string();
        let l = db::upsert(
            conn,
            "location",
            &json!({ "project_id": pid, "name": "山门", "appearance": "青石阶", "atmosphere": "夜雨，雾气" }),
        )
        .unwrap();
        let lid = l["id"].as_str().unwrap().to_string();
        (pid, eid, lid)
    }

    #[test]
    fn cast_panel_keeps_character_order_and_scene() {
        let conn = tmp("cast");
        let (pid, eid, lid) = seed(&conn);
        let a = db::upsert(
            &conn,
            "character",
            &json!({ "project_id": pid, "name": "林渡", "role": "配角", "sheet_prompt": "窄长脸，单眼皮" }),
        )
        .unwrap();
        let b = db::upsert(
            &conn,
            "character",
            &json!({ "project_id": pid, "name": "陈小满", "role": "主角", "sheet_prompt": "圆脸，梨涡" }),
        )
        .unwrap();
        let ids = json!([a["id"], b["id"]]).to_string();
        let sh = db::upsert(
            &conn,
            "shot",
            &json!({ "episode_id": eid, "index_no": 1, "description": "雨夜山门", "character_ids": ids, "scene_id": lid }),
        )
        .unwrap();
        let sid = sh["id"].as_str().unwrap().to_string();

        let panel = cast_panel(&conn, &sid).unwrap();
        assert_eq!(panel["project_id"], json!(pid));
        let names: Vec<String> = panel["characters"]
            .as_array()
            .unwrap()
            .iter()
            .map(|c| c["name"].as_str().unwrap().to_string())
            .collect();
        // 顺序与 character_ids 一致（不是主角优先）
        assert_eq!(names, vec!["林渡".to_string(), "陈小满".to_string()]);
        // 没有定妆照 → 未就绪，且 missing 里含 casting
        assert_eq!(panel["characters"][0]["ready"], json!(false));
        assert!(panel["characters"][0]["missing"]
            .as_array()
            .unwrap()
            .iter()
            .any(|m| m == "casting"));
        // 场景走 scene_id 命中
        assert_eq!(panel["scene"]["matched_by"], json!("scene_id"));
        assert_eq!(panel["scene"]["name"], json!("山门"));
        assert_eq!(panel["all_ready"], json!(false));
        assert_eq!(panel["characters"][0]["anchor_len"], json!("窄长脸，单眼皮".chars().count()));
    }

    #[test]
    fn reference_preview_reports_empty_set_and_block_reason() {
        let store = Db(std::sync::Mutex::new(tmp("preview")));
        let root = std::env::temp_dir().join("f2_shot_panel_root");
        std::fs::create_dir_all(&root).unwrap();
        let sid = {
            let conn = store.0.lock().unwrap();
            let (pid, eid, _lid) = seed(&conn);
            let c = db::upsert(
                &conn,
                "character",
                &json!({ "project_id": pid, "name": "林渡", "sheet_prompt": "窄长脸" }),
            )
            .unwrap();
            let sh = db::upsert(
                &conn,
                "shot",
                &json!({
                    "episode_id": eid,
                    "index_no": 2,
                    "description": "雨夜山门",
                    "character_ids": json!([c["id"]]).to_string(),
                }),
            )
            .unwrap();
            sh["id"].as_str().unwrap().to_string()
        };

        let prev = reference_preview(&store, &root, &sid).unwrap();
        assert_eq!(prev["can_go"], json!(false));
        assert_eq!(prev["block_reason"], json!("参考集为空（关联角色还没有定妆图）"));
        assert_eq!(prev["draft_reason"], json!("参考待绑定"));
        assert_eq!(prev["characters"][0]["used"], json!("none"));
        assert!(prev["paths"].as_array().unwrap().is_empty());
        assert!(prev["dropped"]
            .as_array()
            .unwrap()
            .iter()
            .any(|d| d.as_str().unwrap().contains("还没有定妆图")));
        // 没有图就不生成拼图，但要给出原因而不是报错
        assert_eq!(prev["sheet"]["path"], json!(""));
        assert!(prev["sheet"]["error"].is_string());
    }

    #[test]
    fn production_plan_marks_seven_dims_and_gaps() {
        let conn = tmp("plan");
        let (_pid, eid, _lid) = seed(&conn);
        let sh = db::upsert(
            &conn,
            "shot",
            &json!({
                "episode_id": eid,
                "index_no": 1,
                "description": "雨夜",
                "shot_size": "中景",
                "camera_position": "平视正面",
                "action": "跨上石阶",
                "prompt": "写实电影感，雨夜山门",
                "dialogue": "这雨下得",
                "duration_sec": 5,
                "source_script_hash": "h1",
            }),
        )
        .unwrap();
        let sid = sh["id"].as_str().unwrap().to_string();
        let plan = production_plan(&conn, &eid).unwrap();
        assert_eq!(plan["stats"]["total"], json!(1));
        let row = &plan["shots"][0];
        assert_eq!(row["shot_id"], json!(sid));
        // 七个维度全在
        for k in ["content", "binding", "casting", "image", "adopt", "audio", "video"] {
            assert!(row["dims"].get(k).is_some(), "缺少维度 {k}");
        }
        assert_eq!(row["dims"]["binding"], json!("unbound"));
        assert_eq!(row["dims"]["casting"], json!("n/a"));
        assert_eq!(row["dims"]["image"], json!("no_image"));
        assert_eq!(row["dims"]["audio"], json!("no_audio"));
        assert_eq!(row["dims"]["video"], json!("no_video"));
        assert_eq!(row["can_compose"], json!(false));
        assert_eq!(plan["can_compose"], json!(false));
        // 未绑定 → rebind 步骤计数 1；无图/无视频 → image/video 步骤也有计数
        assert_eq!(plan["steps"][0]["count"], json!(1));
        assert_eq!(plan["steps"][3]["count"], json!(1));
        assert!(row["gaps"].as_array().unwrap().iter().any(|g| g == "未绑定角色"));
    }

    #[test]
    fn scene_bind_writes_and_unbinds_scene_id() {
        let conn = tmp("bind");
        let (_pid, eid, lid) = seed(&conn);
        let sh = db::upsert(
            &conn,
            "shot",
            &json!({ "episode_id": eid, "index_no": 1, "description": "雨夜山门" }),
        )
        .unwrap();
        let sid = sh["id"].as_str().unwrap().to_string();

        let r = scene_bind(&conn, &sid, &lid).unwrap();
        assert_eq!(r["scene_id"], json!(lid));
        let shot = db::get_by_id(&conn, "shot", &sid).unwrap();
        assert_eq!(shot["scene_id"], json!(lid));

        // 解绑
        let r2 = scene_bind(&conn, &sid, "").unwrap();
        assert_eq!(r2["unbound"], json!(true));
        let shot2 = db::get_by_id(&conn, "shot", &sid).unwrap();
        assert!(shot2["scene_id"].is_null());
    }

    /* ---------------- T0-2 脏标记过期报告 ---------------- */

    fn seed_scripted(conn: &Connection, script: &str) -> (String, String, String) {
        let (pid, eid, _lid) = seed(conn);
        let ch = db::upsert(
            conn,
            "character",
            &json!({ "project_id": pid, "name": "林渡", "sheet_prompt": "窄长脸，单眼皮" }),
        )
        .unwrap();
        let cid = ch["id"].as_str().unwrap().to_string();
        // 正文：写 script 时 upsert 钩子会同步 episode.script_hash
        db::upsert(
            conn,
            "episode",
            &json!({ "id": eid, "outline": "第一集大纲：雨夜送餐", "script": script }),
        )
        .unwrap();
        let sh = db::upsert(
            conn,
            "shot",
            &json!({
                "episode_id": eid,
                "index_no": 1,
                "description": "雨夜山门",
                "image_path": "",
                "character_ids": json!([cid]).to_string(),
                "source_script_hash": crate::fingerprint::content_hash(script),
            }),
        )
        .unwrap();
        (pid, eid, sh["id"].as_str().unwrap().to_string())
    }

    /// ⑤-1：改剧本后 → 分镜判 stale
    #[test]
    fn staleness_report_marks_shots_stale_after_script_change() {
        let conn = tmp("stale_script");
        let (_pid, eid, _sid) = seed_scripted(&conn, "雨夜，林渡停在门口。");
        let before = staleness_report(&conn, &eid).unwrap();
        let shots_before = before["nodes"]
            .as_array()
            .unwrap()
            .iter()
            .find(|n| n["key"] == json!("shots"))
            .unwrap();
        assert_eq!(shots_before["state"], json!("fresh"), "改剧本前分镜应当是 fresh：{shots_before}");

        // 改一句正文：钩子会同步 episode.script_hash，但镜头的 source_script_hash 不变
        db::upsert(&conn, "episode", &json!({ "id": eid, "script": "雨夜，林渡停在门口，忽然抬头。" })).unwrap();
        let after = staleness_report(&conn, &eid).unwrap();
        let nodes = after["nodes"].as_array().unwrap();
        let script_node = nodes.iter().find(|n| n["key"] == json!("script")).unwrap();
        let shots_after = nodes.iter().find(|n| n["key"] == json!("shots")).unwrap();
        assert_eq!(script_node["state"], json!("fresh"), "正文指纹与文本一致：{script_node}");
        assert_eq!(shots_after["state"], json!("stale"), "正文改了，分镜必须判过期：{shots_after}");
        assert!(after["stale_keys"].as_array().unwrap().iter().any(|k| k == "shots"));
    }

    /// ⑤-2：改角色外观后 → 分镜与静帧都判 stale
    #[test]
    fn staleness_report_marks_images_and_shots_stale_after_appearance_change() {
        let conn = tmp("stale_appearance");
        let (pid, eid, sid) = seed_scripted(&conn, "雨夜，林渡停在门口。");
        // 造一张「照当前锚点/外观/提示词画出来的」静帧候选
        let shot = db::get_by_id(&conn, "shot", &sid).unwrap();
        let prompt_used = "写实电影感，雨夜山门，林渡，窄长脸，单眼皮";
        let (anchor_hash, appearance_hash, prompt_hash) =
            crate::fingerprint::shot_param_hashes(&conn, &shot, prompt_used);
        db::upsert(
            &conn,
            "shot_assets",
            &json!({
                "shot_id": sid,
                "kind": "image",
                "path": "F:/tmp/not-real.jpg",
                "adopted": 1,
                "prompt": prompt_used,
                "params_snapshot": json!({
                    "model": "m", "size": "1024x1024", "provider": "p",
                    "anchor_hash": anchor_hash,
                    "appearance_hash": appearance_hash,
                    "prompt_hash": prompt_hash,
                }).to_string(),
            }),
        )
        .unwrap();
        db::upsert(&conn, "shot", &json!({ "id": sid, "image_path": "F:/tmp/not-real.jpg" })).unwrap();

        let before = staleness_report(&conn, &eid).unwrap();
        let state_of = |rep: &Value, key: &str| -> String {
            rep["nodes"]
                .as_array()
                .unwrap()
                .iter()
                .find(|n| n["key"] == json!(key))
                .map(|n| n["state"].as_str().unwrap_or("").to_string())
                .unwrap_or_default()
        };
        assert_eq!(state_of(&before, "shots"), "fresh", "改外观前分镜应 fresh：{before}");
        assert_eq!(state_of(&before, "images"), "fresh", "改外观前静帧应 fresh：{before}");

        // 改角色外观（锚点原句）
        let ch = db::list(&conn, "character", Some("project_id"), Some(&pid)).unwrap();
        let cid = ch[0]["id"].as_str().unwrap().to_string();
        db::upsert(
            &conn,
            "character",
            &json!({ "id": cid, "sheet_prompt": "圆脸，梨涡，短发" }),
        )
        .unwrap();

        let after = staleness_report(&conn, &eid).unwrap();
        assert_eq!(state_of(&after, "shots"), "stale", "外观改了分镜必须判过期：{after}");
        assert_eq!(state_of(&after, "images"), "stale", "外观改了静帧必须判过期：{after}");
    }

    /// ⑤-3：指纹为 NULL → 一律 unknown（未知 / 需确认），绝不按一致兜底
    #[test]
    fn staleness_report_returns_unknown_for_null_fingerprints() {
        let conn = tmp("stale_null");
        let (_pid, eid, sid) = seed_scripted(&conn, "雨夜，林渡停在门口。");
        // 老库形态：产物都在，但指纹列是 NULL（ensure_columns 补列后就是这样）
        conn.execute_batch(&format!(
            "UPDATE project SET setting_hash = NULL;
             UPDATE episode SET outline_hash = NULL, script_hash = NULL,
                    compose_path = 'F:/tmp/old.mp4', compose_hash = NULL WHERE id = '{eid}';
             UPDATE shot SET source_script_hash = NULL, prompt_meta = NULL,
                    image_path = 'F:/tmp/old.jpg', video_source_hash = NULL WHERE id = '{sid}';"
        ))
        .unwrap();

        let rep = staleness_report(&conn, &eid).unwrap();
        let state_of = |key: &str| -> String {
            rep["nodes"]
                .as_array()
                .unwrap()
                .iter()
                .find(|n| n["key"] == json!(key))
                .map(|n| n["state"].as_str().unwrap_or("").to_string())
                .unwrap_or_default()
        };
        for key in ["setting", "outline", "script", "shots", "images", "compose"] {
            assert_eq!(state_of(key), "unknown", "NULL 指纹必须判 unknown：{key} → {}", state_of(key));
        }
        assert!(rep["summary"]["unknown"].as_i64().unwrap() >= 6);
        // detail 里要明确写出「需确认」，别让用户以为一致
        let outline = rep["nodes"]
            .as_array()
            .unwrap()
            .iter()
            .find(|n| n["key"] == json!("outline"))
            .unwrap();
        assert!(
            outline["detail"].as_str().unwrap().contains("需确认"),
            "大纲节点应提示需确认：{}",
            outline["detail"]
        );
    }

    #[test]
    fn scene_id_wins_over_text_matching() {
        let conn = tmp("match");
        let (pid, eid, lid) = seed(&conn);
        // 再造一个「名字出现在描述里但没绑」的场景，验证 scene_id 优先
        db::upsert(
            &conn,
            "location",
            &json!({ "project_id": pid, "name": "麻辣烫店", "atmosphere": "霓虹" }),
        )
        .unwrap();
        let sh = db::upsert(
            &conn,
            "shot",
            &json!({ "episode_id": eid, "index_no": 1,
                     "description": "麻辣烫店门口，雨丝斜着打，保温箱侧壁亮着码", "scene_id": lid }),
        )
        .unwrap();
        let sid = sh["id"].as_str().unwrap().to_string();
        let shot = db::get_by_id(&conn, "shot", &sid).unwrap();
        let (hit, note) = refimage::resolve_scene(&conn, &shot).unwrap();
        assert_eq!(note, "");
        assert_eq!(hit.unwrap().matched_by, "scene_id");

        // 清掉 scene_id → 回退文案匹配
        db::upsert(&conn, "shot", &json!({ "id": sid, "scene_id": Value::Null })).unwrap();
        let shot2 = db::get_by_id(&conn, "shot", &sid).unwrap();
        let (hit2, _) = refimage::resolve_scene(&conn, &shot2).unwrap();
        let h2 = hit2.unwrap();
        assert_eq!(h2.matched_by, "name");
        assert_eq!(h2.row["name"], json!("麻辣烫店"));
    }
}