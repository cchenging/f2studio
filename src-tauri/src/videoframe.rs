//! G-19 视频参考本地素材：本地首/尾帧取材、通道时长自适应、本地帧入库与回环素材代理。
//!
//! 解决 PRD 6.2/6.4 G-19：
//! - `Xing-Video` 一类视频通道的 `input.media` 只接受首/尾帧；2.1 只认公网 URL，
//!   Reference 可按裸 Base64 直收本地图。这里统一把「本地素材」解析成首/尾帧计划：
//!   * 支持裸 Base64 的通道 → 本地图内联 Base64（自动复制/直读，无需外网托管）；
//!   * 只认公网 URL 的通道 → 回环本地代理（`/f/<token>/<id>`）提供帧文件；
//!     本机/局域网网关可直接取；跨公网需在通道 `extra.frame_public_base` 配对外中转地址，
//!     未配置时在发请求前给出中文原因，不静默失败。
//! - 时长自适应：镜头在成片里占多少秒（`shot_compose_duration` 口径）先按通道区间/整数秒取整，
//!   低于下限/取整偏长时登记裁剪目标（下载后 ffmpeg 裁到镜头时长），超上限时登记缺口秒数。
//!
//! 纯逻辑与 HTTP 代理都放本模块，`media.rs` 只做接线，便于单测与实机验收各自独立核对。

use crate::db::{self, Db};
use serde_json::Value;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU16, AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

/// 项目配置的视频画面比例白名单（与前端 ASPECT_RATIOS 同口径；不改视频模型能力声明）
pub const ASPECT_RATIOS: [&str; 6] = ["9:16", "16:9", "1:1", "4:3", "3:4", "21:9"];
pub const DEFAULT_ASPECT_RATIO: &str = "9:16";

/// 只接受白名单里的比例；缺失/非法一律回落 9:16。
pub fn sanitize_ratio(raw: &str) -> &'static str {
    let picked = raw.trim();
    ASPECT_RATIOS
        .iter()
        .copied()
        .find(|&r| r == picked)
        .unwrap_or(DEFAULT_ASPECT_RATIO)
}

/// 从 project.config_json.aspect_ratio 读项目所选画面比例；缺失/非法一律回落 9:16。
pub fn project_ratio_of(project: &Value) -> &'static str {
    let raw = project
        .get("config_json")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let picked = serde_json::from_str::<Value>(raw)
        .ok()
        .and_then(|cfg| {
            cfg.get("aspect_ratio")
                .and_then(|v| v.as_str())
                .map(str::to_string)
        })
        .unwrap_or_default();
    sanitize_ratio(&picked)
}

/// 从 shot → episode → project.config_json 取该镜实际使用的画面比例。
pub fn shot_ratio(store: &Db, shot_id: &str) -> Result<&'static str, String> {
    let conn = store.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let shot = db::get_by_id(&conn, "shot", shot_id)?;
    let ep_id = shot
        .get("episode_id")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let ep = db::get_by_id(&conn, "episode", ep_id)?;
    let proj_id = ep
        .get("project_id")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let proj = db::get_by_id(&conn, "project", proj_id)?;
    Ok(project_ratio_of(&proj))
}

/// 导入的本地帧入库目录 `<root>/assets/frames`
pub const FRAME_DIR: &str = "frames";
/// 本地帧导入上限（字节）
pub const MAX_FRAME_IMPORT_BYTES: u64 = 20 * 1024 * 1024;
pub const MSG_FRAME_EMPTY: &str = "没有选择要导入的本地图片（首/尾帧需要一张 PNG / JPG / WebP 图片）";
pub const MSG_FRAME_NOT_FOUND: &str = "选的本地图片不存在（可能已被移走或删除）：请重新选择一张图片";
pub const MSG_FRAME_NOT_IMAGE: &str = "选的文件不是可识别的图片：首/尾帧只支持 PNG / JPG / WebP";
pub const MSG_FRAME_TOO_LARGE: &str = "选的首/尾帧图片太大了（超过 20MB），请换一张小一点的图片";

/// 兼容前端的驱动方式口径（与 `shotView.driveOf` 一致）。
/// 2026-12-27 起默认是 `asset_ref`（按资产参考图生视频）：静帧不再自动当首帧送模型，
/// 首/尾帧只在用户显式选择 `first_frame` / `first_last` 时才生效（用户拍板）。
pub fn norm_drive(shot: &Value) -> &'static str {
    let d = shot
        .get("video_drive")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim();
    match d {
        "asset_ref" => "asset_ref",
        "first_frame" => "first_frame",
        "first_last" => "first_last",
        "ref_video" => "ref_video",
        "multi_asset" => "multi_asset",
        _ => {
            let rv = shot
                .get("reference_video")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim();
            if rv.is_empty() {
                "asset_ref"
            } else {
                "ref_video"
            }
        }
    }
}

fn str_of<'a>(v: &'a Value, key: &str) -> &'a str {
    v.get(key).and_then(|x| x.as_str()).unwrap_or("").trim()
}

fn file_name_of(path: &str) -> String {
    path.rsplit(['/', '\\'])
        .next()
        .unwrap_or(path)
        .trim()
        .to_string()
}

/// 给错误提示用的文件名（不含目录）
pub fn file_name_or_self(path: &str) -> String {
    file_name_of(path)
}

fn round2(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

fn lower_key(path: &str) -> String {
    path.trim().replace('/', "\\").to_lowercase()
}

/// 帧文件是否可用：存在、是文件、后缀属于 PNG/JPG/JPEG/WebP、文件头魔数确实是图片。
pub fn usable_frame_file(raw: &str) -> bool {
    let p = raw.trim();
    if p.is_empty() {
        return false;
    }
    let path = Path::new(p);
    if !path.is_file() {
        return false;
    }
    let ext = path
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    if !matches!(ext.as_str(), "png" | "jpg" | "jpeg" | "webp") {
        return false;
    }
    let Ok(bytes) = std::fs::read(path) else {
        return false;
    };
    let head = &bytes[..bytes.len().min(16)];
    crate::imgedit::pose_image_ext(head).is_ok()
}

/// 首/尾帧取材结果（界面与真实请求共用同一份）
#[derive(Clone)]
pub struct FramePick {
    pub path: String,
    pub label: String,
    /// explicit = 人工指定；shot = 本镜当前画面；next_shot = 下一镜当前画面
    pub source: &'static str,
}

/// 一次生成会送进模型的首/尾帧计划
#[derive(Clone, Default)]
pub struct FramePlan {
    pub drive: String,
    pub first: Option<FramePick>,
    pub last: Option<FramePick>,
    pub notes: Vec<String>,
}

impl FramePlan {
    pub fn any(&self) -> bool {
        self.first.is_some() || self.last.is_some()
    }
}

fn pick_json(p: &Option<FramePick>) -> Value {
    match p {
        Some(f) => serde_json::json!({
            "path": f.path,
            "label": f.label,
            "source": f.source,
            "name": file_name_of(&f.path),
        }),
        None => Value::Null,
    }
}

/// 给 `shot_video_refs` / 任务结果用的 JSON 摘要（不含文件内容）
pub fn frame_plan_json(plan: &FramePlan) -> Value {
    serde_json::json!({
        "drive": plan.drive,
        "first": pick_json(&plan.first),
        "last": pick_json(&plan.last),
        "notes": plan.notes,
    })
}

fn shot_current_pick(shot: &Value) -> Option<FramePick> {
    let p = str_of(shot, "image_path");
    if usable_frame_file(p) {
        Some(FramePick {
            path: p.to_string(),
            label: "本镜当前画面".to_string(),
            source: "shot",
        })
    } else {
        None
    }
}

/// 同集下一镜（index_no 更大且未软删）的第一张可用当前画面
fn next_shot_pick(conn: &rusqlite::Connection, shot: &Value) -> Option<(FramePick, i64)> {
    let ep = str_of(shot, "episode_id").to_string();
    let cur_no = shot.get("index_no").and_then(|v| v.as_i64()).unwrap_or(0);
    let rows = db::list(conn, "shot", None, None).ok()?;
    let mut cands: Vec<(i64, String)> = rows
        .iter()
        .filter(|r| str_of(r, "episode_id") == ep)
        .filter(|r| str_of(r, "deleted_at").is_empty())
        .filter(|r| r.get("index_no").and_then(|v| v.as_i64()).unwrap_or(0) > cur_no)
        .map(|r| {
            (
                r.get("index_no").and_then(|v| v.as_i64()).unwrap_or(0),
                str_of(r, "image_path").to_string(),
            )
        })
        .filter(|(_, p)| usable_frame_file(p))
        .collect();
    cands.sort_by_key(|(no, _)| *no);
    cands.into_iter().next().map(|(no, p)| {
        (
            FramePick {
                path: p,
                label: format!("下一镜（第{no}镜）画面"),
                source: "next_shot",
            },
            no,
        )
    })
}

/// 解析这一镜实际会送进模型的首/尾帧（单一事实源）。
/// 2026-12-27 用户拍板的顺序：**资产参考图 → 生视频 → 视频出来后才谈首/尾帧**。
/// 因此默认驱动（`asset_ref` / `ref_video` / `multi_asset`）**不送任何帧**；
/// 静帧（`image_path`）永远不自动当首帧，只有用户显式选择驱动方式才送：
/// - `first_frame`：显式指定 `video_first_frame`（须是真图片）→ 否则本镜当前画面 `image_path`；
/// - `first_last`：首帧同上；尾帧显式指定 `video_last_frame` → 否则下一镜当前画面；
/// - 其余驱动忽略首尾帧字段，不会偷偷送。
pub fn resolve_video_frames(store: &Db, shot_id: &str) -> Result<FramePlan, String> {
    let conn = store.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let shot = db::get_by_id(&conn, "shot", shot_id.trim())?;
    if shot.is_null() {
        return Err("镜头不存在，可能已被删除".into());
    }
    let drive = norm_drive(&shot).to_string();
    let mut notes: Vec<String> = Vec::new();

    // 默认/参考类驱动：不送首尾帧（首尾帧是「上一镜成片出来之后」的连戏手段）
    if drive == "asset_ref" || drive == "ref_video" || drive == "multi_asset" {
        return Ok(FramePlan {
            drive,
            first: None,
            last: None,
            notes,
        });
    }

    let explicit_first = str_of(&shot, "video_first_frame");
    let first = if !explicit_first.is_empty() {
        if usable_frame_file(explicit_first) {
            Some(FramePick {
                path: explicit_first.to_string(),
                label: "本地指定首帧".to_string(),
                source: "explicit",
            })
        } else {
            notes.push(format!(
                "指定的首帧「{}」不可用（不存在或不是图片），已改用本镜当前画面",
                file_name_of(explicit_first)
            ));
            shot_current_pick(&shot)
        }
    } else {
        shot_current_pick(&shot)
    };

    let mut last: Option<FramePick> = None;
    if drive == "first_last" {
        let explicit_last = str_of(&shot, "video_last_frame");
        if !explicit_last.is_empty() && usable_frame_file(explicit_last) {
            last = Some(FramePick {
                path: explicit_last.to_string(),
                label: "本地指定尾帧".to_string(),
                source: "explicit",
            });
        } else {
            if !explicit_last.is_empty() {
                notes.push(format!(
                    "指定的尾帧「{}」不可用（不存在或不是图片），已回落到下一镜画面",
                    file_name_of(explicit_last)
                ));
            }
            last = next_shot_pick(&conn, &shot).map(|(p, _)| p);
            if last.is_none() {
                notes.push("首尾帧过渡缺少尾帧：下一镜还没有可用画面，本次只送首帧".to_string());
            }
        }
    }

    Ok(FramePlan {
        drive,
        first,
        last,
        notes,
    })
}

/// 首/尾帧选择器的一项
#[derive(Clone)]
pub struct FrameOption {
    pub path: String,
    pub label: String,
    /// shot = 本镜当前画面；next = 下一镜画面；candidate = 本镜候选图；asset = 资产参考图；
    /// picked = 已指定的首/尾帧；local = 已导入的本地帧
    pub kind: &'static str,
    pub group: &'static str,
}

fn dir_frame_files(dir: &Path) -> Vec<(std::time::SystemTime, String)> {
    let mut out: Vec<(std::time::SystemTime, String)> = Vec::new();
    let Ok(rd) = std::fs::read_dir(dir) else {
        return out;
    };
    for ent in rd.flatten() {
        let p = ent.path();
        if !p.is_file() {
            continue;
        }
        let raw = p.to_string_lossy().to_string();
        if !usable_frame_file(&raw) {
            continue;
        }
        let mt = ent
            .metadata()
            .and_then(|m| m.modified())
            .unwrap_or(std::time::UNIX_EPOCH);
        out.push((mt, raw));
    }
    out.sort_by(|a, b| b.0.cmp(&a.0));
    out
}

/// 本地素材候选清单（给选择器弹窗）：本镜当前画面 → 下一镜画面 → 本镜候选图 → 资产参考图 → 已指定帧 → 已导入帧。
pub fn collect_frame_options(
    store: &Db,
    root: &Path,
    shot_id: &str,
) -> Result<(Vec<FrameOption>, FramePlan), String> {
    let plan = resolve_video_frames(store, shot_id)?;
    let mut out: Vec<FrameOption> = Vec::new();
    let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();
    let mut push = |path: &str, label: String, kind: &'static str, group: &'static str| {
        let p = path.trim();
        if p.is_empty() {
            return;
        }
        let key = lower_key(p);
        if !seen.insert(key) {
            return;
        }
        out.push(FrameOption {
            path: p.to_string(),
            label,
            kind,
            group,
        });
    };

    let (shot, next_path, next_no, images) = {
        let conn = store.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
        let shot = db::get_by_id(&conn, "shot", shot_id.trim())?;
        if shot.is_null() {
            return Err("镜头不存在，可能已被删除".into());
        }
        let next = next_shot_pick(&conn, &shot);
        let rows = db::list(&conn, "shot_assets", Some("shot_id"), Some(shot_id.trim()))?;
        let mut imgs: Vec<(String, String)> = rows
            .iter()
            .filter(|r| str_of(r, "kind") == "image")
            .filter(|r| str_of(r, "deleted_at").is_empty())
            .map(|r| {
                (
                    str_of(r, "created_at").to_string(),
                    str_of(r, "path").to_string(),
                )
            })
            .filter(|(_, p)| usable_frame_file(p))
            .collect();
        imgs.sort_by(|a, b| b.0.cmp(&a.0));
        (
            shot.clone(),
            next.as_ref().map(|(p, _)| p.path.clone()),
            next.as_ref().map(|(_, no)| *no),
            imgs,
        )
    };

    if usable_frame_file(str_of(&shot, "image_path")) {
        push(
            str_of(&shot, "image_path"),
            format!("本镜当前画面 · {}", file_name_of(str_of(&shot, "image_path"))),
            "shot",
            "本镜与下一镜",
        );
    }
    if let Some(p) = next_path.as_deref() {
        push(
            p,
            format!(
                "下一镜画面 · 第{}镜 · {}",
                next_no.unwrap_or(0),
                file_name_of(p)
            ),
            "next",
            "本镜与下一镜",
        );
    }
    for (_, p) in &images {
        push(
            p,
            format!("本镜候选图 · {}", file_name_of(p)),
            "candidate",
            "本镜候选图",
        );
    }
    for r in crate::media::collect_video_refs(store, root, shot_id) {
        if !r.used || !usable_frame_file(&r.path) {
            continue;
        }
        push(
            &r.path,
            format!("资产参考 · {} · {}", r.label, file_name_of(&r.path)),
            "asset",
            "资产参考图",
        );
    }
    for (which, pick) in [("首帧", &plan.first), ("尾帧", &plan.last)] {
        if let Some(f) = pick {
            if f.source == "explicit" {
                push(
                    &f.path,
                    format!("已指定{which} · {}", file_name_of(&f.path)),
                    "picked",
                    "已指定",
                );
            }
        }
    }
    for (_, p) in dir_frame_files(&root.join("assets").join(FRAME_DIR)).into_iter().take(20) {
        push(
            &p,
            format!("本地帧 · {}", file_name_of(&p)),
            "local",
            "已导入的本地帧",
        );
    }
    Ok((out, plan))
}

/// 通道时长约束
#[derive(Clone, Copy, Debug)]
pub struct DurationPolicy {
    pub min: f64,
    pub max: f64,
    pub integer: bool,
}

/// 各视频通道的时长区间（与既有请求体的 clamp 保持一致，再补充整数秒约束）
pub fn duration_policy(teleai: bool, teleai_ref: bool) -> DurationPolicy {
    if teleai && teleai_ref {
        DurationPolicy {
            min: 0.9,
            max: 15.0,
            integer: false,
        }
    } else if teleai {
        DurationPolicy {
            min: 5.0,
            max: 15.0,
            integer: true,
        }
    } else {
        DurationPolicy {
            min: 2.0,
            max: 10.0,
            integer: true,
        }
    }
}

/// 时长自适应结果：请求秒数 / 出片后裁剪目标 / 超上限缺口 / 中文说明
#[derive(Clone, Debug)]
pub struct DurationPlan {
    pub desired_sec: f64,
    pub request_sec: f64,
    pub trim_to: Option<f64>,
    pub shortfall_sec: f64,
    pub adapted: bool,
    pub note: String,
}

impl DurationPlan {
    pub fn json(&self) -> Value {
        serde_json::json!({
            "desired_sec": self.desired_sec,
            "request_sec": self.request_sec,
            "trim_to": self.trim_to,
            "shortfall_sec": self.shortfall_sec,
            "adapted": self.adapted,
            "note": self.note,
        })
    }
}

/// 把「镜头在成片里的时长」适配成通道可提交的时长：
/// - 低于下限：按通道下限提交，出片后裁回镜头时长（trim_to）；
/// - 区间内但取整变长（整数秒通道）：按整数秒提交，出片后裁回；
/// - 超出上限：按上限提交，登记缺口（成片会比镜头短 shortfall_sec，不伪造）；
/// - 非法/非正时长按 5s 兜底，避免把 0 或 NaN 发给通道。
pub fn adapt_duration(desired_sec: f64, p: &DurationPolicy) -> DurationPlan {
    let desired = if desired_sec.is_finite() && desired_sec > 0.0 {
        round2(desired_sec)
    } else {
        5.0
    };
    let mut req = desired.clamp(p.min, p.max);
    if p.integer {
        req = req.ceil().clamp(p.min, p.max);
    }
    let req = round2(req);
    let trim_to = if req > desired + 0.05 {
        Some(round2(desired))
    } else {
        None
    };
    let shortfall = if desired > p.max + 0.05 {
        round2(desired - p.max)
    } else {
        0.0
    };
    let mut note = String::new();
    if let Some(t) = trim_to {
        if desired < p.min {
            note = format!(
                "镜头 {desired}s 低于通道下限 {}s：按 {req}s 提交，出片后自动裁到 {t}s",
                p.min
            );
        } else {
            note = format!(
                "通道时长按整数秒提交：按 {req}s 提交，出片后自动裁到 {t}s"
            );
        }
    } else if shortfall > 0.0 {
        note = format!(
            "镜头 {desired}s 超出通道上限 {}s：按 {}s 提交，成片会比镜头短 {shortfall}s",
            p.max, p.max
        );
    }
    let adapted = trim_to.is_some() || shortfall > 0.0 || (req - desired).abs() > 0.05;
    DurationPlan {
        desired_sec: desired,
        request_sec: req,
        trim_to,
        shortfall_sec: shortfall,
        adapted,
        note,
    }
}

/// 本地帧导入前校验：大小上限 → 魔数格式 → 真能解出宽高；通过返回扩展名
pub fn validate_frame_import(bytes: &[u8]) -> Result<&'static str, String> {
    if bytes.len() as u64 > MAX_FRAME_IMPORT_BYTES {
        return Err(format!(
            "{}（当前 {:.1}MB）",
            MSG_FRAME_TOO_LARGE,
            bytes.len() as f64 / 1048576.0
        ));
    }
    if bytes.is_empty() {
        return Err(MSG_FRAME_NOT_IMAGE.into());
    }
    let ext = crate::imgedit::pose_image_ext(bytes).map_err(|_| MSG_FRAME_NOT_IMAGE.to_string())?;
    crate::imgedit::image_size(bytes).map_err(|_| MSG_FRAME_NOT_IMAGE.to_string())?;
    Ok(ext)
}

fn frame_stem(orig_name: &str) -> String {
    let file = orig_name.rsplit(['/', '\\']).next().unwrap_or(orig_name);
    let stem = file.rsplit_once('.').map(|(s, _)| s).unwrap_or(file);
    let cleaned: String = stem
        .chars()
        .filter(|c| c.is_alphanumeric() || *c == '-' || *c == '_')
        .take(24)
        .collect();
    if cleaned.is_empty() {
        "frame".to_string()
    } else {
        cleaned
    }
}

/// 把本地图片字节复制进工程素材 `assets/frames/`：
/// 命名 `frame_<原文件名>_<时间戳>.<ext>`（重名自动加序号，不覆盖旧图）；返回落盘路径。
pub fn import_frame_bytes(root: &Path, orig_name: &str, bytes: &[u8]) -> Result<PathBuf, String> {
    let ext = validate_frame_import(bytes)?;
    let dir = root.join("assets").join(FRAME_DIR);
    std::fs::create_dir_all(&dir).map_err(|e| format!("创建本地帧目录失败：{e}"))?;
    let stem = frame_stem(orig_name);
    let stamp = chrono::Local::now().format("%Y%m%d_%H%M%S").to_string();
    let mut dest = dir.join(format!("frame_{stem}_{stamp}.{ext}"));
    let mut n = 2;
    while dest.exists() {
        dest = dir.join(format!("frame_{stem}_{stamp}_{n}.{ext}"));
        n += 1;
    }
    std::fs::write(&dest, bytes).map_err(|e| format!("写入本地帧失败：{e}"))?;
    Ok(dest)
}

/* ================================================================== *
 * 本地帧回环代理：只服务本次登记过、且已校验存在的帧文件
 * ------------------------------------------------------------------ *
 * - 只监听 127.0.0.1:0（系统分配空闲口），进程内复用；
 * - URL 形如 `/f/<token>/<id>`：token 进程启动随机生成，id 映射到登记时 canonicalize 过的文件路径，
 *   URL 里不出现真实路径，不能借参数读任意磁盘文件；
 * - 只接受 GET；未登记/坏 token/文件被移走均 404。
 * ================================================================== */

struct Bridge {
    token: String,
    next_id: AtomicU64,
    files: Mutex<HashMap<String, String>>,
    port: AtomicU16,
    starting: tokio::sync::Mutex<()>,
}

fn bridge() -> &'static Bridge {
    static B: OnceLock<Bridge> = OnceLock::new();
    B.get_or_init(|| {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let lo = nanos as u64;
        let hi = (nanos >> 64) as u64;
        let token = format!(
            "{:016x}{:08x}",
            lo ^ ((std::process::id() as u64) << 11),
            (hi as u32) ^ (lo >> 32) as u32
        );
        Bridge {
            token,
            next_id: AtomicU64::new(1),
            files: Mutex::new(HashMap::new()),
            port: AtomicU16::new(0),
            starting: tokio::sync::Mutex::new(()),
        }
    })
}

/// 启动回环帧代理（幂等），返回端口。
pub async fn ensure_bridge_started() -> Result<u16, String> {
    let b = bridge();
    let p = b.port.load(Ordering::SeqCst);
    if p != 0 {
        return Ok(p);
    }
    let _g = b.starting.lock().await;
    let p = b.port.load(Ordering::SeqCst);
    if p != 0 {
        return Ok(p);
    }
    let listener = TcpListener::bind(("127.0.0.1", 0))
        .await
        .map_err(|e| format!("本地帧代理端口绑定失败：{e}"))?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("本地帧代理端口读取失败：{e}"))?
        .port();
    b.port.store(port, Ordering::SeqCst);
    tokio::spawn(async move {
        loop {
            match listener.accept().await {
                Ok((stream, _)) => {
                    tokio::spawn(async move {
                        let _ = serve_frame_conn(stream).await;
                    });
                }
                Err(_) => break,
            }
        }
    });
    Ok(port)
}

/// 登记一个已存在的帧文件，返回 URL 里的不透明 id（同一路径复用同一 id）。
fn register_frame_path(path: &str) -> Option<String> {
    let b = bridge();
    let canon = std::fs::canonicalize(path.trim()).ok()?;
    if !canon.is_file() {
        return None;
    }
    let key = canon.to_string_lossy().to_string();
    let mut map = b.files.lock().ok()?;
    if let Some((id, _)) = map.iter().find(|(_, p)| **p == key) {
        return Some(id.clone());
    }
    let id = format!("f{}", b.next_id.fetch_add(1, Ordering::SeqCst));
    map.insert(id.clone(), key);
    Some(id)
}

fn content_type_of(path: &str) -> &'static str {
    let ext = Path::new(path)
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        _ => "application/octet-stream",
    }
}

async fn write_http(stream: &mut TcpStream, status: &str, ctype: &str, body: &[u8]) {
    let head = format!(
        "HTTP/1.1 {status}\r\nContent-Type: {ctype}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n",
        body.len()
    );
    if stream.write_all(head.as_bytes()).await.is_ok() {
        let _ = stream.write_all(body).await;
    }
    let _ = stream.shutdown().await;
}

async fn serve_frame_conn(mut stream: TcpStream) -> Result<(), String> {
    let mut buf: Vec<u8> = Vec::with_capacity(1024);
    let mut chunk = [0u8; 512];
    loop {
        let n = tokio::time::timeout(std::time::Duration::from_secs(10), stream.read(&mut chunk))
            .await
            .map_err(|_| "读取请求超时".to_string())?
            .map_err(|e| format!("读取请求失败：{e}"))?;
        if n == 0 {
            break;
        }
        buf.extend_from_slice(&chunk[..n]);
        if buf.windows(4).any(|w| w == b"\r\n\r\n") || buf.len() > 16 * 1024 {
            break;
        }
    }
    let text = String::from_utf8_lossy(&buf);
    let first = text.lines().next().unwrap_or("").trim();
    let mut parts = first.split_whitespace();
    let method = parts.next().unwrap_or("");
    let target = parts.next().unwrap_or("");
    if method != "GET" {
        write_http(&mut stream, "405 Method Not Allowed", "text/plain; charset=utf-8", "只支持 GET".as_bytes()).await;
        return Ok(());
    }
    let route = target.split('?').next().unwrap_or("");
    let rest = match route.strip_prefix("/f/") {
        Some(r) => r,
        None => {
            write_http(&mut stream, "404 Not Found", "text/plain; charset=utf-8", "未知路由".as_bytes()).await;
            return Ok(());
        }
    };
    let (token, id) = match rest.split_once('/') {
        Some(v) => v,
        None => {
            write_http(&mut stream, "404 Not Found", "text/plain; charset=utf-8", "缺少帧编号".as_bytes()).await;
            return Ok(());
        }
    };
    let b = bridge();
    if token != b.token {
        write_http(&mut stream, "404 Not Found", "text/plain; charset=utf-8", "帧不存在".as_bytes()).await;
        return Ok(());
    }
    let path = {
        let map = match b.files.lock() {
            Ok(m) => m,
            Err(_) => return Ok(()),
        };
        map.get(id).cloned()
    };
    let Some(path) = path else {
        write_http(&mut stream, "404 Not Found", "text/plain; charset=utf-8", "帧未登记".as_bytes()).await;
        return Ok(());
    };
    match std::fs::read(&path) {
        Ok(bytes) if !bytes.is_empty() => {
            write_http(&mut stream, "200 OK", content_type_of(&path), &bytes).await;
        }
        _ => {
            write_http(&mut stream, "404 Not Found", "text/plain; charset=utf-8", "帧文件已不存在".as_bytes()).await;
        }
    }
    Ok(())
}

/// 通道 Base URL 是否指向本机/局域网（本地代理回环地址可直接送达）
pub fn base_is_local(base_url: &str) -> bool {
    let raw = base_url.trim();
    let Ok(u) = reqwest::Url::parse(raw) else {
        return false;
    };
    let host = u.host_str().unwrap_or("").trim_matches(['[', ']']).to_lowercase();
    if host == "localhost" || host == "::1" || host == "0.0.0.0" {
        return true;
    }
    let parts: Vec<&str> = host.split('.').collect();
    if parts.len() == 4 && parts.iter().all(|p| p.parse::<u8>().is_ok()) {
        let a = parts[0].parse::<u8>().unwrap_or(255);
        let b = parts[1].parse::<u8>().unwrap_or(255);
        return a == 127 || a == 10 || (a == 192 && b == 168) || (a == 172 && (16..=31).contains(&b));
    }
    false
}

/// 通道 `extra` JSON 里的公网中转地址（本地代理对外入口），不填返回 None
pub fn frame_public_base(extra: &str) -> Result<Option<String>, String> {
    let raw = extra.trim();
    if raw.is_empty() {
        return Ok(None);
    }
    let Ok(v) = serde_json::from_str::<Value>(raw) else {
        return Ok(None);
    };
    let base = v
        .get("frame_public_base")
        .and_then(|x| x.as_str())
        .map(|s| s.trim().trim_end_matches('/').to_string())
        .unwrap_or_default();
    if base.is_empty() {
        return Ok(None);
    }
    if !(base.starts_with("http://") || base.starts_with("https://")) || base.len() < 12 {
        return Err("通道配置 extra.frame_public_base 必须是 http(s) 开头的公网地址".into());
    }
    Ok(Some(base))
}

/// 给本地帧生成模型可取的 URL：
/// - 通道 extra 配了 `frame_public_base` → `{base}/f/<token>/<id>`（本地代理的对外入口）；
/// - 通道 Base URL 是本机/局域网 → `http://127.0.0.1:<port>/f/<token>/<id>`；
/// - 公网 URL-only 通道且未配对外地址 → 回 `Err(None)`：2026-12-28 用户拍板——
///   首/尾帧本来就是「上一镜成片之后」的连戏手段，国内直连通道送不了本地帧时
///   **静默跳过该帧、按资产参考生成**（调用方记日志说明），不再硬失败挡整镜。
pub async fn frame_url_for(
    path: &str,
    extra: &str,
    base_url: &str,
) -> Result<(String, &'static str), Option<String>> {
    let public = frame_public_base(extra)?;
    if public.is_none() && !base_is_local(base_url) {
        return Err(None);
    }
    let port = ensure_bridge_started().await?;
    let id = register_frame_path(path).ok_or_else(|| {
        format!(
            "本地帧文件不可读：{}",
            file_name_of(path)
        )
    })?;
    let b = bridge();
    let root = public.unwrap_or_else(|| format!("http://127.0.0.1:{port}"));
    let mode = if base_is_local(base_url) && root.starts_with("http://127.0.0.1") {
        "local_proxy"
    } else {
        "local_proxy_public"
    };
    Ok((format!("{}/f/{}/{}", root.trim_end_matches('/'), b.token, id), mode))
}

/// 当前回环代理端口（仅测试/诊断用）
#[cfg(test)]
pub fn bridge_port() -> u16 {
    bridge().port.load(Ordering::SeqCst)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn tiny_png_at(path: &Path) {
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir).unwrap();
        }
        image::RgbImage::from_pixel(3, 4, image::Rgb([11, 22, 33]))
            .save_with_format(path, image::ImageFormat::Png)
            .unwrap();
    }

    fn tmp_root(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("f2studio_videoframe_{tag}_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn mem_db(dir: &Path) -> Db {
        let path = dir.join("vf.db");
        let conn = db::open(&path).expect("建库");
        Db(std::sync::Mutex::new(conn))
    }

    #[test]
    fn duration_adapts_below_within_and_above_channel_bounds() {
        let plain = duration_policy(true, false);
        assert_eq!((plain.min, plain.max, plain.integer), (5.0, 15.0, true));

        // 低于下限：3s 镜头按 5s 提交，出片后裁到 3s
        let p3 = adapt_duration(3.0, &plain);
        assert_eq!(p3.request_sec, 5.0);
        assert_eq!(p3.trim_to, Some(3.0));
        assert_eq!(p3.shortfall_sec, 0.0);
        assert!(p3.adapted && p3.note.contains("低于通道下限"), "{}", p3.note);

        // 区间内整数秒：7.2s → 8s 提交并裁回 7.2s；整数 8s 不动
        let p72 = adapt_duration(7.2, &plain);
        assert_eq!(p72.request_sec, 8.0);
        assert_eq!(p72.trim_to, Some(7.2));
        let p8 = adapt_duration(8.0, &plain);
        assert_eq!(p8.request_sec, 8.0);
        assert_eq!(p8.trim_to, None);
        assert!(!p8.adapted && p8.note.is_empty());

        // 超出上限：16.35s → 15s 提交，登记 1.35s 缺口，不伪造裁剪
        let p16 = adapt_duration(16.35, &plain);
        assert_eq!(p16.request_sec, 15.0);
        assert_eq!(p16.trim_to, None);
        assert!((p16.shortfall_sec - 1.35).abs() < 1e-9);
        assert!(p16.adapted && p16.note.contains("超出通道上限"), "{}", p16.note);

        // Reference 通道沿用 0.9~15，连续秒：3s 原样提交不裁剪
        let rf = duration_policy(true, true);
        let r3 = adapt_duration(3.0, &rf);
        assert_eq!(r3.request_sec, 3.0);
        assert_eq!(r3.trim_to, None);

        // 通用 OpenAI 风格通道：2~10 整数秒
        let gen = duration_policy(false, false);
        let g15 = adapt_duration(1.5, &gen);
        assert_eq!(g15.request_sec, 2.0);
        assert_eq!(g15.trim_to, Some(1.5));
        let g12 = adapt_duration(12.0, &gen);
        assert_eq!(g12.request_sec, 10.0);
        assert_eq!(g12.shortfall_sec, 2.0);

        // 非法时长兜底 5s，不把 0/NaN 发出去
        let bad = adapt_duration(f64::NAN, &plain);
        assert_eq!(bad.desired_sec, 5.0);
        assert_eq!(bad.request_sec, 5.0);
    }

    #[test]
    fn frame_plan_first_last_and_drive_rules() {
        let dir = tmp_root("plan");
        let store = mem_db(&dir);
        let img1 = dir.join("assets/images/s1.png");
        let img2 = dir.join("assets/images/s2.png");
        let img_cand = dir.join("assets/images/cand.png");
        let ext = dir.join("ext/up.png");
        tiny_png_at(&img1);
        tiny_png_at(&img2);
        tiny_png_at(&img_cand);
        tiny_png_at(&ext);
        {
            let conn = store.0.lock().unwrap();
            db::upsert(&conn, "project", &json!({"id":"p1","title":"P"})).unwrap();
            db::upsert(&conn, "episode", &json!({"id":"e1","project_id":"p1","index_no":1})).unwrap();
            db::upsert(&conn, "episode", &json!({"id":"e2","project_id":"p1","index_no":2})).unwrap();
            db::upsert(
                &conn,
                "shot",
                &json!({"id":"s1","episode_id":"e1","index_no":1,"image_path":img1.to_string_lossy(),"video_drive":"first_last","duration_sec":3.0}),
            )
            .unwrap();
            db::upsert(
                &conn,
                "shot",
                &json!({"id":"s2","episode_id":"e1","index_no":2,"image_path":img2.to_string_lossy(),"duration_sec":5.0}),
            )
            .unwrap();
            // 别的集不参与「下一镜」推断
            db::upsert(
                &conn,
                "shot",
                &json!({"id":"s9","episode_id":"e2","index_no":1,"image_path":img2.to_string_lossy()}),
            )
            .unwrap();
        }

        // 默认驱动 asset_ref（2026-12-27 用户拍板）：不送任何帧，静帧不自动当首帧
        let p2 = resolve_video_frames(&store, "s2").unwrap();
        assert_eq!(p2.drive, "asset_ref");
        assert!(p2.first.is_none() && p2.last.is_none());

        // 显式 first_frame：只送首帧，不偷偷送尾帧（即使有下一镜）
        {
            let conn = store.0.lock().unwrap();
            db::upsert(&conn, "shot", &json!({"id":"s2","video_drive":"first_frame"})).unwrap();
        }
        let p2b = resolve_video_frames(&store, "s2").unwrap();
        assert_eq!(p2b.drive, "first_frame");
        assert!(p2b.first.is_some() && p2b.last.is_none());
        assert_eq!(p2b.first.unwrap().source, "shot");

        // first_last：首帧=本镜当前画面，尾帧=同集下一镜当前画面
        let p1 = resolve_video_frames(&store, "s1").unwrap();
        assert_eq!(p1.drive, "first_last");
        assert_eq!(p1.first.as_ref().unwrap().path, img1.to_string_lossy());
        let last = p1.last.as_ref().unwrap();
        assert_eq!(last.source, "next_shot");
        assert_eq!(last.path, img2.to_string_lossy());
        assert!(last.label.contains("第2镜"), "{}", last.label);

        // 显式指定本镜候选图作首帧 / 外部导入图作尾帧：优先生效
        {
            let conn = store.0.lock().unwrap();
            db::upsert(
                &conn,
                "shot",
                &json!({"id":"s1","video_first_frame":img_cand.to_string_lossy(),"video_last_frame":ext.to_string_lossy()}),
            )
            .unwrap();
        }
        let p1b = resolve_video_frames(&store, "s1").unwrap();
        assert_eq!(p1b.first.as_ref().unwrap().source, "explicit");
        assert_eq!(p1b.first.as_ref().unwrap().path, img_cand.to_string_lossy());
        assert_eq!(p1b.last.as_ref().unwrap().source, "explicit");
        assert_eq!(p1b.last.as_ref().unwrap().path, ext.to_string_lossy());

        // 指定了不可用的首帧 → 中文提示并回落本镜画面
        {
            let conn = store.0.lock().unwrap();
            db::upsert(&conn, "shot", &json!({"id":"s1","video_first_frame":"Z:/no/such/frame.png","video_last_frame":""})).unwrap();
        }
        let p1c = resolve_video_frames(&store, "s1").unwrap();
        assert_eq!(p1c.first.as_ref().unwrap().source, "shot");
        assert!(p1c.notes.iter().any(|n| n.contains("指定的首帧")), "{:?}", p1c.notes);

        // 首尾帧但下一镜无画面 → 只送首帧并给出说明
        {
            let conn = store.0.lock().unwrap();
            db::upsert(&conn, "shot", &json!({"id":"s2","image_path":"","index_no":2})).unwrap();
            db::upsert(&conn, "shot", &json!({"id":"s3","episode_id":"e1","index_no":3,"video_drive":"first_last","image_path":img1.to_string_lossy()})).unwrap();
        }
        let p3 = resolve_video_frames(&store, "s3").unwrap();
        assert!(p3.first.is_some() && p3.last.is_none());
        assert!(p3.notes.iter().any(|n| n.contains("缺少尾帧")), "{:?}", p3.notes);
    }

    #[test]
    fn frame_options_list_local_materials_and_dedupe() {
        let dir = tmp_root("options");
        let store = mem_db(&dir);
        let img1 = dir.join("assets/images/s1.png");
        let img2 = dir.join("assets/images/s2.png");
        let cand = dir.join("assets/images/cand.png");
        let local = dir.join("assets/frames/frame_up_1.png");
        tiny_png_at(&img1);
        tiny_png_at(&img2);
        tiny_png_at(&cand);
        tiny_png_at(&local);
        {
            let conn = store.0.lock().unwrap();
            db::upsert(&conn, "project", &json!({"id":"p1","title":"P"})).unwrap();
            db::upsert(&conn, "episode", &json!({"id":"e1","project_id":"p1","index_no":1})).unwrap();
            db::upsert(
                &conn,
                "shot",
                &json!({"id":"s1","episode_id":"e1","index_no":1,"image_path":img1.to_string_lossy(),"video_drive":"first_last"}),
            )
            .unwrap();
            db::upsert(
                &conn,
                "shot",
                &json!({"id":"s2","episode_id":"e1","index_no":2,"image_path":img2.to_string_lossy()}),
            )
            .unwrap();
            db::upsert(
                &conn,
                "shot_assets",
                &json!({"id":"a1","shot_id":"s1","kind":"image","path":cand.to_string_lossy(),"created_at":"2026-12-25T01:00:00.000"}),
            )
            .unwrap();
            // 非图片 / 已软删候选不进清单
            let txt = dir.join("assets/images/note.txt");
            std::fs::write(&txt, "not image").unwrap();
            db::upsert(
                &conn,
                "shot_assets",
                &json!({"id":"a2","shot_id":"s1","kind":"image","path":txt.to_string_lossy(),"deleted_at":"2026-12-25T00:00:00.000"}),
            )
            .unwrap();
        }
        let (opts, plan) = collect_frame_options(&store, &dir, "s1").unwrap();
        let kinds: Vec<&str> = opts.iter().map(|o| o.kind).collect();
        assert_eq!(kinds, vec!["shot", "next", "candidate", "local"], "{:?}", kinds);
        assert_eq!(opts[0].group, "本镜与下一镜");
        assert!(opts[1].label.contains("第2镜"), "{}", opts[1].label);
        assert!(opts[2].label.contains("本镜候选图"));
        assert_eq!(lower_key(&opts[3].path), lower_key(&local.to_string_lossy()));
        assert!(plan.last.is_some());
        // 同一路径只出现一次
        let mut keys: Vec<String> = opts.iter().map(|o| lower_key(&o.path)).collect();
        keys.sort();
        keys.dedup();
        assert_eq!(keys.len(), opts.len());
    }

    #[test]
    fn frame_import_validates_and_copies_under_assets_frames() {
        let dir = tmp_root("import");
        let png = dir.join("up.png");
        tiny_png_at(&png);
        let bytes = std::fs::read(&png).unwrap();

        let out = import_frame_bytes(&dir, r"D:\素材\我的 首帧.png", &bytes).unwrap();
        assert!(out.starts_with(dir.join("assets").join(FRAME_DIR)));
        let name = out.file_name().unwrap().to_string_lossy().to_string();
        assert!(name.starts_with("frame_") && name.ends_with(".png"), "{name}");
        assert!(name.contains("我的"), "中文名应保留：{name}");
        assert_eq!(std::fs::read(&out).unwrap(), bytes);
        assert!(png.exists(), "复制不能动源文件");

        // 同秒重名 → 加序号、不覆盖旧图
        let out2 = import_frame_bytes(&dir, "up.png", &bytes).unwrap();
        assert_ne!(out, out2);
        assert!(out2.exists());

        assert!(validate_frame_import(b"").unwrap_err().contains("不是可识别的图片"));
        assert!(validate_frame_import(b"hello world, not an image")
            .unwrap_err()
            .contains("不是可识别的图片"));
        // 声称 PNG 但 IHDR 损坏 → 解不出宽高，拒绝
        let fake = b"\x89PNG\r\n\x1a\nbroken";
        assert!(validate_frame_import(fake).is_err());
    }

    #[test]
    fn frame_public_base_and_local_host_rules() {
        assert_eq!(frame_public_base("").unwrap(), None);
        assert_eq!(frame_public_base("not json").unwrap(), None);
        assert_eq!(frame_public_base(r#"{"other":1}"#).unwrap(), None);
        assert_eq!(
            frame_public_base(r#"{"frame_public_base":"https://relay.example.com/"}"#).unwrap().as_deref(),
            Some("https://relay.example.com")
        );
        assert!(frame_public_base(r#"{"frame_public_base":"ftp://x"}"#).is_err());

        assert!(base_is_local("http://127.0.0.1:18766/video-synthesis"));
        assert!(base_is_local("http://localhost:8080/x"));
        assert!(base_is_local("http://192.168.1.9/video-synthesis"));
        assert!(base_is_local("http://10.0.0.2/video-synthesis"));
        assert!(base_is_local("http://172.20.3.4/video-synthesis"));
        assert!(!base_is_local("https://api-maas.teleai.com.cn"));
        assert!(!base_is_local("http://172.32.0.1/video-synthesis"));
        assert!(!base_is_local("not a url"));
    }

    #[tokio::test]
    async fn local_bridge_serves_only_registered_frames_with_token() {
        let dir = tmp_root("bridge");
        let img = dir.join("shot.png");
        tiny_png_at(&img);
        let bytes = std::fs::read(&img).unwrap();

        // 本机通道：生成回环 URL
        let (url, mode) = frame_url_for(&img.to_string_lossy(), "", "http://127.0.0.1:9/video-synthesis")
            .await
            .expect("本机通道应能生成本地代理 URL");
        assert_eq!(mode, "local_proxy");
        assert!(url.starts_with("http://127.0.0.1:"), "{url}");

        let resp = reqwest::Client::new().get(&url).send().await.unwrap();
        assert_eq!(resp.status().as_u16(), 200);
        assert_eq!(resp.headers().get("content-type").and_then(|v| v.to_str().ok()), Some("image/png"));
        assert_eq!(resp.bytes().await.unwrap().as_ref(), bytes.as_slice(), "代理返回的必须与源文件逐字节一致");

        // 未登记 id / 坏 token：404（URL 里没有真实路径，不能借参数读盘）
        let port = bridge_port();
        let bad_id = format!("http://127.0.0.1:{port}/f/{}/f99999", bridge().token);
        let r1 = reqwest::Client::new().get(&bad_id).send().await.unwrap();
        assert_eq!(r1.status().as_u16(), 404);
        let bad_tok = format!("http://127.0.0.1:{port}/f/deadbeef/f1");
        let r2 = reqwest::Client::new().get(&bad_tok).send().await.unwrap();
        assert_eq!(r2.status().as_u16(), 404);
        let raw_path = format!("http://127.0.0.1:{port}/assets/frames/x.png");
        let r3 = reqwest::Client::new().get(&raw_path).send().await.unwrap();
        assert_eq!(r3.status().as_u16(), 404);

        // 公网 URL-only 通道且没配 frame_public_base（2026-12-28 口径）：
        // 回 Err(None) = 调用方静默跳过该帧、按资产参考生成，不再硬失败挡整镜。
        let err = frame_url_for(&img.to_string_lossy(), "", "https://api-maas.teleai.com.cn")
            .await
            .expect_err("公网 URL-only 通道必须回 Err 让调用方跳过该帧");
        assert!(err.is_none(), "未配对外地址时应回 Err(None)（跳过帧），不是硬报错：{err:?}");

        // 配了对外地址 → 用对外地址拼同一 token/id 路由
        let (pub_url, mode2) = frame_url_for(
            &img.to_string_lossy(),
            r#"{"frame_public_base":"https://relay.example.com/assets"}"#,
            "https://api-maas.teleai.com.cn",
        )
        .await
        .unwrap();
        assert_eq!(mode2, "local_proxy_public");
        assert!(pub_url.starts_with("https://relay.example.com/assets/f/"), "{pub_url}");
    }

    #[test]
    fn project_ratio_reads_config_json_and_falls_back_to_916() {
        let cfg = |ratio: &str| json!({ "config_json": json!({ "aspect_ratio": ratio }).to_string() });
        assert_eq!(project_ratio_of(&cfg("9:16")), "9:16");
        assert_eq!(project_ratio_of(&cfg("16:9")), "16:9");
        assert_eq!(project_ratio_of(&cfg("1:1")), "1:1");
        assert_eq!(project_ratio_of(&cfg("4:3")), "4:3");
        assert_eq!(project_ratio_of(&cfg("3:4")), "3:4");
        assert_eq!(project_ratio_of(&cfg("21:9")), "21:9");
        assert_eq!(project_ratio_of(&cfg(" 16:9 ")), "16:9");
        // 缺失 / 坏 JSON / 非法值一律回落 9:16，不把任意字符串塞进请求体
        assert_eq!(project_ratio_of(&json!({})), DEFAULT_ASPECT_RATIO);
        assert_eq!(project_ratio_of(&json!({ "config_json": "not json" })), DEFAULT_ASPECT_RATIO);
        assert_eq!(project_ratio_of(&cfg("")), DEFAULT_ASPECT_RATIO);
        assert_eq!(project_ratio_of(&cfg("32:9")), DEFAULT_ASPECT_RATIO);
        assert_eq!(project_ratio_of(&cfg("16:9\";evil")), DEFAULT_ASPECT_RATIO);
        assert_eq!(sanitize_ratio("1:1"), "1:1");
        assert_eq!(sanitize_ratio("unknown"), DEFAULT_ASPECT_RATIO);
    }

    #[test]
    fn shot_ratio_follows_shot_episode_project_chain() {
        let dir = tmp_root("ratio");
        let store = mem_db(&dir);
        {
            let conn = store.0.lock().unwrap();
            db::upsert(&conn, "project", &json!({"id":"p1","title":"P","config_json": r#"{"aspect_ratio":"16:9"}"#})).unwrap();
            db::upsert(&conn, "episode", &json!({"id":"e1","project_id":"p1","index_no":1})).unwrap();
            db::upsert(&conn, "shot", &json!({"id":"s1","episode_id":"e1","index_no":1})).unwrap();
            db::upsert(&conn, "project", &json!({"id":"p2","title":"P2","config_json": "{}"})).unwrap();
            db::upsert(&conn, "episode", &json!({"id":"e2","project_id":"p2","index_no":1})).unwrap();
            db::upsert(&conn, "shot", &json!({"id":"s2","episode_id":"e2","index_no":1})).unwrap();
        }
        assert_eq!(shot_ratio(&store, "s1").unwrap(), "16:9");
        assert_eq!(shot_ratio(&store, "s2").unwrap(), DEFAULT_ASPECT_RATIO);
    }
}
