//! G-18 图像编辑（局部重绘 / 姿态锁）——纯函数层，全部可单测。
//!
//! 这一层只做「不依赖网络、不依赖数据库」的重活：
//! 1. 归一化选区（0..1）与像素矩形互转、最小面积校验；
//! 2. 生成 OpenAI 兼容 `/v1/images/edits` 的蒙版 PNG（选区内透明=可改，选区外不透明=保留）；
//! 3. 把模型返回的编辑结果**只回贴进选区**（带羽化边），选区外逐像素保持原图——
//!    这是「失败/跑偏都不破坏原图」的最后一道保险：无论上游返回什么，没框的地方都不会被改；
//! 4. 局部重绘 / 姿态锁的提示词拼装、口令长度校验；
//! 5. 姿态参考图必须落在本工程 `assets/` 目录内（防任意读盘）。
//!
//! 真正的网络调用与落库在 `media.rs::shot_image_edit_core`。

use image::imageops::FilterType;
use image::{ImageEncoder, Rgba, RgbaImage};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

/// 归一化选区（相对原图宽高的 0..1 比例）
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct EditRect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

/// 选区最小边长占比：拖得太小（误点）不出图
pub const MIN_RECT_FRAC: f64 = 0.02;
/// 重绘指令上限（字）
pub const MAX_INSTRUCTION_CHARS: usize = 300;
/// 选区回贴的羽化边宽度（像素）；选区太小会自动收窄，但永远不会越出选区
pub const FEATHER_PX: u32 = 8;

pub const MSG_NO_INSTRUCTION: &str = "请先写清楚选区里要改什么（例如：把外套换成黑色皮夹克、把右手放下）";
pub const MSG_INSTRUCTION_TOO_LONG: &str = "重绘指令太长了，请控制在 300 字以内（写具体要改成什么）";
pub const MSG_RECT_TOO_SMALL: &str = "框选区域太小：请在画面上拖出一块更大的选区（至少占画面 2% × 2%）";
pub const MSG_POSE_MISSING: &str = "用参考图锁姿态必须先选一张姿态参考图";
pub const MSG_NO_CHANNEL_REF: &str =
    "当前通道不支持参考图，无法用参考图锁姿态；本次未改动原图，可换支持参考图的通道再试";
pub const MSG_MODE_UNKNOWN: &str = "不支持的修图方式（只支持 局部重绘 / 姿态锁）";
pub const MSG_RECT_MISSING: &str = "请先在画面上拖出要改的区域（局部重绘必须框选）";
pub const MSG_NO_BASE_IMAGE: &str = "该镜头还没有当前画面：局部重绘与姿态锁都要基于现有画面，请先出图";

/// 外部姿态图导入上限（字节）
pub const MAX_POSE_IMPORT_BYTES: u64 = 30 * 1024 * 1024;
pub const MSG_POSE_EMPTY: &str = "没有选择要导入的姿态参考图（请先从电脑里选一张图片）";
pub const MSG_POSE_NOT_IMAGE: &str = "选的文件不是可识别的图片：姿态参考图只支持 PNG / JPG / WebP";
pub const MSG_POSE_TOO_LARGE: &str = "姿态参考图太大了（超过 30MB），请换一张小一点的图片";
/// 外部姿态图在工程素材目录下的子目录名
pub const POSE_REF_DIR: &str = "pose_refs";

/// 整张图选区（姿态锁结果按原图尺寸整体回贴，不做选区遮罩）
pub const FULL_RECT: EditRect = EditRect { x: 0.0, y: 0.0, w: 1.0, h: 1.0 };

/// 模式归一："inpaint"（默认/空）= 局部重绘；"pose" = 参考图锁姿态
pub fn norm_mode(raw: &str) -> Result<&'static str, String> {
    match raw.trim().to_lowercase().as_str() {
        "" | "inpaint" => Ok("inpaint"),
        "pose" => Ok("pose"),
        _ => Err(MSG_MODE_UNKNOWN.into()),
    }
}

/// 读图尺寸（不落盘、不依赖网络）
pub fn image_size(bytes: &[u8]) -> Result<(u32, u32), String> {
    let img = image::load_from_memory(bytes).map_err(|e| format!("读取图片尺寸失败：{e}"))?;
    if img.width() == 0 || img.height() == 0 {
        return Err("图片尺寸为 0".into());
    }
    Ok((img.width(), img.height()))
}

fn clamp_unit(v: f64) -> f64 {
    if v.is_finite() {
        v.clamp(0.0, 1.0)
    } else {
        0.0
    }
}

fn round4(v: f64) -> f64 {
    (v * 10000.0).round() / 10000.0
}

/// 选区校验 + 收进画面内：越界会被裁到 0..1；太扁/太小给出中文原因
pub fn validate_rect(r: EditRect) -> Result<EditRect, String> {
    let x0 = clamp_unit(r.x);
    let y0 = clamp_unit(r.y);
    let x1 = clamp_unit(r.x + r.w);
    let y1 = clamp_unit(r.y + r.h);
    let w = (x1 - x0).max(0.0);
    let h = (y1 - y0).max(0.0);
    if w < MIN_RECT_FRAC || h < MIN_RECT_FRAC {
        return Err(MSG_RECT_TOO_SMALL.into());
    }
    Ok(EditRect {
        x: round4(x0),
        y: round4(y0),
        w: round4(w),
        h: round4(h),
    })
}

/// 归一化选区 → 原图像素矩形 (left, top, width, height)；至少 1×1 像素，且不越界
pub fn rect_px(r: &EditRect, width: u32, height: u32) -> Result<(u32, u32, u32, u32), String> {
    if width < 2 || height < 2 {
        return Err("原图尺寸太小，无法框选重绘".into());
    }
    let w = width as f64;
    let h = height as f64;
    let x0 = (clamp_unit(r.x) * w).floor() as i64;
    let y0 = (clamp_unit(r.y) * h).floor() as i64;
    let x1 = ((clamp_unit(r.x) + clamp_unit(r.w).min(1.0 - clamp_unit(r.x))) * w).ceil() as i64;
    let y1 = ((clamp_unit(r.y) + clamp_unit(r.h).min(1.0 - clamp_unit(r.y))) * h).ceil() as i64;
    let x0 = x0.clamp(0, width as i64 - 1);
    let y0 = y0.clamp(0, height as i64 - 1);
    let x1 = x1.clamp(x0 + 1, width as i64);
    let y1 = y1.clamp(y0 + 1, height as i64);
    Ok((x0 as u32, y0 as u32, (x1 - x0) as u32, (y1 - y0) as u32))
}

/// 表单里的指令：切口空白；局部重绘必填，姿态锁可留空；超长给中文原因
pub fn validate_instruction(raw: &str, required: bool) -> Result<String, String> {
    let text = raw.trim().to_string();
    if text.is_empty() {
        if required {
            return Err(MSG_NO_INSTRUCTION.into());
        }
        return Ok(text);
    }
    let n = text.chars().count();
    if n > MAX_INSTRUCTION_CHARS {
        return Err(format!(
            "{}（现在 {} 字）",
            MSG_INSTRUCTION_TOO_LONG, n
        ));
    }
    Ok(text)
}

/// 生成蒙版 PNG：与原图同尺寸；**选区内透明（alpha=0）= 可重绘**，选区外不透明 = 保留
/// （OpenAI 兼容 `/v1/images/edits` 的 mask 约定；encoding 固定 RGBA8 PNG）
pub fn mask_png(width: u32, height: u32, rect: &EditRect) -> Result<Vec<u8>, String> {
    if width == 0 || height == 0 {
        return Err("原图尺寸为 0，无法生成蒙版".into());
    }
    let (rx, ry, rw, rh) = rect_px(rect, width, height)?;
    let mut img = RgbaImage::from_pixel(width, height, Rgba([0, 0, 0, 255]));
    for y in ry..ry + rh {
        for x in rx..rx + rw {
            img.put_pixel(x, y, Rgba([0, 0, 0, 0]));
        }
    }
    let mut out: Vec<u8> = Vec::new();
    {
        let enc = image::codecs::png::PngEncoder::new(&mut out);
        enc.write_image(img.as_raw(), width, height, image::ExtendedColorType::Rgba8)
            .map_err(|e| format!("编码蒙版失败：{e}"))?;
    }
    Ok(out)
}

/// 选区回贴的结果
pub struct Composite {
    pub bytes: Vec<u8>,
    pub width: u32,
    pub height: u32,
}

/// 把编辑结果只回贴进选区：尺寸不同先缩放到原图尺寸；选区内按羽化权重混合（边缘平滑过渡，
/// 内部完全取编辑结果）；**选区外直接拷贝原图像素，逐像素不变**。输出 PNG（RGBA8）。
pub fn composite_region(
    base_bytes: &[u8],
    edited_bytes: &[u8],
    rect: &EditRect,
    feather: u32,
) -> Result<Composite, String> {
    let base = image::load_from_memory(base_bytes).map_err(|e| format!("读取原图失败：{e}"))?;
    let (w, h) = (base.width(), base.height());
    if w == 0 || h == 0 {
        return Err("原图尺寸为 0，无法回贴".into());
    }
    let mut out = base.to_rgba8();
    let edited = image::load_from_memory(edited_bytes).map_err(|e| format!("读取重绘结果失败：{e}"))?;
    let ed = if edited.width() != w || edited.height() != h {
        edited.resize_exact(w, h, FilterType::Triangle).to_rgba8()
    } else {
        edited.to_rgba8()
    };
    let (rx, ry, rw, rh) = rect_px(rect, w, h)?;
    let f = feather.min(rw / 2).min(rh / 2);
    for y in ry..ry + rh {
        for x in rx..rx + rw {
            let wt: f32 = if f == 0 {
                1.0
            } else {
                let dx = (x - rx).min(rx + rw - 1 - x);
                let dy = (y - ry).min(ry + rh - 1 - y);
                let d = dx.min(dy) as f32 + 1.0;
                let t = (d / f as f32).clamp(0.0, 1.0);
                t * t * (3.0 - 2.0 * t)
            };
            let p = out.get_pixel(x, y).0;
            let q = ed.get_pixel(x, y).0;
            let mix = |a: u8, b: u8| -> u8 {
                (a as f32 * (1.0 - wt) + b as f32 * wt)
                    .round()
                    .clamp(0.0, 255.0) as u8
            };
            out.put_pixel(
                x,
                y,
                Rgba([mix(p[0], q[0]), mix(p[1], q[1]), mix(p[2], q[2]), 255]),
            );
        }
    }
    let mut png: Vec<u8> = Vec::new();
    {
        let enc = image::codecs::png::PngEncoder::new(&mut png);
        enc.write_image(out.as_raw(), w, h, image::ExtendedColorType::Rgba8)
            .map_err(|e| format!("编码编辑结果失败：{e}"))?;
    }
    Ok(Composite {
        bytes: png,
        width: w,
        height: h,
    })
}

/// 局部重绘提示词：前置原提示词与画风 → 重绘指令 → 选区外原样约束（→ 姿态参考约束）
pub fn inpaint_prompt(base: &str, instruction: &str, has_pose: bool) -> String {
    let mut parts: Vec<String> = Vec::new();
    let base = base.trim();
    if !base.is_empty() {
        parts.push(base.to_string());
    }
    parts.push(format!("只修改框选区域：{}", instruction.trim()));
    parts.push(
        "框选区域以外的一切保持原样：构图、机位、光线、人物长相与服装都不变".to_string(),
    );
    if has_pose {
        parts.push("框选区域内的姿势以姿态参考图为准，人物身份与画风保持不变".to_string());
    }
    parts.join("，")
}

/// 参考图锁姿态提示词：原提示词 + 可选指令 + 姿态约束（只锁动作/朝向/机位，不照搬脸和衣服）
pub fn pose_prompt(base: &str, instruction: &str) -> String {
    let mut parts: Vec<String> = Vec::new();
    let base = base.trim();
    if !base.is_empty() {
        parts.push(base.to_string());
    }
    let ins = instruction.trim();
    if !ins.is_empty() {
        parts.push(format!("本次额外要求：{ins}"));
    }
    parts.push(
        "按姿态参考图的姿势重画：人物动作、肢体朝向与镜头机位以姿态参考图为准；\
         人物长相、发型、服装与画风沿用本片设定，不要照搬姿态参考图的人脸与衣服"
            .to_string(),
    );
    parts.join("，")
}

/// 蒙版被拒后是否允许降级（网络硬错误不降级，直接失败）
pub fn mask_fallback_allowed(err: &str) -> bool {
    let e = err.to_lowercase();
    if ["超时", "连接失败", "客户端创建失败", "base url 为空"]
        .iter()
        .any(|k| e.contains(k))
    {
        return false;
    }
    [
        "http 400",
        "http 404",
        "http 405",
        "http 415",
        "http 422",
        "mask",
        "蒙版",
        "unsupported",
        "not support",
        "unknown field",
        "invalid field",
        "not found",
    ]
    .iter()
    .any(|k| e.contains(k))
}

/// 姿态参考图必须存在，且在本工程 `assets/` 素材目录内（防借参数读任意磁盘文件）
pub fn resolve_pose_ref(root: &Path, raw: &str) -> Result<PathBuf, String> {
    let text = raw.trim();
    if text.is_empty() {
        return Err(MSG_POSE_MISSING.into());
    }
    let p = PathBuf::from(text);
    if !p.is_file() {
        return Err("姿态参考图不存在（可能已被移走或删除）".into());
    }
    let assets = root.join("assets");
    let assets_canon = assets
        .canonicalize()
        .map_err(|_| "工程素材目录不存在，无法校验姿态参考图".to_string())?;
    let p_canon = p
        .canonicalize()
        .map_err(|_| "姿态参考图不存在（可能已被移走或删除）".to_string())?;
    if !p_canon.starts_with(&assets_canon) {
        return Err("姿态参考图必须来自本工程素材或候选图，已拒绝读取工程目录以外的文件".into());
    }
    Ok(p)
}

/* ------------------------------------------------------------------ *
 * G-18 姿态参考选择器：外部姿态图入库 + 工程素材归属判定（纯函数，可单测）
 * ------------------------------------------------------------------ */

/// 工程素材根目录 `<root>/assets`
pub fn assets_dir(root: &Path) -> PathBuf {
    root.join("assets")
}

/// 外部姿态图入库目录 `<root>/assets/pose_refs`
pub fn pose_refs_dir(root: &Path) -> PathBuf {
    assets_dir(root).join(POSE_REF_DIR)
}

/// 工程 assets 目录的真实路径（目录还不存在时 None）
pub fn assets_canon(root: &Path) -> Option<PathBuf> {
    assets_dir(root).canonicalize().ok()
}

/// 该路径指向的文件是否真实存在且就在工程 `assets/` 内（可直接当姿态参考，无需再导入）
pub fn inside_assets(root: &Path, raw: &str) -> bool {
    let text = raw.trim();
    if text.is_empty() {
        return false;
    }
    let Ok(file) = Path::new(text).canonicalize() else {
        return false;
    };
    match assets_canon(root) {
        Some(assets) => file.is_file() && file.starts_with(&assets),
        None => false,
    }
}

/// 外部姿态图文件后缀是否受支持（列目录用：png / jpg / jpeg / webp）
pub fn is_pose_image_file(path: &Path) -> bool {
    let ext = path
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    matches!(ext.as_str(), "png" | "jpg" | "jpeg" | "webp")
}

/// 按文件头判定姿态参考图格式（PNG / JPG / WebP），其它一律不认
pub fn pose_image_ext(bytes: &[u8]) -> Result<&'static str, String> {
    if bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]) {
        Ok("png")
    } else if bytes.len() >= 3 && bytes[0] == 0xFF && bytes[1] == 0xD8 && bytes[2] == 0xFF {
        Ok("jpg")
    } else if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Ok("webp")
    } else {
        Err(MSG_POSE_NOT_IMAGE.into())
    }
}

/// 外部姿态图导入前校验：大小上限 → 魔数格式 → 真能解出宽高；通过返回扩展名
pub fn validate_pose_import(bytes: &[u8]) -> Result<&'static str, String> {
    if bytes.len() as u64 > MAX_POSE_IMPORT_BYTES {
        return Err(format!(
            "{}（当前 {:.1}MB）",
            MSG_POSE_TOO_LARGE,
            bytes.len() as f64 / 1048576.0
        ));
    }
    if bytes.is_empty() {
        return Err(MSG_POSE_NOT_IMAGE.into());
    }
    let ext = pose_image_ext(bytes)?;
    image_size(bytes).map_err(|_| MSG_POSE_NOT_IMAGE.to_string())?;
    Ok(ext)
}

/// 外部姿态图入库文件名前缀：取原文件名（去目录/后缀），只留字母数字与 `-` `_`，最长 24 字
fn pose_stem(orig_name: &str) -> String {
    let file = orig_name.rsplit(['/', '\\']).next().unwrap_or(orig_name);
    let stem = file.rsplit_once('.').map(|(s, _)| s).unwrap_or(file);
    let cleaned: String = stem
        .chars()
        .filter(|c| c.is_alphanumeric() || *c == '-' || *c == '_')
        .take(24)
        .collect();
    if cleaned.is_empty() {
        "pose".to_string()
    } else {
        cleaned
    }
}

/// 把外部图片字节复制进工程素材 `assets/pose_refs/`：
/// 命名 `pose_<原文件名>_<时间戳>.<ext>`（重名自动加序号，不覆盖旧图）；返回落盘路径。
pub fn import_pose_ref_bytes(root: &Path, orig_name: &str, bytes: &[u8]) -> Result<PathBuf, String> {
    let ext = validate_pose_import(bytes)?;
    let dir = pose_refs_dir(root);
    std::fs::create_dir_all(&dir).map_err(|e| format!("创建外部姿态图目录失败：{e}"))?;
    let stem = pose_stem(orig_name);
    let stamp = chrono::Local::now().format("%Y%m%d_%H%M%S").to_string();
    let mut dest = dir.join(format!("pose_{stem}_{stamp}.{ext}"));
    let mut n = 2;
    while dest.exists() {
        dest = dir.join(format!("pose_{stem}_{stamp}_{n}.{ext}"));
        n += 1;
    }
    std::fs::write(&dest, bytes).map_err(|e| format!("写入外部姿态图失败：{e}"))?;
    Ok(dest)
}

/// 按原图宽高比挑一个 OpenAI edits 支持的 size（结果会被缩放到原图尺寸再回贴，不影响落盘比例）
pub fn edit_size_for(width: u32, height: u32) -> &'static str {
    let w = width.max(1) as f64;
    let h = height.max(1) as f64;
    let r = w / h;
    if r < 0.85 {
        "1024x1536"
    } else if r > 1.18 {
        "1536x1024"
    } else {
        "1024x1024"
    }
}

/// 编辑结果的口径摘要（给前端提示与落库快照用）
pub fn mask_mode_note(mode: &str) -> String {
    match mode {
        "masked" => "已按蒙版只重绘选区".into(),
        "edits_region" => "该通道不支持蒙版，已按参考图编辑后只回贴选区".into(),
        "generations_region" => "该通道不支持蒙版，已按参考图生成后只回贴选区".into(),
        "text_region" => "该通道不支持参考图与蒙版，已按文字生成后只回贴选区".into(),
        "pose_ref" => "已按姿态参考图重绘（只锁动作、朝向与机位，不换脸不换装）".into(),
        _ => mode.to_string(),
    }
}

/// 任务 request_json 是否图像编辑任务（task.rs 重放与 media.rs 落任务共用口径）
pub fn is_edit_request(req: &Value) -> bool {
    req.get("image_edit")
        .and_then(|v| v.as_bool())
        .unwrap_or(false)
}

pub fn rect_to_value(r: &EditRect) -> Value {
    json!({ "x": r.x, "y": r.y, "w": r.w, "h": r.h })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rect(x: f64, y: f64, w: f64, h: f64) -> EditRect {
        EditRect { x, y, w, h }
    }

    fn solid_png(w: u32, h: u32, rgba: [u8; 4]) -> Vec<u8> {
        let img = RgbaImage::from_pixel(w, h, Rgba(rgba));
        let mut out = Vec::new();
        let enc = image::codecs::png::PngEncoder::new(&mut out);
        enc.write_image(img.as_raw(), w, h, image::ExtendedColorType::Rgba8)
            .unwrap();
        out
    }

    #[test]
    fn validate_rect_clamps_and_rejects_tiny() {
        // 越界被收进 0..1
        let r = validate_rect(rect(0.8, 0.9, 0.5, 0.5)).unwrap();
        assert_eq!(r, rect(0.8, 0.9, 0.2, 0.1));
        // 负坐标被收到 0
        let r = validate_rect(rect(-0.2, -0.1, 0.5, 0.4)).unwrap();
        assert_eq!(r, rect(0.0, 0.0, 0.3, 0.3));
        // 非数按空选区拒绝（不能把 NaN 悄悄变成 0 面积继续）
        assert_eq!(validate_rect(rect(0.1, f64::NAN, 0.5, 0.4)).unwrap_err(), MSG_RECT_TOO_SMALL);
        // 太小 / 空选区 → 中文原因
        assert_eq!(validate_rect(rect(0.1, 0.1, 0.01, 0.5)).unwrap_err(), MSG_RECT_TOO_SMALL);
        assert_eq!(validate_rect(rect(0.1, 0.1, 0.5, 0.0)).unwrap_err(), MSG_RECT_TOO_SMALL);
    }

    #[test]
    fn rect_px_maps_and_never_escapes_image() {
        let r = rect(0.25, 0.5, 0.5, 0.5);
        assert_eq!(rect_px(&r, 400, 300).unwrap(), (100, 150, 200, 150));
        // 边界贴住右下角不越界
        let edge = EditRect { x: 0.99, y: 0.99, w: 0.5, h: 0.5 };
        let (x, y, w, h) = rect_px(&edge, 100, 100).unwrap();
        assert!(x + w <= 100 && y + h <= 100 && w >= 1 && h >= 1, "{x},{y},{w},{h}");
    }

    #[test]
    fn instruction_rules() {
        assert_eq!(validate_instruction("   ", true).unwrap_err(), MSG_NO_INSTRUCTION);
        assert_eq!(validate_instruction("  ", false).unwrap(), "");
        assert_eq!(validate_instruction("  把外套换成黑色皮夹克  ", true).unwrap(), "把外套换成黑色皮夹克");
        let long = "改".repeat(MAX_INSTRUCTION_CHARS + 1);
        assert!(validate_instruction(&long, true).unwrap_err().contains("重绘指令太长了"));
        assert!(validate_instruction(&"改".repeat(MAX_INSTRUCTION_CHARS), true).is_ok());
    }

    #[test]
    fn mask_is_transparent_inside_and_opaque_outside() {
        let r = rect(0.25, 0.25, 0.5, 0.5);
        let png = mask_png(40, 40, &r).unwrap();
        let m = image::load_from_memory(&png).unwrap().to_rgba8();
        assert_eq!((m.width(), m.height()), (40, 40));
        // 选区内透明（可改）
        assert_eq!(m.get_pixel(20, 20).0[3], 0);
        assert_eq!(m.get_pixel(10, 10).0[3], 0);
        // 选区外不透明（保留）
        assert_eq!(m.get_pixel(2, 2).0[3], 255);
        assert_eq!(m.get_pixel(39, 39).0[3], 255);
        // 边界：x=10..30 为选区，x=9 保留
        assert_eq!(m.get_pixel(9, 20).0[3], 255);
        assert_eq!(m.get_pixel(30, 20).0[3], 255);
    }

    #[test]
    fn composite_only_touches_selection_and_keeps_outside_byte_identical() {
        let base = solid_png(60, 80, [200, 10, 10, 255]);
        let edited = solid_png(20, 20, [10, 220, 30, 255]); // 尺寸不同 → 应被缩放后使用
        let r = rect(0.25, 0.25, 0.5, 0.5); // px: x 15..45, y 20..60
        let out = composite_region(&base, &edited, &r, 0).unwrap();
        assert_eq!((out.width, out.height), (60, 80));
        let img = image::load_from_memory(&out.bytes).unwrap().to_rgba8();
        // 选区内部：全取编辑结果
        for (x, y) in [(16u32, 21u32), (30, 40), (44, 59)] {
            let p = img.get_pixel(x, y).0;
            assert_eq!((p[0], p[1], p[2]), (10, 220, 30), "inside {x},{y}");
        }
        // 选区外：逐像素等于原图
        for (x, y) in [(0u32, 0u32), (14, 20), (45, 40), (30, 60), (59, 79), (15, 19), (15, 60)] {
            let p = img.get_pixel(x, y).0;
            assert_eq!((p[0], p[1], p[2]), (200, 10, 10), "outside {x},{y}");
        }
    }

    #[test]
    fn composite_feather_blends_edge_and_is_clamped_to_rect() {
        let base = solid_png(40, 40, [0, 0, 0, 255]);
        let edited = solid_png(40, 40, [255, 255, 255, 255]);
        let r = rect(0.25, 0.25, 0.5, 0.5); // 20x20 像素
        let out = composite_region(&base, &edited, &r, FEATHER_PX).unwrap();
        let img = image::load_from_memory(&out.bytes).unwrap().to_rgba8();
        // 边缘像素是混合色（0<v<255），中心像素全取编辑结果
        let edge = img.get_pixel(10, 20).0[0];
        assert!(edge > 0 && edge < 255, "edge={edge}");
        assert_eq!(img.get_pixel(20, 20).0[0], 255);
        // 选区外仍是纯原图
        assert_eq!(img.get_pixel(9, 20).0[0], 0);
        assert_eq!(img.get_pixel(30, 20).0[0], 0);
        // 羽化超过选区一半时自动收窄：8x8 选区不应越界或除零
        let small = rect(0.25, 0.25, 0.2, 0.2); // 8x8 px
        let out2 = composite_region(&base, &edited, &small, FEATHER_PX).unwrap();
        let img2 = image::load_from_memory(&out2.bytes).unwrap().to_rgba8();
        assert_eq!(img2.get_pixel(19, 20).0[0], 0, "outside small rect untouched");
    }

    #[test]
    fn prompts_carry_constraints() {
        let p = inpaint_prompt("写实电影感，林晴，黑色短发", "把外套换成黑色皮夹克", false);
        assert!(p.starts_with("写实电影感，林晴，黑色短发，只修改框选区域：把外套换成黑色皮夹克"));
        assert!(p.contains("框选区域以外的一切保持原样"));
        assert!(!p.contains("姿态参考图"));
        let p2 = inpaint_prompt("", "去掉手里的伞", true);
        assert!(!p2.starts_with('，'));
        assert!(p2.contains("姿势以姿态参考图为准"));

        let q = pose_prompt("写实电影感，林晴，黑色短发", "右手抬起");
        assert!(q.contains("本次额外要求：右手抬起"));
        assert!(q.contains("按姿态参考图的姿势重画"));
        assert!(q.contains("不要照搬姿态参考图的人脸与衣服"));
        assert!(!pose_prompt("", "").starts_with('，'));
    }

    #[test]
    fn mask_fallback_classification() {
        assert!(mask_fallback_allowed("参考图出图被拒（HTTP 400 · Unknown parameter: mask）"));
        assert!(mask_fallback_allowed("HTTP 422 · mask field not supported"));
        assert!(mask_fallback_allowed("HTTP 404 说明该通道没有 /images/edits 端点"));
        assert!(!mask_fallback_allowed("参考图出图超时（60s）"));
        assert!(!mask_fallback_allowed("参考图出图连接失败：dns error"));
        assert!(!mask_fallback_allowed("参考图出图被拒（HTTP 401 · invalid api key）"));
    }

    #[test]
    fn pose_ref_must_live_under_project_assets() {
        let root = std::env::temp_dir().join(format!("f2_g18_ref_{}", std::process::id()));
        let assets = root.join("assets").join("images");
        std::fs::create_dir_all(&assets).unwrap();
        let inside = assets.join("pose.png");
        std::fs::write(&inside, solid_png(4, 4, [1, 2, 3, 255])).unwrap();
        let outside = std::env::temp_dir().join(format!("f2_g18_out_{}.png", std::process::id()));
        std::fs::write(&outside, solid_png(4, 4, [9, 9, 9, 255])).unwrap();

        assert!(resolve_pose_ref(&root, &inside.to_string_lossy()).is_ok());
        let bad = resolve_pose_ref(&root, &outside.to_string_lossy()).unwrap_err();
        assert!(bad.contains("必须来自本工程素材"), "{bad}");
        assert!(resolve_pose_ref(&root, "").unwrap_err().contains("必须先选一张姿态参考图"));
        assert!(resolve_pose_ref(&root, &assets.join("nope.png").to_string_lossy())
            .unwrap_err()
            .contains("不存在"));
        let _ = std::fs::remove_dir_all(&root);
        let _ = std::fs::remove_file(&outside);
    }

    #[test]
    fn edit_size_and_flags() {
        assert_eq!(edit_size_for(300, 500), "1024x1536");
        assert_eq!(edit_size_for(500, 300), "1536x1024");
        assert_eq!(edit_size_for(400, 400), "1024x1024");
        assert!(is_edit_request(&json!({ "image_edit": true })));
        assert!(!is_edit_request(&json!({ "shot_id": "s1" })));
        assert!(mask_mode_note("masked").contains("蒙版"));
        assert!(mask_mode_note("text_region").contains("只回贴选区"));
        assert!(mask_mode_note("pose_ref").contains("姿态参考图"));
        // 模式归一与「缺当前画面」口径
        assert_eq!(norm_mode("").unwrap(), "inpaint");
        assert_eq!(norm_mode(" Inpaint ").unwrap(), "inpaint");
        assert_eq!(norm_mode("POSE").unwrap(), "pose");
        assert!(norm_mode("erase").unwrap_err().contains("不支持的修图方式"));
        // 整图回贴选区合法，且等于整幅尺寸
        assert_eq!(rect_px(&FULL_RECT, 120, 80).unwrap(), (0, 0, 120, 80));
        // 读尺寸：合法 PNG 返回宽高，坏字节给中文原因
        let png = solid_png(7, 5, [0, 0, 0, 255]);
        assert_eq!(image_size(&png).unwrap(), (7, 5));
        assert!(image_size(b"not an image").unwrap_err().contains("读取图片尺寸失败"));
    }

    #[test]
    fn pose_import_validates_and_copies_under_project_assets() {
        let root = std::env::temp_dir().join(format!("f2_g18_pose_import_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(root.join("assets")).unwrap();
        let png = solid_png(6, 8, [30, 120, 220, 255]);

        // 合法 PNG：复制进 <root>/assets/pose_refs/，扩展名按真实格式（不是原后缀）
        let dest = import_pose_ref_bytes(&root, r"C:\Users\me\我的 姿态.png", &png).unwrap();
        assert!(dest.is_file());
        assert_eq!(dest.parent().unwrap(), pose_refs_dir(&root));
        let fname = dest.file_name().unwrap().to_string_lossy().to_string();
        assert!(fname.starts_with("pose_我的姿态_") && fname.ends_with(".png"), "{fname}");
        assert!(inside_assets(&root, &dest.to_string_lossy()));
        // 同名再导入一次：不覆盖旧图，自动加序号
        let dest2 = import_pose_ref_bytes(&root, r"C:\Users\me\我的 姿态.png", &png).unwrap();
        assert_ne!(dest, dest2);
        assert!(dest.is_file() && dest2.is_file());

        // 非图片字节：中文原因，绝不落盘
        let bad = import_pose_ref_bytes(&root, "note.png", b"GIF89a not allowed").unwrap_err();
        assert_eq!(bad, MSG_POSE_NOT_IMAGE);
        // 只有魔数但解不出图：同样拒绝
        let fake_png = [0x89u8, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 1, 2, 3, 4];
        assert_eq!(import_pose_ref_bytes(&root, "fake.png", &fake_png).unwrap_err(), MSG_POSE_NOT_IMAGE);
        // 空内容拒绝
        assert_eq!(import_pose_ref_bytes(&root, "empty.png", b"").unwrap_err(), MSG_POSE_NOT_IMAGE);
        // 超上限：中文原因（在解码前就拒绝）
        let huge = vec![0u8; MAX_POSE_IMPORT_BYTES as usize + 1];
        assert!(import_pose_ref_bytes(&root, "huge.png", &huge).unwrap_err().contains("太大了"));
        // 目录里只新增了两次合法导入的文件
        let n = std::fs::read_dir(pose_refs_dir(&root)).unwrap().count();
        assert_eq!(n, 2, "非法导入不应落盘");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn inside_assets_and_pose_image_file_rules() {
        let root = std::env::temp_dir().join(format!("f2_g18_inside_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let refs = root.join("assets").join("refs");
        std::fs::create_dir_all(&refs).unwrap();
        let inside = refs.join("林晴_front.png");
        std::fs::write(&inside, solid_png(4, 4, [0, 0, 0, 255])).unwrap();
        let outside = std::env::temp_dir().join(format!("f2_g18_outside_{}.png", std::process::id()));
        std::fs::write(&outside, solid_png(4, 4, [0, 0, 0, 255])).unwrap();

        // 工程 assets 内的真文件 → 可直接当姿态参考
        assert!(inside_assets(&root, &inside.to_string_lossy()));
        // 目录外文件 / 不存在 / 空串 → 不算（要导入）
        assert!(!inside_assets(&root, &outside.to_string_lossy()));
        assert!(!inside_assets(&root, &refs.join("nope.png").to_string_lossy()));
        assert!(!inside_assets(&root, ""));
        // assets 目录本身不存在时安全返回 false
        assert!(!inside_assets(&root.join("missing_root"), &inside.to_string_lossy()));

        // 外部姿态图列目录只认 png/jpg/jpeg/webp（大小写不敏感）
        assert!(is_pose_image_file(Path::new("a.PNG")));
        assert!(is_pose_image_file(Path::new("a.jpeg")));
        assert!(is_pose_image_file(Path::new("a.webp")));
        assert!(!is_pose_image_file(Path::new("a.gif")));
        assert!(!is_pose_image_file(Path::new("noext")));
        // 扩展名按魔数判，不信文件名
        assert_eq!(pose_image_ext(&solid_png(2, 2, [1, 2, 3, 255])).unwrap(), "png");
        assert_eq!(pose_image_ext(&[0xFF, 0xD8, 0xFF, 0xE0]).unwrap(), "jpg");
        assert_eq!(pose_image_ext(b"RIFF\0\0\0\0WEBPVP8 ").unwrap(), "webp");
        assert_eq!(pose_image_ext(b"GIF89a...").unwrap_err(), MSG_POSE_NOT_IMAGE);

        let _ = std::fs::remove_dir_all(&root);
        let _ = std::fs::remove_file(&outside);
    }
}
