//! 参考图链路：缩略图缓存、参考图拼合、参考集组装。
//!
//! 三个目的：
//! 1. **预览减负**：Lightbox / 卡片一律读缩略图（≤1600px），不再直接解码原图；
//! 2. **省 token**：一个角色的三视图拼成一张 1536×1024，比传三张单图少 2/3 的图数量；
//! 3. **一致性前置**：出图时按 shot.character_ids 去取「参考图」，而不是靠文字硬猜。
use crate::db::{self, Db};
use rusqlite::Connection;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::time::SystemTime;

/// 预览用缩略图的最大边长
pub const THUMB_MAX: u32 = 1600;
/// 拼图每格宽度上限（高度随比例，最长 1024）
pub const CELL_W: u32 = 512;
pub const CELL_H: u32 = 1024;
/// 三视图拼图尺寸
pub const SHEET_W: u32 = 1536;
pub const SHEET_H: u32 = 1024;
/// 两格拼图尺寸
pub const SHEET2: u32 = 1024;

pub fn thumbs_dir(root: &Path) -> PathBuf {
    root.join("cache").join("thumbs")
}

pub fn refsheets_dir(root: &Path) -> PathBuf {
    root.join("cache").join("refsheets")
}

fn file_stamp(path: &Path) -> String {
    let md = std::fs::metadata(path).ok();
    let len = md.as_ref().map(|m| m.len()).unwrap_or(0);
    let mtime = md
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0);
    format!("{len:x}{mtime:x}")
}

fn safe(name: &str) -> String {
    name.chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
        .collect()
}

/// 生成（或复用）缩略图。返回缩略图绝对路径。
/// 命中规则：源文件大小 + 修改时间 + 目标边长 一致即复用，避免每次预览都重算。
pub fn ensure_thumb(root: &Path, src: &str, max: u32) -> Result<String, String> {
    let p = Path::new(src.trim());
    if !p.exists() {
        return Err(format!("源图不存在：{}", p.display()));
    }
    let dir = thumbs_dir(root);
    std::fs::create_dir_all(&dir).map_err(|e| format!("创建缩略图目录失败：{e}"))?;
    let stem = p
        .file_stem()
        .and_then(|s| s.to_str())
        .map(safe)
        .unwrap_or_else(|| "img".to_string());
    let out = dir.join(format!("{stem}_{max}_{}.jpg", file_stamp(p)));
    if out.exists() {
        return Ok(out.to_string_lossy().to_string());
    }
    let img = image::open(p).map_err(|e| format!("解码失败：{e}"))?;
    let thumb = img.thumbnail(max, max);
    thumb
        .save_with_format(&out, image::ImageFormat::Jpeg)
        .map_err(|e| format!("写缩略图失败：{e}"))?;
    Ok(out.to_string_lossy().to_string())
}

/// 把一张图等比缩到「宽 ≤ CELL_W，高 ≤ CELL_H」，居中贴到给定画布上。
fn paste_fit(canvas: &mut image::RgbImage, path: &str, x0: u32, y0: u32, cw: u32, ch: u32) {
    let Ok(img) = image::open(path) else { return };
    let img = img.thumbnail(cw, ch).to_rgb8();
    let (w, h) = (img.width(), img.height());
    let ox = x0 + (cw.saturating_sub(w)) / 2;
    let oy = y0 + (ch.saturating_sub(h)) / 2;
    for (x, y, px) in img.enumerate_pixels() {
        let (dx, dy) = (ox + x, oy + y);
        if dx < canvas.width() && dy < canvas.height() {
            canvas.put_pixel(dx, dy, *px);
        }
    }
}

/// 把若干张图拼成一张参考图拼片，返回 (路径, 宽, 高, 字节数)。
/// - 3 张 → 1536×1024（每格 512×1024 横排）
/// - 2 张 → 1024×1024（每格 512×1024）
/// - 1 张 → 直接压成 512×1024 单图（不拼）
/// 缓存键：素材 key + 每张源的 stamp，命中直接复用。
pub fn build_refsheet(root: &Path, key: &str, cells: &[String]) -> Result<(String, u32, u32, u64), String> {
    let list: Vec<String> = cells
        .iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty() && Path::new(s).exists())
        .collect();
    if list.is_empty() {
        return Err("没有可用的参考图".into());
    }
    let dir = refsheets_dir(root);
    std::fs::create_dir_all(&dir).map_err(|e| format!("创建拼图目录失败：{e}"))?;
    let mut stamp = String::new();
    for p in &list {
        stamp.push_str(&file_stamp(Path::new(p)));
        stamp.push('-');
    }
    let name = format!("{}_{}.jpg", safe(key), &stamp.chars().take(24).collect::<String>());
    let out = dir.join(&name);
    if out.exists() {
        let bytes = std::fs::metadata(&out).map(|m| m.len()).unwrap_or(0);
        let (w, h) = if list.len() >= 2 { (SHEET_W, SHEET_H) } else { (CELL_W, CELL_H) };
        return Ok((out.to_string_lossy().to_string(), w, h, bytes));
    }

    let (canvas_w, canvas_h) = match list.len() {
        1 => (CELL_W, CELL_H),
        2 => (SHEET2, SHEET_H),
        _ => (SHEET_W, SHEET_H),
    };
    let mut canvas = image::RgbImage::from_pixel(canvas_w, canvas_h, image::Rgb([24, 24, 26]));
    let per_cell = CELL_W;
    for (i, p) in list.iter().take(3).enumerate() {
        let x0 = per_cell * i as u32;
        paste_fit(&mut canvas, p, x0, 0, per_cell, canvas_h);
    }
    // 分栏标注：顶条颜色 + 左下角 F/S/B 点阵标签，帮模型分清正面/侧/背
    let marks: [(char, [u8; 3]); 3] = [('F', [46, 160, 96]), ('S', [60, 120, 210]), ('B', [210, 160, 60])];
    let cells = list.len().min(3);
    for i in 0..cells {
        let x0 = per_cell * i as u32;
        let (ch, color) = marks[i.min(2)];
        for dy in 0..6u32 {
            for dx in 0..per_cell {
                let x = x0 + dx;
                if x < canvas.width() && dy < canvas.height() {
                    canvas.put_pixel(x, dy, image::Rgb(color));
                }
            }
        }
        draw_glyph(&mut canvas, ch, x0 + 12, canvas_h - 60, color);
    }
    canvas
        .save_with_format(&out, image::ImageFormat::Jpeg)
        .map_err(|e| format!("写拼图失败：{e}"))?;
    let bytes = std::fs::metadata(&out).map(|m| m.len()).unwrap_or(0);
    Ok((out.to_string_lossy().to_string(), canvas_w, canvas_h, bytes))
}

/// 参考集预览用拼图：把「这次真正要送进上游的图」横排拼成一张，供界面直接预览。
/// 与 `build_refsheet` 的区别：不打 F/S/B 分栏标记（这里的图可能混着角色与场景），
/// 只做等比贴图；缓存键 = 镜头 id + 每张源的 stamp，命中直接复用。
pub fn build_preview_composite(
    root: &Path,
    shot_id: &str,
    paths: &[String],
) -> Result<(String, u32, u32, u64), String> {
    let list: Vec<String> = paths
        .iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty() && Path::new(s).exists())
        .take(3)
        .collect();
    if list.is_empty() {
        return Err("参考集为空，没有可拼的图".into());
    }
    let dir = refsheets_dir(root);
    std::fs::create_dir_all(&dir).map_err(|e| format!("创建拼图目录失败：{e}"))?;
    let mut stamp = String::new();
    for p in &list {
        stamp.push_str(&file_stamp(Path::new(p)));
        stamp.push('-');
    }
    let name = format!(
        "preview_{}_{}.jpg",
        safe(shot_id),
        &stamp.chars().take(24).collect::<String>()
    );
    let out = dir.join(&name);
    let canvas_w = CELL_W * list.len() as u32;
    let canvas_h = CELL_H;
    if out.exists() {
        let bytes = std::fs::metadata(&out).map(|m| m.len()).unwrap_or(0);
        return Ok((out.to_string_lossy().to_string(), canvas_w, canvas_h, bytes));
    }

    let mut canvas = image::RgbImage::from_pixel(canvas_w, canvas_h, image::Rgb([24, 24, 26]));
    for (i, p) in list.iter().enumerate() {
        paste_fit(&mut canvas, p, CELL_W * i as u32, 0, CELL_W, canvas_h);
    }
    canvas
        .save_with_format(&out, image::ImageFormat::Jpeg)
        .map_err(|e| format!("写拼图失败：{e}"))?;
    let bytes = std::fs::metadata(&out).map(|m| m.len()).unwrap_or(0);
    Ok((out.to_string_lossy().to_string(), canvas_w, canvas_h, bytes))
}

/// 参考集：真正要送进上游的图（≤3 张）+ 说明
#[derive(Default, Clone)]
pub struct RefSet {
    /// 上游参考图路径（角色拼图在前，场景在后）
    pub paths: Vec<String>,
    /// 每张图对应谁（"角色:林渡" / "场景:山门"）
    pub labels: Vec<String>,
    /// 被裁掉/没有图的角色，写清原因
    pub dropped: Vec<String>,
    /// P6-3：没有 adopted 参考图、回退第一张照片（或回退旧字段）的原因
    pub fallback: Vec<String>,
    /// 拼图产物（若有），给前端展示
    pub sheets: Vec<String>,
    /// P7-6：场景是怎么命中的（scene_id / name / atmosphere / none）
    pub scene_matched_by: String,
    /// P7-6：场景没命中时的一句话原因（命中时为空）
    pub scene_note: String,
}

/// 一次场景命中的结果
#[derive(Clone)]
pub struct SceneHit {
    /// location 行
    pub row: Value,
    /// scene_id | name | atmosphere
    pub matched_by: String,
}

/// 解析这一镜的场景（P7-6 口径）：
/// 1. `shot.scene_id` **优先**——绑了就直接用，不再猜文案；
/// 2. `scene_id` 为空时才回退原来的「场景名命中 → atmosphere 关键词命中」猜测；
/// 3. `scene_id` 指向的场景已被删除时不回退猜测，直接判为失效（note 说明原因）。
///
/// 返回 `(命中, 没命中时的一句话原因)`。
pub fn resolve_scene(conn: &Connection, shot: &Value) -> Result<(Option<SceneHit>, String), String> {
    let sid = shot
        .get("scene_id")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    if !sid.is_empty() {
        let loc = db::get_by_id(conn, "location", &sid)?;
        if loc.is_null() {
            return Ok((None, format!("scene_id 指向的场景 {sid} 已不存在")));
        }
        return Ok((
            Some(SceneHit { row: loc, matched_by: "scene_id".into() }),
            String::new(),
        ));
    }

    let desc = shot.get("description").and_then(|v| v.as_str()).unwrap_or("");
    if desc.is_empty() {
        return Ok((None, "镜头没有画面描述，无法按文案匹配场景".into()));
    }
    let locs = db::list(conn, "location", None, None)?;
    for l in locs {
        let lname = l.get("name").and_then(|v| v.as_str()).unwrap_or("");
        let atmos = l.get("atmosphere").and_then(|v| v.as_str()).unwrap_or("");
        if lname.is_empty() {
            continue;
        }
        // 匹配口径（保持原样）：场景名直接出现，或 atmosphere 里的关键词（取 ≥2 字的片段）出现在描述里
        let name_hit = desc.contains(lname);
        let atmos_hit = atmos
            .split(|c: char| c == '，' || c == ',' || c == '。' || c == '、' || c == ' ')
            .map(|w| w.trim())
            .any(|w| w.chars().count() >= 2 && desc.contains(w));
        if !name_hit && !atmos_hit {
            continue;
        }
        return Ok((
            Some(SceneHit {
                row: l,
                matched_by: if name_hit { "name".into() } else { "atmosphere".into() },
            }),
            String::new(),
        ));
    }
    Ok((None, "描述里既没有场景名，也没有场景氛围关键词".into()))
}

/// 按 shot.character_ids 取各角色的采用参考图，拼成 ≤2 张角色图，再加 ≤1 张场景图。
/// 主角优先：role=主角 排最前，其余按出现顺序。
pub fn build_reference_set(store: &Db, root: &Path, shot_id: &str) -> Result<RefSet, String> {
    let conn = store.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let shot = db::get_by_id(&conn, "shot", shot_id.trim())?;
    if shot.is_null() {
        return Err("镜头不存在".into());
    }
    let mut set = RefSet::default();

    // ---- 角色 ----
    let ids_raw = shot.get("character_ids").and_then(|v| v.as_str()).unwrap_or("");
    let ids: Vec<String> = serde_json::from_str::<Value>(ids_raw)
        .ok()
        .and_then(|v| v.as_array().cloned())
        .map(|a| a.iter().filter_map(|x| x.as_str().map(|s| s.to_string())).collect())
        .unwrap_or_default();

    let mut chars: Vec<(String, String, Vec<String>)> = Vec::new(); // (name, role, images)
    for id in &ids {
        let ch = db::get_by_id(&conn, "character", id)?;
        if ch.is_null() {
            set.dropped.push(format!("角色 {id} 已不存在"));
            continue;
        }
        let name = ch.get("name").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let role = ch.get("role").and_then(|v| v.as_str()).unwrap_or("").to_string();
        // P6-3：参考图一律以 asset_photos 为准 —— adopted 参考图优先；
        // 没有 adopted 时回退（按 adopted/创建时间排序后的）第一张，并记录回退原因；
        // 表里还没有照片（迁移前老库 / 资产出图尚未入表）时回退旧字段，同样记原因。
        let (imgs, why) = crate::assets::reference_photos(&conn, "character", id, &ch, 3);
        if let Some(w) = why {
            set.fallback.push(format!("角色「{name}」{w}"));
        }
        if imgs.is_empty() {
            set.dropped.push(format!("角色「{name}」还没有参考图"));
            continue;
        }
        chars.push((name, role, imgs));
    }
    // 主角优先
    chars.sort_by_key(|(_, role, _)| if role == "主角" { 0 } else { 1 });

    for (name, _role, imgs) in chars.iter().take(2) {
        let key = format!("ch_{}", safe(name));
        match build_refsheet(root, &key, &imgs[..imgs.len().min(3)]) {
            Ok((path, _w, _h, _b)) => {
                set.sheets.push(path.clone());
                set.paths.push(path);
                set.labels.push(format!("角色:{name}"));
            }
            Err(e) => set.dropped.push(format!("角色「{name}」拼图失败：{e}")),
        }
    }
    if chars.len() > 2 {
        let extra: Vec<String> = chars.iter().skip(2).map(|(n, _, _)| n.clone()).collect();
        set.dropped.push(format!("超出 2 个角色的参考图被裁掉：{}", extra.join("、")));
    }

    // ---- 场景（可选，最多 1 张）：P7-6 起 scene_id 优先，取不到再回退文案匹配 ----
    let desc = shot.get("description").and_then(|v| v.as_str()).unwrap_or("");
    if set.paths.len() < 3 {
        let (hit, note) = resolve_scene(&conn, &shot)?;
        match hit {
            Some(h) => {
                let l = &h.row;
                let lname = l.get("name").and_then(|v| v.as_str()).unwrap_or("");
                let lid = l.get("id").and_then(|v| v.as_str()).unwrap_or("");
                // 场景参考图同样以 asset_photos 为准（adopted → 第一张 → 旧 ref_images）
                let (cand, why) = if lid.is_empty() {
                    let refs = l.get("ref_images").and_then(|v| v.as_str()).unwrap_or("");
                    (
                        refs.split('\n')
                            .map(|s| s.trim().to_string())
                            .filter(|s| !s.is_empty())
                            .collect::<Vec<String>>(),
                        None,
                    )
                } else {
                    crate::assets::reference_photos(&conn, "location", lid, l, 1)
                };
                if let Some(w) = why {
                    set.fallback.push(format!("场景「{lname}」{w}"));
                }
                match cand.first() {
                    Some(p) if Path::new(p).exists() => {
                        set.paths.push(p.to_string());
                        set.labels.push(format!("场景:{lname}"));
                        set.scene_matched_by = h.matched_by.clone();
                    }
                    Some(_) => {
                        set.scene_note = format!("场景「{lname}」的参考图文件已不存在");
                        set.dropped.push(format!(
                            "场景「{lname}」（{}命中）的参考图文件已不存在",
                            h.matched_by
                        ));
                    }
                    None => {
                        set.scene_note = format!("场景「{lname}」还没有参考图");
                        set.dropped.push(format!(
                            "场景「{lname}」（{}命中）还没有参考图",
                            h.matched_by
                        ));
                    }
                }
            }
            None => {
                set.scene_note = note.clone();
                if !desc.is_empty() {
                    set.dropped.push(format!("没有匹配到场景参考图（{note}）"));
                }
            }
        }
    } else {
        set.scene_note = "参考图已满 3 张，场景图不再参与".into();
    }

    Ok(set)
}

/// 读取通道的参考图能力缓存（provider_config.capabilities），并校验缓存里记录的模型：
/// 通道换了模型（2.1 → 2.5）时旧结论（「不支持参考图」）对新模型不算数，按 unknown 重新探测。
/// 否则换模型后能力缓存会把整条参考图链路永久挡在门外。
pub fn read_capability_for(store: &Db, provider_id: &str, model: &str) -> (bool, String) {
    let Ok(conn) = store.0.lock() else { return (false, "db-lock".into()) };
    let Ok(row) = db::get_by_id(&conn, "provider_config", provider_id) else {
        return (false, "no-row".into());
    };
    let raw = row.get("capabilities").and_then(|v| v.as_str()).unwrap_or("");
    if raw.trim().is_empty() {
        // 没探测过：先认为支持，让第一次调用去试（失败会自动降级并写缓存）
        return (true, "unknown".into());
    }
    let v: Value = serde_json::from_str(raw).unwrap_or_else(|_| json!({}));
    let recorded = v.get("model").and_then(|x| x.as_str()).unwrap_or("").trim().to_string();
    let now = model.trim();
    if !now.is_empty() && recorded != now {
        // 老格式缓存没有 model 字段（2.1 时代写下、被判「不支持」的那种），
        // 不能拿来判新模型的生死，一律按未知重探一次。
        return (true, format!("stale-model({recorded})"));
    }
    let image_ref = v.get("image_ref").and_then(|x| x.as_str()).unwrap_or("unknown");
    (image_ref != "none", image_ref.to_string())
}

/// 写入参考图能力探测结果。
/// 写能力缓存并记下当时的模型名，供 `read_capability_for` 判断结论是否过期。
/// `image_ref` 取值：`edits` / `generations` / `none`（前两者都算「支持参考图」）。
pub fn write_capability_for(
    store: &Db,
    provider_id: &str,
    model: &str,
    image_ref: &str,
    note: &str,
) -> Result<(), String> {
    let conn = store.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let caps = json!({
        "image_ref": image_ref,
        "note": note,
        "model": model,
        "checked_at": chrono::Local::now().format("%Y-%m-%dT%H:%M:%S").to_string(),
    });
    db::upsert(
        &conn,
        "provider_config",
        &json!({ "id": provider_id, "capabilities": caps.to_string() }),
    )?;
    Ok(())
}

/// 参考图 multipart 字段名缓存：`image[]` 还是 `image`。
/// 进程内缓存即可（重启后先试 image[]，失败再自适应）。
static REF_FIELD: std::sync::OnceLock<std::sync::Mutex<std::collections::HashMap<String, String>>> =
    std::sync::OnceLock::new();

fn ref_field_map() -> &'static std::sync::Mutex<std::collections::HashMap<String, String>> {
    REF_FIELD.get_or_init(|| std::sync::Mutex::new(std::collections::HashMap::new()))
}

pub fn read_ref_field(provider_id: &str) -> String {
    ref_field_map()
        .lock()
        .ok()
        .and_then(|m| m.get(provider_id).cloned())
        .unwrap_or_default()
}

pub fn write_ref_field(provider_id: &str, field: &str) -> Result<(), String> {
    if let Ok(mut m) = ref_field_map().lock() {
        m.insert(provider_id.to_string(), field.to_string());
    }
    Ok(())
}

/// 5x7 点阵字模：只画 F / S / B 三个字母，够标识分栏，不引外部字体。
fn draw_glyph(canvas: &mut image::RgbImage, ch: char, x0: u32, y0: u32, color: [u8; 3]) {
    const F: [&str; 7] = ["11111", "10000", "10000", "11110", "10000", "10000", "10000"];
    const S: [&str; 7] = ["01111", "10000", "10000", "01110", "00001", "00001", "11110"];
    const B: [&str; 7] = ["11110", "10001", "10001", "11110", "10001", "10001", "11110"];
    let rows: &[&str; 7] = match ch {
        'F' => &F,
        'S' => &S,
        _ => &B,
    };
    let scale = 5u32;
    // 先铺一层深色底，避免压在人物身上看不清
    for dy in 0..(7 * scale + 8) {
        for dx in 0..(5 * scale + 8) {
            let (x, y) = (x0 + dx, y0 + dy);
            if x < canvas.width() && y < canvas.height() {
                canvas.put_pixel(x, y, image::Rgb([18, 18, 20]));
            }
        }
    }
    for (ry, row) in rows.iter().enumerate() {
        for (rx, bit) in row.chars().enumerate() {
            if bit != '1' {
                continue;
            }
            for sy in 0..scale {
                for sx in 0..scale {
                    let x = x0 + 4 + rx as u32 * scale + sx;
                    let y = y0 + 4 + ry as u32 * scale + sy;
                    if x < canvas.width() && y < canvas.height() {
                        canvas.put_pixel(x, y, image::Rgb(color));
                    }
                }
            }
        }
    }
}

// ---------------------------------------------------------------------------
// 定妆影响面：定妆换了以后，到底哪些镜头该重出
//
// 之前这一环是断的：换了参考图，分镜页那些老静帧还挂着「已出图」，看着像闭环其实没换。
// 这里只做一件事——把「这一镜当前那张图，到底有没有参考现在这版定妆」逐镜判清楚。
// 判定依据只认能核实的证据，拿不准一律 unknown，绝不按「大概一致」兜底。
// ---------------------------------------------------------------------------

/// 判定口径（纯函数，便于单测）：
/// - 埋点 reference=edits → ok（出图时确实带了定妆参考图）
/// - 埋点 reference=text_only 且 text_anchor=on → text（通道不支持参考图，靠提示词硬锁外观）
///   · 但若这张图比当前定妆还早 → stale（定妆换过之后没重出，文字锁也是按旧外观写的）
/// - 埋点 reference=text_only 无文字锁 → text（老口径纯文生图，一致性无保障，提示建议重出）
/// - 无埋点的老图：图比定妆还早 → stale（硬证据）；图晚于定妆 → unknown；文件缺失 → unknown
fn judge_core(
    mark: &str,
    anchor: &str,
    img_time: Option<SystemTime>,
    adopted_time: Option<SystemTime>,
) -> (&'static str, String) {
    match mark {
        "edits" => return ("ok", "出图时带了定妆参考图".into()),
        "text_only" => {
            if let (Some(t), Some(a)) = (img_time, adopted_time) {
                if t < a {
                    return ("stale", "这张图早于当前参考图，当时的外观提示词是旧的，应重出".into());
                }
            }
            if anchor == "on" {
                return (
                    "text",
                    "文字锚定出图：通道不支持参考图，画面一致性靠提示词硬约束保证".into(),
                );
            }
            return (
                "text",
                "纯文生图且未加文字锁：人物一致性无保障，建议重出".into(),
            );
        }
        _ => {}
    }
    match (img_time, adopted_time) {
        (Some(t), Some(a)) if t < a => ("stale", "这张图比当前参考图更早出，不可能参考过它".into()),
        (Some(_), Some(_)) => ("unknown", "图晚于定妆，但当时是否带参考没有记录".into()),
        _ => ("unknown", "图片或参考图文件缺失，无法比对时间".into()),
    }
}

fn mtime_of(path: &str) -> Option<SystemTime> {
    let p = path.trim();
    if p.is_empty() {
        return None;
    }
    std::fs::metadata(p).ok().and_then(|m| m.modified().ok())
}

/// 取「这张镜头图是照什么画的」快照（shot_assets.params_snapshot）。
fn snapshot_of(conn: &Connection, shot_id: &str, image_path: &str) -> Value {
    let rows = match db::list(conn, "shot_assets", Some("shot_id"), Some(shot_id)) {
        Ok(r) => r,
        Err(_) => return Value::Null,
    };
    let hit = rows.into_iter().find(|r| {
        let kind_ok = r.get("kind").and_then(|v| v.as_str()) == Some("image");
        let path_ok = r.get("path").and_then(|v| v.as_str()).map(|s| s == image_path).unwrap_or(false);
        let alive = r
            .get("deleted_at")
            .map(|v| v.is_null() || v.as_str().map(|s| s.is_empty()).unwrap_or(false))
            .unwrap_or(true);
        kind_ok && path_ok && alive
    });
    hit.and_then(|r| {
        r.get("params_snapshot")
            .and_then(|v| v.as_str())
            .and_then(|s| serde_json::from_str::<Value>(s).ok())
    })
    .unwrap_or(Value::Null)
}

fn text_of(v: &Value, k: &str) -> String {
    v.get(k).and_then(|x| x.as_str()).unwrap_or("").trim().to_string()
}

/// 某角色在全部集里出场镜头的影响面。shots 按集号+镜号排序。
pub fn casting_impact_rows(conn: &Connection, character_id: &str) -> Result<Value, String> {
    let cid = character_id.trim();
    if cid.is_empty() {
        return Err("缺少角色 id".into());
    }
    let ch = db::get_by_id(conn, "character", cid)?;
    if ch.is_null() {
        return Err(format!("角色不存在：{cid}"));
    }
    let name = text_of(&ch, "name");
    let pid = text_of(&ch, "project_id");

    // 采用中的参考图：照片表 adopted=1（唯一真源），没有就是「还没采用参考图」
    let photos = crate::assets::photos(conn, "character", cid)?;
    let adopted_row = photos
        .iter()
        .find(|p| p.get("adopted").and_then(|v| v.as_i64()).unwrap_or(0) == 1);
    let adopted_path = adopted_row.map(|p| text_of(p, "path")).unwrap_or_default();
    let adopted_time = mtime_of(&adopted_path);

    let episodes = db::list(conn, "episode", Some("project_id"), Some(&pid))?;
    let mut out: Vec<Value> = Vec::new();
    let (mut n_ok, mut n_text, mut n_stale, mut n_no, mut n_unknown) = (0, 0, 0, 0, 0);
    for ep in &episodes {
        let eid = text_of(ep, "id");
        if eid.is_empty() {
            continue;
        }
        let ep_index = ep.get("index_no").and_then(|v| v.as_i64()).unwrap_or(0);
        let shots = db::list(conn, "shot", Some("episode_id"), Some(&eid))?;
        for s in &shots {
            if !text_of(s, "deleted_at").is_empty() {
                continue;
            }
            let ids = crate::assets::character_ids(s);
            if !ids.iter().any(|x| x == cid) {
                continue;
            }
            let sid = text_of(s, "id");
            let img = text_of(s, "image_path");
            let (status, reason) = if img.is_empty() {
                ("no_image", "这一镜还没有图".to_string())
            } else {
                let snap = snapshot_of(conn, &sid, &img);
                let mark = text_of(&snap, "reference");
                let anchor = text_of(&snap, "text_anchor");
                judge_core(&mark, &anchor, mtime_of(&img), adopted_time)
            };
            match status {
                "ok" => n_ok += 1,
                "text" => n_text += 1,
                "stale" => n_stale += 1,
                "no_image" => n_no += 1,
                _ => n_unknown += 1,
            }
            out.push(json!({
                "shot_id": sid,
                "episode_id": eid,
                "episode_index": ep_index,
                "index_no": s.get("index_no").cloned().unwrap_or(Value::Null),
                "image_path": img,
                "status": status,
                "reason": reason,
                "description": text_of(s, "description"),
            }));
        }
    }
    out.sort_by(|a, b| {
        let ka = (a["episode_index"].as_i64().unwrap_or(0), a["index_no"].as_i64().unwrap_or(0));
        let kb = (b["episode_index"].as_i64().unwrap_or(0), b["index_no"].as_i64().unwrap_or(0));
        ka.cmp(&kb)
    });
    Ok(json!({
        "character_id": cid,
        "name": name,
        "project_id": pid,
        "adopted": adopted_path,
        "counts": {
            "total": out.len(),
            "ok": n_ok,
            "text": n_text,
            "stale": n_stale,
            "no_image": n_no,
            "unknown": n_unknown,
        },
        "shots": out,
    }))
}

#[tauri::command(rename_all = "snake_case")]
pub fn casting_impact(state: tauri::State<'_, Db>, character_id: String) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    casting_impact_rows(&conn, &character_id)
}

#[cfg(test)]
mod impact_tests {
    use super::*;
    use std::path::PathBuf;
    use std::time::Duration;

    fn tmp_db(tag: &str) -> (Connection, PathBuf) {
        let dir = std::env::temp_dir().join(format!("f2_impact_{tag}_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("project.db");
        (db::open(&p).expect("打开测试库失败"), p)
    }

    /// 埋点优先：带参考=ok；纯文生图默认=text（不是 stale），只有「图比定妆早」才 stale
    #[test]
    fn judge_prefers_recorded_mark() {
        let now = SystemTime::now();
        let old = now - Duration::from_secs(100);
        assert_eq!(judge_core("edits", "off", Some(old), Some(now)).0, "ok");
        assert_eq!(judge_core("text_only", "on", Some(now), Some(old)).0, "text");
        assert_eq!(judge_core("text_only", "off", Some(now), Some(old)).0, "text");
        // 定妆换过之后没重出：文字锁也是按旧外观写的，必须算落后
        assert_eq!(judge_core("text_only", "on", Some(old), Some(now)).0, "stale");
    }

    /// 没有埋点的老图：只认「图比定妆早」这条硬证据，其余一律 unknown，不猜一致
    #[test]
    fn judge_falls_back_to_mtime_never_guesses_ok() {
        let now = SystemTime::now();
        let old = now - Duration::from_secs(100);
        let later = now + Duration::from_secs(100);
        assert_eq!(judge_core("", "", Some(old), Some(now)).0, "stale");
        assert_eq!(judge_core("", "", Some(later), Some(now)).0, "unknown");
        assert_eq!(judge_core("", "", None, Some(now)).0, "unknown");
        assert_eq!(judge_core("", "", Some(later), None).0, "unknown");
    }

    /// 影响面逐镜判定：没图 / 纯文生图 / 别的角色 / 带参考四种分开算
    #[test]
    fn impact_counts_each_shot_by_evidence() {
        let (conn, _p) = tmp_db("counts");
        conn.execute("INSERT INTO project (id, title) VALUES ('p1', '测试')", []).unwrap();
        conn.execute(
            "INSERT INTO character (id, project_id, name) VALUES ('c1', 'p1', '林渡')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO character (id, project_id, name) VALUES ('c2', 'p1', '苏晚')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO asset_photos (id, project_id, asset_type, asset_id, name, path, adopted, source)
             VALUES ('ap1', 'p1', 'character', 'c1', 'front', 'D:/nope/front.jpg', 1, 'gen')",
            [],
        )
        .unwrap();
        conn.execute("INSERT INTO episode (id, project_id, index_no) VALUES ('e1', 'p1', 1)", []).unwrap();
        let ins = |sid: &str, idx: i64, img: &str, chars: &str| {
            conn.execute(
                "INSERT INTO shot (id, episode_id, index_no, image_path, character_ids) VALUES (?1, 'e1', ?2, ?3, ?4)",
                rusqlite::params![sid, idx, img, chars],
            )
            .unwrap();
        };
        ins("s1", 1, "", "[\"c1\"]"); // 没图
        ins("s2", 2, "D:/nope/s2.jpg", "[\"c1\"]"); // 有图 + 埋点 text_only
        ins("s3", 3, "D:/nope/s3.jpg", "[\"c2\"]"); // 别的角色，不计
        ins("s4", 4, "D:/nope/s4.jpg", "[\"c1\"]"); // 有图 + 埋点 edits
        conn.execute(
            "INSERT INTO shot_assets (id, shot_id, kind, path, params_snapshot) VALUES
                ('a1','s2','image','D:/nope/s2.jpg','{\"reference\":\"text_only\",\"text_anchor\":\"on\"}'),
                ('a2','s4','image','D:/nope/s4.jpg','{\"reference\":\"edits\"}')",
            [],
        )
        .unwrap();

        let r = casting_impact_rows(&conn, "c1").unwrap();
        assert_eq!(r["name"], json!("林渡"));
        assert_eq!(r["counts"]["total"], json!(3));
        assert_eq!(r["counts"]["no_image"], json!(1));
        // 纯文生图带文字锁 → text（可接受口径），不再算落后
        assert_eq!(r["counts"]["text"], json!(1));
        assert_eq!(r["counts"]["stale"], json!(0));
        assert_eq!(r["counts"]["ok"], json!(1));
        let shots = r["shots"].as_array().unwrap();
        assert_eq!(shots[0]["shot_id"], json!("s1"));
        assert_eq!(shots[1]["status"], json!("text"));
        assert_eq!(shots[2]["status"], json!("ok"));
    }

    /// 缺角色要报错，不能返回空结果让人误以为「没有受影响镜头」
    #[test]
    fn impact_rejects_unknown_character() {
        let (conn, _p) = tmp_db("unknown");
        assert!(casting_impact_rows(&conn, "nope").is_err());
        assert!(casting_impact_rows(&conn, "  ").is_err());
    }
}
