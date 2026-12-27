//! G-21 时间轴编辑（最小可用版）。
//!
//! - 拖拽重排：校验镜头集合完整后批量写 `shot.index_no = 1..N`，复用既有按 index_no 排序的 compose 逻辑；
//! - 单镜时长：写 `shot.duration_sec`（0.5~30s），有配音时回报 compose 实际生效的配音口径时长；
//! - 局部重渲：给 `compose_render_core` 传 `only_shot_id`，只渲染这一镜的小片段，不覆盖整集成片。

use serde_json::{json, Value};
use std::collections::HashSet;
use tauri::State;

use crate::db::{self, Db};

/// 单镜时长上下限，与 compose 的 shot_compose_duration 同口径。
const MIN_DUR: f64 = 0.5;
const MAX_DUR: f64 = 30.0;

fn round2(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

/// 重排校验：必须是同一批镜头（不丢、不重、不夹带别集），否则拒绝。
pub fn validate_order(current: &[String], ordered: &[String]) -> Result<Vec<String>, String> {
    if current.len() != ordered.len() {
        return Err(format!(
            "重排后的镜头数不一致：原有 {} 镜，提交 {} 镜，请刷新页面后重试",
            current.len(),
            ordered.len()
        ));
    }
    let cur: HashSet<&str> = current.iter().map(|s| s.as_str()).collect();
    let new: HashSet<&str> = ordered.iter().map(|s| s.as_str()).collect();
    if cur != new || new.len() != ordered.len() {
        return Err("重排列表与这一集现有镜头不一致（有遗漏、重复或别集镜头）：请刷新页面后重试".into());
    }
    Ok(ordered.to_vec())
}

/// 单镜时长收敛：非法/NaN 回落 3s，钳在 0.5~30s，按 0.01s 取整。
pub fn clamp_duration(v: f64) -> f64 {
    if !v.is_finite() {
        return 3.0;
    }
    round2(v.clamp(MIN_DUR, MAX_DUR))
}

/// 本集在编镜头（按 index_no 升序，排除软删），与 compose 的取集口径一致。
fn episode_shot_ids(conn: &rusqlite::Connection, episode_id: &str) -> Result<Vec<(String, i64)>, String> {
    let mut rows = db::list(conn, "shot", Some("episode_id"), Some(episode_id))?;
    rows.retain(|s| s.get("deleted_at").and_then(|v| v.as_str()).unwrap_or("").trim().is_empty());
    rows.sort_by_key(|s| s.get("index_no").and_then(|v| v.as_i64()).unwrap_or(0));
    Ok(rows
        .into_iter()
        .map(|s| {
            (
                s.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                s.get("index_no").and_then(|v| v.as_i64()).unwrap_or(0),
            )
        })
        .collect())
}

/// 按提交顺序重写 index_no（1..N），返回最终顺序。
#[tauri::command(rename_all = "snake_case")]
pub fn timeline_reorder(
    state: State<'_, Db>,
    episode_id: String,
    ordered_shot_ids: Vec<String>,
) -> Result<Value, String> {
    let eid = episode_id.trim();
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    if db::get_by_id(&conn, "episode", eid)?.is_null() {
        return Err("剧集不存在，可能已被删除".into());
    }
    let current: Vec<String> = episode_shot_ids(&conn, eid)?.into_iter().map(|(id, _)| id).collect();
    let ordered = validate_order(&current, &ordered_shot_ids)?;
    let mut out = Vec::new();
    for (i, id) in ordered.iter().enumerate() {
        let no = (i + 1) as i64;
        db::upsert(&conn, "shot", &json!({ "id": id, "index_no": no }))?;
        out.push(json!({ "id": id, "index_no": no }));
    }
    crate::storage::log_line(&format!("时间轴编辑（剧集 {eid}）：拖拽重排 {} 镜", out.len()));
    Ok(json!({ "ok": true, "episode_id": eid, "order": out }))
}

/// 调整单镜时长；有配音时如实返回 compose 实际生效的配音口径时长。
#[tauri::command(rename_all = "snake_case")]
pub fn timeline_set_duration(
    state: State<'_, Db>,
    shot_id: String,
    duration_sec: f64,
) -> Result<Value, String> {
    let sid = shot_id.trim();
    let val = clamp_duration(duration_sec);
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let shot = db::get_by_id(&conn, "shot", sid)?;
    if shot.is_null() {
        return Err("镜头不存在，可能已被删除".into());
    }
    let saved = db::upsert(&conn, "shot", &json!({ "id": sid, "duration_sec": val }))?;
    let audio = shot.get("audio_duration").and_then(|v| v.as_f64());
    let ap = shot.get("audio_path").and_then(|v| v.as_str()).unwrap_or("").trim();
    let has_audio = !ap.is_empty() && std::path::Path::new(ap).exists() && audio.unwrap_or(0.0) > 0.0;
    let effective = crate::media::shot_compose_duration(if has_audio { audio } else { None }, val);
    let note = if has_audio {
        "本镜有配音：成片实际时长按配音时长 +0.15s 计算，设定的 duration_sec 在无配音时生效"
    } else {
        "按设定时长参与合成（0.5~30s）"
    };
    crate::storage::log_line(&format!(
        "时间轴编辑（镜头 {sid}）：单镜时长设为 {val}s（成片生效 {effective}s）"
    ));
    Ok(json!({
        "ok": true,
        "shot_id": sid,
        "duration_sec": val,
        "effective_sec": round2(effective),
        "note": note,
        "shot": saved,
    }))
}

/// 局部重渲：复用 compose_render_core 的整套规范化/混音/落盘逻辑，只跑这一镜，
/// 输出独立小片段，不覆盖整集成片的 episode.compose_path。
#[tauri::command(rename_all = "snake_case")]
pub async fn timeline_rerender_shot(
    app: tauri::AppHandle,
    state: State<'_, Db>,
    shot_id: String,
    width: Option<u32>,
    height: Option<u32>,
    fps: Option<u32>,
) -> Result<Value, String> {
    let sid = shot_id.trim().to_string();
    let episode_id = {
        let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
        let shot = db::get_by_id(&conn, "shot", &sid)?;
        if shot.is_null() {
            return Err("镜头不存在，可能已被删除".into());
        }
        shot.get("episode_id").and_then(|v| v.as_str()).unwrap_or("").to_string()
    };
    if episode_id.is_empty() {
        return Err("这一镜没有所属剧集，无法局部重渲".into());
    }
    let dir = crate::media::data_dir_pub(&app)?;
    let request = json!({ "kind": "compose", "episode_id": episode_id, "only_shot_id": sid });
    let task = crate::task::begin(state.inner(), "compose", Some(&episode_id), Some(&sid), None, &request)?;
    let params = crate::media::ComposeParams {
        episode_id,
        width,
        height,
        fps,
        srt_path: None,
        srt_text: None,
        bgm_path: None,
        bgm_volume: None,
        subtitle: Some(false),
        include_voice: None,
        transition: Some("cut".into()),
        subtitle_style: None,
        only_shot_id: Some(sid.clone()),
    };
    let res = crate::media::compose_render_core(state.inner(), &dir, params, Some(task.as_str())).await;
    if crate::task::is_cancelled(&task) {
        crate::task::settle_cancelled(state.inner(), &task);
    } else {
        crate::task::settle(state.inner(), &task, &res);
    }
    let mut out = res?;
    out["partial"] = json!(true);
    out["shot_id"] = json!(sid);
    out["note"] = json!("局部重渲片段不含全集字幕，整片合成时按最新时间轴统一烧录");
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reorder_accepts_same_set_and_rejects_missing_extra_or_duplicate() {
        let cur = vec!["s1".into(), "s2".into(), "s3".into()];
        assert_eq!(validate_order(&cur, &["s3".into(), "s1".into(), "s2".into()]).unwrap(),
            vec!["s3", "s1", "s2"]);
        assert!(validate_order(&cur, &["s1".into(), "s2".into()]).unwrap_err().contains("不一致"));
        assert!(validate_order(&cur, &["s1".into(), "s2".into(), "s2".into()]).unwrap_err().contains("不一致"));
        assert!(validate_order(&cur, &["s1".into(), "s2".into(), "s9".into()]).unwrap_err().contains("不一致"));
    }

    #[test]
    fn clamp_duration_bounds_and_invalid() {
        assert_eq!(clamp_duration(0.0), 0.5);
        assert_eq!(clamp_duration(99.0), 30.0);
        assert_eq!(clamp_duration(3.456), 3.46);
        assert_eq!(clamp_duration(f64::NAN), 3.0);
    }
}
