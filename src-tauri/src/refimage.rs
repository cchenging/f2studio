//! 参考图链路：缩略图缓存、定妆图拼合、参考集组装。
//!
//! 三个目的：
//! 1. **预览减负**：Lightbox / 卡片一律读缩略图（≤1600px），不再直接解码原图；
//! 2. **省 token**：一个角色的三视图拼成一张 1536×1024，比传三张单图少 2/3 的图数量；
//! 3. **一致性前置**：出图时按 shot.character_ids 去取「定妆图」，而不是靠文字硬猜。
use crate::db::{self, Db};
use rusqlite::Connection;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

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

/// 把若干张图拼成一张定妆图拼片，返回 (路径, 宽, 高, 字节数)。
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
    /// P6-3：没有 adopted 定妆照、回退第一张照片（或回退旧字段）的原因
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

/// 按 shot.character_ids 取各角色的采用定妆图，拼成 ≤2 张角色图，再加 ≤1 张场景图。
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
        // P6-3：参考图一律以 asset_photos 为准 —— adopted 定妆照优先；
        // 没有 adopted 时回退（按 adopted/创建时间排序后的）第一张，并记录回退原因；
        // 表里还没有照片（迁移前老库 / 资产出图尚未入表）时回退旧字段，同样记原因。
        let (imgs, why) = crate::assets::reference_photos(&conn, "character", id, &ch, 3);
        if let Some(w) = why {
            set.fallback.push(format!("角色「{name}」{w}"));
        }
        if imgs.is_empty() {
            set.dropped.push(format!("角色「{name}」还没有定妆图"));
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

/// 读取通道的参考图能力缓存（provider_config.capabilities）。
pub fn read_capability(store: &Db, provider_id: &str) -> (bool, String) {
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
    let image_ref = v.get("image_ref").and_then(|x| x.as_str()).unwrap_or("unknown");
    (image_ref != "none", image_ref.to_string())
}

/// 写入参考图能力探测结果。
pub fn write_capability(store: &Db, provider_id: &str, image_ref: &str, note: &str) -> Result<(), String> {
    let conn = store.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let caps = json!({
        "image_ref": image_ref,
        "note": note,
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
