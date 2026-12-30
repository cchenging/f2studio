//! 角色音色资产：voice_profile 的解析与增删改。
//!
//! 优先级（P5-a）：镜头关联角色的 adopted 音色 → 项目默认音色 → 全局参数。
//! 返回值里的 `source` 会一路透到前端与任务记录，避免"这个声音到底是谁的"说不清。
use crate::db::{self, Db};
use serde_json::{json, Value};
use tauri::State;

/// 一次配音实际选中的音色
#[derive(Default, Clone, Debug)]
pub struct VoicePick {
    pub provider_id: Option<String>,
    pub voice: Option<String>,
    pub rate: Option<f64>,
    /// G-20：音高与情绪基线（有则下发，无则明示不支持，绝不自作主张塞进请求）
    pub pitch: Option<f64>,
    pub emotion: Option<String>,
    /// character / project_default / global / explicit
    pub source: String,
    /// 角色名（source=character 时给出，供界面显示）
    pub character_name: String,
    /// G-20 分轨：该音色绑定的角色 id（用于逐句留痕）
    pub character_id: Option<String>,
}

/// 把一条 adopted 音色行转成 VoicePick（pitch/emotion 一并带出，供表达参数下发）。
fn pick_of(p: &Value, source: &str, name: String) -> VoicePick {
    VoicePick {
        provider_id: p.get("provider_id").and_then(|v| v.as_str()).map(|s| s.to_string()),
        voice: p.get("voice").and_then(|v| v.as_str()).map(|s| s.to_string()),
        rate: p.get("rate").and_then(|v| v.as_f64()),
        pitch: p.get("pitch").and_then(|v| v.as_f64()),
        emotion: p
            .get("emotion")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string()),
        source: source.to_string(),
        character_name: name,
        character_id: p.get("character_id").and_then(|v| v.as_str()).map(str::trim).filter(|s| !s.is_empty()).map(|s| s.to_string()),
    }
}

/// 该项目的语音通道是否声明了情绪/语气参数能力（voice_resolve 给界面用）。
pub fn expression_support_for(conn: &rusqlite::Connection, provider_id: Option<&str>) -> crate::voiceexpr::ExpressionSupport {
    let extra = provider_id
        .and_then(|id| db::get_by_id(conn, "provider_config", id.trim()).ok())
        .and_then(|r| r.get("extra").and_then(|v| v.as_str()).map(|s| s.to_string()))
        .unwrap_or_default();
    crate::voiceexpr::expression_support(&extra)
}

fn adopted_profile(conn: &rusqlite::Connection, character_id: Option<&str>, project_id: Option<&str>) -> Option<Value> {
    let rows = db::list(conn, "voice_profile", None, None).ok()?;
    let mut hit: Option<Value> = None;
    for r in rows {
        if r.get("adopted").and_then(|v| v.as_i64()).unwrap_or(0) != 1 {
            continue;
        }
        if r.get("deleted_at").and_then(|v| v.as_str()).map(|s| !s.trim().is_empty()).unwrap_or(false) {
            continue;
        }
        let cid = r.get("character_id").and_then(|v| v.as_str()).unwrap_or("").trim();
        let pid = r.get("project_id").and_then(|v| v.as_str()).unwrap_or("").trim();
        match character_id {
            Some(want) if !want.trim().is_empty() => {
                // 先找角色专属
                if cid == want.trim() {
                    return Some(r);
                }
            }
            _ => {}
        }
        if cid.is_empty() {
            // 项目默认：project_id 匹配，或全局（project_id 为空）
            if let Some(p) = project_id {
                if !p.trim().is_empty() && pid == p.trim() {
                    hit = hit.or(Some(r.clone()));
                    continue;
                }
            }
            if pid.is_empty() {
                hit = hit.or(Some(r));
            }
        }
    }
    hit
}

/// 解析某个镜头这次该用谁的音色。
pub fn resolve_for_shot(
    conn: &rusqlite::Connection,
    shot_id: Option<&str>,
    explicit_voice: Option<&str>,
    explicit_provider: Option<&str>,
) -> VoicePick {
    // 1) 调用方显式指定优先（试听、单镜覆盖场景）
    if let Some(v) = explicit_voice.map(str::trim).filter(|s| !s.is_empty()) {
        return VoicePick {
            provider_id: explicit_provider.map(|s| s.to_string()),
            voice: Some(v.to_string()),
            rate: None,
            pitch: None,
            emotion: None,
            source: "explicit".into(),
            character_name: String::new(),
            character_id: None,
        };
    }

    // 2) 镜头关联角色的 adopted 音色
    let mut project_id = String::new();
    let mut char_ids: Vec<String> = Vec::new();
    if let Some(sid) = shot_id.map(str::trim).filter(|s| !s.is_empty()) {
        if let Ok(shot) = db::get_by_id(conn, "shot", sid) {
            if !shot.is_null() {
                let ep_id = shot.get("episode_id").and_then(|v| v.as_str()).unwrap_or("");
                if let Ok(ep) = db::get_by_id(conn, "episode", ep_id) {
                    project_id = ep.get("project_id").and_then(|v| v.as_str()).unwrap_or("").to_string();
                }
                if let Ok(v) = serde_json::from_str::<Value>(
                    shot.get("character_ids").and_then(|v| v.as_str()).unwrap_or("[]"),
                ) {
                    char_ids = v
                        .as_array()
                        .map(|a| a.iter().filter_map(|x| x.as_str().map(|s| s.to_string())).collect())
                        .unwrap_or_default();
                }
            }
        }
    }

    if let Some(first) = char_ids.first() {
        if let Some(p) = adopted_profile(conn, Some(first), Some(&project_id)) {
            let name = db::get_by_id(conn, "character", first)
                .ok()
                .and_then(|c| c.get("name").and_then(|v| v.as_str()).map(|s| s.to_string()))
                .unwrap_or_default();
            return pick_of(&p, "character", name);
        }
    }

    // 3) 项目默认音色
    if let Some(p) = adopted_profile(conn, None, Some(&project_id)) {
        return pick_of(&p, "project_default", String::new());
    }

    // 4) 全局：交给调用方用通道默认
    VoicePick {
        provider_id: explicit_provider.map(|s| s.to_string()),
        voice: None,
        rate: None,
        pitch: None,
        emotion: None,
        source: "global".into(),
        character_name: String::new(),
        character_id: None,
    }
}

/// G-20 分轨：按对白里的角色名找该角色的 adopted 音色；找不到时回落到镜头级音色，
/// 并把角色名留在 character_name 里供界面显示，不静默当成同一个声音。
pub fn resolve_for_character(
    conn: &rusqlite::Connection,
    speaker: &str,
    project_id: &str,
    fallback: &VoicePick,
) -> VoicePick {
    let name = speaker.trim();
    if name.is_empty() || name == "旁白" {
        let mut p = fallback.clone();
        p.character_name = name.to_string();
        return p;
    }
    let chars = db::list(conn, "character", None, None).unwrap_or_default();
    // 同名角色在别的项目里也可能存在（验收库里就有 4 个「林晴」），
    // 必须限定本镜所属项目，否则会把别的项目角色 id 拿去查音色，静默回落到项目默认音色。
    let cid = chars
        .iter()
        .find(|c| {
            let in_project = project_id.trim().is_empty()
                || c.get("project_id").and_then(|v| v.as_str()).unwrap_or("").trim() == project_id.trim();
            in_project && c.get("name").and_then(|v| v.as_str()).map(str::trim) == Some(name)
        })
        .and_then(|c| c.get("id").and_then(|v| v.as_str()))
        .map(|s| s.to_string());
    if let Some(id) = cid {
        if let Some(p) = adopted_profile(conn, Some(&id), Some(project_id)) {
            return pick_of(&p, "character", name.to_string());
        }
    }
    let mut p = fallback.clone();
    p.character_name = name.to_string();
    p.character_id = None;
    p
}

/// 保存一条音色配置并置为 adopted（同角色/同项目默认位互斥）。
#[tauri::command(rename_all = "snake_case")]
pub async fn voice_profile_save(
    state: State<'_, Db>,
    project_id: String,
    character_id: Option<String>,
    provider_id: Option<String>,
    voice: String,
    rate: Option<f64>,
    pitch: Option<f64>,
    emotion: Option<String>,
    language: Option<String>,
    note: Option<String>,
) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let cid = character_id.unwrap_or_default().trim().to_string();

    // 同角色（或同项目默认位）其它 adopted 全部下掉，保证只有一个
    let rows = db::list(&conn, "voice_profile", None, None)?;
    for r in rows {
        let same_scope = r.get("character_id").and_then(|v| v.as_str()).unwrap_or("").trim().to_string() == cid
            && r.get("project_id").and_then(|v| v.as_str()).unwrap_or("").trim() == project_id.trim();
        if same_scope && r.get("adopted").and_then(|v| v.as_i64()).unwrap_or(0) == 1 {
            if let Some(id) = r.get("id").and_then(|v| v.as_str()) {
                let _ = db::upsert(&conn, "voice_profile", &json!({ "id": id, "adopted": 0 }));
            }
        }
    }

    let row = db::upsert(
        &conn,
        "voice_profile",
        &json!({
            "project_id": project_id.trim(),
            "character_id": cid,
            "provider_id": provider_id,
            "voice": voice.trim(),
            "rate": rate.unwrap_or(1.0),
            "pitch": pitch.unwrap_or(0.0),
            "emotion": emotion,
            "language": language,
            "note": note,
            "adopted": 1,
        }),
    )?;
    Ok(row)
}

/// 列出某项目的音色配置（含全局默认，project_id 为空的行）。
#[tauri::command(rename_all = "snake_case")]
pub async fn voice_profile_list(state: State<'_, Db>, project_id: Option<String>) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let mut rows = db::list(&conn, "voice_profile", None, None)?;
    let pid = project_id.unwrap_or_default();
    rows.retain(|r| {
        let alive = r
            .get("deleted_at")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().is_empty())
            .unwrap_or(true);
        let rp = r.get("project_id").and_then(|v| v.as_str()).unwrap_or("");
        alive && (pid.trim().is_empty() || rp.trim() == pid.trim() || rp.trim().is_empty())
    });
    Ok(Value::Array(rows))
}

/// 解析某镜头这次会用谁的音色（前端展示用，不产生音频）。
#[tauri::command(rename_all = "snake_case")]
pub async fn voice_resolve(state: State<'_, Db>, shot_id: String) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let p = resolve_for_shot(&conn, Some(&shot_id), None, None);
    let expr = expression_support_for(&conn, p.provider_id.as_deref());
    Ok(json!({
        "source": p.source,
        "provider_id": p.provider_id,
        "voice": p.voice,
        "rate": p.rate,
        "pitch": p.pitch,
        "emotion": p.emotion,
        "character_name": p.character_name,
        "expression": expr.json(),
    }))
}

/// 试听：用一段固定样例台词合成，不写任何镜头。
#[tauri::command(rename_all = "snake_case")]
pub async fn voice_preview(
    app: tauri::AppHandle,
    state: State<'_, Db>,
    character_id: Option<String>,
    project_id: Option<String>,
    provider_id: Option<String>,
    // 模型粒度覆盖：非空时覆盖通道行 model（空/空白回落通道默认）
    model_override: Option<String>,
    voice: Option<String>,
    text: Option<String>,
) -> Result<Value, String> {
    let root = crate::media::data_dir_pub(&app)?;
    let sample = text
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("这是试听样例：今晚的雨很大，订单还在路上。")
        .to_string();

    // 先把参数取出来并释放数据库锁，再去 await 网络请求（否则会自锁）
    let (pid, vc, rate, pitch, emotion, source) = {
        let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
        let cid = character_id.as_deref().map(str::trim).filter(|s| !s.is_empty());
        let picked = match cid {
            Some(id) => adopted_profile(&conn, Some(id), project_id.as_deref()),
            None => adopted_profile(&conn, None, project_id.as_deref()),
        };
        if let Some(p) = picked {
            (
                p.get("provider_id").and_then(|v| v.as_str()).map(|s| s.to_string()),
                p.get("voice").and_then(|v| v.as_str()).map(|s| s.to_string()),
                p.get("rate").and_then(|v| v.as_f64()),
                p.get("pitch").and_then(|v| v.as_f64()),
                p.get("emotion").and_then(|v| v.as_str()).map(|s| s.to_string()),
                if cid.is_some() { "character" } else { "project_default" },
            )
        } else {
            let fallback = resolve_for_shot(&conn, None, voice.as_deref(), provider_id.as_deref());
            (fallback.provider_id, fallback.voice, fallback.rate, fallback.pitch, fallback.emotion, "global")
        }
    };

    let mut out = crate::media::tts_preview_core(
        state.inner(),
        &root,
        crate::media::TtsOptions {
            provider_id: pid.clone(),
            model_override,
            voice: vc.clone(),
            text: Some(sample.clone()),
            rate,
            pitch,
            emotion,
            split_tracks: Some(false),
            ..Default::default()
        },
    )
    .await?;
    out["voice_source"] = json!(source);
    out["voice"] = json!(vc);
    out["provider_id"] = json!(pid);
    out["rate"] = json!(rate);
    Ok(out)
}
