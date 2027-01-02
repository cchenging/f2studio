//! 媒体阶段：单镜头出图（OpenAI 兼容 /images/generations）与本地 ffmpeg 合成。
//!
//! 设计要点：
//! - 通道配置统一来自 provider_config，api_key 走 dpapi 解密，前端拿不到明文；
//! - 出图结果落盘到 app_data/assets/images，写入 shot_assets 候选并（无当前产物时）回填 shot.image_path；
//! - 合成完全本地执行（ffmpeg），不依赖任何远端服务，图片按镜头时长静止铺满，输出竖屏 mp4。

use crate::db::{self, Db};
use crate::dpapi;
use base64::Engine;
use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;
use tauri::{Manager, State};

struct MediaCfg {
    /// 通道 id：用于读写能力探测缓存（provider_config.capabilities）
    id: String,
    name: String,
    base_url: String,
    api_key: String,
    model: String,
    timeout_sec: u64,
    /// 通道额外配置 JSON（原样保存；G-19 读 `frame_public_base` 等）
    extra: String,
}

/// 模型覆盖：非空且非空白才生效；空串/空白一律回落通道行 model（后端不校验 models_json）
fn norm_model_override(model_override: Option<&str>) -> Option<&str> {
    model_override.map(str::trim).filter(|s| !s.is_empty())
}

fn pick_cfg(
    state: &State<'_, Db>,
    kind: &str,
    provider_id: Option<&str>,
    model_override: Option<&str>,
) -> Result<MediaCfg, String> {
    pick_cfg_in(state.inner(), kind, provider_id, model_override)
}

/// pick_cfg 的不依赖 tauri State 版本，便于在测试里跑真实通道。
fn pick_cfg_in(
    store: &Db,
    kind: &str,
    provider_id: Option<&str>,
    model_override: Option<&str>,
) -> Result<MediaCfg, String> {
    let conn = store.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;

    let row: Value = match provider_id {
        Some(id) if !id.trim().is_empty() => {
            let r = db::get_by_id(&conn, "provider_config", id.trim())?;
            if r.is_null() {
                return Err("指定的通道不存在，可能已被删除".into());
            }
            let rk = r.get("kind").and_then(|v| v.as_str()).unwrap_or("");
            if rk != kind {
                return Err(format!("该通道类型是 {rk}，不是 {kind}"));
            }
            r
        }
        _ => {
            let rows = db::list(&conn, "provider_config", None, None)?;
            let mut best: Option<Value> = None;
            let mut best_pri = i64::MAX;
            for r in rows {
                let rk = r.get("kind").and_then(|v| v.as_str()).unwrap_or("");
                let enabled = r.get("enabled").and_then(|v| v.as_i64()).unwrap_or(1) != 0;
                if rk != kind || !enabled {
                    continue;
                }
                let pri = r.get("priority").and_then(|v| v.as_i64()).unwrap_or(10);
                if pri < best_pri {
                    best_pri = pri;
                    best = Some(r);
                }
            }
            best.ok_or_else(|| format!("没有可用的 {kind} 通道，请先到「设置」里添加一个 {kind} 通道"))?
        }
    };

    let enc = row.get("api_key_enc").and_then(|v| v.as_str()).unwrap_or("");
    let api_key = if enc.is_empty() {
        String::new()
    } else {
        dpapi::unprotect(enc).unwrap_or_default()
    };

    // 模型选择必须以勾选列表为准：override 不许路由到未勾选模型；行 model 脏数据回落第一项勾选
    let checked = checked_models_of_row(&row);
    let row_model = row.get("model").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
    let model = match norm_model_override(model_override) {
        Some(m) => {
            if !checked.is_empty() && !checked.iter().any(|x| x.eq_ignore_ascii_case(m)) {
                return Err(format!(
                    "模型「{m}」未在该通道勾选，请先到「设置 → 模型配置」勾选该模型"
                ));
            }
            checked
                .iter()
                .find(|x| x.eq_ignore_ascii_case(m))
                .cloned()
                .unwrap_or_else(|| m.to_string())
        }
        None => {
            if checked.is_empty() {
                row_model
            } else if let Some(hit) = checked.iter().find(|x| x.eq_ignore_ascii_case(&row_model)) {
                hit.clone()
            } else {
                checked[0].clone()
            }
        }
    };

    Ok(MediaCfg {
        id: row.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string(),
        name: row.get("name").and_then(|v| v.as_str()).unwrap_or("未命名通道").to_string(),
        base_url: row.get("base_url").and_then(|v| v.as_str()).unwrap_or("").trim().to_string(),
        api_key,
        model,
        extra: row.get("extra").and_then(|v| v.as_str()).unwrap_or("").to_string(),
        timeout_sec: row
            .get("timeout_sec")
            .and_then(|v| v.as_u64())
            .unwrap_or(180)
            .clamp(30, 900),
    })
}

/// .../v1 → .../v1/images/generations；已写全也直接沿用。
fn images_url(base: &str) -> String {
    let b = base.trim().trim_end_matches('/');
    if b.ends_with("/images/generations") {
        b.to_string()
    } else if b.ends_with("/v1") {
        format!("{b}/images/generations")
    } else if b.is_empty() {
        String::new()
    } else {
        format!("{b}/v1/images/generations")
    }
}

/// 出图 / 语音通道共用的代理配置：**默认直连**。
///
/// 安全与可预期优先：不再读 `HTTPS_PROXY` 等环境变量，也不读 Windows 注册表 ProxyServer ——
/// 当前生效代理地址（供测试与内部检查，不外泄到 UI / 日志）
pub(crate) fn proxy_url() -> Option<String> {
    crate::smart_proxy::proxy_url()
}

/// 兼容旧入口：代理设置已迁至 smart_proxy，保留 set_proxy / net_proxy_set 签名。
pub fn set_proxy(enabled: bool, url: Option<String>) {
    crate::smart_proxy::set_proxy(enabled, url, None);
}

/// 前端可调：显式开启/关闭代理（下一次请求即按新配置生效）
#[tauri::command(rename_all = "snake_case")]
pub fn net_proxy_set(enabled: bool, url: Option<String>) -> serde_json::Value {
    set_proxy(enabled, url);
    serde_json::json!({ "ok": true, "enabled": crate::smart_proxy::smart_proxy_status()["enabled"] })
}

/// 统一构造客户端：超时 + 智能代理（按域名学习直连/代理）。所有出图/生视频请求都从这里出。
fn http_client(timeout_sec: u64) -> Result<crate::smart_proxy::SmartClient, String> {
    crate::smart_proxy::SmartClient::build(Duration::from_secs(timeout_sec))
}

fn safe_name(s: &str) -> String {
    s.chars()
        .map(|c| if c.is_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
        .collect()
}

/// 素材/成片落地目录：跟随设置页里的「存储位置」，默认在软件自身目录下。
/// 给素材库用的时长探测（拿不到就返回 None，不阻塞导入）。
pub fn probe_duration_pub(path: &str) -> Option<f64> {
    let (_, _, _, d) = probe_media(Path::new(path));
    if d > 0.0 {
        Some(d)
    } else {
        None
    }
}

/// 给其它模块用的数据根目录（voice 试听、素材导入都要落盘到这里）。
pub fn data_dir_pub(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    data_dir(app)
}

fn data_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let root = crate::storage::current_root();
    if !root.as_os_str().is_empty() {
        return Ok(root);
    }
    app.path()
        .app_data_dir()
        .map_err(|e| format!("获取应用数据目录失败: {e}"))
}

fn now_stamp() -> String {
    chrono::Local::now().format("%Y%m%d_%H%M%S").to_string()
}

/// 按字节魔数判定图片真实格式。电信图片接口实际返回 JPEG，
/// 若一律按 .png 落盘会造成扩展名与内容不符（部分查看器/后续转码会报错）。
fn sniff_image_ext(bytes: &[u8]) -> &'static str {
    if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        "jpg"
    } else if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        "png"
    } else if bytes.len() > 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        "webp"
    } else {
        "png"
    }
}

/// 启动时由 setup 注入的 ffmpeg 绝对路径（随应用内置分发）。
static FFMPEG_OVERRIDE: std::sync::OnceLock<String> = std::sync::OnceLock::new();

/// 由 main.rs 的 setup 调用，传入 resource_dir 下内置 ffmpeg 的路径。
pub fn set_ffmpeg_path(p: String) {
    let _ = FFMPEG_OVERRIDE.set(p);
}

/// 解析 ffmpeg 可执行文件路径，优先级：
/// 环境变量 > setup 注入的内置路径 > 可执行文件同目录 > 开发期工程内 resources
/// > 系统安装位置 > PATH 兜底。
pub fn ffmpeg_bin() -> String {
    if let Ok(p) = std::env::var("F2STUDIO_FFMPEG") {
        if !p.trim().is_empty() && Path::new(p.trim()).exists() {
            return p.trim().to_string();
        }
    }
    if let Some(p) = FFMPEG_OVERRIDE.get() {
        if Path::new(p).exists() {
            return p.clone();
        }
    }
    let mut cands: Vec<PathBuf> = Vec::new();
    // 1) 与 exe 同目录：bin/、resources/bin/、直接放同级
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            cands.push(dir.join("bin").join("ffmpeg.exe"));
            cands.push(dir.join("resources").join("bin").join("ffmpeg.exe"));
            cands.push(dir.join("ffmpeg.exe"));
        }
    }
    // 2) 开发期：工程内内置资源
    cands.push(
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("resources")
            .join("bin")
            .join("ffmpeg.exe"),
    );
    // 3) 系统常见安装位置（兼容旧环境）
    if let Ok(la) = std::env::var("LOCALAPPDATA") {
        cands.push(Path::new(&la).join("Programs").join("ffmpeg").join("bin").join("ffmpeg.exe"));
        cands.push(Path::new(&la).join("Microsoft").join("WinGet").join("Links").join("ffmpeg.exe"));
    }
    if let Ok(pf) = std::env::var("ProgramFiles") {
        cands.push(Path::new(&pf).join("ffmpeg").join("bin").join("ffmpeg.exe"));
    }
    cands.push(PathBuf::from(r"C:\ffmpeg\bin\ffmpeg.exe"));
    for c in cands {
        if c.exists() {
            return c.to_string_lossy().to_string();
        }
    }
    "ffmpeg".to_string()
}

pub(crate) fn ffprobe_bin() -> String {
    let ff = ffmpeg_bin();
    // 找同目录的 ffprobe.exe（历史实现拼出来的文件名是 probe.exe，永远不存在，
    // 导致复核拿不到流信息，这里改成按父目录 join）
    let p = Path::new(&ff);
    if p.is_file() {
        if let Some(dir) = p.parent() {
            let cand = dir.join("ffprobe.exe");
            if cand.exists() {
                return cand.to_string_lossy().to_string();
            }
        }
    }
    "ffprobe".to_string()
}

/// 读音频真实时长（秒）。ffprobe 不可用时返回 None，调用方不得用估算值冒充真实时长。
fn probe_audio_duration(path: &Path) -> Option<f64> {
    let out = Command::new(ffprobe_bin())
        .args(["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1"])
        .arg(path)
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
    let d = text.lines().next()?.trim().parse::<f64>().ok()?;
    // 保留两位小数：写进库的值要和前端显示一致，不要带浮点噪声
    let d = (d * 100.0).round() / 100.0;
    if d.is_finite() && d > 0.0 {
        Some(d)
    } else {
        None
    }
}

/// 跳过 ID3v2 头，返回音频数据起点。
fn id3_len(bytes: &[u8]) -> usize {
    if bytes.len() < 10 || &bytes[0..3] != b"ID3" {
        return 0;
    }
    // 同步安全整数：每字节只用低 7 位
    let size = ((bytes[6] as usize & 0x7F) << 21)
        | ((bytes[7] as usize & 0x7F) << 14)
        | ((bytes[8] as usize & 0x7F) << 7)
        | (bytes[9] as usize & 0x7F);
    (10 + size).min(bytes.len())
}

/// 解析一个 MPEG 音频帧头，返回 (帧长字节数, 每帧采样数, 采样率, 比特率 kbps)。
fn mp3_frame_info(h: &[u8]) -> Option<(usize, usize, usize, usize)> {
    if h.len() < 4 || h[0] != 0xFF || (h[1] & 0xE0) != 0xE0 {
        return None;
    }
    let ver = (h[1] >> 3) & 0x03; // 3=MPEG1 2=MPEG2 0=MPEG2.5 1=保留
    let layer = (h[1] >> 1) & 0x03; // 3=Layer I 2=Layer II 1=Layer III
    let br_idx = ((h[2] >> 4) & 0x0F) as usize;
    let sr_idx = ((h[2] >> 2) & 0x03) as usize;
    let pad = ((h[2] >> 1) & 0x01) as usize;
    if ver == 1 || layer == 0 || br_idx == 0 || br_idx == 15 || sr_idx == 3 {
        return None;
    }
    let br_mpeg1_l1 = [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448];
    let br_mpeg1_l2 = [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384];
    let br_mpeg1_l3 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
    let br_mpeg2_l1 = [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256];
    let br_mpeg2_l23 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
    let br = match (ver, layer) {
        (3, 3) => br_mpeg1_l1[br_idx],
        (3, 2) => br_mpeg1_l2[br_idx],
        (3, 1) => br_mpeg1_l3[br_idx],
        (_, 3) => br_mpeg2_l1[br_idx],
        _ => br_mpeg2_l23[br_idx],
    } as usize;
    let sr = match ver {
        3 => [44100, 48000, 32000][sr_idx],
        2 => [22050, 24000, 16000][sr_idx],
        _ => [11025, 12000, 8000][sr_idx],
    };
    let spf = match (layer, ver) {
        (3, _) => 384,          // Layer I
        (2, _) => 1152,         // Layer II
        (1, 3) => 1152,         // Layer III MPEG1
        _ => 576,               // Layer III MPEG2 / MPEG2.5
    };
    let frame_len = match layer {
        3 => (12 * br * 1000 / sr + pad) * 4,
        2 => 144 * br * 1000 / sr + pad,
        _ => {
            if ver == 3 {
                144 * br * 1000 / sr + pad
            } else {
                72 * br * 1000 / sr + pad
            }
        }
    };
    if frame_len < 24 {
        return None;
    }
    Some((frame_len, spf, sr, br))
}

/// ffprobe 不可用时的兜底：直接按 MP3 帧结构算时长。
/// 文件带 Xing/Info 帧数（VBR 常见）就用帧数，否则按首帧比特率做 CBR 估算；
/// 两种都基于文件真实帧数据，不是拿镜头时长凑数。
fn estimate_mp3_duration(bytes: &[u8]) -> Option<f64> {
    let start = id3_len(bytes);
    // 帧同步字可能被标签/填充打乱，前 64KB 内找一个能解析的帧头
    let limit = (start + 64 * 1024).min(bytes.len());
    let mut pos = start;
    let mut info = None;
    while pos + 4 <= limit {
        if let Some(fi) = mp3_frame_info(&bytes[pos..(pos + 4).min(bytes.len())]) {
            info = Some((pos, fi));
            break;
        }
        pos += 1;
    }
    let (pos, (frame_len, spf, sr, br)) = info?;

    // Xing / Info 标签紧跟帧头与边信息之后
    let ver_is_mpeg1 = (bytes[pos + 1] >> 3) & 0x03 == 3;
    let mono = bytes[pos + 3] >> 6 == 3;
    let side = match (ver_is_mpeg1, mono) {
        (true, true) => 17,
        (true, false) => 32,
        (false, true) => 9,
        (false, false) => 17,
    };
    let tag = pos + 4 + side;
    if tag + 8 <= bytes.len() && (&bytes[tag..tag + 4] == b"Xing" || &bytes[tag..tag + 4] == b"Info") {
        let flags = u32::from_be_bytes([
            bytes[tag + 4],
            bytes[tag + 5],
            bytes[tag + 6],
            bytes[tag + 7],
        ]);
        if flags & 0x0001 != 0 && tag + 12 <= bytes.len() {
            let frames = u32::from_be_bytes([
                bytes[tag + 8],
                bytes[tag + 9],
                bytes[tag + 10],
                bytes[tag + 11],
            ]) as f64;
            let d = frames * spf as f64 / sr as f64;
            if d.is_finite() && d > 0.0 {
                return Some((d * 100.0).round() / 100.0);
            }
        }
    }
    let _ = frame_len;
    let audio_bytes = bytes.len().saturating_sub(pos) as f64;
    let d = audio_bytes * 8.0 / (br as f64 * 1000.0);
    if d.is_finite() && d > 0.0 {
        Some((d * 100.0).round() / 100.0)
    } else {
        None
    }
}

/// 从 ffmpeg 的 stderr 里取最后一个 time=HH:MM:SS.ss，作为输出时长。
fn parse_time_from_stderr(s: &str) -> Option<f64> {
    let mut last: Option<f64> = None;
    for part in s.split("time=").skip(1) {
        let head: String = part.chars().take(12).collect();
        let comps: Vec<&str> = head.split(':').collect();
        if comps.len() == 3 {
            let h = comps[0].trim().parse::<f64>();
            let m = comps[1].trim().parse::<f64>();
            let sec: String = comps[2].chars().take_while(|c| c.is_ascii_digit() || *c == '.').collect();
            if let (Ok(h), Ok(m), Ok(sec)) = (h, m, sec.parse::<f64>()) {
                last = Some(h * 3600.0 + m * 60.0 + sec);
            }
        }
    }
    last
}

/// ffmpeg / ffprobe 可用性探测。
#[tauri::command]
pub async fn ffmpeg_probe() -> Result<Value, String> {
    fn run(exe: &str, args: &[&str]) -> Option<String> {
        let out = Command::new(exe).args(args).output().ok()?;
        if !out.status.success() {
            return None;
        }
        let s = String::from_utf8_lossy(&out.stdout).to_string();
        s.lines().next().map(|l| l.trim().to_string())
    }
    let ff = run(&ffmpeg_bin(), &["-version"]);
    let fp = run(&ffprobe_bin(), &["-version"]);
    Ok(json!({
        "ok": ff.is_some(),
        "path": ffmpeg_bin(),
        "ffmpeg": ff,
        "ffprobe": fp,
        "hint": if ff.is_none() { "未找到 ffmpeg，请安装并加入 PATH 后重启应用" } else { "" },
    }))
}

// ===== 电信 MaaS 通道适配：图像（异步 multimodal）与语音（WebSocket 实时合成） =====

/// 该图像通道是否为电信 Xing-Image：走异步 multimodal 协议，不是 OpenAI /images/generations。
fn is_teleai_image(cfg: &MediaCfg) -> bool {
    let b = cfg.base_url.to_lowercase();
    let m = cfg.model.to_lowercase();
    (b.contains("teleai.com.cn") || b.contains("teleagi.cn")) && m.contains("image")
}

/// 统一取响应里的 code：网关有时返回 string、有时返回 int，统一按字符串比较。
fn code_str(v: &Value) -> String {
    match v.get("code") {
        Some(Value::String(s)) => s.trim().to_string(),
        Some(Value::Number(n)) => n.to_string(),
        _ => String::new(),
    }
}

/// OpenAI 风格 size（如 1024x1024 / 720x1280）折算成 Xing-Image 支持的 7 种比例。
fn size_to_ratio(size: &str) -> Value {
    let s = size.trim().to_lowercase().replace('*', "x");
    let parsed = s.split_once('x').and_then(|(a, b)| {
        let w = a.trim().trim_end_matches("px").parse::<f64>().ok()?;
        let h = b.trim().trim_end_matches("px").parse::<f64>().ok()?;
        if w > 0.0 && h > 0.0 {
            Some((w, h))
        } else {
            None
        }
    });
    let (w, h) = parsed.unwrap_or((9.0, 16.0));
    let target = w / h;
    let cands = [
        (1i64, 1i64),
        (9, 16),
        (16, 9),
        (4, 3),
        (3, 4),
        (2, 3),
        (3, 2),
    ];
    let mut best = (9i64, 16i64);
    let mut best_d = f64::MAX;
    for (a, b) in cands {
        let d = (target - (a as f64) / (b as f64)).abs();
        if d < best_d {
            best_d = d;
            best = (a, b);
        }
    }
    json!([best.0, best.1])
}

/// 电信图片结果路径带签名，必须拼 /aipaas-file/lm 前缀后原样保留查询串。
fn teleai_image_abs_link(base: &str, link: &str) -> String {
    let l = link.trim();
    if l.starts_with("http://") || l.starts_with("https://") {
        return l.to_string();
    }
    format!(
        "{}/aipaas-file/lm/{}",
        origin_of(base),
        l.trim_start_matches('/')
    )
}

/// 电信 Xing-Image 出图：提交异步任务 → 轮询回查 → 下载首图。
async fn teleai_image_generate_opts(
    cfg: &MediaCfg,
    prompt: &str,
    size: &str,
    opts: &ImageOpts<'_>,
) -> Result<Vec<u8>, String> {
    let origin = origin_of(&cfg.base_url);
    if origin.is_empty() {
        return Err("图像通道的 Base URL 为空".into());
    }
    if cfg.api_key.is_empty() {
        return Err("图像通道没有 API Key，请到「设置」里补上".into());
    }
    let submit = format!("{origin}/aipaas/mllm/v1/aiGeneratedImage/multimodal");
    let client = http_client(120)?;

    let seq_id = format!("f2studio_{}", chrono::Local::now().format("%Y%m%d%H%M%S%3f"));
    let ratio = size_to_ratio(size);
    let mut body = json!({
        "seq_id": seq_id,
        "task_id": 10001,
        "prompt": prompt,
        "batch_size": 1,
        "resolution_ratio": ratio,
        "return_mode": 1,
        "extra_message": [
            { "key": "quality", "value": quality_param_of(opts.quality, true) },
            { "key": "task", "value": "t2i" }
        ]
    });
    let neg = opts.negative_prompt.trim();
    if !neg.is_empty() {
        body["negative_prompt"] = json!(neg);
    }

    let mut resp = client
        .post(&submit)
        .bearer_auth(&cfg.api_key)
        .json(&body)
        .send()
        .await
        .map_err(|e| {
            if e.is_timeout() {
                format!("提交出图任务超时：{}", cfg.name)
            } else if e.is_connect() {
                format!("连接失败：检查 Base URL 与网络（{submit}）")
            } else {
                format!("提交出图任务失败: {e}")
            }
        })?;
    let status = resp.status();
    let mut head: Value = resp
        .json()
        .await
        .map_err(|e| format!("提交响应解析失败（HTTP {status}）: {e}"))?;
    if !status.is_success() && !neg.is_empty() && looks_like_optional_field_error(&head.to_string()) {
        opts.note("通道不支持负向提示词字段，已自动忽略并继续出图");
        body.as_object_mut().map(|m| m.remove("negative_prompt"));
        resp = client.post(&submit).bearer_auth(&cfg.api_key).json(&body).send().await.map_err(|e| format!("提交出图任务失败: {e}"))?;
        let st2 = resp.status();
        head = resp.json().await.map_err(|e| format!("提交响应解析失败（HTTP {st2}）: {e}"))?;
        if !st2.is_success() {
            let msg = head.get("message").or_else(|| head.get("msg")).and_then(|v| v.as_str()).unwrap_or("");
            return Err(format!("出图任务被拒（HTTP {st2}）：{}", if msg.is_empty() { String::new() } else { format!(" · {msg}") }));
        }
    } else if !status.is_success() {
        let msg = head
            .get("message")
            .or_else(|| head.get("msg"))
            .and_then(|v| v.as_str())
            .unwrap_or("");
        return Err(format!(
            "出图任务被拒（HTTP {status}{}）：{}",
            if msg.is_empty() { String::new() } else { format!(" · {msg}") },
            head.to_string().chars().take(200).collect::<String>()
        ));
    }
    let head_code = code_str(&head);
    if !head_code.is_empty() && head_code != "10000" {
        let msg = head
            .get("message")
            .or_else(|| head.get("msg"))
            .and_then(|v| v.as_str())
            .unwrap_or("");
        return Err(format!("出图任务受理失败（code {head_code}）：{}", crate::redact::redact(&msg)));
    }

    let query = format!("{origin}/aipaas/lm/v1/asyncResult/query?requestId={seq_id}");
    let started = std::time::Instant::now();
    let budget = Duration::from_secs(cfg.timeout_sec);
    loop {
        tokio::time::sleep(Duration::from_secs(4)).await;
        if started.elapsed() > budget {
            return Err(format!("出图超时（{}s），任务可能仍在排队：{seq_id}", cfg.timeout_sec));
        }
        let r = client
            .get(&query)
            .bearer_auth(&cfg.api_key)
            .send()
            .await
            .map_err(|e| format!("查询出图结果失败: {e}"))?;
        let v: Value = r
            .json()
            .await
            .map_err(|e| format!("查询结果解析失败: {e}"))?;
        let code = code_str(&v);
        if code == "990003" {
            continue; // 任务处理中，非错误
        }
        if code != "10000" {
            let msg = v
                .get("message")
                .or_else(|| v.get("msg"))
                .and_then(|x| x.as_str())
                .unwrap_or("");
            return Err(format!("出图任务失败（code {code}）：{}", crate::redact::redact(&msg)));
        }
        let st = v
            .get("data")
            .and_then(|d| d.get("status"))
            .and_then(|x| x.as_i64())
            .unwrap_or(1);
        if st == 3 {
            return Err("出图任务执行失败（status=3）".into());
        }
        if st != 2 {
            continue;
        }
        let link = v
            .get("data")
            .and_then(|d| d.get("task_result"))
            .and_then(|t| t.get("out_image"))
            .and_then(|x| x.as_array())
            .and_then(|a| a.first())
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .to_string();
        if link.is_empty() {
            return Err("出图任务成功但没有返回图片路径".into());
        }
        let full = teleai_image_abs_link(&cfg.base_url, &link);
        let r = client
            .get(&full)
            .send()
            .await
            .map_err(|e| format!("下载生成图失败: {e}"))?;
        if !r.status().is_success() {
            return Err(format!("下载生成图失败: HTTP {}", r.status()));
        }
        return Ok(r.bytes().await.map_err(|e| format!("读取图像失败: {e}"))?.to_vec());
    }
}

/// 语音通道地址：wss://{origin}/aipaas/voice/v1/tts/stream（HTTP 版算法编码本账号无权限，只走 WS）
fn teleai_tts_url(base: &str) -> String {
    let o = origin_of(base);
    let ws = if let Some(rest) = o.strip_prefix("https://") {
        format!("wss://{rest}")
    } else if let Some(rest) = o.strip_prefix("http://") {
        format!("ws://{rest}")
    } else {
        o.clone()
    };
    format!("{ws}/aipaas/voice/v1/tts/stream")
}

/// 实时语音合成：建连 → 发一帧 {req_id,text,format,voice} → 收 base64 音频片段直到 is_end。
async fn teleai_tts_synth(
    cfg: &MediaCfg,
    text: &str,
    voice: &str,
    format: &str,
    expr: &Value,
) -> Result<(Vec<u8>, String), String> {
    use tokio_tungstenite::tungstenite::client::IntoClientRequest;
    use tokio_tungstenite::tungstenite::Message;

    if cfg.api_key.is_empty() {
        return Err("语音通道没有 API Key，请到「设置」里补上".into());
    }
    let url = teleai_tts_url(&cfg.base_url);
    let mut req = url
        .clone()
        .into_client_request()
        .map_err(|e| format!("语音通道地址无效（{url}）: {e}"))?;
    req.headers_mut().insert(
        "Authorization",
        format!("Bearer {}", cfg.api_key)
            .parse()
            .map_err(|e| format!("鉴权头构造失败: {e}"))?,
    );

    let (mut ws, _) = tokio::time::timeout(
        Duration::from_secs(20),
        tokio_tungstenite::connect_async(req),
    )
    .await
    .map_err(|_| "语音通道连接超时".to_string())?
    .map_err(|e| format!("语音通道连接失败: {e}"))?;

    let req_id = format!("f2studio_{}", chrono::Local::now().format("%Y%m%d%H%M%S%3f"));
    let fmt = if format.trim().is_empty() { "MP3" } else { format.trim() };
    let mut payload = json!({
        "req_id": req_id,
        "text": text,
        "format": fmt.to_uppercase(),
        "sample_rate": 16000,
        "voice": if voice.trim().is_empty() { "yixiaoling" } else { voice.trim() },
    });
    // G-20：只有通道 explicitly 声明支持时才把情绪/语气字段并进请求，
    // 不支持时 expr 一定是空对象（明确提示由上层返回体/界面给出，不静默丢弃）。
    if let (Some(obj), Some(fields)) = (payload.as_object_mut(), expr.as_object()) {
        for (k, v) in fields {
            obj.insert(k.clone(), v.clone());
        }
        if !fields.is_empty() {
            crate::storage::log_line(&format!(
                "语音表达参数下发（通道 {}）：字段={} 值={}",
                cfg.name,
                fields.keys().cloned().collect::<Vec<_>>().join("/"),
                crate::redact::redact(&Value::Object(fields.clone()).to_string())
            ));
        }
    }
    ws.send(Message::Text(payload.to_string().into()))
        .await
        .map_err(|e| format!("发送合成请求失败: {e}"))?;

    let deadline = std::time::Instant::now() + Duration::from_secs(cfg.timeout_sec);
    let mut chunks: Vec<u8> = Vec::new();
    let mut sid = String::new();
    loop {
        let left = deadline.saturating_duration_since(std::time::Instant::now());
        if left.is_zero() {
            return Err(format!("语音合成超时（{}s）", cfg.timeout_sec));
        }
        let next = match tokio::time::timeout(left, ws.next()).await {
            Err(_) => return Err(format!("语音合成超时（{}s）", cfg.timeout_sec)),
            Ok(None) => break,
            Ok(Some(Err(e))) => return Err(format!("接收合成数据失败: {e}")),
            Ok(Some(Ok(m))) => m,
        };
        match next {
            Message::Text(t) => {
                let v: Value = match serde_json::from_str(t.as_str()) {
                    Ok(v) => v,
                    Err(_) => continue,
                };
                let code = code_str(&v);
                if !code.is_empty() && code != "10000" {
                    let msg = v
                        .get("message")
                        .or_else(|| v.get("msg"))
                        .and_then(|x| x.as_str())
                        .unwrap_or("");
                    return Err(format!("语音合成失败（code {code}）：{}", crate::redact::redact(&msg)));
                }
                if sid.is_empty() {
                    if let Some(s) = v.get("sid").and_then(|x| x.as_str()) {
                        sid = s.to_string();
                    }
                }
                let res = v.get("result").cloned().unwrap_or(Value::Null);
                if let Some(audio) = res.get("audio").and_then(|x| x.as_str()) {
                    if let Ok(raw) = base64::engine::general_purpose::STANDARD.decode(audio.trim()) {
                        chunks.extend_from_slice(&raw);
                    }
                }
                if res.get("is_end").and_then(|x| x.as_bool()).unwrap_or(false) {
                    break;
                }
            }
            Message::Binary(b) => chunks.extend_from_slice(&b),
            Message::Close(_) => break,
            _ => {}
        }
    }
    let _ = ws.close(None).await;
    if chunks.is_empty() {
        return Err("语音合成没有返回音频数据".into());
    }
    Ok((chunks, sid))
}

/// 参考图出图：OpenAI 兼容的 /v1/images/edits（multipart）。
/// 注意：这是「能力探测 + 一次尝试」，上游不支持时返回的特征错误由上层判定后降级。
/// 先试 `image[]`（OpenAI 官方与多数兼容实现），400/422 且像字段错误时再试 `image`，
/// 两次都失败才算「不支持参考图」。字段名策略写进能力缓存，下次直接用对的那个。
async fn call_image_edits_opts(
    cfg: &MediaCfg,
    prompt: &str,
    size: &str,
    files: &[String],
    opts: &ImageOpts<'_>,
) -> Result<Vec<u8>, String> {
    let cached_field = crate::refimage::read_ref_field(cfg.id.as_str());
    let order: Vec<&str> = match cached_field.as_str() {
        "image" => vec!["image", "image[]"],
        _ => vec!["image[]", "image"],
    };
    let mut last_err = String::new();
    for (i, field) in order.iter().enumerate() {
        match call_image_edits_field(cfg, prompt, size, files, field, opts).await {
            Ok(b) => {
                let _ = crate::refimage::write_ref_field(&cfg.id, field);
                return Ok(b);
            }
            Err(e) => {
                let field_like = e.contains("HTTP 400") || e.contains("HTTP 422");
                last_err = e.clone();
                if field_like && i + 1 < order.len() {
                    if std::env::var("F2_LOG_REQ").is_ok() {
                        eprintln!("[ref-request] field `{field}` 被拒（{e}），换下一个字段名重试");
                    }
                    continue;
                }
                return Err(e);
            }
        }
    }
    Err(last_err)
}

async fn extract_image_bytes(body: &Value) -> Result<Vec<u8>, String> {
    let item = body
        .get("data")
        .and_then(|d| d.as_array())
        .and_then(|a| a.first())
        .cloned()
        .ok_or_else(|| "参考图出图没有返回图像数据".to_string())?;
    if let Some(b64) = item.get("b64_json").and_then(|v| v.as_str()) {
        return base64::engine::general_purpose::STANDARD
            .decode(b64.trim())
            .map_err(|e| format!("base64 解码失败: {e}"));
    }
    if let Some(link) = item.get("url").and_then(|v| v.as_str()) {
        let r = reqwest::Client::new().get(link).send().await.map_err(|e| format!("下载生成图失败: {e}"))?;
        if !r.status().is_success() {
            return Err(format!("下载生成图失败: HTTP {}", r.status()));
        }
        return Ok(r.bytes().await.map_err(|e| format!("读取图像失败: {e}"))?.to_vec());
    }
    Err("参考图出图返回体里既没有 b64_json 也没有 url".into())
}

async fn call_image_edits_field(
    cfg: &MediaCfg,
    prompt: &str,
    size: &str,
    files: &[String],
    field_name: &str,
    opts: &ImageOpts<'_>,
) -> Result<Vec<u8>, String> {
    let base = cfg.base_url.trim().trim_end_matches('/');
    if base.is_empty() {
        return Err("图像通道的 Base URL 为空".into());
    }
    let url = if base.ends_with("/images/edits") {
        base.to_string()
    } else if base.ends_with("/v1") {
        format!("{base}/images/edits")
    } else {
        format!("{base}/v1/images/edits")
    };

    let build_form = |with_opts: bool, limit: usize| -> (reqwest::multipart::Form, usize) {
        let mut form = reqwest::multipart::Form::new()
            .text("model", cfg.model.clone())
            .text("prompt", prompt.to_string())
            .text("size", size.to_string())
            .text("n", "1")
            .text("response_format", "b64_json");
        if with_opts {
            if !opts.quality.trim().is_empty() {
                form = form.text("quality", quality_param_of(opts.quality, false));
            }
            if !opts.negative_prompt.trim().is_empty() {
                form = form.text("negative_prompt", opts.negative_prompt.to_string());
            }
        }
        let mut attached = 0usize;
        for f in files.iter().take(limit) {
            let p = std::path::Path::new(f.trim());
            if !p.exists() {
                continue;
            }
            let bytes = match std::fs::read(p) {
                Ok(b) => b,
                Err(_) => continue,
            };
            let name = p
                .file_name()
                .and_then(|x| x.to_str())
                .unwrap_or("ref.jpg")
                .to_string();
            let field_owned = field_name.to_string();
            match reqwest::multipart::Part::bytes(bytes)
                .file_name(name)
                .mime_str("image/jpeg")
            {
                Ok(part) => {
                    form = form.part(field_owned, part);
                    attached += 1;
                }
                Err(_) => continue,
            }
        }
        (form, attached)
    };
    let limit = opts.max_refs.load(std::sync::atomic::Ordering::Relaxed).max(1);
    let (form, attached) = build_form(true, limit);
    if attached == 0 {
        return Err("参考图文件都不存在，无法走参考图路径".into());
    }

    let client = http_client(cfg.timeout_sec)?;
    if std::env::var("F2_LOG_REQ").is_ok() {
        eprintln!(
            "[ref-request] POST {url} multipart fields: model={} size={} n=1 response_format=b64_json images={} files={:?} auth={}",
            cfg.model,
            size,
            attached,
            files.iter().take(opts.max_refs.load(std::sync::atomic::Ordering::Relaxed).max(1)).collect::<Vec<_>>(),
            if cfg.api_key.is_empty() { "none" } else { "bearer(***)" }
        );
    }
    let mut req = client.post(&url).multipart(form);
    if !cfg.api_key.is_empty() {
        req = req.bearer_auth(&cfg.api_key);
    }
    let resp = client.send(req).await.map_err(|e| {
        if e.is_timeout() {
            format!("参考图出图超时（{}s）", cfg.timeout_sec)
        } else if e.is_connect() {
            format!("参考图出图连接失败（网络或 Base URL）：{e}")
        } else {
            format!("参考图出图请求失败: {e}")
        }
    })?;
    let status = resp.status();
    let body: Value = match resp.json().await {
        Ok(v) => v,
        Err(e) => {
            return Err(format!(
                "参考图出图响应解析失败（HTTP {status}）：{e}（{}）",
                unsupported_hint(status.as_u16())
            ))
        }
    };
    if !status.is_success() {
        let msg = body
            .get("error")
            .and_then(|e| e.get("message"))
            .and_then(|v| v.as_str())
            .unwrap_or("");
        let err = format!(
            "参考图出图被拒（HTTP {status}{}）：{}",
            if msg.is_empty() { String::new() } else { format!(" · {msg}") },
            unsupported_hint(status.as_u16())
        );
        if looks_like_optional_field_error(&err)
            && (!opts.negative_prompt.trim().is_empty() || !opts.quality.trim().is_empty())
        {
            opts.note("通道不支持负向提示词/质量字段，已忽略可选字段重试");
            let (plain_form, _) = build_form(false, limit);
            let mut req2 = client.post(&url).multipart(plain_form);
            if !cfg.api_key.is_empty() {
                req2 = req2.bearer_auth(&cfg.api_key);
            }
            if let Ok(resp2) = client.send(req2).await {
                let st2 = resp2.status();
                if let Ok(body2) = resp2.json().await {
                    if st2.is_success() {
                        return extract_image_bytes(&body2).await;
                    }
                    if let Some(d) = body2.get("error").and_then(|e| e.get("message")).and_then(|v| v.as_str()) {
                        return Err(format!("参考图出图被拒（HTTP {st2}）：{d}"));
                    }
                }
            }
        }
        return Err(err);
    }
    let item = body
        .get("data")
        .and_then(|d| d.as_array())
        .and_then(|a| a.first())
        .cloned()
        .ok_or_else(|| "参考图出图没有返回图像数据".to_string())?;
    if let Some(b64) = item.get("b64_json").and_then(|v| v.as_str()) {
        return base64::engine::general_purpose::STANDARD
            .decode(b64.trim())
            .map_err(|e| format!("base64 解码失败: {e}"));
    }
    if let Some(link) = item.get("url").and_then(|v| v.as_str()) {
        let r = client.send(client.get(link)).await.map_err(|e| format!("下载生成图失败: {e}"))?;
        if !r.status().is_success() {
            return Err(format!("下载生成图失败: HTTP {}", r.status()));
        }
        return Ok(r.bytes().await.map_err(|e| format!("读取图像失败: {e}"))?.to_vec());
    }
    Err("参考图出图返回体里既没有 b64_json 也没有 url".into())
}

/// 局部重绘（G-18）：OpenAI 兼容 `/v1/images/edits` + `mask` 分片。
/// 原图与蒙版都按文件上传；蒙版是 PNG，**选区内透明=可重绘、选区外不透明=保留**。
/// 上游不支持 mask 字段时的特征错误由上层用 `imgedit::mask_fallback_allowed` 判定后降级。
async fn call_image_edits_with_mask(
    cfg: &MediaCfg,
    prompt: &str,
    size: &str,
    image_path: &str,
    mask_png: &[u8],
) -> Result<Vec<u8>, String> {
    let base = cfg.base_url.trim().trim_end_matches('/');
    if base.is_empty() {
        return Err("图像通道的 Base URL 为空".into());
    }
    let url = if base.ends_with("/images/edits") {
        base.to_string()
    } else if base.ends_with("/v1") {
        format!("{base}/images/edits")
    } else {
        format!("{base}/v1/images/edits")
    };
    let p = Path::new(image_path.trim());
    let raw = fs::read(p).map_err(|e| format!("读取当前画面失败：{e}"))?;
    let name = p
        .file_name()
        .and_then(|x| x.to_str())
        .unwrap_or("base.png")
        .to_string();
    let mime = match p.extension().and_then(|x| x.to_str()).unwrap_or("").to_lowercase().as_str() {
        "png" => "image/png",
        "webp" => "image/webp",
        _ => "image/jpeg",
    };
    let form = reqwest::multipart::Form::new()
        .text("model", cfg.model.clone())
        .text("prompt", prompt.to_string())
        .text("size", size.to_string())
        .text("n", "1")
        .text("response_format", "b64_json")
        .part(
            "image",
            reqwest::multipart::Part::bytes(raw)
                .file_name(name)
                .mime_str(mime)
                .map_err(|e| format!("构造原图分片失败：{e}"))?,
        )
        .part(
            "mask",
            reqwest::multipart::Part::bytes(mask_png.to_vec())
                .file_name("mask.png")
                .mime_str("image/png")
                .map_err(|e| format!("构造蒙版分片失败：{e}"))?,
        );
    let client = http_client(cfg.timeout_sec)?;
    let mut req = client.post(&url).multipart(form);
    if !cfg.api_key.is_empty() {
        req = req.bearer_auth(&cfg.api_key);
    }
    let resp = client.send(req).await.map_err(|e| {
        if e.is_timeout() {
            format!("局部重绘超时（{}s）", cfg.timeout_sec)
        } else if e.is_connect() {
            format!("局部重绘连接失败（网络或 Base URL）：{e}")
        } else {
            format!("局部重绘请求失败: {e}")
        }
    })?;
    let status = resp.status();
    let body: Value = match resp.json().await {
        Ok(v) => v,
        Err(e) => {
            return Err(format!(
                "局部重绘响应解析失败（HTTP {status}）：{e}（{}）",
                unsupported_hint(status.as_u16())
            ))
        }
    };
    if !status.is_success() {
        let msg = body
            .get("error")
            .and_then(|e| e.get("message"))
            .and_then(|v| v.as_str())
            .unwrap_or("");
        return Err(format!(
            "局部重绘被拒（HTTP {status}{}）：{}",
            if msg.is_empty() { String::new() } else { format!(" · {msg}") },
            unsupported_hint(status.as_u16())
        ));
    }
    let item = body
        .get("data")
        .and_then(|d| d.as_array())
        .and_then(|a| a.first())
        .cloned()
        .ok_or_else(|| "局部重绘没有返回图像数据".to_string())?;
    if let Some(b64) = item.get("b64_json").and_then(|v| v.as_str()) {
        return base64::engine::general_purpose::STANDARD
            .decode(b64.trim())
            .map_err(|e| format!("base64 解码失败: {e}"));
    }
    if let Some(link) = item.get("url").and_then(|v| v.as_str()) {
        let r = client.send(client.get(link)).await.map_err(|e| format!("下载生成图失败: {e}"))?;
        if !r.status().is_success() {
            return Err(format!("下载生成图失败: HTTP {}", r.status()));
        }
        return Ok(r.bytes().await.map_err(|e| format!("读取图像失败: {e}"))?.to_vec());
    }
    Err("局部重绘返回体里既没有 b64_json 也没有 url".into())
}

fn image_file_to_data_uri(path: &str) -> Option<String> {
    let p = Path::new(path.trim());
    if !p.is_file() {
        return None;
    }
    let bytes = fs::read(p).ok()?;
    if bytes.is_empty() {
        return None;
    }
    let ext = p
        .extension()
        .and_then(|x| x.to_str())
        .unwrap_or("")
        .to_lowercase();
    let mime = match ext.as_str() {
        "png" => "image/png",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "bmp" => "image/bmp",
        _ => "image/jpeg",
    };
    let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
    let scheme = "data";
    Some(format!("{}:{};base64,{}", scheme, mime, b64))
}

fn generations_hint(status: u16) -> &'static str {
    match status {
        400 => "400 常见于该通道不接受 extra_body/image 这种字段形态",
        404 => "404 说明该通道没有 /images/generations 端点",
        405 => "405 说明该通道不允许 POST /images/generations",
        422 => "422 说明参数形态不被接受",
        _ => "",
    }
}

/// 网络层硬错误：重试别的端点没意义，直接把错误抛给用户看。
fn is_hard_network_error(err: &str) -> bool {
    ["超时", "连接失败", "请求失败", "客户端创建失败", "Base URL 为空"]
        .iter()
        .any(|k| err.contains(k))
}

/// 参考图出图的两级结果：成功带模式与字节，「都不支持」交给调用方降级纯文字，硬错误上抛。
enum RefOutcome {
    Ok(Vec<u8>, &'static str),
    Unsupported(String),
    Failed(String),
}

/// 走两级里的一级，成功返回 (字节, 模式名)。
async fn try_ref_step(
    cfg: &MediaCfg,
    prompt: &str,
    size: &str,
    files: &[String],
    generations: bool,
    opts: &ImageOpts<'_>,
) -> Result<(Vec<u8>, &'static str), String> {
    if generations {
        let b = call_image_generations_with_refs_opts(cfg, prompt, size, files, opts).await?;
        Ok((b, "generations"))
    } else {
        let b = call_image_edits_opts(cfg, prompt, size, files, opts).await?;
        Ok((b, "edits"))
    }
}

/// 参考图出图统一入口（两级 + 由调用方兜第三级纯文字）：
/// ① `/images/edits`（multipart，OpenAI 官方形态）
/// ② `/images/generations` + `extra_body.image`（Data URI，Agnes 2.5 Flash 实测走这条）
/// `prefer` 传上次成功的模式（`edits` / `generations`）时优先试它，省掉一次必然失败的请求。
async fn generate_with_refs(
    cfg: &MediaCfg,
    prompt: &str,
    size: &str,
    files: &[String],
    prefer: &str,
) -> RefOutcome {
    generate_with_refs_opts(cfg, prompt, size, files, prefer, &ImageOpts::plain()).await
}

async fn generate_with_refs_opts(
    cfg: &MediaCfg,
    prompt: &str,
    size: &str,
    files: &[String],
    prefer: &str,
    opts: &ImageOpts<'_>,
) -> RefOutcome {
    let mut limit = opts.max_refs.load(std::sync::atomic::Ordering::Relaxed).max(1);
    loop {
        let mut order = [false, true];
        if prefer == "generations" {
            order = [true, false];
        }
        let mut notes: Vec<String> = Vec::new();
        let mut count_err = String::new();
        for generations in order {
            match try_ref_step(cfg, prompt, size, files, generations, opts).await {
                Ok((b, mode)) => return RefOutcome::Ok(b, mode),
                Err(e) => {
                    if is_hard_network_error(&e) && !looks_like_unsupported_ref(&e) {
                        return RefOutcome::Failed(e);
                    }
                    if looks_like_ref_count_error(&e) {
                        count_err = e.clone();
                    }
                    let tag = if generations { "generations" } else { "edits" };
                    notes.push(format!("{tag}：{e}"));
                }
            }
        }
        if !count_err.is_empty() && limit > 1 {
            let next = if limit > 3 { 3 } else { 1 };
            opts.note(format!(
                "通道一次最多接受 {next} 张参考图（原 {limit} 张），已自动降级；可在设置里查看通道能力"
            ));
            opts.max_refs.store(next, std::sync::atomic::Ordering::Relaxed);
            limit = next;
            continue;
        }
        return RefOutcome::Unsupported(notes.join("；"));
    }
}

/// 参考图出图（第二级）：OpenAI 兼容 `POST {base}/images/generations`，
/// 参考图以 Data URI 数组放进 `extra_body.image`（Agnes 2.5 Flash 的图生图走这条路）。
/// 少数兼容实现要求放顶层 `image`：400/422 时换一次形态重试。
async fn call_image_generations_with_refs(
    cfg: &MediaCfg,
    prompt: &str,
    size: &str,
    files: &[String],
) -> Result<Vec<u8>, String> {
    call_image_generations_with_refs_opts(cfg, prompt, size, files, &ImageOpts::plain()).await
}

async fn call_image_generations_with_refs_opts(
    cfg: &MediaCfg,
    prompt: &str,
    size: &str,
    files: &[String],
    opts: &ImageOpts<'_>,
) -> Result<Vec<u8>, String> {
    if is_teleai_image(cfg) {
        // 星辰走异步 multimodal 协议，images/generations 不是它的入口；
        // 官方参考图字段名未核对，不猜着传。
        return Err("电信 Xing-Image 走异步 multimodal 协议，generations 不是它的入口".into());
    }
    let mut uris: Vec<String> = Vec::new();
    for f in files.iter().take(opts.max_refs.load(std::sync::atomic::Ordering::Relaxed).max(1)) {
        if let Some(u) = image_file_to_data_uri(f) {
            uris.push(u);
        }
    }
    if uris.is_empty() {
        return Err("参考图文件都不存在，无法走 generations+image 路径".into());
    }
    let url = images_url(&cfg.base_url);
    if url.is_empty() {
        return Err("图像通道的 Base URL 为空".into());
    }
    let client = http_client(cfg.timeout_sec)?;
    let shapes = ["extra_body", "image"];
    let mut last_err = String::new();
    for (i, shape) in shapes.iter().enumerate() {
        let mut req_body = json!({
            "model": cfg.model,
            "prompt": prompt,
            "n": 1,
            "size": size,
            "response_format": "b64_json",
        });
        if !opts.quality.trim().is_empty() {
            req_body["quality"] = json!(quality_param_of(opts.quality, false));
        }
        if !opts.negative_prompt.trim().is_empty() {
            req_body["negative_prompt"] = json!(opts.negative_prompt);
        }
        if *shape == "extra_body" {
            req_body["extra_body"] = json!({ "image": uris });
        } else {
            req_body["image"] = json!(uris);
        }
        if std::env::var("F2_LOG_REQ").is_ok() {
            eprintln!(
                "[ref-gen-request] POST {url} shape={shape} model={} size={} refs={} prompt_chars={} auth={}",
                cfg.model,
                size,
                uris.len(),
                prompt.chars().count(),
                if cfg.api_key.is_empty() { "none" } else { "bearer(***)" }
            );
        }
        let mut req = client.post(&url).json(&req_body);
        if !cfg.api_key.is_empty() {
            req = req.bearer_auth(&cfg.api_key);
        }
        let resp = client.send(req).await.map_err(|e| {
            if e.is_timeout() {
                format!("参考图 generations 超时（{}s）", cfg.timeout_sec)
            } else if e.is_connect() {
                format!("参考图 generations 连接失败（{url}）：{e}")
            } else {
                format!("参考图 generations 请求失败: {e}")
            }
        })?;
        let status = resp.status();
        let body: Value = match resp.json().await {
            Ok(v) => v,
            Err(e) => {
                last_err = format!("参考图 generations 响应解析失败（HTTP {status}）：{e}");
                let retry = matches!(status.as_u16(), 400 | 422) && i + 1 < shapes.len();
                if retry {
                    continue;
                }
                return Err(format!("{last_err}（{}）", generations_hint(status.as_u16())));
            }
        };
        if !status.is_success() {
            let msg = body
                .get("error")
                .and_then(|e| e.get("message"))
                .and_then(|v| v.as_str())
                .unwrap_or("");
            last_err = format!(
                "参考图 generations 被拒（HTTP {status}{}）：{}",
                if msg.is_empty() { String::new() } else { format!(" · {msg}") },
                generations_hint(status.as_u16())
            );
            if looks_like_optional_field_error(&last_err)
                && (!opts.negative_prompt.trim().is_empty() || !opts.quality.trim().is_empty())
            {
                opts.note("通道不支持负向提示词/质量字段，已忽略可选字段重试");
                let mut plain = req_body.clone();
                plain.as_object_mut().map(|m| {
                    m.remove("negative_prompt");
                    m.remove("quality");
                });
                let mut req2 = client.post(&url).json(&plain);
                if !cfg.api_key.is_empty() {
                    req2 = req2.bearer_auth(&cfg.api_key);
                }
                let r2 = req2.send().await;
                if let Ok(resp2) = r2 {
                    let st2 = resp2.status();
                    if let Ok(b2) = resp2.json::<Value>().await {
                        if st2.is_success() {
                            return extract_image_bytes(&b2).await;
                        }
                        last_err = format!("参考图 generations 被拒（HTTP {st2}）：{b2}");
                    }
                }
            }
            let retry = matches!(status.as_u16(), 400 | 422) && i + 1 < shapes.len();
            if retry {
                continue;
            }
            return Err(last_err);
        }
        let item = body
            .get("data")
            .and_then(|d| d.as_array())
            .and_then(|a| a.first())
            .cloned()
            .ok_or_else(|| "参考图 generations 没有返回图像数据".to_string())?;
        if let Some(b64) = item.get("b64_json").and_then(|v| v.as_str()) {
            return base64::engine::general_purpose::STANDARD
                .decode(b64.trim())
                .map_err(|e| format!("base64 解码失败: {e}"));
        }
        if let Some(link) = item.get("url").and_then(|v| v.as_str()) {
            let r = client
                .get(link)
                .send()
                .await
                .map_err(|e| format!("下载生成图失败: {e}"))?;
            if !r.status().is_success() {
                return Err(format!("下载生成图失败: HTTP {}", r.status()));
            }
            return Ok(r
                .bytes()
                .await
                .map_err(|e| format!("读取图像失败: {e}"))?
                .to_vec());
        }
        return Err("参考图 generations 返回体里既没有 b64_json 也没有 url".into());
    }
    Err(last_err)
}

fn unsupported_hint(status: u16) -> &'static str {
    match status {
        400 => "400 常见于该通道不认 multipart/多图字段",
        404 => "404 说明该通道没有 /images/edits 端点",
        405 => "405 说明该通道不允许 POST /images/edits",
        415 => "415 说明该通道不接受 multipart/form-data",
        422 => "422 说明参数形态不被接受",
        _ => "",
    }
}

/// 判断一次失败是否属于「该通道不支持参考图」，用来决定是否降级。
fn looks_like_unsupported_ref(err: &str) -> bool {
    let e = err.to_lowercase();
    ["http 400", "http 404", "http 405", "http 415", "http 422", "not found", "not support", "unsupported", "unknown field", "invalid field"]
        .iter()
        .any(|k| e.contains(k))
}

/// 统一调用图像通道，返回图片字节。
async fn call_image_api(cfg: &MediaCfg, prompt: &str, size: &str) -> Result<Vec<u8>, String> {
    call_image_api_opts(cfg, prompt, size, &ImageOpts::plain()).await
}

async fn call_image_api_opts(
    cfg: &MediaCfg,
    prompt: &str,
    size: &str,
    opts: &ImageOpts<'_>,
) -> Result<Vec<u8>, String> {
    if is_teleai_image(cfg) {
        return teleai_image_generate_opts(cfg, prompt, size, opts).await;
    }
    let url = images_url(&cfg.base_url);
    if url.is_empty() {
        return Err("图像通道的 Base URL 为空".into());
    }

    let client = http_client(cfg.timeout_sec)?;

    if std::env::var("F2_LOG_REQ").is_ok() {
        eprintln!(
            "[t2i-request] POST {url} json: model={} size={} n=1 response_format=b64_json prompt_chars={} auth={}",
            cfg.model,
            size,
            prompt.chars().count(),
            if cfg.api_key.is_empty() { "none" } else { "bearer(***)" }
        );
    }
    let mut req_body = json!({
        "model": cfg.model,
        "prompt": prompt,
        "n": 1,
        "size": size,
        "response_format": "b64_json",
    });
    if !opts.quality.trim().is_empty() {
        req_body["quality"] = json!(quality_param_of(opts.quality, false));
    }
    if !opts.negative_prompt.trim().is_empty() {
        req_body["negative_prompt"] = json!(opts.negative_prompt);
    }
    let mut req = client.post(&url).json(&req_body);
    if !cfg.api_key.is_empty() {
        req = req.bearer_auth(&cfg.api_key);
    }

    let resp = client.send(req).await.map_err(|e| {
        if e.is_timeout() {
            format!("出图超时（{}s）：{}", cfg.timeout_sec, cfg.name)
        } else if e.is_connect() {
            format!("连接失败：检查 Base URL 与网络（{url}）：{e}")
        } else {
            format!("请求失败: {e}")
        }
    })?;

    let status = resp.status();
    let body: Value = resp
        .json()
        .await
        .map_err(|e| format!("响应解析失败（HTTP {status}）: {e}"))?;
    if !status.is_success() {
        let msg = body
            .get("error")
            .and_then(|e| e.get("message"))
            .and_then(|v| v.as_str())
            .unwrap_or("");
        let err = format!(
            "通道返回 HTTP {status}{}",
            if msg.is_empty() { String::new() } else { format!(" · {msg}") }
        );
        if looks_like_optional_field_error(&err)
            && (!opts.negative_prompt.trim().is_empty() || !opts.quality.trim().is_empty())
        {
            opts.note("通道不支持负向提示词/质量字段，已忽略可选字段重试");
            let mut plain = req_body.clone();
            plain.as_object_mut().map(|m| {
                m.remove("negative_prompt");
                m.remove("quality");
            });
            let mut req2 = client.post(&url).json(&plain);
            if !cfg.api_key.is_empty() {
                req2 = req2.bearer_auth(&cfg.api_key);
            }
            if let Ok(resp2) = client.send(req2).await {
                let st2 = resp2.status();
                if let Ok(b2) = resp2.json::<Value>().await {
                    if st2.is_success() {
                        return extract_image_bytes(&b2).await;
                    }
                    return Err(format!("通道返回 HTTP {st2}：{b2}"));
                }
            }
        }
        return Err(err);
    }

    let item = body
        .get("data")
        .and_then(|d| d.as_array())
        .and_then(|a| a.first())
        .cloned()
        .ok_or_else(|| "通道没有返回图像数据".to_string())?;

    if let Some(b64) = item.get("b64_json").and_then(|v| v.as_str()) {
        base64::engine::general_purpose::STANDARD
            .decode(b64.trim())
            .map_err(|e| format!("base64 解码失败: {e}"))
    } else if let Some(link) = item.get("url").and_then(|v| v.as_str()) {
        let r = client.send(client.get(link)).await.map_err(|e| format!("下载生成图失败: {e}"))?;
        if !r.status().is_success() {
            return Err(format!("下载生成图失败: HTTP {}", r.status()));
        }
        Ok(r.bytes().await.map_err(|e| format!("读取图像失败: {e}"))?.to_vec())
    } else {
        Err("通道既没有 b64_json 也没有 url".into())
    }
}

/// 单镜头出图：调用图像通道生成一张图，落盘并写版本链。
/// P6-2 草案判定（纯函数，便于单测）：只有「镜头关联了角色」且「参考图一张都取不到」
/// 才算草案（图为草案）；空镜不算草案。
fn draft_reason_of(has_characters: bool, ref_empty: bool) -> &'static str {
    if has_characters && ref_empty {
        "图为草案"
    } else {
        ""
    }
}

/// 纯文生图下的角色一致性锁（纯函数，便于单测）：
/// 通道不吃参考图时，一致性只能靠文字——把每个出场角色的名字与外观锚点写成一条
/// 「同一角色跨镜头必须一致」的硬约束，明确禁止换装/换脸/改年龄感。
/// 没有角色、或锚点全空时返回空串（空镜不该被塞进无关约束）。
fn text_anchor_block(chars: &[(String, String)]) -> String {
    let items: Vec<String> = chars
        .iter()
        .filter(|(_, a)| !a.trim().is_empty())
        .map(|(n, a)| {
            if n.trim().is_empty() {
                a.trim().to_string()
            } else {
                format!("{}（{}）", n.trim(), a.trim())
            }
        })
        .collect();
    if items.is_empty() {
        return String::new();
    }
    format!(
        "角色一致性硬约束：{}。同一角色在本片所有镜头中必须保持发型、五官、脸型、身材比例、服装款式与主色、标志性配饰完全一致，不得换装、换脸或改变年龄感；环境与光线可以变，人物本身不可变。",
        items.join("；")
    )
}

/// G-17 设定板全身视角的「服装完整」锁：三视图缺这条时，模型会把下装裁掉或换装
/// （实测出现过正面无袖、侧面带帽、没裤子）。正面 / 侧面 / 背面等全身视角都强制追加。
pub(crate) const SHEET_OUTFIT_LOCK: &str =
    "全身完整入镜，上装、下装、鞋齐全，服装完整不裁切、不缺件、不换装";
/// 特写视角（面部 / 服饰细节）的一致性锁：只放大既有设计，不新增、减少或换色
pub(crate) const SHEET_CLOSEUP_LOCK: &str =
    "服装与配饰细节必须与正面锚点完全一致，不得新增、减少或换色";

fn is_closeup_view(key: &str) -> bool {
    matches!(key, "face" | "detail")
        || key.contains("face")
        || key.contains("detail")
        || key.contains("closeup")
}

/// 设定板单个视角的最终出图提示词（纯函数，出图与单测共用）：
/// 画风 → 锚点（提示词已含则跳过）→ 视角提示词 → 非正面加「同一人物 / 同套服装」→ 服装完整锁。
pub(crate) fn sheet_view_prompt(style: &str, anchor: &str, prompt: &str, key: &str) -> String {
    let mut parts: Vec<String> = Vec::new();
    let style = style.trim();
    let anchor = anchor.trim();
    let prompt = prompt.trim();
    if !style.is_empty() {
        parts.push(style.to_string());
    }
    // 锚点已写在提示词开头时不再重复拼接，避免同一句话出现两遍把模型带偏。
    if !anchor.is_empty() && !prompt.contains(anchor) {
        parts.push(anchor.to_string());
    }
    if !prompt.is_empty() {
        parts.push(prompt.to_string());
    }
    if key != "front" {
        parts.push("同一个人物、同套服装与配色，以正面视角为基准，只改变观察角度".to_string());
    }
    parts.push(if is_closeup_view(key) {
        SHEET_CLOSEUP_LOCK.to_string()
    } else {
        SHEET_OUTFIT_LOCK.to_string()
    });
    parts.join("，")
}

/// 分段角色设计提示词 → 出图最终提示词（不逗号乱串）：画风 + 分段正文 + 一致性锁句。
pub(crate) fn segmented_sheet_prompt(style: &str, anchor: &str, prompt: &str, key: &str) -> String {
    let p = prompt.trim();
    if !p.contains('【') && !p.contains('[') {
        return sheet_view_prompt(style, anchor, p, key);
    }
    let mut blocks: Vec<String> = Vec::new();
    let style = style.trim();
    if !style.is_empty() && !p.contains(style) {
        blocks.push(style.to_string());
    }
    // 分段分支在模板标题行之后、正文段落之前前置 canonical sheet_prompt 锚点，
    // 避免换视角时丢失人物造型基准（顺序：标题行 → 锚点 → 【面部特写】…）
    let anchor = anchor.trim();
    if !anchor.is_empty() && !p.contains(anchor) {
        if let Some((first, rest)) = p.split_once('\n') {
            blocks.push(format!("{}\n{}", first.trim(), anchor));
            blocks.push(rest.trim_start().to_string());
        } else {
            blocks.push(anchor.to_string());
            blocks.push(p.to_string());
        }
    } else {
        blocks.push(p.to_string());
    }
    if key != "front" {
        blocks.push("同一个人物、同套服装与配色，以正面视角为基准，只改变观察角度".to_string());
    }
    blocks.push(if is_closeup_view(key) {
        SHEET_CLOSEUP_LOCK.to_string()
    } else {
        SHEET_OUTFIT_LOCK.to_string()
    });
    blocks.join("\n")
}

/// 角色页「图片生成设置」的透传参数：负向提示词、质量、参考图上限与降级说明。
pub(crate) struct ImageOpts<'a> {
    pub(crate) negative_prompt: &'a str,
    pub(crate) quality: &'a str,
    pub(crate) max_refs: std::sync::atomic::AtomicUsize,
    pub(crate) notes: std::sync::Mutex<Vec<String>>,
}

impl<'a> ImageOpts<'a> {
    pub(crate) fn plain() -> Self {
        Self {
            negative_prompt: "",
            quality: "",
            max_refs: std::sync::atomic::AtomicUsize::new(MAX_IMAGE_REFS),
            notes: std::sync::Mutex::new(Vec::new()),
        }
    }
    fn note(&self, s: impl Into<String>) {
        self.notes.lock().unwrap_or_else(|e| e.into_inner()).push(s.into());
    }
    fn take_notes(&self) -> Vec<String> {
        self.notes.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }
}

/// 参考图上限：默认 16；通道能力缓存记录较低值时按缓存降级。
pub(crate) const MAX_IMAGE_REFS: usize = 16;

pub(crate) fn read_ref_cap(store: &Db, provider_id: &str, model: &str) -> (usize, String) {
    let Ok(conn) = store.0.lock() else { return (MAX_IMAGE_REFS, String::new()) };
    let Ok(row) = db::get_by_id(&conn, "provider_config", provider_id) else {
        return (MAX_IMAGE_REFS, String::new());
    };
    let raw = row.get("capabilities").and_then(|v| v.as_str()).unwrap_or("");
    let Ok(v) = serde_json::from_str::<Value>(raw) else { return (MAX_IMAGE_REFS, String::new()) };
    let recorded = v.get("model").and_then(|x| x.as_str()).unwrap_or("").trim();
    if !recorded.is_empty() && recorded != model.trim() {
        return (MAX_IMAGE_REFS, String::new());
    }
    let mut note = String::new();
    let mut limit = MAX_IMAGE_REFS;
    if v.get("image_ref").and_then(|x| x.as_str()) == Some("none") {
        limit = 0;
        note = "通道不支持参考图，已自动降级为纯文生图".to_string();
    } else if let Some(n) = v.get("image_ref_max").and_then(|x| x.as_u64()) {
        // <=0 视为未知能力，与前端 refLimitOf 口径一致（默认 16）；>0 才按上限降级
        if n > 0 && (n as usize) < MAX_IMAGE_REFS {
            limit = n as usize;
            note = format!("通道单张最多支持 {limit} 张参考图，已自动降级");
        }
    }
    (limit, note)
}

pub(crate) fn write_ref_cap_max(store: &Db, provider_id: &str, model: &str, limit: usize, note: &str) {
    let Ok(conn) = store.0.lock() else { return };
    let Ok(row) = db::get_by_id(&conn, "provider_config", provider_id) else { return };
    let raw = row.get("capabilities").and_then(|v| v.as_str()).unwrap_or("");
    let mut caps = serde_json::from_str::<Value>(raw).unwrap_or_else(|_| json!({}));
    if !caps.is_object() {
        caps = json!({});
    }
    caps["image_ref_max"] = json!(limit);
    caps["model"] = json!(model);
    caps["note"] = json!(note);
    if let Err(e) = db::upsert(&conn, "provider_config", &json!({ "id": provider_id, "capabilities": caps.to_string() })) {
        crate::storage::log_line(&format!("写参考图能力上限失败：{e}"));
    }
}

/// 比例 + 质量 → 真实 size 参数（与前端 imageSettings.ts 的 SIZE_TABLE 逐格一致），不再写死 1024x1536。
pub(crate) fn image_size_from_ratio(ratio: Option<&str>, quality: &str) -> String {
    let base = match std::string::String::from(ratio.unwrap_or("")).trim() {
        "16:9" => (1280i32, 720i32),
        "1:1" => (1024, 1024),
        "4:3" => (1152, 864),
        "3:4" => (864, 1152),
        "21:9" => (1344, 576),
        _ => (720, 1280),
    };
    let scale = match quality.trim().to_ascii_lowercase().as_str() {
        "2k" => 2,
        "4k" => 3,
        _ => 1,
    };
    format!("{}x{}", base.0 * scale, base.1 * scale)
}

/// 质量 → 通道 quality 参数；电信 Xing-Image 用 standard/highres，OpenAI 风格用 medium/high。
pub(crate) fn quality_param_of(quality: &str, teleai: bool) -> &'static str {
    let q = quality.trim().to_ascii_lowercase();
    if teleai {
        if q == "1k" || q == "standard" { "standard" } else { "highres" }
    } else if q == "1k" || q == "medium" {
        "medium"
    } else {
        "high"
    }
}

/// 通道是否明确拒绝某个可选字段（负向提示词 / 质量）；命中则去掉可选字段重试并记降级说明。
fn looks_like_optional_field_error(err: &str) -> bool {
    let e = err.to_lowercase();
    ["unknown field", "unknown parameter", "invalid field", "unexpected field", "unsupported parameter", "not supported"]
        .iter()
        .any(|k| e.contains(k))
}

/// 通道是否明确拒绝「参考图张数过多」；命中则按 3 → 1 降级。
fn looks_like_ref_count_error(err: &str) -> bool {
    let e = err.to_lowercase();
    ["too many image", "too many images", "max images", "maximum images", "image count", "最多", "张数"]
        .iter()
        .any(|k| e.contains(k))
}

/// P6-2 合成过滤（纯函数）：草案静帧不参与合成；已经有视频的镜头不受静帧草案标记影响。
fn compose_skips_draft(video_ok: bool, image_ok: bool, is_draft: bool) -> bool {
    !video_ok && image_ok && is_draft
}

#[tauri::command(rename_all = "snake_case")]
pub async fn image_generate(
    app: tauri::AppHandle,
    state: State<'_, Db>,
    shot_id: String,
    provider_id: Option<String>,
    // 模型粒度覆盖：非空时覆盖通道行 model（空/空白回落通道默认）
    model_override: Option<String>,
    prompt: Option<String>,
    size: Option<String>,
    // 显式单镜出图/重出传 true（覆盖当前画面）；批量/流水线不传（仅缺图时自动采用）
    adopt: Option<bool>,
) -> Result<Value, String> {
    // 任务表：先落 queued（同镜头同类型有未完成任务时直接拒绝，避免重复计费）
    let request = json!({
        "kind": "image",
        "shot_id": shot_id.clone(),
        "provider_id": provider_id.clone(),
        "model_override": model_override.clone(),
        "prompt": prompt.clone(),
        "size": size.clone(),
    });
    let __task_row = crate::task::begin(state.inner(), "image", None, Some(shot_id.trim()), None, &request)?;
    let root = match data_dir(&app) {
        Ok(d) => d,
        Err(e) => {
            let res: Result<Value, String> = Err(e);
            crate::task::settle(state.inner(), &__task_row, &res);
            return res;
        }
    };
    // adopt 由前端显式传入：单镜出图/重出 = true，批量 = null
    let res = image_generate_core(
        state.inner(),
        &root,
        shot_id.trim(),
        provider_id,
        prompt,
        size,
        adopt,
        model_override,
    )
    .await;
    crate::task::settle(state.inner(), &__task_row, &res);
    res
}

/// image_generate 的真正实现：只依赖「数据库句柄 + 数据根目录」，
/// 这样 live 测试能用真实库副本和真实通道跑同一条代码路径（含落盘、写版本链、写回 shot）。
pub async fn image_generate_core(
    store: &Db,
    root: &Path,
    shot_id: &str,
    provider_id: Option<String>,
    prompt: Option<String>,
    size: Option<String>,
    // Some(true)：用户显式单镜重出 → 无条件覆盖 shot.image_path（旧图留在候选中）
    // None：批量/流水线 → 仅当镜头还没有当前产物时才自动采用
    adopt: Option<bool>,
    // 模型粒度覆盖（空/空白回落通道默认）
    model_override: Option<String>,
) -> Result<Value, String> {
    let (prompt_text, style, has_characters, char_pairs) = {
        let conn = store.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
        let shot = db::get_by_id(&conn, "shot", shot_id.trim())?;
        if shot.is_null() {
            return Err("镜头不存在，可能已被删除".into());
        }
        let ep_id = shot.get("episode_id").and_then(|v| v.as_str()).unwrap_or("");
        let ep = db::get_by_id(&conn, "episode", ep_id)?;
        let proj_id = ep.get("project_id").and_then(|v| v.as_str()).unwrap_or("");
        let proj = db::get_by_id(&conn, "project", &proj_id)?;
        let style = proj.get("style_prompt").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let from_arg = prompt.unwrap_or_default().trim().to_string();
        let from_shot = shot.get("prompt").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
        let mut text = if !from_arg.is_empty() { from_arg } else { from_shot };
        if text.is_empty() {
            return Err("该镜头还没有出图提示词，请先在镜头表里填写".into());
        }
        // 角色一致性锚点：按 character_ids 取，而不是按名字匹配 —— 角色改名后已拆镜头仍然稳。
        let ids_raw = shot.get("character_ids").and_then(|v| v.as_str()).unwrap_or("");
        // P6-2：镜头到底有没有关联角色 —— 空镜不该被判定成「参考待绑定」草案
        let has_characters = serde_json::from_str::<Value>(ids_raw)
            .ok()
            .and_then(|v| v.as_array().cloned())
            .map(|a| a.iter().any(|x| x.as_str().map(|s| !s.trim().is_empty()).unwrap_or(false)))
            .unwrap_or(false);
        let mut char_pairs: Vec<(String, String)> = Vec::new();
        if let Ok(Value::Array(ids)) = serde_json::from_str::<Value>(ids_raw) {
            let mut anchors: Vec<String> = Vec::new();
            for id in ids.iter().filter_map(|x| x.as_str()) {
                let ch = db::get_by_id(&conn, "character", id)?;
                if ch.is_null() {
                    continue;
                }
                let name = ch.get("name").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
                // G-17：造型段落只认唯一事实源（锚点原句 → appearance → 完整 look），所有管线逐字一致
                let pick = crate::look::canonical_anchor(&ch);
                if pick.is_empty() {
                    continue;
                }
                // 同一份外观锚点两处都用：一处前置拼进描述（原有行为），
                // 一处留给「通道不支持参考图」时的一致性硬约束
                char_pairs.push((name, pick.clone()));
                if !text.contains(&pick) {
                    anchors.push(pick);
                }
            }
            if !anchors.is_empty() {
                text = format!("{}，{}", anchors.join("，"), text);
            }
        }
        (text, style, has_characters, char_pairs)
    };

    let cfg = pick_cfg_in(store, "image", provider_id.as_deref(), model_override.as_deref())?;
    let mut final_prompt = if style.is_empty() || prompt_text.contains(&style) {
        prompt_text.clone()
    } else {
        format!("{style}，{prompt_text}")
    };
    let size_arg = size.unwrap_or_else(|| "1024x1024".to_string());

    // ---- 参考图链路：有参考图且通道支持 → 走 edits；否则降级纯文生图 ----
    let refset = crate::refimage::build_reference_set(store, root, shot_id).unwrap_or_default();
    // P6-2 草案判定：镜头关联了角色，却一张参考图都取不到 → 这次结果只能标「参考待绑定」，
    // 允许出图（先看构图与表演），但会被排除在合成之外，直到绑上参考图重出。
    // 空镜（没有关联角色）不参与这条判定。
    let draft_reason = draft_reason_of(has_characters, refset.paths.is_empty());
    // P6-3：回退原因必须留痕，否则「这次为什么参考得不准」永远查不到
    if !refset.fallback.is_empty() {
        crate::storage::log_line(&format!(
            "参考图回退（镜头 {}）：{}",
            shot_id.trim(),
            refset.fallback.join("；")
        ));
    }
    let (cap_ok, cap_note) = crate::refimage::read_capability_for(store, &cfg.id, &cfg.model);
    // 这一次到底能不能带上参考图，先算清楚：决定提示词要不要加「文字锁」。
    let will_use_ref = !refset.paths.is_empty() && cap_ok && cfg.id != "fake";
    let mut text_anchor_on = false;
    if !will_use_ref && !char_pairs.is_empty() {
        // 通道不吃参考图 → 一致性只能靠文字，把外观锚点写成硬约束拼在最后（模型对末尾更敏感）
        let block = text_anchor_block(&char_pairs);
        if !block.is_empty() {
            final_prompt = format!("{final_prompt}。{block}");
            text_anchor_on = true;
        }
    }
    let mut reference_used = false;
    let mut reference_mode = "text_only".to_string();
    let mut downgrade = String::new();

    let started = std::time::Instant::now();
    let bytes = if !refset.paths.is_empty() && cap_ok && cfg.id != "fake" {
        // 三级：edits（multipart）→ generations + extra_body.image（Data URI）→ 纯文字
        match generate_with_refs(&cfg, &final_prompt, &size_arg, &refset.paths, cap_note.as_str()).await {
            RefOutcome::Ok(b, mode) => {
                reference_used = true;
                reference_mode = mode.to_string();
                b
            }
            RefOutcome::Unsupported(note) => {
                // 不再叫「降级」：这个通道本来就走纯文字出图，
                // 记成事实说明即可，前端不必当成异常弹警告。
                downgrade = format!("该通道不支持参考图（{note}），本次按纯文生图出图，人物一致性由提示词硬约束保证");
                let _ = crate::refimage::write_capability_for(store, &cfg.id, &cfg.model, "none", &note);
                call_image_api(&cfg, &final_prompt, &size_arg).await?
            }
            RefOutcome::Failed(e) => return Err(e),
        }
    } else {
        if !refset.paths.is_empty() && !cap_ok {
            downgrade = format!("该通道不支持参考图（{cap_note}），按纯文生图出图，人物一致性由提示词硬约束保证");
        } else if refset.paths.is_empty() {
            downgrade = "该镜头还没有可用的参考图，按纯文生图出图，人物一致性由提示词硬约束保证".to_string();
        }
        call_image_api(&cfg, &final_prompt, &size_arg).await?
    };
    // 探测成功的也写一次缓存，避免下次又试错
    if reference_used {
        let _ = crate::refimage::write_capability_for(store, &cfg.id, &cfg.model, reference_mode.as_str(), "参考图出图成功");
    }

    let dir = root.join("assets").join("images");
    fs::create_dir_all(&dir).map_err(|e| format!("创建图片目录失败: {e}"))?;
    let ext = sniff_image_ext(&bytes);
    let file = dir.join(format!("{}_{}.{}", safe_name(shot_id.trim()), now_stamp(), ext));
    fs::write(&file, &bytes).map_err(|e| format!("写入图片失败: {e}"))?;
    let path_str = file.to_string_lossy().to_string();

    // 产物分层（P3）：生成只往 shot_assets 追加候选，不直接覆盖 shot.image_path。
    // 例外：该镜头还没有任何「当前采用」的图时，自动采用这一张，避免用户生成完看不到东西。
    let (asset_id, auto_adopted, version_no) = {
        let conn = store.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
        let shot = db::get_by_id(&conn, "shot", shot_id.trim())?;
        let current = shot.get("image_path").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
        let force_adopt = adopt.unwrap_or(false);
        // 显式重出：无条件采用（覆盖）；后台批量：仅缺图时才自动采用
        let auto = !force_adopt && current.is_empty();
        // T0-2：把「这张图是照哪一版素材画的」记进候选快照，供过期报告判断新鲜度
        let (anchor_hash, appearance_hash, prompt_hash) =
            crate::fingerprint::shot_param_hashes(&conn, &shot, &final_prompt);
        let row = db::upsert(
            &conn,
            "shot_assets",
            &json!({
                "shot_id": shot_id.trim(),
                "kind": "image",
                "path": path_str,
                "task_id": Value::Null,
                "adopted": if auto || force_adopt { 1 } else { 0 },
                "draft": if draft_reason.is_empty() { Value::Null } else { json!(draft_reason) },
                "params_snapshot": json!({
                    "model": cfg.model,
                    "size": size_arg,
                    "provider": cfg.name,
                    "anchor_hash": anchor_hash,
                    "appearance_hash": appearance_hash,
                    "prompt_hash": prompt_hash,
                    // 「这张图当时到底带没带定妆参考」——定妆影响面逐镜判定只认这个埋点，
                    // 没有埋点的老图才退回比文件时间，绝不按「大概一致」兜底。
                    "reference": if reference_used { "edits" } else { "text_only" },
                    "ref_count": refset.paths.len(),
                    // 纯文生图时是否加了「角色一致性硬约束」——影响面据此区分
                    // 「文字锚定出图」与「连文字锁都没有的老图」
                    "text_anchor": if text_anchor_on { "on" } else { "off" },
                }).to_string(),
                "prompt": final_prompt,
            }),
        )?;
        let aid = row.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
        if auto {
            // 草案图同样可以自动采用（用户生成了就该看见），但会把镜头标成草案 → 合成时跳过
            let _ = db::upsert(
                &conn,
                "shot",
                &json!({
                    "id": shot_id.trim(),
                    "image_path": path_str,
                    "status": "imaged",
                    "image_draft": if draft_reason.is_empty() { 0 } else { 1 },
                }),
            );
        }
        // 版本号仍按候选数量给出（不再写 shot_version 表）
        let candidates = db::list(&conn, "shot_assets", Some("shot_id"), Some(shot_id.trim()))?;
        (aid, auto || force_adopt, candidates.len() as i64)
    };

    // 显式重出：复用 adopt_asset_db（同 kind 只留一个 adopted + 更新 shot.image_path/status）。
    // 必须在上面那个 block 释放数据库锁之后再调，否则会自锁。
    if adopt.unwrap_or(false) && !asset_id.is_empty() {
        match adopt_asset_db(store, &asset_id) {
            Ok(v) => crate::applog::event(
                "image.adopt",
                "单镜重出已覆盖当前画面",
                &format!("asset_id={asset_id} path={}", v["path"].as_str().unwrap_or("-")),
            ),
            Err(e) => crate::applog::event("image.adopt_failed", "覆盖当前画面失败", &e),
        }
    }

    Ok(json!({
        "ok": true,
        "path": path_str,
        "asset_id": asset_id,
        "adopted": auto_adopted,
        "version_no": version_no,
        "provider": cfg.name,
        "model": cfg.model,
        "prompt": final_prompt,
        "bytes": bytes.len(),
        "latency_ms": started.elapsed().as_millis() as u64,
        // 参考图链路结果：前端据此提示「这次到底用没用参考图」
        "reference_used": reference_used,
        "reference_mode": reference_mode,
        // 纯文生图下的一致性锁是否生效：前端据此提示「这次靠文字锁人，不是靠参考图」
        "text_anchor_on": text_anchor_on,
        "reference_paths": refset.paths,
        "reference_labels": refset.labels,
        "reference_sheets": refset.sheets,
        "reference_dropped": refset.dropped,
        "reference_fallback": refset.fallback,
        // P6-2：非空表示这张是「草案（参考待绑定）」，不进入合成
        "draft": if draft_reason.is_empty() { Value::Null } else { json!(draft_reason) },
        "reference_downgrade": if downgrade.is_empty() { Value::Null } else { json!(downgrade) },
    }))
}

/// 局部重绘 / 姿态锁的底稿提示词（纯函数，便于单测）：
/// 当前采用图当时的提示词优先（它已含画风与角色锚点）；取不到才按
/// 「画风 + 角色锚点 + 镜头提示词」拼，逐段去重、跳过已包含的段。
fn edit_base_prompt(style: &str, anchors: &[String], shot_prompt: &str, adopted_prompt: &str) -> String {
    let adopted = adopted_prompt.trim();
    if !adopted.is_empty() {
        return adopted.to_string();
    }
    fn push_seg(out: &mut String, seg: &str) {
        let s = seg.trim();
        if s.is_empty() || out.contains(s) {
            return;
        }
        if !out.is_empty() {
            out.push('，');
        }
        out.push_str(s);
    }
    // 与 image_generate_core 同口径：镜头提示词里已包含的画风/角色锚点不再前置重复
    let sp = shot_prompt.trim();
    let mut out = String::new();
    let st = style.trim();
    if !st.is_empty() && !sp.contains(st) {
        push_seg(&mut out, st);
    }
    for a in anchors {
        let at = a.trim();
        if !at.is_empty() && !sp.contains(at) {
            push_seg(&mut out, at);
        }
    }
    push_seg(&mut out, sp);
    out
}

/// G-18 局部重绘 / 姿态锁（Tauri 命令）：落任务 → 调核心 → 结算。
/// 只追加新候选，不覆盖当前画面；任务快照进 job.request_json，失败可按原参数重试。
#[tauri::command(rename_all = "snake_case")]
pub async fn shot_image_edit(
    app: tauri::AppHandle,
    state: State<'_, Db>,
    shot_id: String,
    mode: Option<String>,
    rect: Option<Value>,
    instruction: Option<String>,
    pose_ref: Option<String>,
    provider_id: Option<String>,
    model_override: Option<String>,
    size: Option<String>,
) -> Result<Value, String> {
    let mode_raw = mode.unwrap_or_default();
    let request = json!({
        "kind": "image_edit",
        "shot_id": shot_id.clone(),
        "mode": mode_raw.clone(),
        "rect": rect.clone(),
        "instruction": instruction.clone(),
        "pose_ref": pose_ref.clone(),
        "provider_id": provider_id.clone(),
        "model_override": model_override.clone(),
        "size": size.clone(),
    });
    let __task_row = crate::task::begin(state.inner(), "image_edit", None, Some(shot_id.trim()), None, &request)?;
    let root = match data_dir(&app) {
        Ok(d) => d,
        Err(e) => {
            let res: Result<Value, String> = Err(e);
            crate::task::settle(state.inner(), &__task_row, &res);
            return res;
        }
    };
    let res = shot_image_edit_core(
        state.inner(),
        &root,
        shot_id.trim(),
        &mode_raw,
        rect.as_ref(),
        instruction.as_deref().unwrap_or(""),
        pose_ref.as_deref().unwrap_or(""),
        provider_id,
        size,
        model_override,
    )
    .await;
    crate::task::settle(state.inner(), &__task_row, &res);
    res
}

/// 取路径最后一段文件名（展示用；空路径给空串）
fn pose_file_name(p: &str) -> String {
    Path::new(p.trim())
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| p.trim().to_string())
}

/// G-18 姿态参考选择器（Tauri 命令）：列出本镜可选的姿态参考图（本镜候选 / 角色定妆图 / 外部姿态图）。
#[tauri::command(rename_all = "snake_case")]
pub fn shot_pose_refs(app: tauri::AppHandle, state: State<'_, Db>, shot_id: String) -> Result<Value, String> {
    let root = data_dir(&app)?;
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    shot_pose_refs_core(&conn, &root, shot_id.trim())
}

/// G-18 姿态参考选择器（核心，不依赖 Tauri State，便于单测）。
///
/// 固定三组（先到先得按规范化真实路径去重，文件不存在的不列）：
/// - `shot` 本镜候选：当前画面 → 已采用 → 新候选在前；
/// - `sheet` 角色定妆图：本镜绑定角色在前、同项目其它角色在后；每角色按「已采用在前」，视角写中文；
/// - `external` 外部姿态图：`<root>/assets/pose_refs/` 里已导入的图（新 → 旧）。
///
/// 每项带 `usable` / `needs_import`：文件已在工程 `assets/` 内的可直接当姿态参考；
/// 在 assets 外的（例如上传时只记了外部路径的实拍定妆图）需先走 `pose_ref_import` 复制进工程素材。
pub fn shot_pose_refs_core(conn: &rusqlite::Connection, root: &Path, shot_id: &str) -> Result<Value, String> {
    let sid = shot_id.trim();
    if sid.is_empty() {
        return Err("镜头 id 为空".into());
    }
    let shot = db::get_by_id(conn, "shot", sid)?;
    if shot.is_null() {
        return Err("镜头不存在，可能已被删除".into());
    }
    let ep_id = shot.get("episode_id").and_then(|v| v.as_str()).unwrap_or("");
    let ep = db::get_by_id(conn, "episode", ep_id)?;
    let proj_id = ep.get("project_id").and_then(|v| v.as_str()).unwrap_or("");
    let base_image = shot
        .get("image_path")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();

    let assets_root = crate::imgedit::assets_canon(root);
    let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();
    // 去重 + 存在性 + 归属判定：返回是否在工程 assets 内；已出现过或文件不在盘上返回 None
    let mut admit = |raw: &str| -> Option<bool> {
        let text = raw.trim();
        if text.is_empty() {
            return None;
        }
        let canon = Path::new(text).canonicalize().ok()?;
        if !canon.is_file() {
            return None;
        }
        let key = canon.to_string_lossy().to_string();
        if !seen.insert(key) {
            return None;
        }
        let usable = match &assets_root {
            Some(a) => canon.starts_with(a),
            None => false,
        };
        Some(usable)
    };

    // ---- 1) 本镜候选 ----
    let mut candidates = db::list(conn, "shot_assets", Some("shot_id"), Some(sid))?;
    candidates.retain(|r| {
        let kind = r.get("kind").and_then(|v| v.as_str()).unwrap_or("image");
        // 软删判定：deleted_at 为 null / 缺失 / 空串都算未删
        let deleted = r
            .get("deleted_at")
            .map(|v| !v.is_null() && !v.as_str().map(|s| s.trim().is_empty()).unwrap_or(false))
            .unwrap_or(false);
        kind == "image" && !deleted
    });
    candidates.sort_by(|a, b| {
        let score = |r: &Value| -> i32 {
            let p = r.get("path").and_then(|v| v.as_str()).unwrap_or("").trim();
            if !base_image.is_empty() && p == base_image {
                2
            } else if r.get("adopted").and_then(|v| v.as_i64()).unwrap_or(0) == 1 {
                1
            } else {
                0
            }
        };
        let (sa, sb) = (score(a), score(b));
        sb.cmp(&sa).then_with(|| {
            let ta = a.get("created_at").and_then(|v| v.as_str()).unwrap_or("");
            let tb = b.get("created_at").and_then(|v| v.as_str()).unwrap_or("");
            tb.cmp(ta)
        })
    });
    let mut shot_items: Vec<Value> = Vec::new();
    // 当前画面：即使不在候选表里（老数据 / 手工图）也排第一
    if !base_image.is_empty() {
        if let Some(usable) = admit(&base_image) {
            shot_items.push(json!({
                "path": base_image,
                "group": "shot",
                "group_label": "本镜候选",
                "kind": "current",
                "label": format!("当前画面 · {}", pose_file_name(&base_image)),
                "adopted": true,
                "usable": usable,
                "needs_import": !usable,
            }));
        }
    }
    for r in &candidates {
        let p = r.get("path").and_then(|v| v.as_str()).unwrap_or("").trim();
        if p.is_empty() || p == base_image {
            continue;
        }
        let Some(usable) = admit(p) else { continue };
        let adopted = r.get("adopted").and_then(|v| v.as_i64()).unwrap_or(0) == 1;
        let name = pose_file_name(p);
        shot_items.push(json!({
            "path": p,
            "group": "shot",
            "group_label": "本镜候选",
            "kind": "candidate",
            "label": if adopted { format!("已采用 · {name}") } else { format!("候选 · {name}") },
            "adopted": adopted,
            "usable": usable,
            "needs_import": !usable,
        }));
    }

    // ---- 2) 角色定妆图（本镜绑定角色在前，同项目其它角色在后） ----
    let bound_ids = crate::assets::character_ids(&shot);
    let all_chars = db::list(conn, "character", Some("project_id"), Some(proj_id))?;
    let alive = |c: &Value| {
        c.get("deleted_at")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().is_empty())
            .unwrap_or(true)
    };
    let mut ordered_chars: Vec<(bool, Value)> = Vec::new();
    let mut used_ids: std::collections::HashSet<String> = std::collections::HashSet::new();
    for cid in &bound_ids {
        if used_ids.contains(cid) {
            continue;
        }
        if let Some(ch) = all_chars
            .iter()
            .find(|c| c.get("id").and_then(|v| v.as_str()) == Some(cid.as_str()) && alive(c))
        {
            used_ids.insert(cid.clone());
            ordered_chars.push((true, ch.clone()));
        }
    }
    for ch in &all_chars {
        if !alive(ch) {
            continue;
        }
        let cid = ch.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
        if cid.is_empty() || used_ids.contains(&cid) {
            continue;
        }
        used_ids.insert(cid);
        ordered_chars.push((false, ch.clone()));
    }
    let mut sheet_items: Vec<Value> = Vec::new();
    for (in_shot, ch) in &ordered_chars {
        let cid = ch.get("id").and_then(|v| v.as_str()).unwrap_or("");
        let cname = ch.get("name").and_then(|v| v.as_str()).unwrap_or("").trim();
        let cname = if cname.is_empty() { "未命名角色" } else { cname };
        let Ok(photos) = crate::assets::photos(conn, "character", cid) else {
            continue;
        };
        for ph in photos {
            let p = ph.get("path").and_then(|v| v.as_str()).unwrap_or("").trim();
            let Some(usable) = admit(p) else { continue };
            let vk = ph.get("view_key").and_then(|v| v.as_str()).unwrap_or("").trim().to_lowercase();
            let pname = ph.get("name").and_then(|v| v.as_str()).unwrap_or("").trim();
            let view = db::view_label(&vk);
            let view_text = if !view.is_empty() {
                view.to_string()
            } else if !pname.is_empty() {
                pname.to_string()
            } else {
                "定妆图".to_string()
            };
            let adopted = ph.get("adopted").and_then(|v| v.as_i64()).unwrap_or(0) == 1;
            sheet_items.push(json!({
                "path": p,
                "group": "sheet",
                "group_label": "角色定妆图",
                "kind": "sheet",
                "label": format!("{cname} · {view_text}"),
                "character_id": cid,
                "character_name": cname,
                "view_key": vk,
                "view_label": view_text,
                "adopted": adopted,
                "in_shot": in_shot,
                "usable": usable,
                "needs_import": !usable,
            }));
        }
    }

    // ---- 3) 外部姿态图（已导入到 assets/pose_refs/ 的图，新 → 旧） ----
    let mut ext_files: Vec<(std::time::SystemTime, String)> = Vec::new();
    if let Ok(rd) = fs::read_dir(crate::imgedit::pose_refs_dir(root)) {
        for entry in rd.flatten() {
            let path = entry.path();
            if !path.is_file() || !crate::imgedit::is_pose_image_file(&path) {
                continue;
            }
            let mtime = entry
                .metadata()
                .ok()
                .and_then(|m| m.modified().ok())
                .unwrap_or(std::time::UNIX_EPOCH);
            ext_files.push((mtime, path.to_string_lossy().to_string()));
        }
    }
    ext_files.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
    let mut ext_items: Vec<Value> = Vec::new();
    for (_, p) in ext_files {
        // 与候选/定妆图同一张图只保留先出现的位置（候选 > 定妆图 > 外部）
        let Some(usable) = admit(&p) else { continue };
        if !usable {
            continue;
        }
        ext_items.push(json!({
            "path": p,
            "group": "external",
            "group_label": "外部姿态图",
            "kind": "external",
            "label": format!("外部姿态图 · {}", pose_file_name(&p)),
            "usable": true,
            "needs_import": false,
        }));
    }

    let counts = json!({
        "shot": shot_items.len(),
        "sheet": sheet_items.len(),
        "external": ext_items.len(),
    });
    let mut items: Vec<Value> = Vec::new();
    items.extend(shot_items);
    items.extend(sheet_items);
    items.extend(ext_items);
    Ok(json!({
        "ok": true,
        "shot_id": sid,
        "base_image": base_image,
        "counts": counts,
        "items": items,
    }))
}

/// G-18 姿态参考选择器（Tauri 命令）：把电脑里的外部图片导入工程素材 `assets/pose_refs/`，供姿态锁当参考图。
#[tauri::command(rename_all = "snake_case")]
pub fn pose_ref_import(app: tauri::AppHandle, path: String) -> Result<Value, String> {
    let root = data_dir(&app)?;
    import_pose_ref_from(&root, &path)
}

/// `pose_ref_import` 的实体（不依赖 Tauri，便于单测）：
/// - 已在工程 `assets/` 内的图原样返回（不重复复制）；
/// - 外部图片只收 PNG / JPG / WebP、上限 30MB，复制进 `assets/pose_refs/` 后返回新路径。
pub fn import_pose_ref_from(root: &Path, raw: &str) -> Result<Value, String> {
    let src = raw.trim();
    if src.is_empty() {
        return Err(crate::imgedit::MSG_POSE_EMPTY.into());
    }
    let sp = Path::new(src);
    if !sp.is_file() {
        return Err("选的姿态参考图不存在（可能已被移走或删除）：请重新选择一张图片".into());
    }
    let name = pose_file_name(src);
    if crate::imgedit::inside_assets(root, src) {
        return Ok(json!({ "ok": true, "path": src, "name": name, "imported": false }));
    }
    let meta = fs::metadata(sp).map_err(|e| format!("读取所选姿态参考图信息失败：{e}"))?;
    if meta.len() > crate::imgedit::MAX_POSE_IMPORT_BYTES {
        return Err(format!(
            "{}（当前 {:.1}MB）",
            crate::imgedit::MSG_POSE_TOO_LARGE,
            meta.len() as f64 / 1048576.0
        ));
    }
    let bytes = fs::read(sp).map_err(|e| format!("读取所选姿态参考图失败：{e}"))?;
    let dest = crate::imgedit::import_pose_ref_bytes(root, &name, &bytes)?;
    let dest_text = dest.to_string_lossy().to_string();
    let dest_name = pose_file_name(&dest_text);
    Ok(json!({ "ok": true, "path": dest_text, "name": dest_name, "imported": true }))
}

/// shot_image_edit 的真正实现（只依赖数据库句柄 + 数据根目录，便于 live 测试跑同一路径）。
///
/// 两条路径，共同底线是「选区外逐像素保持原图、当前画面不被直接覆盖」：
/// - `inpaint`：框选区域 + 指令 → 带 mask 调 `/images/edits`（通道不支持蒙版时按特征错误降级为
///   参考图编辑/生成/纯文生图，**但结果仍然只回贴进选区**，选区外绝不动）；
/// - `pose`：选一张姿态参考图（必须在本工程 `assets/` 内）→ 不遮罩整图重画，提示词只锁动作/朝向/机位，
///   不换脸不换装；通道不支持参考图时直接报错，不悄悄降级成「没有姿态锁」的出图。
#[allow(clippy::too_many_arguments)]
pub async fn shot_image_edit_core(
    store: &Db,
    root: &Path,
    shot_id: &str,
    mode_raw: &str,
    rect: Option<&Value>,
    instruction: &str,
    pose_ref: &str,
    provider_id: Option<String>,
    size: Option<String>,
    // 模型粒度覆盖（空/空白回落通道默认）
    model_override: Option<String>,
) -> Result<Value, String> {
    let started = std::time::Instant::now();
    let mode = crate::imgedit::norm_mode(mode_raw)?;
    // 选区：局部重绘必填；姿态锁固定按整图回贴
    let rect_v: Option<crate::imgedit::EditRect> = if mode == "inpaint" {
        let rv = rect.ok_or_else(|| crate::imgedit::MSG_RECT_MISSING.to_string())?;
        let raw = crate::imgedit::EditRect {
            x: rv.get("x").and_then(|v| v.as_f64()).unwrap_or(f64::NAN),
            y: rv.get("y").and_then(|v| v.as_f64()).unwrap_or(f64::NAN),
            w: rv.get("w").and_then(|v| v.as_f64()).unwrap_or(0.0),
            h: rv.get("h").and_then(|v| v.as_f64()).unwrap_or(0.0),
        };
        Some(crate::imgedit::validate_rect(raw)?)
    } else {
        None
    };
    // 指令：局部重绘必填，姿态锁可留空（只靠参考图锁动作）
    let ins = crate::imgedit::validate_instruction(instruction, mode == "inpaint")?;
    // 姿态参考图：姿态锁必填；局部重绘选填。无论哪种，都必须落在本工程 assets/ 内
    let pose_path: Option<PathBuf> = if mode == "pose" || !pose_ref.trim().is_empty() {
        Some(crate::imgedit::resolve_pose_ref(root, pose_ref)?)
    } else {
        None
    };

    // 当前画面 + 底稿提示词 + 来源图埋点（reference/text_anchor 随编辑结果继承）
    let (base_path, base_prompt, shot_draft, src_ref, src_anchor) = {
        let conn = store.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
        let shot = db::get_by_id(&conn, "shot", shot_id)?;
        if shot.is_null() {
            return Err("镜头不存在，可能已被删除".into());
        }
        let base_path = shot
            .get("image_path")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        if base_path.is_empty() {
            return Err(crate::imgedit::MSG_NO_BASE_IMAGE.into());
        }
        let ep_id = shot.get("episode_id").and_then(|v| v.as_str()).unwrap_or("");
        let ep = db::get_by_id(&conn, "episode", ep_id)?;
        let proj_id = ep.get("project_id").and_then(|v| v.as_str()).unwrap_or("");
        let proj = db::get_by_id(&conn, "project", proj_id)?;
        let style = proj.get("style_prompt").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let shot_prompt = shot.get("prompt").and_then(|v| v.as_str()).unwrap_or("").to_string();
        // 当前采用图当时的提示词与埋点：编辑结果沿用同一套「参考口径」
        let assets = db::list(&conn, "shot_assets", Some("shot_id"), Some(shot_id))?;
        let mut adopted_prompt = String::new();
        let mut src_ref = String::new();
        let mut src_anchor = String::new();
        for a in &assets {
            let kind = a.get("kind").and_then(|v| v.as_str()).unwrap_or("");
            let adopted = a.get("adopted").and_then(|v| v.as_i64()).unwrap_or(0);
            let ap = a.get("path").and_then(|v| v.as_str()).unwrap_or("");
            if kind == "image" && adopted == 1 && ap == base_path {
                adopted_prompt = a.get("prompt").and_then(|v| v.as_str()).unwrap_or("").to_string();
                if let Ok(Value::Object(m)) =
                    serde_json::from_str::<Value>(a.get("params_snapshot").and_then(|v| v.as_str()).unwrap_or(""))
                {
                    src_ref = m.get("reference").and_then(|v| v.as_str()).unwrap_or("").to_string();
                    src_anchor = m.get("text_anchor").and_then(|v| v.as_str()).unwrap_or("").to_string();
                }
                break;
            }
        }
        // 角色锚点与出图同口径（G-17 canonical_anchor）
        let ids_raw = shot.get("character_ids").and_then(|v| v.as_str()).unwrap_or("");
        let mut anchors: Vec<String> = Vec::new();
        if let Ok(Value::Array(ids)) = serde_json::from_str::<Value>(ids_raw) {
            for id in ids.iter().filter_map(|x| x.as_str()) {
                let ch = db::get_by_id(&conn, "character", id)?;
                if ch.is_null() {
                    continue;
                }
                let a = crate::look::canonical_anchor(&ch);
                if !a.is_empty() && !anchors.contains(&a) {
                    anchors.push(a);
                }
            }
        }
        let base_prompt = edit_base_prompt(&style, &anchors, &shot_prompt, &adopted_prompt);
        let shot_draft = shot.get("image_draft").and_then(|v| v.as_i64()).unwrap_or(0) == 1;
        (base_path, base_prompt, shot_draft, src_ref, src_anchor)
    };
    if !Path::new(&base_path).is_file() {
        return Err("当前画面文件不存在（可能已被移走或删除），请先重新出图".into());
    }
    let base_bytes = fs::read(&base_path).map_err(|e| format!("读取当前画面失败：{e}"))?;
    let (w, h) = crate::imgedit::image_size(&base_bytes)?;
    let has_pose = pose_path.is_some();
    let prompt = if mode == "inpaint" {
        crate::imgedit::inpaint_prompt(&base_prompt, &ins, has_pose)
    } else {
        crate::imgedit::pose_prompt(&base_prompt, &ins)
    };
    let cfg = pick_cfg_in(store, "image", provider_id.as_deref(), model_override.as_deref())?;
    let size_arg = size.unwrap_or_else(|| crate::imgedit::edit_size_for(w, h).to_string());

    // ---- 通道调用 ----
    let (edited_bytes, mask_mode) = if mode == "inpaint" {
        let mask = crate::imgedit::mask_png(w, h, rect_v.as_ref().unwrap())?;
        match call_image_edits_with_mask(&cfg, &prompt, &size_arg, &base_path, &mask).await {
            Ok(b) => (b, "masked"),
            Err(e) => {
                // 网络硬错误 / 鉴权失败不降级，直接报给用户
                if !crate::imgedit::mask_fallback_allowed(&e) {
                    return Err(e);
                }
                crate::storage::log_line(&format!(
                    "局部重绘（镜头 {shot_id}）：通道不支持蒙版，降级为区域回贴（{e}）"
                ));
                let mut files = vec![base_path.clone()];
                if let Some(p) = &pose_path {
                    files.push(p.to_string_lossy().to_string());
                }
                match generate_with_refs(&cfg, &prompt, &size_arg, &files, "").await {
                    RefOutcome::Ok(b, m) => (b, if m == "edits" { "edits_region" } else { "generations_region" }),
                    RefOutcome::Unsupported(_) => (call_image_api(&cfg, &prompt, &size_arg).await?, "text_region"),
                    RefOutcome::Failed(e2) => return Err(e2),
                }
            }
        }
    } else {
        let pose = pose_path
            .as_ref()
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_default();
        match generate_with_refs(&cfg, &prompt, &size_arg, &[pose], "").await {
            RefOutcome::Ok(b, _) => (b, "pose_ref"),
            RefOutcome::Unsupported(note) => {
                return Err(format!("{}（{note}）", crate::imgedit::MSG_NO_CHANNEL_REF));
            }
            RefOutcome::Failed(e) => return Err(e),
        }
    };

    // ---- 回贴：局部重绘只改选区内（羽化边、选区外逐像素等于原图）；姿态锁整图按原图尺寸回贴 ----
    let comp = if mode == "inpaint" {
        crate::imgedit::composite_region(
            &base_bytes,
            &edited_bytes,
            rect_v.as_ref().unwrap(),
            crate::imgedit::FEATHER_PX,
        )?
    } else {
        crate::imgedit::composite_region(&base_bytes, &edited_bytes, &crate::imgedit::FULL_RECT, 0)?
    };
    let dir = root.join("assets").join("images");
    fs::create_dir_all(&dir).map_err(|e| format!("创建图片目录失败: {e}"))?;
    let ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.subsec_millis())
        .unwrap_or(0);
    let file = dir.join(format!(
        "{}_{}_{:03}_{}_edit.png",
        safe_name(shot_id),
        now_stamp(),
        ms,
        mode
    ));
    fs::write(&file, &comp.bytes).map_err(|e| format!("写入编辑结果失败: {e}"))?;
    let path_str = file.to_string_lossy().to_string();
    let note = crate::imgedit::mask_mode_note(mask_mode);

    // 产物分层：只追加新候选（adopted=0），不覆盖 shot.image_path —— 采不采用由用户决定
    let (asset_id, candidates) = {
        let conn = store.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
        let draft_text = "局部重绘自草案图（参考待绑定）";
        let snap = json!({
            "model": cfg.model,
            "size": size_arg,
            "provider": cfg.name,
            // 参考口径继承来源图：编辑没有改变「这张图当初靠什么锁住外观」这一事实
            "reference": if src_ref.is_empty() { "text_only" } else { src_ref.as_str() },
            "text_anchor": if src_anchor.is_empty() { "off" } else { src_anchor.as_str() },
            "edit": {
                "mode": mode,
                "rect": rect_v.as_ref().map(crate::imgedit::rect_to_value),
                "instruction": ins,
                "mask_mode": mask_mode,
                "source": base_path,
                "pose_ref": pose_path.as_ref().map(|p| p.to_string_lossy().to_string()),
            },
        });
        let row = db::upsert(
            &conn,
            "shot_assets",
            &json!({
                "shot_id": shot_id,
                "kind": "image",
                "path": path_str,
                "task_id": Value::Null,
                "adopted": 0,
                "draft": if shot_draft { Value::from(draft_text) } else { Value::Null },
                "params_snapshot": snap.to_string(),
                "prompt": prompt,
            }),
        )?;
        let aid = row.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let list = db::list(&conn, "shot_assets", Some("shot_id"), Some(shot_id))?;
        (aid, list.len() as i64)
    };

    Ok(json!({
        "ok": true,
        "path": path_str,
        "asset_id": asset_id,
        "mode": mode,
        "mask_mode": mask_mode,
        "note": note,
        "adopted": false,
        "prompt": prompt,
        "bytes": comp.bytes.len(),
        "width": comp.width,
        "height": comp.height,
        "latency_ms": started.elapsed().as_millis() as u64,
        "provider": cfg.name,
        "model": cfg.model,
        "candidates": candidates,
        "draft": if shot_draft { json!("局部重绘自草案图（参考待绑定）") } else { Value::Null },
    }))
}

#[cfg(test)]
mod image_edit_unit_tests {
    use super::*;

    #[test]
    fn edit_base_prompt_prefers_adopted_then_dedups_segments() {
        // 当前采用图带提示词：直接沿用，不重复拼画风与锚点
        let a = vec!["女性，二十五六岁".to_string()];
        assert_eq!(
            edit_base_prompt("写实电影感", &a, "林晴站在门口", "写实电影感，女性，二十五六岁，林晴站在门口"),
            "写实电影感，女性，二十五六岁，林晴站在门口"
        );
        // 取不到采用图提示词：画风 + 锚点 + 镜头提示词；镜头提示词已含画风/锚点的段不前置重复
        let p = edit_base_prompt("写实电影感", &a, "写实电影感，林晴站在门口", "");
        assert_eq!(p, "女性，二十五六岁，写实电影感，林晴站在门口");
        let p2 = edit_base_prompt("写实电影感", &a, "林晴站在门口", "");
        assert_eq!(p2, "写实电影感，女性，二十五六岁，林晴站在门口");
        // 全空 → 空串（不产生前导逗号）
        assert_eq!(edit_base_prompt("", &[], "  ", " "), "");
        assert_eq!(edit_base_prompt("", &[], "只有镜头提示词", ""), "只有镜头提示词");
    }
}

/// 配音合成：调用语音通道把文本合成音频，落盘到 assets/audio。
/// 文本来源优先级：入参 text > 镜头台词 dialogue；超过 500 字自动截断（协议单次上限）。
#[tauri::command(rename_all = "snake_case")]
pub async fn tts_generate(
    app: tauri::AppHandle,
    state: State<'_, Db>,
    shot_id: Option<String>,
    text: Option<String>,
    provider_id: Option<String>,
    // 模型粒度覆盖：非空时覆盖通道行 model（空/空白回落通道默认）
    model_override: Option<String>,
    voice: Option<String>,
    format: Option<String>,
    emotion: Option<String>,
    pitch: Option<f64>,
    split_tracks: Option<bool>,
) -> Result<Value, String> {
    let request = json!({
        "kind": "tts",
        "shot_id": shot_id.clone(),
        "text": text.clone(),
        "provider_id": provider_id.clone(),
        "model_override": model_override.clone(),
        "voice": voice.clone(),
        "format": format.clone(),
        "emotion": emotion.clone(),
        "pitch": pitch,
        "split_tracks": split_tracks,
    });
    // 落任务前先校验镜头，避免无效 shot_id 在 task::begin 撞外键、只留一句数据库报错
    if let Some(sid) = shot_id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
        if db::get_by_id(&conn, "shot", sid)?.is_null() {
            return Err("镜头不存在，可能已被删除".into());
        }
    }
    // 配音可以没有镜头（纯文本试音），这时不做防重复，只留任务记录
    let __task_row = crate::task::begin(state.inner(), "tts", None, shot_id.as_deref(), None, &request)?;
    let root = match data_dir(&app) {
        Ok(d) => d,
        Err(e) => {
            let res: Result<Value, String> = Err(e);
            crate::task::settle(state.inner(), &__task_row, &res);
            return res;
        }
    };
    let res = tts_generate_core_ex(
        &state,
        &root,
        shot_id,
        TtsOptions {
            text,
            provider_id,
            model_override,
            voice,
            format,
            emotion,
            pitch,
            split_tracks,
            ..Default::default()
        },
    )
    .await;
    crate::task::settle(state.inner(), &__task_row, &res);
    res
}

/// 决定这次合成用哪个音色：调用方显式传入优先，其次 provider.model，
/// 两者都为空才回落到官方默认音色，避免给服务端下发空 voice。
fn resolve_voice(voice: Option<&str>, model: &str) -> String {
    let v = voice.unwrap_or_default().trim();
    if !v.is_empty() {
        return v.to_string();
    }
    let m = model.trim();
    if m.is_empty() {
        "yixiaoling".to_string()
    } else {
        m.to_string()
    }
}

/// tts_generate 的真正实现：只依赖「数据库句柄 + 数据根目录」，
/// 这样测试可以用真实库和真实通道跑同一条代码路径（含落盘与写回 shot）。
/// G-20：配音合成的完整入参。旧签名 `tts_generate_core` 保留给既有测试与调用点，
/// 命令与试听统一走 `tts_generate_core_ex`，避免一次改动波及忽略测试。
#[derive(Clone, Default)]
pub struct TtsOptions {
    pub text: Option<String>,
    pub provider_id: Option<String>,
    // 模型粒度覆盖：非空时覆盖通道行 model（空/空白回落通道默认）
    pub model_override: Option<String>,
    pub voice: Option<String>,
    pub format: Option<String>,
    pub rate: Option<f64>,
    pub pitch: Option<f64>,
    pub emotion: Option<String>,
    pub split_tracks: Option<bool>,
}

/// 一段对白的合成计划（数据库读取先做完，再去 await 网络）。
struct TrackSpec {
    index: usize,
    speaker: String,
    character_id: Option<String>,
    text: String,
    voice: String,
    voice_source: String,
    rate: f64,
    pitch: Option<f64>,
    emotion: String,
    style: String,
    expr: Value,
}

/// 单段语速后处理：电信实时合成协议没有语速字段，本地 ffmpeg atempo 链式处理。
/// 返回（最终文件、是否真的处理过、留痕文案）；处理成功时原始文件会被清掉，不长期占盘。
fn tts_rate_filter(path: &Path, want_rate: f64, fmt: &str) -> (PathBuf, bool, String) {
    if (want_rate - 1.0).abs() <= 0.02 || fmt == "PCM" {
        return (path.to_path_buf(), false, "native".to_string());
    }
    let out = path.with_file_name(format!(
        "{}_{}x.mp3",
        path.file_stem().and_then(|x| x.to_str()).unwrap_or("tts"),
        (want_rate * 100.0).round() / 100.0
    ));
    let mut chain: Vec<String> = Vec::new();
    let mut r = want_rate;
    while r > 2.0 {
        chain.push("atempo=2.0".to_string());
        r /= 2.0;
    }
    while r < 0.5 {
        chain.push("atempo=0.5".to_string());
        r /= 0.5;
    }
    chain.push(format!("atempo={:.3}", r));
    let filter = chain.join(",");
    let ok = std::process::Command::new(ffmpeg_bin())
        .args(["-y", "-i", &path.to_string_lossy().to_string(), "-filter:a", &filter, "-c:a", "libmp3lame", "-q:a", "4"])
        .arg(out.to_string_lossy().to_string())
        .status()
        .map(|st| st.success())
        .unwrap_or(false);
    if ok && out.exists() {
        let _ = fs::remove_file(path);
        (out, true, format!("ffmpeg atempo {filter}"))
    } else {
        (path.to_path_buf(), false, "ffmpeg atempo 失败，已保留原始语速".to_string())
    }
}

/// 音频真实时长：ffprobe 优先；PCM 按 16bit/16kHz 单声道算，MP3 按帧结构估，绝不拿镜头时长冒充。
fn tts_duration(path: &Path, fmt: &str, bytes: &[u8]) -> Option<f64> {
    probe_audio_duration(path).or_else(|| {
        if fmt == "PCM" {
            let secs = bytes.len() as f64 / (16000.0 * 2.0);
            let secs = (secs * 100.0).round() / 100.0;
            if secs > 0.0 { Some(secs) } else { None }
        } else {
            estimate_mp3_duration(bytes)
        }
    })
}

/// 多角色分轨拼接：concat demuxer 列表写在 temp/tts_tracks 下，拼完即删（不长期占盘）。
/// PCM 无容器头，直接按字节顺序串接。
fn concat_track_files(files: &[PathBuf], out: &Path, fmt: &str, tmp_dir: &Path) -> Result<(), String> {
    if fmt == "PCM" {
        let mut all = Vec::new();
        for f in files {
            all.extend_from_slice(&fs::read(f).map_err(|e| format!("读取分轨失败: {e}"))?);
        }
        fs::write(out, &all).map_err(|e| format!("写入拼接音频失败: {e}"))?;
        return Ok(());
    }
    fs::create_dir_all(tmp_dir).map_err(|e| format!("创建分轨临时目录失败: {e}"))?;
    let list = tmp_dir.join(format!("concat_{}.txt", now_stamp()));
    let mut body = String::new();
    for f in files {
        let p = f.to_string_lossy().replace('\\', "/").replace('\'', "'\\''");
        body.push_str(&format!("file '{p}'\n"));
    }
    fs::write(&list, body).map_err(|e| format!("写入拼接清单失败: {e}"))?;
    let ok = std::process::Command::new(ffmpeg_bin())
        .args(["-y", "-f", "concat", "-safe", "0", "-i"])
        .arg(list.to_string_lossy().to_string())
        .args(["-c:a", "libmp3lame", "-q:a", "4"])
        .arg(out.to_string_lossy().to_string())
        .status()
        .map(|st| st.success())
        .unwrap_or(false);
    let _ = fs::remove_file(&list);
    if ok && out.exists() {
        Ok(())
    } else {
        Err("ffmpeg concat 没有产出拼接音频".to_string())
    }
}

/// tts_generate 的真正实现：只依赖「数据库句柄 + 数据根目录」，
/// 这样测试可以用真实库和真实通道跑同一条代码路径（含落盘与写回 shot）。
/// 旧签名兼容层：仅测试（含 ignored 的真实通道测试）还按 7 参调用。
#[cfg(test)]
pub async fn tts_generate_core(
    store: &Db,
    data_root: &Path,
    shot_id: Option<String>,
    text: Option<String>,
    provider_id: Option<String>,
    voice: Option<String>,
    format: Option<String>,
) -> Result<Value, String> {
    tts_generate_core_ex(
        store,
        data_root,
        shot_id,
        TtsOptions { text, provider_id, voice, format, ..Default::default() },
    )
    .await
}

/// G-20：情绪/语气参数（有则下发、无则明示不支持）+ 多角色对白自动分轨。
pub async fn tts_generate_core_ex(
    store: &Db,
    data_root: &Path,
    shot_id: Option<String>,
    opts: TtsOptions,
) -> Result<Value, String> {
    let sid_opt = shot_id
        .as_deref()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let mut body_text = opts.text.clone().unwrap_or_default().trim().to_string();
    let (shot_emotion, project_id) = {
        let conn = store.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
        let mut emo = String::new();
        let mut pid = String::new();
        if let Some(sid) = &sid_opt {
            let shot = db::get_by_id(&conn, "shot", sid)?;
            if shot.is_null() {
                return Err("镜头不存在，可能已被删除".into());
            }
            if body_text.is_empty() {
                body_text = shot
                    .get("dialogue")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .trim()
                    .to_string();
            }
            emo = shot.get("emotion").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let ep_id = shot.get("episode_id").and_then(|v| v.as_str()).unwrap_or("");
            if let Ok(ep) = db::get_by_id(&conn, "episode", ep_id) {
                pid = ep.get("project_id").and_then(|v| v.as_str()).unwrap_or("").to_string();
            }
        }
        (emo, pid)
    };
    if body_text.is_empty() {
        return Err("没有可合成的文本：请指定 text，或先给镜头填台词".into());
    }
    if body_text.chars().count() > 500 {
        body_text = body_text.chars().take(500).collect();
    }

    // ---- P5-a：按 shot.character_ids 找角色 adopted 音色 → 项目默认 → 全局 ----
    let pick = {
        let conn = store.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
        crate::voice::resolve_for_shot(&conn, sid_opt.as_deref(), opts.voice.as_deref(), opts.provider_id.as_deref())
    };
    // 通道选路口径：显式选中 > 音色配置里的通道 > 默认通道（与 FR-6.11 一致）
    let effective_provider = opts.provider_id.clone().or_else(|| pick.provider_id.clone());
    let cfg = pick_cfg_in(
        store,
        "tts",
        effective_provider.as_deref(),
        opts.model_override.as_deref(),
    )?;
    if !cfg.base_url.to_lowercase().contains("teleai") {
        return Err(format!(
            "语音通道「{}」暂未支持：当前接入的是电信 Xing 实时合成协议",
            cfg.name
        ));
    }
    // 通道能力探测：只有 extra 显式声明支持时才下发情绪/语气，否则明确中文提示。
    let support = crate::voiceexpr::expression_support(&cfg.extra);
    let fmt = {
        let f = opts.format.clone().unwrap_or_default().trim().to_uppercase();
        if f.is_empty() { "MP3".to_string() } else { f }
    };
    let ext = if fmt == "PCM" { "pcm" } else { "mp3" };
    let stem = safe_name(sid_opt.as_deref().unwrap_or("tts"));
    let stamp = now_stamp();

    // ---- 分轨计划：所有数据库读取在 await 之前做完，避免跨 await 持锁自锁 ----
    let segments = crate::voiceexpr::split_dialogue(&body_text);
    let do_split = opts.split_tracks.unwrap_or(true) && segments.len() > 1;
    let inputs: Vec<crate::voiceexpr::DialogueSegment> = if do_split {
        segments
    } else {
        vec![crate::voiceexpr::DialogueSegment { index: 1, speaker: String::new(), text: body_text.clone() }]
    };
    let style = crate::voiceexpr::first_emotion(&shot_emotion);
    let specs: Vec<TrackSpec> = {
        let conn = store.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
        inputs
            .iter()
            .map(|seg| {
                let tp = if do_split {
                    crate::voice::resolve_for_character(&conn, &seg.speaker, &project_id, &pick)
                } else {
                    pick.clone()
                };
                let voice_arg = resolve_voice(tp.voice.as_deref().or(opts.voice.as_deref()), &cfg.model);
                let emotion = opts
                    .emotion
                    .clone()
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty())
                    .or_else(|| tp.emotion.clone())
                    .unwrap_or_default();
                let pitch = opts.pitch.or(tp.pitch);
                let expr = crate::voiceexpr::expression_fields(&support, &emotion, pitch, &style);
                TrackSpec {
                    index: seg.index,
                    speaker: seg.speaker.clone(),
                    character_id: tp.character_id.clone(),
                    text: seg.text.clone(),
                    voice: voice_arg,
                    voice_source: tp.source.clone(),
                    rate: opts.rate.or(tp.rate).unwrap_or(1.0),
                    pitch,
                    emotion,
                    style: style.clone(),
                    expr,
                }
            })
            .collect()
    };

    let audio_dir = data_root.join("assets").join("audio");
    let track_dir = audio_dir.join("tracks");
    let tmp_dir = data_root.join("temp").join("tts_tracks");
    fs::create_dir_all(&audio_dir).map_err(|e| format!("创建音频目录失败: {e}"))?;
    if do_split {
        fs::create_dir_all(&track_dir).map_err(|e| format!("创建分轨目录失败: {e}"))?;
    }

    let started = std::time::Instant::now();
    let mut files: Vec<PathBuf> = Vec::new();
    let mut durations: Vec<f64> = Vec::new();
    let mut track_json: Vec<Value> = Vec::new();
    let mut rate_applied = false;
    let mut rate_method = "native".to_string();
    let mut sid = String::new();
    let mut total_bytes = 0usize;
    for spec in &specs {
        let (bytes, s) = teleai_tts_synth(&cfg, &spec.text, &spec.voice, &fmt, &spec.expr).await?;
        if sid.is_empty() {
            sid = s;
        }
        total_bytes += bytes.len();
        let file = if do_split {
            track_dir.join(format!("{stem}_t{}_{stamp}.{ext}", spec.index))
        } else {
            audio_dir.join(format!("{stem}_{stamp}.{ext}"))
        };
        fs::write(&file, &bytes).map_err(|e| format!("写入音频失败: {e}"))?;
        let (final_file, applied, method) = tts_rate_filter(&file, spec.rate, &fmt);
        if spec.index == 1 {
            rate_applied = applied;
            rate_method = method.clone();
        }
        let d = tts_duration(&final_file, &fmt, &bytes).unwrap_or(0.0);
        durations.push(d);
        files.push(final_file.clone());
        track_json.push(json!({
            "index": spec.index,
            "speaker": spec.speaker,
            "character_id": spec.character_id,
            "text": spec.text,
            "path": final_file.to_string_lossy(),
            "voice": spec.voice,
            "voice_source": spec.voice_source,
            "rate": spec.rate,
            "rate_applied": applied,
            "rate_method": method,
            "pitch": spec.pitch,
            "emotion": spec.emotion,
            "style": spec.style,
            "expression_sent": spec.expr,
            "duration_sec": (d * 100.0).round() / 100.0,
        }));
    }

    let mut path_str = files[0].to_string_lossy().to_string();
    if do_split {
        let mix = audio_dir.join(format!("{stem}_{stamp}_mix.{ext}"));
        concat_track_files(&files, &mix, &fmt, &tmp_dir)
            .map_err(|e| format!("多角色对白分轨拼接失败：{e}"))?;
        path_str = mix.to_string_lossy().to_string();
    }
    let sum: f64 = durations.iter().sum();
    let audio_duration = tts_duration(Path::new(&path_str), &fmt, &[]).or_else(|| {
        if sum > 0.0 { Some((sum * 100.0).round() / 100.0) } else { None }
    });

    // 逐句时间码（口型对齐可选能力的可核对依据）
    let tl = crate::voiceexpr::timeline(&durations);
    for (v, (s, e)) in track_json.iter_mut().zip(tl.iter()) {
        v["start_sec"] = json!(*s);
        v["end_sec"] = json!(*e);
    }
    let expr_note = crate::voiceexpr::expression_note(&support, &specs[0].expr, &specs[0].emotion, specs[0].pitch);
    let mut expr_json = support.json();
    expr_json["emotion"] = json!(specs[0].emotion);
    expr_json["pitch"] = json!(specs[0].pitch);
    expr_json["style"] = json!(specs[0].style);
    expr_json["fields_sent"] = json!(specs.iter().map(|s| s.expr.clone()).collect::<Vec<_>>());
    expr_json["note"] = json!(expr_note);
    let lip_sync = json!({
        "available": false,
        "note": "口型对齐（可选）：本次只给出逐句时间码 start_sec/end_sec 供后续对齐，未生成音素级口型参数",
        "timeline": track_json.iter().map(|t| json!({
            "speaker": t["speaker"], "start_sec": t["start_sec"], "end_sec": t["end_sec"]
        })).collect::<Vec<_>>(),
    });
    let tracks_doc = json!({
        "mixed": do_split,
        "track_count": track_json.len(),
        "tracks": track_json,
        "expression": expr_json,
        "lip_sync": lip_sync,
        "mix_path": path_str,
    });
    crate::storage::log_line(&format!(
        "配音表达力（镜头 {}）：分轨 {} 段{} · 表达={} · 情绪={} 音高={:?}",
        sid_opt.as_deref().unwrap_or("(无镜头)"),
        specs.len(),
        if do_split { "（已拼接为单轨成片音频）" } else { "（单段，不分轨）" },
        expr_note,
        specs[0].emotion,
        specs[0].pitch,
    ));

    // 配音闭环的关键一步：把落盘路径、真实时长、以及「成片口径时长」一起写回这一镜，
    // 返回值一律用写库后的记录，保证「界面看到的 = 库里存的」。
    let mut saved_shot: Value = Value::Null;
    let mut removed_audio: Option<String> = None;
    let mut wrote_duration: Option<f64> = None;
    if let Some(sid) = &sid_opt {
        let conn = store.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
        let old_audio = db::get_by_id(&conn, "shot", sid)?
            .get("audio_path")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        let prev_source = db::get_by_id(&conn, "shot", sid)?
            .get("audio_source")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        if prev_source == "video_native" {
            crate::applog::append(&format!(
                "[tts] 镜头 {sid} 原为 video_native，重配音后改为 tts（视频原音轨将被忽略）"
            ));
        }
        let mut rec = json!({
            "id": sid,
            "audio_path": path_str.clone(),
            "audio_source": "tts",
            "audio_tracks": tracks_doc.to_string(),
        });
        if let Some(d) = audio_duration {
            rec["audio_duration"] = json!(d);
            let compose_dur = (shot_compose_duration(Some(d), d) * 100.0).round() / 100.0;
            rec["duration_sec"] = json!(compose_dur);
            wrote_duration = Some(compose_dur);
        }
        saved_shot = db::upsert(&conn, "shot", &rec)?;

        // 旧音频清理：只在「没有任何镜头还引用它」时才删，避免同一文件被多镜共用时报错
        if !old_audio.is_empty() && !audio_in_use(&[norm_path(&path_str)], &old_audio) {
            let refs = referenced_audio_paths(&conn)?;
            if !audio_in_use(&refs, &old_audio) && Path::new(&old_audio).exists() && fs::remove_file(&old_audio).is_ok() {
                removed_audio = Some(old_audio);
            }
        }
    }

    Ok(json!({
        "ok": true,
        "path": path_str,
        "audio_path": if saved_shot.is_object() {
            saved_shot.get("audio_path").cloned().unwrap_or(Value::Null)
        } else {
            json!(path_str)
        },
        "audio_duration": audio_duration,
        "duration_sec": wrote_duration,
        "replaced_audio_removed": removed_audio,
        "shot": saved_shot,
        "bytes": total_bytes,
        "provider": cfg.name,
        "voice": specs[0].voice,
        // 这次到底用了谁的音色：character / project_default / global / explicit
        "voice_source": specs[0].voice_source,
        "voice_character": pick.character_name,
        "rate": opts.rate.or(pick.rate),
        "rate_applied": rate_applied,
        "rate_method": rate_method,
        "audio_source": "tts",
        "format": fmt,
        "text": body_text,
        "sid": sid,
        // ---- G-20 ----
        "expression": expr_json,
        "expression_note": expr_note,
        "tracks": tracks_doc["tracks"],
        "track_count": specs.len(),
        "track_mixed": do_split,
        "track_mix_path": if do_split { json!(path_str) } else { Value::Null },
        "lip_sync": lip_sync,
        "audio_tracks": tracks_doc.to_string(),
        "latency_ms": started.elapsed().as_millis() as u64,
    }))
}

/// 路径归一：换斜杠 + 小写。Windows 文件系统大小写不敏感，比较引用必须归一后再比。
fn norm_path(p: &str) -> String {
    p.trim().replace('\\', "/").to_lowercase()
}

/// 该音频路径是否仍被引用（refs 里装的都是 norm_path 过的串）。
fn audio_in_use(refs: &[String], p: &str) -> bool {
    let n = norm_path(p);
    refs.iter().any(|r| r == &n)
}

/// 库里所有仍被引用的配音文件（shot.audio_path 全量，归一化后返回）。
/// 删任何音频文件前都要查它：同一份音频可能被多个镜头共用，直接删会把别人的配音搞丢。
pub fn referenced_audio_paths(conn: &rusqlite::Connection) -> Result<Vec<String>, String> {
    let shots = db::list(conn, "shot", None, None)?;
    let mut out = Vec::new();
    for s in shots {
        if let Some(p) = s.get("audio_path").and_then(|v| v.as_str()) {
            let p = p.trim();
            if !p.is_empty() {
                out.push(norm_path(p));
            }
        }
    }
    Ok(out)
}

/// 孤儿音频清理（幂等）：扫 assets/audio，凡是库里没有任何 shot 引用的文件都算孤儿。
/// dry_run=true 只统计不删；第二次执行必然扫到 0 个，天然幂等。
pub fn cleanup_orphan_audio(store: &Db, data_root: &Path, dry_run: bool) -> Result<Value, String> {
    let dir = data_root.join("assets").join("audio");
    let refs = {
        let conn = store.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
        referenced_audio_paths(&conn)?
    };
    let mut findings: Vec<Value> = Vec::new();
    let mut total_bytes = 0u64;
    if dir.exists() {
        let rd = fs::read_dir(&dir).map_err(|e| format!("读取音频目录失败: {e}"))?;
        for ent in rd {
            let ent = match ent {
                Ok(e) => e,
                Err(_) => continue,
            };
            let path = ent.path();
            if !path.is_file() {
                continue;
            }
            let s = path.to_string_lossy().to_string();
            if audio_in_use(&refs, &s) {
                continue;
            }
            let size = ent.metadata().map(|m| m.len()).unwrap_or(0);
            total_bytes += size;
            findings.push(json!({ "path": s, "bytes": size }));
        }
    }

    let mut deleted = 0usize;
    let mut freed = 0u64;
    if !dry_run {
        for f in &findings {
            let p = f.get("path").and_then(|v| v.as_str()).unwrap_or("");
            let b = f.get("bytes").and_then(|v| v.as_u64()).unwrap_or(0);
            if !p.is_empty() && fs::remove_file(p).is_ok() {
                deleted += 1;
                freed += b;
            }
        }
    }

    Ok(json!({
        "ok": true,
        "dry_run": dry_run,
        "dir": dir.to_string_lossy().to_string(),
        "referenced": refs.len(),
        "orphans": findings.len(),
        "deleted": deleted,
        "freed_bytes": freed,
        "bytes_total": total_bytes,
        "files": findings,
    }))
}

/// 孤儿音频清理命令：默认只体检不删（dry_run=true），确认后再传 false 真删。
#[tauri::command(rename_all = "snake_case")]
pub async fn audio_cleanup_orphans(
    app: tauri::AppHandle,
    state: State<'_, Db>,
    dry_run: Option<bool>,
) -> Result<Value, String> {
    let root = data_dir(&app)?;
    cleanup_orphan_audio(&state, &root, dry_run.unwrap_or(true))
}

/// 把本地路径塞进 ffmpeg 滤镜参数：Windows 反斜杠会被当转义符、冒号会被当选项分隔符，
/// 统一换斜杠 + 转义特殊字符 + 整体单引号包裹（subtitles/libass 实测可用）。
pub(crate) fn ffmpeg_filter_path(p: &Path) -> String {
    let s = p.to_string_lossy().replace('\\', "/");
    let mut out = String::with_capacity(s.len() + 8);
    for ch in s.chars() {
        match ch {
            ':' => out.push_str("\\:"),
            '\'' => out.push_str("\\'"),
            '[' => out.push_str("\\["),
            ']' => out.push_str("\\]"),
            ',' => out.push_str("\\,"),
        // ffmpeg 滤镜串会把 % 当展开符，文件名里有 % 时不转义会导致滤镜解析失败
        '%' => out.push_str("\\%"),
            _ => out.push(ch),
        }
    }
    format!("'{out}'")
}

/// 烧字幕时的字体样式：微软雅黑 + 描边，底部居中。
const SUBTITLE_STYLE: &str = "FontName=Microsoft YaHei,FontSize=20,PrimaryColour=&H00FFFFFF,OutlineColour=&H80000000,BorderStyle=1,Outline=2,Shadow=0,Alignment=2,MarginV=64";

/// ass 时间码：H:MM:SS.cc（libass 只认这个格式）。
fn ass_time(sec: f64) -> String {
    let s = if sec.is_finite() && sec > 0.0 { sec } else { 0.0 };
    let cs = (s * 100.0).round() as i64;
    let (h, m, sec_cs) = (cs / 360_000, (cs / 6_000) % 60, cs % 6_000);
    format!("{h}:{m:02}:{:02}.{:02}", sec_cs / 100, sec_cs % 100)
}

/// 生成 ass 字幕文件正文：样式头里的每个值都对应 SUBTITLE_STYLE 的同名字段
/// （白字 + 半透明黑描边 2px + 底部居中 + MarginV 64 + 微软雅黑 20 号），
/// 这样 srt / ass 两条分支在画面上是同一种观感。
/// ASS 样式头：Default / Large / Top 三套样式，保留与 srt force_style 相同的
/// 白字 + 半透明黑描边基调，分别用于常规、放大、顶部字幕。
/// 单独抽成纯函数便于测试逐 cue 样式引用。
pub fn ass_styles_block() -> String {
    let mut out = String::new();
    out.push_str("[V4+ Styles]\n");
    out.push_str("Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n");
    // Default：与 SUBTITLE_STYLE 逐字段对齐（底部居中、MarginV 64、20 号）
    out.push_str("Style: Default,Microsoft YaHei,20,&H00FFFFFF,&H000000FF,&H80000000,&H64000000,0,0,0,0,100,100,0,0,1,2,0,2,24,24,64,1\n");
    // Large：仅放大字号，其余与 Default 一致
    out.push_str("Style: Large,Microsoft YaHei,26,&H00FFFFFF,&H000000FF,&H80000000,&H64000000,0,0,0,0,100,100,0,0,1,2,0,2,24,24,64,1\n");
    // Top：顶部居中（Alignment=8），MarginV 40
    out.push_str("Style: Top,Microsoft YaHei,20,&H00FFFFFF,&H000000FF,&H80000000,&H64000000,0,0,0,0,100,100,0,0,1,2,0,8,24,24,40,1\n");
    out.push('\n');
    out
}

/// 生成 ass 字幕文件正文：样式头里的每个值都对应 SUBTITLE_STYLE 的同名字段
/// （白字 + 半透明黑描边 2px + 底部居中 + MarginV 64 + 微软雅黑 20 号），
/// 这样 srt / ass 两条分支在画面上是同一种观感。
/// cues 第 4 元素是样式名（Default / Large / Top），空串按 Default 处理。
pub fn build_ass_text(cues: &[(String, f64, f64, String)]) -> String {
    let mut out = String::new();
    out.push_str("[Script Info]\n");
    out.push_str("; F2Studio 生成\n");
    out.push_str("ScriptType: v4.00+\n");
    // 参考分辨率：与 srt force_style 的字号/边距取同一基准，libass 会按成片分辨率等比放大
    out.push_str("PlayResX: 384\n");
    out.push_str("PlayResY: 288\n");
    out.push_str("ScaledBorderAndShadow: yes\n");
    out.push_str("WrapStyle: 2\n\n");
    out.push_str(&ass_styles_block());
    out.push('\n');
    out.push_str("[Events]\n");
    out.push_str("Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n");
    for (text, start, dur, style) in cues {
        // ass 用 \N 换行，花括号是覆盖指令的边界，正文里出现必须转义
        let body = text.replace('\\', "\\\\").replace('{', "\\{").replace('}', "\\}").replace('\n', "\\N");
        let style = if style.trim().is_empty() { "Default" } else { style.as_str() };
        out.push_str(&format!(
            "Dialogue: 0,{},{},{},,0,0,0,,{}\n",
            ass_time(*start),
            ass_time(*start + *dur),
            style,
            body
        ));
    }
    out
}

/// 解析 srt 正文成 ass 可用的 cue 列表：(正文, 起始秒, 时长秒)。
/// ass 分支在没有逐镜台词时用它兜底，保证换样式不丢字幕。
pub fn parse_srt_cues(text: &str) -> Vec<(String, f64, f64)> {
    fn ts(s: &str) -> Option<f64> {
        // 00:00:01,500 / 0:00:01.50
        let s = s.trim().replace(',', ".");
        let mut parts = s.split(':');
        let h: f64 = parts.next()?.trim().parse().ok()?;
        let m: f64 = parts.next()?.trim().parse().ok()?;
        let sec: f64 = parts.next()?.trim().parse().ok()?;
        Some(h * 3600.0 + m * 60.0 + sec)
    }
    let normalized = text.replace("\r\n", "\n");
    let mut out: Vec<(String, f64, f64)> = Vec::new();
    for block in normalized.split("\n\n") {
        let mut lines = block.lines().filter(|l| !l.trim().is_empty());
        let mut first = lines.next().unwrap_or("").trim().to_string();
        if !first.contains("-->") {
            first = lines.next().unwrap_or("").trim().to_string();
        }
        let Some((a, b)) = first.split_once("-->") else { continue };
        let (Some(start), Some(end)) = (ts(a), ts(b)) else { continue };
        let body: Vec<&str> = lines.collect();
        let body = body.join("\n").replace("-->", "—>");
        let body = body.trim();
        if body.is_empty() || end <= start {
            continue;
        }
        out.push((body.to_string(), start, end - start));
    }
    out
}

/// ffprobe 读流信息：(流数量, 视频编码, 音频编码, 时长秒)。
fn probe_media(path: &Path) -> (usize, String, String, f64) {
    let mut nb = 0usize;
    let mut vcodec = String::new();
    let mut acodec = String::new();
    let mut dur = 0.0f64;
    if let Ok(o) = Command::new(ffprobe_bin())
        .args(["-v", "error", "-print_format", "json", "-show_streams", "-show_format"])
        .arg(path)
        .output()
    {
        if o.status.success() {
            if let Ok(v) = serde_json::from_slice::<Value>(&o.stdout) {
                if let Some(arr) = v.get("streams").and_then(|x| x.as_array()) {
                    nb = arr.len();
                    for s in arr {
                        let ty = s.get("codec_type").and_then(|x| x.as_str()).unwrap_or("");
                        let cn = s.get("codec_name").and_then(|x| x.as_str()).unwrap_or("").to_string();
                        if ty == "video" && vcodec.is_empty() {
                            vcodec = cn.clone();
                        }
                        if ty == "audio" && acodec.is_empty() {
                            acodec = cn;
                        }
                    }
                }
                if let Some(d) = v.get("format").and_then(|f| f.get("duration")).and_then(|d| d.as_str()) {
                    dur = d.parse::<f64>().unwrap_or(0.0);
                }
            }
        }
    }
    (nb, vcodec, acodec, dur)
}

/// 用 volumedetect 量平均音量（dB），确认成片音轨不是全静音。
fn measure_mean_volume(path: &Path) -> Option<f64> {
    let o = Command::new(ffmpeg_bin())
        .arg("-hide_banner")
        .arg("-i")
        .arg(path)
        .args(["-af", "volumedetect", "-f", "null", "-"])
        .output()
        .ok()?;
    let txt = String::from_utf8_lossy(&o.stderr).to_string();
    txt.lines()
        .find_map(|l| l.split("mean_volume:").nth(1))
        .and_then(|s| s.trim().split_whitespace().next().map(|x| x.to_string()))
        .and_then(|x| x.parse::<f64>().ok())
}

/// 一次合成请求的参数。
#[derive(Debug, Clone, Default)]
pub struct ComposeParams {
    pub episode_id: String,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub fps: Option<u32>,
    /// 现成的 srt 文件（存在即优先用）
    pub srt_path: Option<String>,
    /// srt 正文：没有现成文件时后端落盘成真 srt 再烧录
    pub srt_text: Option<String>,
    pub bgm_path: Option<String>,
    pub bgm_volume: Option<f64>,
    /// 是否把字幕烧进画面
    pub subtitle: Option<bool>,
    /// 是否混入镜头配音（默认混）
    pub include_voice: Option<bool>,
    /// 镜头之间的转场：cut（硬切，默认）/ fade（画面 xfade + 音频 acrossfade 叠化）
    pub transition: Option<String>,
    /// 字幕格式：srt（默认，沿用现有烧录方式）/ ass（生成 ass 文件并按 SUBTITLE_STYLE 内嵌样式烧录）
    pub subtitle_style: Option<String>,
    /// G-21 局部重渲：只渲染这一镜的小片段，不覆盖整集成片
    pub only_shot_id: Option<String>,
}

/// 参与成片的一个镜头片段。
/// 音频分流规则（P5-c）：declared 来自 shot.audio_source。
/// - tts：只用配音，视频音轨丢弃
/// - video_native：有视频用视频原音，没有则退配音，再没有就静音
/// - none：静音
/// 返回最终生效的来源。compose_render_core 内联分支与此规则一致。
pub fn resolve_audio_source(declared: &str, has_video: bool, has_tts: bool) -> &'static str {
    match declared.trim() {
        "none" => "none",
        "video_native" => {
            if has_video {
                "video_native"
            } else if has_tts {
                "tts"
            } else {
                "none"
            }
        }
        _ => {
            if has_tts {
                "tts"
            } else {
                "none"
            }
        }
    }
}

/// 把视频里的音轨抽成 wav（48k 立体声），供合成时当普通音频输入用。
/// 这样 video_native 分支不需要改音频滤镜链，风险最小。
fn extract_audio_track(video: &Path, out: &Path) -> Result<(), String> {
    if let Some(dir) = out.parent() {
        let _ = fs::create_dir_all(dir);
    }
    let ff = ffmpeg_bin();
    let status = std::process::Command::new(&ff)
        .args([
            "-y",
            "-i",
            &video.to_string_lossy(),
            "-vn",
            "-ac",
            "2",
            "-ar",
            "48000",
            "-c:a",
            "pcm_s16le",
            &out.to_string_lossy(),
        ])
        .status()
        .map_err(|e| format!("调用 ffmpeg 抽音轨失败: {e}"))?;
    if !status.success() {
        return Err("抽音轨失败（该视频可能没有音频流）".into());
    }
    Ok(())
}

struct ComposeSeg {
    src: PathBuf,
    is_video: bool,
    /// 成片里这一段占的时长（有配音时按配音时长反推）
    dur: f64,
    idx: i64,
    audio: Option<PathBuf>,
    /// 这一段的音频来源：tts / video_native / none（成片页徽章与统计用）
    audio_source: String,
    /// 台词正文：ass 字幕要用它逐镜铺时间轴（srt 走前端传的正文）
    text: String,
    /// 本镜出场转场（"fade" 等）；None/"none" 表示硬切。
    transition: Option<String>,
    /// 本镜自定义转场时长（秒）；None 时用全局 fade 时长。
    transition_sec: Option<f64>,
    /// 字幕模式：show / hide。
    subtitle_mode: String,
    /// 本镜音效文件（仅文件存在时置 Some）。
    sfx: Option<PathBuf>,
    /// 本镜音效音量（0.0~2.0）。
    sfx_volume: f64,
}

/// 逐镜音效床滤镜图片段（可测纯函数）：把有 sfx 的镜头按各自起点铺到一条等长静音轨上。
///
/// `base_idx` 是调用方在追加音效输入之前已经占用的 ffmpeg 输入编号；
/// 函数按镜头顺序推进编号，因此调用方只需把返回的 `inputs` 追加到 `-i` 列表末尾，
/// 再把 `parts` 拼进 filter_complex，最后把 `[sfxbed]` 与主音轨 amix，索引不会错位。
///
/// 没有音效时返回空 inputs/parts 且 `has_sfx=false`，调用方据此完全跳过混音图，
/// 保证无音效 / 全硬切 / 无字幕场景与改造前的滤镜图逐字等价。
struct SfxBed {
    inputs: Vec<Vec<String>>,
    parts: Vec<String>,
    has_sfx: bool,
}

fn sfx_bed_parts(segs: &[ComposeSeg], starts: &[f64], base_idx: usize, total: f64) -> SfxBed {
    let mut inputs: Vec<Vec<String>> = Vec::new();
    let mut parts: Vec<String> = Vec::new();
    // 静音源作滤镜内输入（无需额外 -i），duration 与成片一致
    let silence_dur = if total.is_finite() && total > 0.0 { total } else { 0.0 };
    parts.push(format!(
        "anullsrc=channel_layout=stereo:sample_rate=48000,atrim=0:{silence_dur:.3},asetpts=PTS-STARTPTS[sfxbase]"
    ));
    let mut labels: Vec<String> = Vec::new();
    let mut idx = base_idx;
    for (i, seg) in segs.iter().enumerate() {
        let Some(sfx) = seg.sfx.as_ref() else { continue };
        let ms = (starts.get(i).copied().unwrap_or(0.0) * 1000.0).round().max(0.0) as i64;
        let lbl = format!("[sfx{i}]");
        inputs.push(vec!["-i".into(), sfx.to_string_lossy().to_string()]);
        parts.push(format!(
            "[{idx}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,adelay=delays={ms}:all=1,volume={v:.3},atrim=0:{silence_dur:.3},asetpts=PTS-STARTPTS{lbl}",
            v = seg.sfx_volume.clamp(0.0, 2.0)
        ));
        labels.push(lbl);
        idx += 1;
    }
    if labels.is_empty() {
        // 注意：即便无音效也推入了一句静音源指令，调用方必须丢弃（has_sfx=false），
        // 以免改变无音效场景的滤镜图。
        return SfxBed { inputs: Vec::new(), parts: Vec::new(), has_sfx: false };
    }
    parts.push(format!(
        "[sfxbase]{}amix=inputs={}:duration=longest:normalize=0[sfxbed]",
        labels.concat(),
        labels.len() + 1
    ));
    SfxBed { inputs, parts, has_sfx: true }
}

/// 画面 xfade 链（可测纯函数）：为 n 段镜头生成 n-1 条 xfade 指令。
/// `fades[i]` / `starts[i]` 与 boundary_fades / starts_from_fades 同义。
/// 混合 0 与非 0 接缝时，0 直接写进 duration（实测 bundled ffmpeg 接受 d=0，
/// 语义为硬切）；offset 用 starts[i]，逐接缝精确推进，避免旧统一 fade 的错位。
fn xfade_chain_parts(n: usize, fades: &[f64], starts: &[f64]) -> Vec<String> {
    let mut out = Vec::new();
    if n == 0 {
        return out;
    }
    let mut cur = "[0:v]".to_string();
    for i in 1..n {
        let d = fades.get(i).copied().unwrap_or(0.0);
        let offset = starts.get(i).copied().unwrap_or(0.0);
        let lbl = format!("[xf{i}]");
        out.push(format!(
            "{cur}[{i}:v]xfade=transition=fade:duration={d:.2}:offset={offset:.3}{lbl}"
        ));
        cur = lbl;
    }
    out
}

/// 音轨 acrossfade 链（可测纯函数）：为 n 段等长分轨生成 n-1 条 acrossfade 指令。
/// audio 分轨自身带足 dur 秒，acrossfade 按 d 推进下一路，无需额外 offset。
fn acrossfade_chain_parts(n: usize, fades: &[f64]) -> Vec<String> {
    let mut out = Vec::new();
    if n == 0 {
        return out;
    }
    let mut acur = "[as0]".to_string();
    for i in 1..n {
        let lbl = format!("[ac{i}]");
        let d = fades.get(i).copied().unwrap_or(0.0);
        out.push(format!(
            "{acur}[as{i}]acrossfade=ns=48000:c1=tri:c2=tri:d={d:.2}{lbl}"
        ));
        acur = lbl;
    }
    out
}

// ===== 单镜成片时长口径（唯一真源）=====
/// 配音尾巴留白：成片里一个「有配音」的镜头 = 配音时长 + 0.15s，避免尾字被下一镜切掉。
pub const VOICE_TAIL_SEC: f64 = 0.15;
/// 有配音时单镜上限：台词再长也不让一镜把成片撑爆。
pub const SHOT_DUR_MAX_VOICE: f64 = 30.0;
/// 无配音时按 duration_sec 的上限。
pub const SHOT_DUR_MAX_PLAIN: f64 = 12.0;
/// 单镜下限。
pub const SHOT_DUR_MIN: f64 = 0.5;

/// 一个镜头在成片里占多少秒。分镜表时长列、pipeline 写回的 duration_sec、
/// 以及 compose 的时间轴，全部以这个函数为唯一口径，改这里三处一起变。
pub fn shot_compose_duration(audio_duration: Option<f64>, duration_sec: f64) -> f64 {
    match audio_duration {
        Some(d) if d > 0.0 => (d + VOICE_TAIL_SEC).clamp(SHOT_DUR_MIN, SHOT_DUR_MAX_VOICE),
        _ => duration_sec.clamp(SHOT_DUR_MIN, SHOT_DUR_MAX_PLAIN),
    }
}

/// 转场叠化时长：0.5s，且不超过最短镜头的 40%，精确到 0.01s。
/// 少于 2 段、或算出来不足 0.1s（镜头太短）时返回 0，调用方按硬切处理。
pub fn fade_seconds(lens: &[f64]) -> f64 {
    let min = lens.iter().cloned().fold(f64::INFINITY, f64::min);
    if lens.len() < 2 || !min.is_finite() {
        return 0.0;
    }
    let t = (min * 0.4).min(0.5);
    let t = (t * 100.0).floor() / 100.0;
    if t < 0.1 {
        0.0
    } else {
        t
    }
}

/// 叠化后的成片总时长：每处转场吃掉一份重叠时长（sum - fade × 转场数）。
pub fn fade_total(lens: &[f64], fade: f64) -> f64 {
    let sum: f64 = lens.iter().sum();
    (sum - fade * lens.len().saturating_sub(1) as f64).max(0.0)
}

/// 每镜在成片时间轴上的起点：叠化时相邻镜头有 fade 的重叠，所以每跨一段就少一个 fade。
/// 硬切（fade = 0）时退化为前缀和，与旧逻辑完全一致。
pub fn shot_starts(lens: &[f64], fade: f64) -> Vec<f64> {
    let mut out = Vec::with_capacity(lens.len());
    let mut cur = 0.0f64;
    for l in lens {
        out.push(cur);
        cur += l - fade;
    }
    out
}

/// 逐接缝叠化时长（批次4-A）：第 i 个元素是 shot[i-1] → shot[i] 这处接缝的叠化秒数，
/// 第 0 个元素恒为 0（第一镜没有入点接缝），长度与 lens 一致。
///
/// `per` 是逐镜的覆盖值（来自 shot.transition_sec，None/0 表示「自动」）：
/// * `Some(x)`：x 夹到 `[0, min(前镜, 后镜) × 40%]`，精确到 0.01s；不足 0.1s 归 0 走硬切。
///   为什么仍要夹 40%：叠化吃掉的是两镜的重叠区，超过较短镜的 40% 时观众会看到
///   「镜头还没开始就结束」，而且 ffmpeg 的 xfade 要求 duration ≤ 较短输入时长。
/// * `None`（自动）：跟随全局开关 `default_fade`。开时按相邻两镜算旧 fade_seconds 语义
///   （min × 40%，上限 0.5s，floor 到 0.01，不足 0.1 归 0）；关时该接缝为 0（硬切）。
///
/// 注意与旧 `fade_seconds` 的差别：旧函数对整条时间轴取「全局最短镜」算一个统一 fade，
/// 这里改成逐接缝取相邻两镜，所以「一镜 2s + 一镜 8s」不会再被 2s 那镜拉低整集的转场。
pub fn boundary_fades(lens: &[f64], per: &[Option<f64>], default_fade: bool) -> Vec<f64> {
    let mut out = vec![0.0f64; lens.len()];
    for i in 1..lens.len() {
        let a = lens[i - 1];
        let b = lens[i];
        if !a.is_finite() || !b.is_finite() || a <= 0.0 || b <= 0.0 {
            out[i] = 0.0;
            continue;
        }
        let cap = (a.min(b) * 0.4).max(0.0);
        let raw = match per.get(i).copied().flatten() {
            Some(x) if x > 0.0 => x,
            Some(_) => 0.0,
            None => {
                if !default_fade {
                    out[i] = 0.0;
                    continue;
                }
                cap.min(0.5)
            }
        };
        let t = raw.min(cap);
        let t = (t * 100.0).floor() / 100.0;
        out[i] = if t < 0.1 { 0.0 } else { t };
    }
    out
}

/// 把接缝时长夹到「时间轴绝不倒退」的安全范围：单处接缝最多吃掉上一镜的 90%。
/// 正常路径下 boundary_fades 已经把上限定在 40%，这里只是防御——调用方若直接把
/// 用户填的秒数塞进时间轴，超过上一镜时长会让 starts 倒退、xfade 的 offset 变成负数。
pub fn clamp_fades(lens: &[f64], fades: &[f64]) -> Vec<f64> {
    let mut out = fades.to_vec();
    out.resize(lens.len(), 0.0);
    for i in 1..lens.len().min(out.len()) {
        let cap = (lens[i - 1] * 0.9).max(0.0);
        if out[i] > cap {
            out[i] = cap;
        }
        if !out[i].is_finite() || out[i] < 0.0 {
            out[i] = 0.0;
        }
    }
    if !out.is_empty() {
        out[0] = 0.0;
    }
    out
}

/// 由逐接缝叠化时长推出每镜起点与成片总时长，返回 `(starts, total)`。
///
/// `starts[i] = starts[i-1] + lens[i-1] - fades[i]`：每处叠化吃掉两镜的一份重叠。
/// 三个镜头 3/4/2.5s、接缝 0.5/0.5 时 → starts = [0, 2.5, 6.0]、total = 8.5，
/// 与旧 `shot_starts` + `fade_total` 在「所有接缝相同」时完全一致（老测试锁定这条等价）。
///
/// total 用 `starts.last() + lens.last()` 而不是「Σlens − Σfades」：两者数学等价，
/// 但前者在浮点下与 xfade 链实际输出的时长对齐得更好（链式 xfade 的最后一镜完整保留）。
pub fn starts_from_fades(lens: &[f64], fades: &[f64]) -> (Vec<f64>, f64) {
    let fades = clamp_fades(lens, fades);
    let mut starts = Vec::with_capacity(lens.len());
    let mut cur = 0.0f64;
    for i in 0..lens.len() {
        starts.push(cur);
        if i + 1 < lens.len() {
            // 非有限/负数镜头长度按 0 处理：宁可让这一镜白给也不能把整条时间轴变成 NaN
            let l = if lens[i].is_finite() && lens[i] > 0.0 {
                lens[i]
            } else {
                0.0
            };
            cur += l - fades[i + 1];
            // 浮点累加可能把 cur 压到极小负数，抹平避免后面 offset 出现 -0.000
            if cur < 0.0 {
                cur = 0.0;
            }
        }
    }
    let total = match (starts.last(), lens.last()) {
        (Some(s), Some(l)) if s.is_finite() && l.is_finite() => s + l,
        (Some(s), _) if s.is_finite() => *s,
        _ => 0.0,
    };
    (starts, total.max(0.0))
}

/// 是否需要 xfade/acrossfade：任一接缝有叠化就走滤镜链。
/// 注意不能用 `fold(f64::INFINITY, f64::min)`——fades[0] 恒为 0（首镜没有入点接缝），
/// 取最小值永远是 0，会让逐镜叠化变成死代码。这里跳过第 0 项取最大值。
pub fn fades_need_xfade(fades: &[f64]) -> bool {
    fades.iter().skip(1).any(|f| f.is_finite() && *f > 0.0)
}

/// 本集合成：按镜头顺序拼接，并把配音、BGM、字幕一起合成。
///
/// 流程：逐镜归一化（时长精确到 dur）→ 无损拼接出画面轨 → 配音按成片时间轴
/// adelay 对齐后 amix 成单条音轨（无配音的镜头自然留白）→ 可选烧字幕 / 下混 BGM
/// → 与画面轨合流成 mp4，最后用 ffprobe 复核流数量与时长。
pub async fn compose_render_core(
    store: &Db,
    dir: &Path,
    p: ComposeParams,
    job_id: Option<&str>,
) -> Result<Value, String> {
    // 取消检查点：合成是多阶段长任务，每个阶段边界查一次取消标记；
    // 已归一化好的片段留在 work 目录里不动（「已完成产物保留」）。
    let cancelled = || job_id.map(crate::task::is_cancelled).unwrap_or(false);
    let eid = p.episode_id.trim().to_string();
    let (shots, ep_title) = {
        let conn = store.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
        let ep = db::get_by_id(&conn, "episode", &eid)?;
        if ep.is_null() {
            return Err("剧集不存在".into());
        }
        let title = ep.get("title").and_then(|v| v.as_str()).unwrap_or("未命名").to_string();
        let mut shots = db::list(&conn, "shot", Some("episode_id"), Some(&eid))?;
        // G-21 局部重渲：只保留目标镜头，其余规范化/混音/落盘链路完全复用
        if let Some(sid) = p.only_shot_id.as_deref() {
            shots.retain(|s| s.get("id").and_then(|v| v.as_str()).unwrap_or("") == sid);
        }
        shots.sort_by_key(|s| s.get("index_no").and_then(|v| v.as_f64()).unwrap_or(0.0) as i64);
        (shots, title)
    };

    let mut usable: Vec<ComposeSeg> = Vec::new();
    let mut skipped = 0usize;
    // P6-2：草案（参考待绑定）镜头不进合成，单独统计，界面要把它们点名说明
    let mut draft_skipped: Vec<Value> = Vec::new();
    // 分镜表时长列 / pipeline / 成片三处口径必须一致：有配音却还没对齐 duration_sec 的历史数据，
    // 在这里按 shot_compose_duration 幂等补写一次（无配音镜头不动，避免覆盖人工设定的时长）。
    let mut dur_fix: Vec<(String, f64)> = Vec::new();
    for s in &shots {
        let vp = s.get("video_path").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
        let ip = s.get("image_path").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
        let dur_sec = s.get("duration_sec").and_then(|v| v.as_f64()).unwrap_or(3.0);
        let idx = s.get("index_no").and_then(|v| v.as_i64()).unwrap_or(0);
        let ap = s.get("audio_path").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
        let adur = s.get("audio_duration").and_then(|v| v.as_f64()).unwrap_or(0.0);
        let declared = s
            .get("audio_source")
            .and_then(|v| v.as_str())
            .unwrap_or("tts")
            .trim()
            .to_string();
        // 分流规则（P5-c）：
        //   tts          → 只用配音，视频自带音轨丢弃
        //   video_native → 不混 TTS，保留视频原音轨（直接把视频当音频输入，ffmpeg 取它的音轨）
        //   none         → 静音
        // 分流规则只认 resolve_audio_source 这一处（单一真源）
        let vp_now = s.get("video_path").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
        let vp_exists = !vp_now.is_empty() && Path::new(&vp_now).exists();
        let ap_exists = !ap.is_empty() && Path::new(&ap).exists();
        let eff_source = resolve_audio_source(&declared, vp_exists, ap_exists).to_string();
        let audio = match eff_source.as_str() {
            "video_native" => {
                // 把视频原音轨抽成 wav 参与混音，避免改滤镜链
                let vn_wav = dir
                    .join("cache")
                    .join("audio")
                    .join(format!("vn_{idx}_{}.wav", safe_name(&vp_now)));
                match extract_audio_track(Path::new(&vp_now), &vn_wav) {
                    Ok(()) => Some(vn_wav),
                    Err(_) => None,
                }
            }
            "tts" => Some(PathBuf::from(&ap)),
            _ => None,
        };
        // 音画对齐：有配音时用配音时长反推本镜时长（留 0.15s 收尾），避免台词被截断；
        // 没配音仍按 duration_sec 走。口径统一交给 shot_compose_duration，别再在这里手写数字。
        let dur = shot_compose_duration(if audio.is_some() { Some(adur) } else { None }, dur_sec);
        let sid = s.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
        if audio.is_some() && !sid.is_empty() && (dur_sec - dur).abs() > 0.01 {
            dur_fix.push((sid, dur));
        }
        let text = s
            .get("dialogue")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        // 逐镜转场 / 字幕 / 音效（shot 新列）。转场空串按硬切处理；
        // 音效只有路径非空且文件真实存在时才生效，否则仅记 warn 不影响合成。
        let transition = {
            let t = s.get("transition").and_then(|v| v.as_str()).unwrap_or("").trim();
            if t.is_empty() { None } else { Some(t.to_string()) }
        };
        let transition_sec = s
            .get("transition_sec")
            .and_then(|v| v.as_f64())
            .filter(|v| v.is_finite() && *v >= 0.0);
        let subtitle_mode = s
            .get("subtitle_mode")
            .and_then(|v| v.as_str())
            .unwrap_or("show")
            .trim()
            .to_string();
        let sfx_path = s.get("sfx_path").and_then(|v| v.as_str()).unwrap_or("").trim();
        let sfx = if sfx_path.is_empty() {
            None
        } else if Path::new(sfx_path).is_file() {
            Some(PathBuf::from(sfx_path))
        } else {
            crate::storage::log_line(&format!(
                "[compose] 第 {idx} 镜音效文件不存在，已忽略：{sfx_path}"
            ));
            None
        };
        let sfx_volume = s
            .get("sfx_volume")
            .and_then(|v| v.as_f64())
            .filter(|v| v.is_finite())
            .unwrap_or(1.0)
            .clamp(0.0, 2.0);
        let is_draft = s.get("image_draft").and_then(|v| v.as_i64()).unwrap_or(0) == 1;
        let video_ok = !vp.is_empty() && Path::new(&vp).exists();
        let image_ok = !ip.is_empty() && Path::new(&ip).exists();
        // 草案只针对静帧：已经有视频的镜头不受影响（视频本身就是正式产物）
        let src = if video_ok {
            Some((PathBuf::from(vp), true))
        } else if image_ok && !is_draft {
            Some((PathBuf::from(ip), false))
        } else {
            None
        };
        match src {
            Some((src, is_video)) => usable.push(ComposeSeg {
                src,
                is_video,
                dur,
                idx,
                audio,
                audio_source: eff_source,
                text,
                transition,
                transition_sec,
                subtitle_mode,
                sfx,
                sfx_volume,
            }),
            None => {
                if compose_skips_draft(video_ok, image_ok, is_draft) {
                    draft_skipped.push(json!({ "index_no": idx, "reason": "图为草案" }));
                } else {
                    skipped += 1;
                }
            }
        }
    }

    if usable.is_empty() {
        if !draft_skipped.is_empty() {
            let list = draft_skipped
                .iter()
                .map(|d| format!("第 {} 镜", d.get("index_no").and_then(|v| v.as_i64()).unwrap_or(0)))
                .collect::<Vec<String>>()
                .join("、");
            return Err(format!(
                "本集可用素材全是{}：{list}。先到「资产」给关联角色采用一张参考图，再回来重出这几镜，才能合成",
                crate::health::WORD_DRAFT_IMAGE
            ));
        }
        return Err("本集还没有可用素材：先给镜头出图或生视频，再执行合成".into());
    }
    // P5-c：音频分流统计（成片页顶部展示）
    let vn_count = usable.iter().filter(|s| s.audio_source == "video_native").count();
    let tts_count = usable.iter().filter(|s| s.audio_source == "tts").count();
    let none_count = usable.iter().filter(|s| s.audio_source == "none").count();
    let audio_sources: Vec<Value> = usable
        .iter()
        .map(|s| json!({"idx": s.idx, "source": s.audio_source, "has_audio": s.audio.is_some()}))
        .collect();

    // 幂等补写：只有「配音时长推出来的值」和库里 duration_sec 差超过 0.01s 才落库，
    // 重复合成不会反复改库，人工调过且已对齐的镜头也不会被动。
    let mut duration_synced = 0usize;
    if !dur_fix.is_empty() {
        let conn = store.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
        for (sid, d) in &dur_fix {
            let v = (d * 100.0).round() / 100.0;
            db::upsert(&conn, "shot", &json!({ "id": sid, "duration_sec": v }))?;
            duration_synced += 1;
        }
    }

    let work = dir.join("exports").join("work");
    fs::create_dir_all(&work).map_err(|e| format!("创建输出目录失败: {e}"))?;
    let stamp = now_stamp();

    let w = p.width.unwrap_or(1080).clamp(240, 4096);
    let h = p.height.unwrap_or(1920).clamp(240, 4096);
    let f = p.fps.unwrap_or(30).clamp(12, 60);
    let vf = format!(
        "scale={w}:{h}:force_original_aspect_ratio=decrease,pad={w}:{h}:(ow-iw)/2:(oh-ih)/2:color=0x0b0c0e,setsar=1,fps={f}"
    );
    // 时长口径：lens 是各段「自己占多少秒」，叠化时相邻段重叠 fade 秒，
    // 所以成片总时长必须按重叠重算（sum - fade × 转场数），否则 -t 会把尾巴切掉。
    let lens: Vec<f64> = usable.iter().map(|s| s.dur).collect();
    let sum_dur: f64 = lens.iter().sum();
    let transition = p.transition.as_deref().unwrap_or("cut").trim().to_lowercase();
    // 批次4-A：逐接缝转场。全局开关关闭时所有接缝硬切；开启时每处接缝单独算，
    // 再被 shot.transition_sec（逐镜覆盖值）改写。fade 仍保留为「最小接缝」标量，
    // 供后面的 need_encode / 旧统计字段使用（任一接缝 >0 就走 xfade 链）。
    let per_fade: Vec<Option<f64>> = usable
        .iter()
        .enumerate()
        .map(|(i, s)| {
            if s.transition.as_deref().unwrap_or("").eq_ignore_ascii_case("fade") {
                s.transition_sec
            } else if i > 0 && s.transition.as_deref().unwrap_or("").eq_ignore_ascii_case("cut") {
                // 本镜显式声明硬切入点：覆盖全局 fade（传 Some(0)）
                Some(0.0)
            } else {
                None
            }
        })
        .collect();
    let fades = clamp_fades(&lens, &boundary_fades(&lens, &per_fade, transition == "fade"));
    let (starts, total) = starts_from_fades(&lens, &fades);
    let need_xfade = fades_need_xfade(&fades);
    // fade 保留为「最大接缝」标量，供旧统计字段 / 判定是否重编码使用。
    // 不能取最小接缝：fades[0] 恒为 0，取最小会让混合 cut/fade 永远走硬切分支。
    let fade = fades.iter().copied().fold(0.0f64, f64::max);
    let video_count = usable.iter().filter(|s| s.is_video).count();
    let image_count = usable.len() - video_count;

    let include_voice = p.include_voice.unwrap_or(true);
    let want_subtitle = p.subtitle.unwrap_or(true);
    let want_ass = p.subtitle_style.as_deref().unwrap_or("srt").trim().to_lowercase() == "ass";

    // 字幕：srt 优先用现成文件，否则把前端给的正文落盘成真 srt（不再只在内存里拼）；
    // ass 由后端按逐镜台词 + 叠化后的时间轴现生成，样式内嵌在文件头里。
    let mut subtitle_file: Option<PathBuf> = None;
    if want_ass {
        let mut cues: Vec<(String, f64, f64, String)> = usable
            .iter()
            .enumerate()
            .filter_map(|(i, seg)| {
                // 本镜字幕被显式隐藏时跳过（hide 只影响这一镜，不影响其它镜）
                if seg.subtitle_mode.eq_ignore_ascii_case("hide") {
                    return None;
                }
                let t = seg.text.trim();
                if t.is_empty() {
                    return None;
                }
                // 叠化会让后段提前 fade 秒进入，字幕区间按「本段起始 → 下一段起始 + fade」铺
                let span = (seg.dur).min(total - starts[i]).max(0.2);
                // 第 4 元素为 ASS 样式名；目前后端统一走 Default（样式切换留给前端 srt 正文）
                Some((t.replace("——", "\n"), starts[i], span, "Default".to_string()))
            })
            .collect();
        // 镜头没填台词（纯空镜/描述镜）时，ass 不能一空白就放弃：回落到前端按时间轴铺好的 srt 正文，
        // 保证「切成 ass」只是换样式，不会把字幕整个丢掉。
        if cues.is_empty() {
            if let Some(t) = p.srt_text.as_deref() {
                cues = parse_srt_cues(t)
                    .into_iter()
                    .map(|(text, start, dur)| (text, start, dur, "Default".to_string()))
                    .collect();
                // srt 正文是按「硬切前缀和」铺的时间轴；叠化后成片更短，按比例压回 total，
                // 否则最后一句字幕会跑到画面结束之后。
                if fade > 0.0 && !cues.is_empty() {
                    let srt_end = cues.iter().map(|c| c.1 + c.2).fold(0.0_f64, f64::max);
                    if srt_end > 0.0 && (srt_end - total).abs() > 0.05 {
                        let k = total / srt_end;
                        for c in cues.iter_mut() {
                            c.1 *= k;
                            c.2 = (c.2 * k).max(0.2);
                        }
                    }
                }
            }
        }
        if !cues.is_empty() {
            let path = work.join(format!("subtitle_{stamp}.ass"));
            fs::write(&path, build_ass_text(&cues)).map_err(|e| format!("写 ass 文件失败: {e}"))?;
            subtitle_file = Some(path);
        }
    } else {
        if let Some(sp) = p.srt_path.as_deref() {
            let sp = sp.trim();
            if !sp.is_empty() && Path::new(sp).exists() {
                subtitle_file = Some(PathBuf::from(sp));
            }
        }
        if subtitle_file.is_none() {
            if let Some(t) = p.srt_text.as_deref() {
                if !t.trim().is_empty() {
                    let path = work.join(format!("subtitle_{stamp}.srt"));
                    fs::write(&path, t.replace("\r\n", "\n")).map_err(|e| format!("写 srt 文件失败: {e}"))?;
                    subtitle_file = Some(path);
                }
            }
        }
    }
    let burn = want_subtitle && subtitle_file.is_some();

    // BGM：给了路径就必须真实存在，否则直接报错，避免静默忽略。
    // BGM 双通道：既接受素材库 id，也接受手填路径
    let (bgm_resolved, bgm_name) = {
        let conn = store.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
        crate::media_lib::resolve_bgm_path(&conn, p.bgm_path.as_deref().unwrap_or(""))
    };
    let bgm: Option<PathBuf> = if bgm_resolved.is_empty() {
        None
    } else if Path::new(&bgm_resolved).exists() {
        Some(PathBuf::from(&bgm_resolved))
    } else {
        return Err(format!("BGM 文件不存在：{bgm_resolved}"));
    };
    let bgm_volume = p.bgm_volume.unwrap_or(0.25).clamp(0.0, 1.0);

    // 阶段一：逐镜归一化。用 tpad 把短于成片时长的视频冻结补足，保证每段严格等于 dur，
    // 这样配音的 adelay 偏移量才能跟画面对上。
    let mut clips: Vec<PathBuf> = Vec::new();
    let mut logs: Vec<String> = Vec::new();
    for (i, seg) in usable.iter().enumerate() {
        // 每个镜头开烧之前先看一次取消：已烧好的片段全部保留，不再往下烧
        if cancelled() {
            return Err(crate::task::ERR_CANCELLED.to_string());
        }
        let clip = work.join(format!("clip_{:02}_{}_{}.mp4", i + 1, seg.idx, stamp));
        let src_arg = seg.src.to_string_lossy().to_string();
        let clip_arg = clip.to_string_lossy().to_string();
        let dur_arg = format!("{:.2}", seg.dur);
        let vf2 = format!("{},tpad=stop_mode=clone:stop_duration={:.2}", vf, seg.dur);
        let is_v = seg.is_video;
        let res = tauri::async_runtime::spawn_blocking(move || {
            let mut cmd = Command::new(ffmpeg_bin());
            cmd.arg("-y");
            if !is_v {
                cmd.args(["-loop", "1"]).arg("-i").arg(&src_arg);
            } else {
                cmd.arg("-i").arg(&src_arg);
            }
            cmd.args(["-t", &dur_arg, "-vf", &vf2, "-an"])
                .args(["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p"])
                .arg(&clip_arg)
                .output()
        })
        .await
        .map_err(|e| format!("片段任务调度失败: {e}"))?;
        let output = match res {
            Ok(o) => o,
            Err(e) => return Err(format!("无法启动 ffmpeg（{e}）：请安装 ffmpeg 并加入 PATH")),
        };
        let stderr = String::from_utf8_lossy(&output.stderr).to_string();
        let seg_log = work.join(format!("clip_{:02}_{}.log", i + 1, stamp));
        let _ = fs::write(&seg_log, &stderr);
        if !output.status.success() || !clip.exists() {
            let tail: String = stderr.lines().rev().take(6).collect::<Vec<_>>().into_iter().rev().collect::<Vec<_>>().join("\n");
            return Err(format!(
                "镜头 {} 片段生成失败（日志 {}）：\n{tail}",
                seg.idx,
                seg_log.to_string_lossy()
            ));
        }
        logs.push(seg_log.to_string_lossy().to_string());
        clips.push(clip);
    }

    // 阶段二：硬切时画面轨先 concat 无损拼成一条整轨（-c copy，不重编码）；
    // 叠化（fade > 0）不能先拼——xfade 必须吃到各个独立片段，所以留到阶段三滤镜里成链。
    if cancelled() {
        return Err(crate::task::ERR_CANCELLED.to_string());
    }
    let merged = work.join(format!("merged_{stamp}.mp4"));
    if fade <= 0.0 {
        let list_file = work.join(format!("concat_{stamp}.txt"));
        let mut list = String::new();
        for c in &clips {
            list.push_str(&format!("file '{}'\n", c.to_string_lossy().replace('\\', "/")));
        }
        fs::write(&list_file, list).map_err(|e| format!("写 concat 清单失败: {e}"))?;
        let list_arg = list_file.to_string_lossy().to_string();
        let merged_arg = merged.to_string_lossy().to_string();
        let concat_res = tauri::async_runtime::spawn_blocking(move || {
            Command::new(ffmpeg_bin())
                .args(["-y", "-f", "concat", "-safe", "0", "-i", &list_arg])
                .args(["-c", "copy", &merged_arg])
                .output()
        })
        .await
        .map_err(|e| format!("拼接任务调度失败: {e}"))?;
        let concat_out = match concat_res {
            Ok(o) => o,
            Err(e) => return Err(format!("无法启动 ffmpeg（{e}）：请安装 ffmpeg 并加入 PATH")),
        };
        if !concat_out.status.success() || !merged.exists() {
            let stderr = String::from_utf8_lossy(&concat_out.stderr).to_string();
            let tail: String = stderr.lines().rev().take(6).collect::<Vec<_>>().into_iter().rev().collect::<Vec<_>>().join("\n");
            return Err(format!("画面轨拼接失败：\n{tail}"));
        }
    }

    // 阶段三：画面成轨（硬切直取整轨 / 叠化走 xfade 链）+ 配音与 BGM 下混 + 字幕烧录，
    // 一次 -filter_complex 合流。两条转场路线只影响「画面怎么成轨、音轨怎么排」，
    // 后面的 BGM、atrim、字幕、编码参数完全共用。
    let silent_shots: Vec<i64> = usable
        .iter()
        .filter(|s| s.audio.is_none())
        .map(|s| s.idx)
        .collect();

    let name_prefix = if p.only_shot_id.is_some() {
        format!("{}_单镜", safe_name(&ep_title))
    } else {
        safe_name(&ep_title)
    };
    let out = dir
        .join("exports")
        .join(format!("{}_{}s_{}.mp4", name_prefix, total.round() as i64, stamp));
    let log_path = work.join(format!("compose_{stamp}.log"));
    let out_arg = out.to_string_lossy().to_string();

    let mut input_chunks: Vec<Vec<String>> = Vec::new(); // 每个元素是一组完整的「-i 前缀 + 路径」参数
    let mut parts: Vec<String> = Vec::new();
    // voice_track: 已混好的配音整轨标签（硬切是 adelay+amix，叠化是 acrossfade 链）
    let voice_track: Option<String>;
    // video_base: 未烧字幕的画面来源（硬切是流索引 "0:v"，叠化是滤镜标签 "[xfn]"）
    let video_base: String;
    let n_voices: usize = if include_voice {
        usable.iter().filter(|s| s.audio.is_some()).count()
    } else {
        0
    };

    if need_xfade {
        // ---- 画面：每段独立输入，xfade 链式叠化 ----
        for c in &clips {
            input_chunks.push(vec!["-i".into(), c.to_string_lossy().to_string()]);
        }
        // 逐接缝叠化：xfade_chain_parts 用 fades[i] 作 d、starts[i] 作 offset，
        // 混合 0/非 0 接缝时逐接缝精确推进（详见该函数注释）。
        parts.extend(xfade_chain_parts(clips.len(), &fades, &starts));
        video_base = if clips.len() > 1 {
            format!("[xf{}]", clips.len() - 1)
        } else {
            "[0:v]".to_string()
        };

        // ---- 音轨：每段一条等长分轨（有配音铺配音、无配音铺静音），再 acrossfade 串起来 ----
        // 用等长分轨而不是纯 adelay，是因为 acrossfade 要求两路都有音频，
        // 这样每段自己带足 dur 秒（含配音尾巴留白），叠化处才和画面同步。
        let base_in = clips.len();
        for (i, seg) in usable.iter().enumerate() {
            let k = base_in + i;
            let lbl = format!("[as{i}]");
            let d = seg.dur;
            let use_voice = include_voice && seg.audio.is_some();
            if use_voice {
                input_chunks.push(vec!["-i".into(), seg.audio.as_ref().unwrap().to_string_lossy().to_string()]);
                parts.push(format!(
                    "[{k}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,apad=whole_dur={d:.3},atrim=0:{d:.3},asetpts=PTS-STARTPTS{lbl}"
                ));
            } else {
                input_chunks.push(vec![
                    "-f".into(),
                    "lavfi".into(),
                    "-t".into(),
                    format!("{d:.3}"),
                    "-i".into(),
                    "anullsrc=r=48000:cl=stereo".into(),
                ]);
                parts.push(format!(
                    "[{k}:a]aformat=sample_fmts=fltp:channel_layouts=stereo,atrim=0:{d:.3},asetpts=PTS-STARTPTS{lbl}"
                ));
            }
        }
        // 音轨逐段都是 dur 秒等长分轨，acrossfade 按 d 推进下一路，无需额外 offset；
        // d 与画面逐接缝的 fades[i] 保持一致（实测 d=0 合法且等价于直接拼接）。
        parts.extend(acrossfade_chain_parts(usable.len(), &fades));
        let acur = if usable.len() > 1 {
            format!("[ac{}]", usable.len() - 1)
        } else {
            "[as0]".to_string()
        };
        // total 含最后一镜；逐接缝 fades 只描述重叠，最后一段跨过末尾无接缝，用 total 收尾。
        parts.push(format!("{acur}apad=whole_dur={total:.3},atrim=0:{total:.3},asetpts=PTS-STARTPTS[vmix]"));
        voice_track = Some("[vmix]".to_string());
    } else {
        // ---- 画面：整轨输入；音轨：配音按 adelay 对齐到各自时间轴后 amix ----
        input_chunks.push(vec!["-i".into(), merged.to_string_lossy().to_string()]);
        video_base = "0:v".to_string();
        let mut mix_labels: Vec<String> = Vec::new();
        if include_voice {
            for (i, seg) in usable.iter().enumerate() {
                if seg.audio.is_none() {
                    continue;
                }
                let k = input_chunks.len();
                input_chunks.push(vec!["-i".into(), seg.audio.as_ref().unwrap().to_string_lossy().to_string()]);
                let lbl = format!("vc{i}");
                parts.push(format!(
                    "[{k}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,adelay=delays={ms}:all=1[{lbl}]",
                    ms = (starts[i] * 1000.0).round() as i64
                ));
                mix_labels.push(format!("[{lbl}]"));
            }
        }
        voice_track = match mix_labels.len() {
            1 => {
                parts.push(format!("{}anull[vmix]", mix_labels[0]));
                Some("[vmix]".to_string())
            }
            n if n > 1 => {
                parts.push(format!(
                    "{}amix=inputs={n}:duration=longest:normalize=0[vmix]",
                    mix_labels.concat()
                ));
                Some("[vmix]".to_string())
            }
            _ => None,
        };
    }

    // ---- 音频收尾（两条路线共用）：BGM 下混 → atrim/apad 拉齐到成片总时长 ----
    let bgm_in = if bgm.is_some() {
        let k = input_chunks.len();
        input_chunks.push(vec![
            "-stream_loop".into(),
            "-1".into(),
            "-i".into(),
            bgm.as_ref().unwrap().to_string_lossy().to_string(),
        ]);
        parts.push(format!(
            "[{k}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,volume={bgm_volume:.3},atrim=0:{total:.3}[bgm]"
        ));
        Some(k)
    } else {
        None
    };
    match (&voice_track, bgm_in) {
        (Some(vm), Some(_)) => {
            parts.push(format!("{vm}[bgm]amix=inputs=2:duration=longest:normalize=0[araw]"));
        }
        (Some(vm), None) => {
            parts.push(format!("{vm}anull[araw]"));
        }
        (None, Some(_)) => {
            parts.push("[bgm]anull[araw]".to_string());
        }
        (None, None) => {
            // 全片无音频：补一条等长静音轨，保证成片仍是 h264 + aac 两路流
            let k = input_chunks.len();
            input_chunks.push(vec![
                "-f".into(),
                "lavfi".into(),
                "-t".into(),
                format!("{total:.3}"),
                "-i".into(),
                "anullsrc=r=48000:cl=stereo".into(),
            ]);
            parts.push(format!("[{k}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo[araw]"));
        }
    }
    parts.push(format!(
        "[araw]atrim=0:{total:.3},apad=whole_dur={total:.3},aformat=sample_fmts=fltp:channel_layouts=stereo[araw2]"
    ));
    // 逐镜音效床：本镜 sfx 的存在与音量来自 shot 表；用 amix 把它们铺到各自镜头的起点，
    // 与已混好的主音轨（配音/BGM）再次下混。没有音效时这一段完全不生成，图与改造前逐字等价。
    let sfx_res = sfx_bed_parts(&usable, &starts, input_chunks.len(), total);
    if sfx_res.has_sfx {
        input_chunks.extend(sfx_res.inputs);
        parts.extend(sfx_res.parts);
    }
    // 字幕烧录：srt 走 subtitles + force_style（现状不变），ass 走 ass 滤镜（样式已在文件头里）
    let vmap = if burn {
        let sub_file = subtitle_file.as_ref().unwrap();
        let vb = if video_base.starts_with('[') {
            video_base.clone()
        } else {
            format!("[{video_base}]")
        };
        if want_ass {
            parts.push(format!("{vb}ass=filename={}[vout]", ffmpeg_filter_path(sub_file)));
        } else {
            parts.push(format!(
                "{vb}subtitles=filename={}:force_style='{SUBTITLE_STYLE}'[vout]",
                ffmpeg_filter_path(sub_file)
            ));
        }
        "[vout]".to_string()
    } else {
        video_base.clone()
    };
    // 音效床 / 音轨下混必须放在字幕滤镜之后追加，确保 [aout] 是图的最后一个标签。
    if sfx_res.has_sfx {
        parts.push("[araw2][sfxbed]amix=inputs=2:duration=first:normalize=0[aout]".to_string());
    } else {
        parts.push("[araw2]anull[aout]".to_string());
    }
    let graph = parts.join(";");

    // 最后一道检查点：混流前取消就直接收手，不产出半成品成片
    if cancelled() {
        return Err(crate::task::ERR_CANCELLED.to_string());
    }

    let total_arg = format!("{total:.3}");
    let burn_flag = burn;
    // 逐镜叠化只要任一接缝 >0 就必须重编码画面（xfade 是滤镜），全硬切且不烧字幕可以直拷。
    let need_encode = burn_flag || need_xfade;
    let graph_args = graph.clone();
    let vmap_cl = vmap.clone();
    let inputs_cl = input_chunks.clone();

    let mix_res = tauri::async_runtime::spawn_blocking(move || {
        let mut cmd = Command::new(ffmpeg_bin());
        cmd.arg("-y");
        for chunk in &inputs_cl {
            for a in chunk {
                cmd.arg(a);
            }
        }
        cmd.args(["-filter_complex", &graph_args, "-map", &vmap_cl, "-map", "[aout]"]);
        cmd.args(["-t", &total_arg]);
        if need_encode {
            cmd.args(["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p"]);
        } else {
            cmd.args(["-c:v", "copy"]);
        }
        cmd.args(["-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart"])
            .arg(&out_arg)
            .output()
    })
    .await
    .map_err(|e| format!("混流任务调度失败: {e}"))?;
    let mix_out = match mix_res {
        Ok(o) => o,
        Err(e) => return Err(format!("无法启动 ffmpeg（{e}）：请安装 ffmpeg 并加入 PATH")),
    };
    let mix_stderr = String::from_utf8_lossy(&mix_out.stderr).to_string();
    let _ = fs::write(&log_path, &mix_stderr);
    if !mix_out.status.success() || !out.exists() {
        let tail: String = mix_stderr.lines().rev().take(8).collect::<Vec<_>>().into_iter().rev().collect::<Vec<_>>().join("\n");
        return Err(format!("音轨合流失败（日志 {}）：\n{tail}", log_path.to_string_lossy()));
    }

    // 阶段四：ffprobe 复核，顺手把真实时长同步进文件名
    let (nb_streams, vcodec, acodec, mut real_dur) = probe_media(&out);
    if real_dur <= 0.0 {
        real_dur = match parse_time_from_stderr(&mix_stderr) {
            Some(d) if d > 0.0 => d,
            _ => total,
        };
    }
    let mut final_path = out.clone();
    if (real_dur - total).abs() > 0.5 {
        let renamed = dir
            .join("exports")
            .join(format!("{}_{}s_{}.mp4", name_prefix, real_dur.round() as i64, stamp));
        if fs::rename(&out, &renamed).is_ok() {
            final_path = renamed;
        }
    }
    let mean_volume = measure_mean_volume(&final_path);
    let size_bytes = fs::metadata(&final_path).map(|m| m.len()).unwrap_or(0);
    let out_str = final_path.to_string_lossy().to_string();
    let dur_rounded = (real_dur * 10.0).round() / 10.0;
    let sub_str = subtitle_file.as_ref().map(|s| s.to_string_lossy().to_string());

    // 成片回写：只返回 JSON 的话，关掉应用这次成片就查不到了。
    // 这里把成片信息写回 episode，重开应用在成片页还能看到历史成片。
    let composed_at = chrono::Local::now().format("%Y-%m-%d %H:%M:%S").to_string();
    let ep_saved = if p.only_shot_id.is_some() {
        Value::Null
    } else {
        let conn = store.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
        // T0-2：成片指纹 = 参与镜头清单 + 各自素材指纹的合并摘要（素材换了 → 成片判过期）
        let compose_hash = crate::fingerprint::episode_compose_hash(&conn, &eid).unwrap_or_default();
        db::upsert(
            &conn,
            "episode",
            &json!({
                "id": eid,
                "compose_path": out_str.clone(),
                "compose_hash": compose_hash,
                "compose_duration_sec": dur_rounded,
                "compose_streams": nb_streams as i64,
                "compose_voice_shots": n_voices as i64,
                "compose_subtitle": if burn { 1 } else { 0 },
                "compose_at": composed_at,
                "status": "composed",
            }),
        )?
    };

    Ok(json!({
        "ok": true,
        "path": out_str,
        "shots": usable.len(),
        "videos": video_count,
        "images": image_count,
        "skipped": skipped,
        // P6-2：被排除在外的草案镜头（参考待绑定），界面据此提示「补齐参考图后重出」
        "draft_excluded": draft_skipped,
        "draft_excluded_count": draft_skipped.len(),
        "duration_sec": dur_rounded,
        "width": w,
        "height": h,
        "fps": f,
        "bytes": size_bytes,
        "transition": if fade > 0.0 { "fade".to_string() } else { "cut".to_string() },
        "fade_sec": fade,
        "timeline_sec": sum_dur,
        "subtitle_style": if want_ass { "ass".to_string() } else { "srt".to_string() },
        "subtitle_file": sub_str.clone(),
        "srt_path": if want_ass { Value::Null } else { sub_str.map(|s| json!(s)).unwrap_or(Value::Null) },
        "subtitle_burned": burn,
        "duration_synced": duration_synced,
        "episode": ep_saved,
        "bgm": bgm.as_ref().map(|b| b.to_string_lossy().to_string()),
        "bgm_volume": bgm_volume,
        "voice_shots": n_voices,
        "silent_shots": silent_shots,
        // P5-c：音频分流统计与每镜来源（成片页徽章用）
        "audio_stats": {
            "video_native": vn_count,
            "tts": tts_count,
            "none": none_count,
        },
        "audio_sources": audio_sources,
        "bgm_asset_name": bgm_name,
        "nb_streams": nb_streams,
        "video_codec": vcodec,
        "audio_codec": acodec,
        "mean_volume_db": mean_volume,
        "log": log_path.to_string_lossy().to_string(),
        "clip_logs": logs,
    }))
}

/// 本集合成命令：扩参支持字幕 / BGM / 配音混流，实际工作交给 compose_render_core。
#[tauri::command(rename_all = "snake_case")]
pub async fn compose_render(
    app: tauri::AppHandle,
    state: State<'_, Db>,
    episode_id: String,
    width: Option<u32>,
    height: Option<u32>,
    fps: Option<u32>,
    srt_path: Option<String>,
    srt_text: Option<String>,
    bgm_path: Option<String>,
    bgm_volume: Option<f64>,
    subtitle: Option<bool>,
    include_voice: Option<bool>,
    transition: Option<String>,
    subtitle_style: Option<String>,
) -> Result<Value, String> {
    let request = json!({
        "kind": "compose",
        "episode_id": episode_id.clone(),
        "srt_path": srt_path.clone(),
        "srt_text": srt_text.clone(),
        "bgm_path": bgm_path.clone(),
        "bgm_volume": bgm_volume,
        "subtitle": subtitle,
        "include_voice": include_voice,
        "transition": transition.clone(),
        "subtitle_style": subtitle_style.clone(),
    });
    // 合成是整集级任务：作用域落在 episode 上，不占单镜
    let __task_row = crate::task::begin(state.inner(), "compose", Some(episode_id.trim()), None, None, &request)?;
    let dir = match data_dir(&app) {
        Ok(d) => d,
        Err(e) => {
            let res: Result<Value, String> = Err(e);
            crate::task::settle(state.inner(), &__task_row, &res);
            return res;
        }
    };
    let params = ComposeParams {
        episode_id,
        width,
        height,
        fps,
        srt_path,
        srt_text,
        bgm_path,
        bgm_volume,
        subtitle,
        include_voice,
        transition,
        subtitle_style,
        only_shot_id: None,
    };
    let res = compose_render_core(state.inner(), &dir, params, Some(__task_row.as_str())).await;
    // 用户点了「取消」：落「已取消」，不要把取消记成失败；已生成的片段留在工作目录里
    if crate::task::is_cancelled(&__task_row) {
        crate::task::settle_cancelled(state.inner(), &__task_row);
    } else {
        crate::task::settle(state.inner(), &__task_row, &res);
    }
    res
}

/// 取消本集正在进行的合成：把该集最新的排队 / 执行中 compose 任务交给 task 的取消逻辑。
/// 合成是整集级长任务，用户在合成页点「取消」时手里只有剧集 id，没有 job id。
#[tauri::command(rename_all = "snake_case")]
pub async fn compose_cancel(state: State<'_, Db>, episode_id: String) -> Result<Value, String> {
    let ep = episode_id.trim().to_string();
    if ep.is_empty() {
        return Err("没给剧集 id".into());
    }
    let conn = state.inner().0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let jid: Option<String> = conn
        .query_row(
            "SELECT id FROM job WHERE kind = 'compose' AND status IN ('queued','running') \
             AND (episode_id = ?1 OR scope_episode_id = ?1) ORDER BY created_at DESC LIMIT 1",
            rusqlite::params![ep],
            |r| r.get(0),
        )
        .ok();
    match jid {
        Some(id) => crate::task::cancel_locked(&conn, &id),
        None => Err("这一集没有正在进行的合成".into()),
    }
}

/// 资产参考图：给角色 / 道具 / 场景生成一张参考图，追加到 ref_images。
#[tauri::command]
pub async fn asset_image_generate(
    app: tauri::AppHandle,
    state: State<'_, Db>,
    table: String,
    id: String,
    prompt: Option<String>,
    size: Option<String>,
    provider_id: Option<String>,
    // 模型粒度覆盖：非空时覆盖通道行 model（空/空白回落通道默认）
    model_override: Option<String>,
    // 角色页「图片生成设置」：负向提示词 / 质量 / 比例 / 多张参考图（最多 16）
    negative_prompt: Option<String>,
    quality: Option<String>,
    ratio: Option<String>,
    ref_paths: Option<Value>,
) -> Result<Value, String> {
    let t = table.trim().to_string();
    if !matches!(t.as_str(), "character" | "prop" | "location") {
        return Err(format!("不支持的资产类型：{t}"));
    }
    let aid = id.trim().to_string();

    // 任务表接入（根因修复）：资产出图此前完全不落任务，用户点完查无记录
    let request = json!({
        "kind": "image",
        "asset_type": t.clone(),
        "asset_id": aid.clone(),
        "view": "",
        "provider_id": provider_id.clone(),
        "model_override": model_override.clone(),
        "prompt": prompt.clone(),
        "size": size.clone(),
        "quality": quality.clone(),
        "ratio": ratio.clone(),
        "negative_prompt": negative_prompt.clone(),
        "ref_paths": ref_paths.clone(),
    });
    // §3.77：门槛简化为「有 sheet_prompt / appearance 锚点或显式 prompt 即可」，不再用 look_json 六项挡住出图
    if t == "character" {
        let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
        let row = db::get_by_id(&conn, t.as_str(), &aid)?;
        if !row.is_null()
            && crate::look::canonical_anchor(&row).is_empty()
            && prompt.as_deref().unwrap_or("").trim().is_empty()
        {
            return Err("角色提示词为空：先在角色页填写并保存提示词再生图".into());
        }
    }
    let __task_row = crate::task::begin(state.inner(), "image", None, None, None, &request)?;
    let res: Result<Value, String> = async {
    let (name, desc, style, old_refs, proj_id, base_ref) = {
        let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
        let row = db::get_by_id(&conn, t.as_str(), &aid)?;
        if row.is_null() {
            return Err("资产不存在，可能已被删除".into());
        }
        let name = row.get("name").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
        // G-17 唯一事实源：锚点原句 → appearance → 完整 look 现拼（所有管线逐字一致）
        let desc = crate::look::canonical_anchor(&row);
        // 参考图基准：角色的参考图基准 casting_ref，场景/道具的采用图 adopted_path
        let base_ref = row
            .get("casting_ref")
            .or_else(|| row.get("adopted_path"))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        let proj_id = row
            .get("project_id")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let proj = db::get_by_id(&conn, "project", &proj_id)?;
        let style = proj
            .get("style_prompt")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        let old_refs = row
            .get("ref_images")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        (name, desc, style, old_refs, proj_id, base_ref)
    };

    if name.is_empty() {
        return Err("该资产还没有名称".into());
    }

    let from_arg = prompt.unwrap_or_default().trim().to_string();
    let mut parts: Vec<String> = Vec::new();
    if !style.is_empty() {
        parts.push(style.clone());
    }
    parts.push(name.clone());
    if !from_arg.is_empty() {
        parts.push(from_arg);
    } else if !desc.is_empty() && !desc.contains(&style) {
        parts.push(desc);
    }
    let final_prompt = parts.join("，");

    let cfg = pick_cfg(
        &state,
        "image",
        provider_id.as_deref(),
        model_override.as_deref(),
    )?;
    let quality = quality.unwrap_or_default();
    let size_arg = size.unwrap_or_else(|| image_size_from_ratio(ratio.as_deref(), &quality));
    let (cap_limit, cap_note) = read_ref_cap(&state, &cfg.id, &cfg.model);
    let opts = ImageOpts {
        negative_prompt: negative_prompt.as_deref().unwrap_or("").trim(),
        quality: quality.trim(),
        max_refs: std::sync::atomic::AtomicUsize::new(cap_limit),
        notes: std::sync::Mutex::new(if cap_note.is_empty() { Vec::new() } else { vec![cap_note] }),
    };

    // ---- 参考图链路：基准图 + 用户附加的 0-16 张参考图 ----
    fn push_unique_ref(list: &mut Vec<String>, line: &str) {
        let s = line.trim();
        if !s.is_empty() && Path::new(s).exists() && !list.iter().any(|x| x == s) {
            list.push(s.to_string());
        }
    }
    let mut ref_files: Vec<String> = Vec::new();
    push_unique_ref(&mut ref_files, &base_ref);
    if let Some(Value::Array(list)) = ref_paths.as_ref() {
        for x in list {
            push_unique_ref(&mut ref_files, x.as_str().unwrap_or(""));
        }
    }
    if ref_files.is_empty() {
        // 没有参考图基准时退回最近一张参考图（ref_images 是换行分隔的历史列表）
        for line in old_refs.split(['\n', ';']).map(|x| x.trim()).filter(|x| !x.is_empty()).rev() {
            if Path::new(line).exists() {
                push_unique_ref(&mut ref_files, line);
                break;
            }
        }
    }
    ref_files.truncate(opts.max_refs.load(std::sync::atomic::Ordering::Relaxed).max(1));
    let (cap_ok, _cap_note) = crate::refimage::read_capability_for(&state, &cfg.id, &cfg.model);
    let will_use_ref = !ref_files.is_empty() && cap_ok && cfg.id != "fake";
    let mut reference_used = false;
    let mut reference_mode = "text_only".to_string();
    let bytes = if will_use_ref {
        match generate_with_refs_opts(&cfg, &final_prompt, &size_arg, &ref_files, _cap_note.as_str(), &opts).await {
            RefOutcome::Ok(b, mode) => {
                reference_used = true;
                reference_mode = mode.to_string();
                if opts.max_refs.load(std::sync::atomic::Ordering::Relaxed) < cap_limit {
                    write_ref_cap_max(&state, &cfg.id, &cfg.model, opts.max_refs.load(std::sync::atomic::Ordering::Relaxed), "参考图张数自动降级");
                }
                b
            }
            RefOutcome::Unsupported(note) => {
                // 通道不吃参考图：记下事实并退回纯文字，一致性靠已前置的锚点
                crate::storage::log_line(&format!("资产出图参考图不受支持（{t}/{name}）：{note}"));
                let _ = crate::refimage::write_capability_for(&state, &cfg.id, &cfg.model, "none", &note);
                opts.note("通道不支持参考图，已降级为纯文生图");
                call_image_api_opts(&cfg, &final_prompt, &size_arg, &opts).await?
            }
            RefOutcome::Failed(e) => return Err(e),
        }
    } else {
        call_image_api_opts(&cfg, &final_prompt, &size_arg, &opts).await?
    };

    let dir = data_dir(&app)?.join("assets").join("refs");
    fs::create_dir_all(&dir).map_err(|e| format!("创建参考图目录失败: {e}"))?;
    let ext = sniff_image_ext(&bytes);
    let file = dir.join(format!(
        "{}_{}_{}.{}",
        safe_name(&t),
        safe_name(&name),
        now_stamp(),
        ext
    ));
    fs::write(&file, &bytes).map_err(|e| format!("写入参考图失败: {e}"))?;
    let path_str = file.to_string_lossy().to_string();

    // 「加参考图」保留追加语义，但限长：最多留最近 8 张（超出只从列表移除，磁盘文件不删）
    const MAX_REFS: usize = 8;
    let mut refs: Vec<String> = old_refs
        .split(['\n', ';'])
        .map(|x| x.trim().to_string())
        .filter(|x| !x.is_empty())
        .collect();
    refs.push(path_str.clone());
    if refs.len() > MAX_REFS {
        let drop_n = refs.len() - MAX_REFS;
        refs.drain(0..drop_n);
    }
    let merged = refs.join("\n");

    let updated = {
        let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
        // P6-3 伴生写入：资产新图同时进照片表（表是唯一真源，计数 / 定妆 / 参考集都读它）
        if let Err(e) = crate::assets::add_photo(
            &conn,
            &crate::assets::NewPhoto {
                asset_type: &t,
                asset_id: &aid,
                project_id: &proj_id,
                path: &path_str,
                view_key: "",
                name: "",
                source: "gen",
                source_shot_id: None,
                // 资产还没有「正面基准」采用照时，这张新图直接成为基准，省一次手点
                adopt_if_none: true,
            },
        ) {
            crate::storage::log_line(&format!("资产照片入表失败（不影响出图）：{e}"));
        }
        db::upsert(
            &conn,
            t.as_str(),
            &json!({ "id": aid, "ref_images": merged }),
        )?
    };

    Ok(json!({
        "ok": true,
        "table": t,
        "id": aid,
        "path": path_str,
        "prompt": final_prompt,
        "provider": cfg.name,
        "bytes": bytes.len(),
        "reference_used": reference_used,
        "reference_mode": reference_mode,
        "reference_from": ref_files.first().cloned().unwrap_or_default(),
        "ref_count": ref_files.len(),
        "ref_limit": opts.max_refs.load(std::sync::atomic::Ordering::Relaxed),
        "size": size_arg,
        "quality": quality,
        "ratio": ratio,
        "negative_prompt": opts.negative_prompt,
        "downgrade": opts.take_notes(),
        "record": updated,
    }))
    }.await;
    crate::task::settle(state.inner(), &__task_row, &res);
    res
}

/// 解析库里存的 views_json：兼容「直接是数组」与「{views:[...]} 包裹」两种写法。
fn parse_views_json(raw: &str) -> Vec<Value> {
    let text = raw.trim();
    if text.is_empty() {
        return Vec::new();
    }
    if let Ok(Value::Array(a)) = serde_json::from_str::<Value>(text) {
        return a;
    }
    if let Ok(v) = serde_json::from_str::<Value>(text) {
        if let Some(a) = v.get("views").and_then(|x| x.as_array()) {
            return a.clone();
        }
    }
    Vec::new()
}

/// 资产多视角设定板：按每个视角的提示词逐张出图，结果回写 views_json，
/// 正面图（key=front）提到 ref_images 首位作为主参考图。
/// 一致性靠两件事锁住：① 每张图都强制前置「项目画风 + 一致性锚点」；② 视角提示词本身以锚点原句开头。
#[tauri::command(rename_all = "snake_case")]
pub async fn asset_sheet_generate(
    app: tauri::AppHandle,
    state: State<'_, Db>,
    table: String,
    id: String,
    views: Option<Value>,
    size: Option<String>,
    provider_id: Option<String>,
    // 模型粒度覆盖：非空时覆盖通道行 model（空/空白回落通道默认）
    model_override: Option<String>,
    // 角色页「图片生成设置」：负向提示词 / 质量 / 比例 / 多张参考图（最多 16）
    negative_prompt: Option<String>,
    quality: Option<String>,
    ratio: Option<String>,
    ref_paths: Option<Value>,
) -> Result<Value, String> {
    let t = table.trim().to_string();
    if !matches!(t.as_str(), "character" | "prop" | "location") {
        return Err(format!("不支持的资产类型：{t}"));
    }
    let aid = id.trim().to_string();

    let (name, style, anchor, stored_views, old_refs, proj_id) = {
        let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
        let row = db::get_by_id(&conn, t.as_str(), &aid)?;
        if row.is_null() {
            return Err("资产不存在，可能已被删除".into());
        }
        // §3.77：门槛简化为「有 sheet_prompt / appearance 锚点即可」，look_json 六项不再挡住出图
        if t == "character" && crate::look::canonical_anchor(&row).is_empty() {
            return Err("角色提示词为空：先在角色页填写并保存提示词再生图".into());
        }
        let name = row.get("name").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
        // G-17 唯一事实源：同一角色跨集/跨视角都取同一段造型锚点
        let anchor = crate::look::canonical_anchor(&row);
        let stored_views = row
            .get("views_json")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let proj_id = row
            .get("project_id")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let proj = db::get_by_id(&conn, "project", &proj_id)?;
        let style = proj
            .get("style_prompt")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        let old_refs = row
            .get("ref_images")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        (name, style, anchor, stored_views, old_refs, proj_id)
    };

    if name.is_empty() {
        return Err("该资产还没有名称".into());
    }

    let mut list: Vec<Value> = match views {
        Some(Value::Array(a)) if !a.is_empty() => a,
        _ => parse_views_json(&stored_views),
    };
    if list.is_empty() {
        return Err("还没有视角提示词：先生成提示词，或在视角卡片里手动填写后再出图".into());
    }

    let cfg = pick_cfg(
        &state,
        "image",
        provider_id.as_deref(),
        model_override.as_deref(),
    )?;
    let quality = quality.unwrap_or_default();
    let size_arg = size.unwrap_or_else(|| image_size_from_ratio(ratio.as_deref(), &quality));
    let (cap_limit, cap_note) = read_ref_cap(&state, &cfg.id, &cfg.model);
    let opts = ImageOpts {
        negative_prompt: negative_prompt.as_deref().unwrap_or("").trim(),
        quality: quality.trim(),
        max_refs: std::sync::atomic::AtomicUsize::new(cap_limit),
        notes: std::sync::Mutex::new(if cap_note.is_empty() { Vec::new() } else { vec![cap_note] }),
    };
    let extra_refs: Vec<String> = match ref_paths.as_ref() {
        Some(Value::Array(a)) => a
            .iter()
            .filter_map(|x| x.as_str().map(|s| s.trim().to_string()).filter(|s| !s.is_empty()))
            .collect(),
        _ => Vec::new(),
    };
    let dir = data_dir(&app)?.join("assets").join("refs");
    fs::create_dir_all(&dir).map_err(|e| format!("创建参考图目录失败: {e}"))?;

    // 三视图一致性基准（视角间闭环）：出 side/back/face/detail 时，把「正面」那张当参考图送进去，
    // 否则每个视角都是各自独立的纯文生图——长相与服装会各漂各的（实测出现过正面无袖、侧面带帽）。
    // 基准优先级：本次刚出的正面 > 已采用参考图的参考图 > 照片表里最新的正面。
    let mut base_ref: Option<String> = {
        let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
        let mut picked: Option<String> = None;
        // 1) 已采用的基准优先：只认正面 / 未标视角的 adopted 且文件真的在盘上；
        //    侧面背面也可以被采用，但它们只是该视角的留档，不能当长相基准。
        if let Some(p) = crate::assets::base_adopted_path(&conn, &t, &aid) {
            if Path::new(&p).exists() {
                picked = Some(p);
            }
        }
        // 2) 没有定妆 → 照片表里最新的正面
        if picked.is_none() {
            if let Ok(rows) = crate::assets::photos(&conn, &t, &aid) {
                for r in rows.iter() {
                    let vk = r.get("view_key").and_then(|x| x.as_str()).unwrap_or("");
                    let p = r.get("path").and_then(|x| x.as_str()).unwrap_or("").trim().to_string();
                    if vk == "front" && !p.is_empty() && Path::new(&p).exists() {
                        picked = Some(p);
                    }
                }
            }
        }
        picked
    };
    // 参考图能力缓存：unknown/edits 视为可用（先试一次，失败自动降级并写缓存）
    let (mut cap_ok, mut _cap_mode) = crate::refimage::read_capability_for(state.inner(), cfg.id.as_str(), cfg.model.as_str());

    let mut done = 0usize;
    let mut last_err = String::new();
    for v in list.iter_mut() {
        let key = v
            .get("key")
            .and_then(|x| x.as_str())
            .unwrap_or("view")
            .trim()
            .to_string();
        let prompt = v
            .get("prompt")
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        if prompt.is_empty() {
            v["error"] = json!("提示词为空");
            continue;
        }
        // 画风 + 锚点 + 视角提示词 + G-17 服装完整锁（全身视角）/ 细节一致锁（特写视角）
        // 分段角色设计提示词按段落换行组装，不逗号乱串；普通单句提示词沿用原拼法。
        let is_front = key == "front";
        let final_prompt = segmented_sheet_prompt(&style, &anchor, &prompt, &key);
        // 参考图：正面先送用户附加的 0-16 张；其它视角再前置基准图，总数按通道能力降级。
        let mut ref_files: Vec<String> = Vec::new();
        if !is_front {
            if let Some(b) = base_ref.as_deref() {
                if Path::new(b).exists() {
                    ref_files.push(b.to_string());
                }
            }
        }
        for p in &extra_refs {
            if Path::new(p).exists() && !ref_files.iter().any(|x| x == p) {
                ref_files.push(p.clone());
            }
        }
        ref_files.truncate(opts.max_refs.load(std::sync::atomic::Ordering::Relaxed).max(0));
        let ref_from = ref_files
            .first()
            .and_then(|p| Path::new(p.as_str()).file_name().map(|n| n.to_string_lossy().to_string()))
            .unwrap_or_default();
        let mut ref_mode = "text_only".to_string();

        // 每个视角单独一行任务：这样「生成」页能看到 front/side/back/face/detail 各自的成败，
        // 防重复也精确到 (asset_id, view)，不会因为一个视角在跑就把整批拦住。
        let req = json!({
            "kind": "image",
            "asset_type": t.clone(),
            "asset_id": aid.clone(),
            "view": key.clone(),
            "prompt": final_prompt.clone(),
            "size": size_arg.clone(),
            "quality": opts.quality,
            "ratio": ratio,
            "negative_prompt": opts.negative_prompt,
            "ref_count": ref_files.len(),
            "ref_paths": json!(ref_files),
        });
        let task_row = match crate::task::begin(state.inner(), "image", None, None, None, &req) {
            Ok(id) => Some(id),
            Err(e) => {
                v["error"] = json!(e.clone());
                last_err = e;
                None
            }
        };

        let per: Result<Value, String> = async {
            // 有基准且有参考图能力 → 走 /images/edits（真正锁长相）；否则纯文生图兜底
            let bytes = match (!ref_files.is_empty(), cap_ok) {
                (true, true) => {
                    // 三级：同一个视角按 edits → generations+image → 纯文字 依次退
                    match generate_with_refs_opts(&cfg, &final_prompt, &size_arg, &ref_files, _cap_mode.as_str(), &opts).await {
                        RefOutcome::Ok(b, mode) => {
                            ref_mode = mode.to_string();
                            if opts.max_refs.load(std::sync::atomic::Ordering::Relaxed) < cap_limit {
                                write_ref_cap_max(&state, &cfg.id, &cfg.model, opts.max_refs.load(std::sync::atomic::Ordering::Relaxed), "参考图张数自动降级");
                            }
                            b
                        }
                        RefOutcome::Unsupported(note) => {
                            cap_ok = false;
                            let _ = crate::refimage::write_capability_for(
                                state.inner(),
                                cfg.id.as_str(),
                                cfg.model.as_str(),
                                "none",
                                &note,
                            );
                            opts.note("通道不支持参考图，已降级为纯文生图");
                            crate::storage::log_line(&format!(
                                "视角出图参考图降级（通道 {} 不支持参考图，后续视角不再试）：{note}",
                                cfg.name
                            ));
                            call_image_api_opts(&cfg, &final_prompt, &size_arg, &opts).await?
                        }
                        RefOutcome::Failed(e) => {
                            crate::storage::log_line(&format!(
                                "视角出图参考图失败，本次改用纯文生图（能力缓存不变）：{e}"
                            ));
                            call_image_api_opts(&cfg, &final_prompt, &size_arg, &opts).await?
                        }
                    }
                }
                _ => call_image_api_opts(&cfg, &final_prompt, &size_arg, &opts).await?,
            };
            let ext = sniff_image_ext(&bytes);
            let file = dir.join(format!(
                "{}_{}_{}_{}.{}",
                safe_name(&t),
                safe_name(&name),
                safe_name(&key),
                now_stamp(),
                ext
            ));
            fs::write(&file, &bytes).map_err(|e| format!("写入失败: {e}"))?;
            Ok(json!({ "path": file.to_string_lossy().to_string(), "bytes": bytes.len() }))
        }
        .await;

        match &per {
            Ok(val) => {
                v["image"] = val["path"].clone();
                v["error"] = Value::Null;
                v["prompt_used"] = json!(final_prompt);
                v["reference_mode"] = json!(ref_mode.clone());
                v["reference_from"] = if ref_mode == "edits" { json!(ref_from) } else { Value::Null };
                // 刚出的正面立刻成为后续视角的基准（同一批里保持同一套外观）
                if is_front {
                    if let Some(p) = val.get("path").and_then(|x| x.as_str()) {
                        base_ref = Some(p.to_string());
                    }
                }
                done += 1;
            }
            Err(e) => {
                last_err = e.clone();
                v["error"] = json!(e);
            }
        }
        if let Some(tid) = task_row {
            crate::task::settle(state.inner(), &tid, &per);
        }
    }

    // 与库里已有的视角板合并：单张重出时不能把别的视角的图弄丢。
    let mut merged_views = parse_views_json(&stored_views);
    for v in list.iter() {
        let key = v.get("key").and_then(|x| x.as_str()).unwrap_or("").to_string();
        match merged_views
            .iter_mut()
            .find(|m| m.get("key").and_then(|x| x.as_str()).unwrap_or("") == key)
        {
            Some(slot) => *slot = v.clone(),
            None => merged_views.push(v.clone()),
        }
    }

    // ref_images 按 views 重建（不再「只 push 不删」）：
    // 每个 view key 只保留最新那张图，固定顺序 front→side→back→face→detail，其余按出现顺序排在后面。
    // 重出同一视角 = 该视角指向新文件、总数不增长；旧文件仍留在磁盘（不删文件）。
    const VIEW_ORDER: [&str; 5] = ["front", "side", "back", "face", "detail"];
    let mut ordered: Vec<&Value> = Vec::new();
    for k in VIEW_ORDER {
        if let Some(v) = merged_views
            .iter()
            .find(|v| v.get("key").and_then(|x| x.as_str()) == Some(k))
        {
            ordered.push(v);
        }
    }
    for v in &merged_views {
        let key = v.get("key").and_then(|x| x.as_str()).unwrap_or("");
        if !VIEW_ORDER.contains(&key) {
            ordered.push(v);
        }
    }
    let old_list: Vec<String> = old_refs
        .split(['\n', ';'])
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();
    let mut refs: Vec<String> = Vec::new();
    for v in &ordered {
        let key = v.get("key").and_then(|x| x.as_str()).unwrap_or("");
        let cur = v.get("image").and_then(|x| x.as_str()).map(|x| x.trim()).unwrap_or("");
        if !cur.is_empty() {
            if !refs.iter().any(|r| r == cur) {
                refs.push(cur.to_string());
            }
            continue;
        }
        // views 里这个视角没有图（例如上一次出图失败）→ 从旧列表里按「_<key>_」补最新一张，
        // 否则一次失败的出图会把该视角已有的图从 ref_images 里抹掉。
        let needle = format!("_{key}_");
        if let Some(prev) = old_list
            .iter()
            .filter(|p| !key.is_empty() && p.contains(&needle))
            .max_by(|a, b| a.cmp(b))
        {
            if !refs.iter().any(|r| r == prev) {
                refs.push(prev.clone());
            }
        }
    }
    let view_keys: Vec<String> = ordered
        .iter()
        .filter_map(|v| v.get("key").and_then(|x| x.as_str()).map(|s| s.to_string()))
        .collect();
    for p in &old_list {
        if refs.iter().any(|r| r == p) {
            continue;
        }
        // 文件名里带 _<view>_ 的图，说明它是某个视角的旧版本（该视角已有最新图）→ 丢弃，避免数量增长；
        // 只有真正与视角无关的图（「加参考图」追加的）才保留在末尾。
        let belongs_to_view = view_keys.iter().any(|k| !k.is_empty() && p.contains(&format!("_{k}_")));
        if belongs_to_view {
            continue;
        }
        refs.push(p.clone());
    }
    let merged_refs = refs.join("\n");
    let views_json = serde_json::to_string(&Value::Array(merged_views.clone())).unwrap_or_default();

    let updated = {
        let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
        // P6-3 伴生写入：每个视角的最新图都进照片表（同资产同路径幂等，重出不会重复入表）
        for v in merged_views.iter() {
            let key = v.get("key").and_then(|x| x.as_str()).unwrap_or("").trim().to_string();
            let img = v.get("image").and_then(|x| x.as_str()).unwrap_or("").trim().to_string();
            if img.is_empty() {
                continue;
            }
            if let Err(e) = crate::assets::add_photo(
                &conn,
                &crate::assets::NewPhoto {
                    asset_type: &t,
                    asset_id: &aid,
                    project_id: &proj_id,
                    path: &img,
                    view_key: &key,
                    name: "",
                    source: "gen",
                    source_shot_id: None,
                    // 按视角各自「无则采用」：三视图出齐即三张各自定妆，视角已有采用则不顶替
                    adopt_if_none: true,
                },
            ) {
                crate::storage::log_line(&format!("资产视角照片入表失败（不影响出图）：{e}"));
            }
        }
        db::upsert(
            &conn,
            t.as_str(),
            &json!({ "id": aid, "views_json": views_json, "ref_images": merged_refs }),
        )?
    };

    Ok(json!({
        "ok": done > 0,
        "table": t,
        "id": aid,
        "total": list.len(),
        "done": done,
        "failed": list.len().saturating_sub(done),
        "views": Value::Array(merged_views),
        "ref_images": merged_refs,
        "error": last_err,
        "size": size_arg,
        "quality": opts.quality,
        "ratio": ratio,
        "negative_prompt": opts.negative_prompt,
        "ref_limit": opts.max_refs.load(std::sync::atomic::Ordering::Relaxed),
        "downgrade": opts.take_notes(),
        "provider": cfg.name,
        "record": updated,
    }))
}

/// .../v1 → .../v1/videos/generations
/// 电信 Xing-Video（MaaS 平台）协议适配判定：不走 OpenAI 风格 /videos/generations。
fn is_teleai(base: &str) -> bool {
    let b = base.to_lowercase();
    b.contains("teleai.com.cn") || b.contains("xingchenvideogen") || b.contains("video-synthesis")
}

/// 取站点根：scheme://host
fn origin_of(base: &str) -> String {
    let b = base.trim();
    if let Some(idx) = b.find("://") {
        let rest = &b[idx + 3..];
        let host_end = rest.find('/').unwrap_or(rest.len());
        format!("{}{}", &b[..idx + 3], &rest[..host_end])
    } else {
        b.to_string()
    }
}

/// 电信提交地址：用户填的 Base URL 若已指向 video-synthesis 就直接用，否则按主文档补全。
fn teleai_submit_url(base: &str) -> String {
    let b = base.trim().trim_end_matches('/');
    if b.ends_with("/video-synthesis") {
        return b.to_string();
    }
    if b.contains("/xingchenVideoGen") {
        return format!("{b}/video-synthesis");
    }
    format!("{}/v1/services/aigc/video-generation/video-synthesis", origin_of(b))
}

/// 电信任务查询地址：GET {origin}/v1/tasks/{task_id}
fn teleai_task_url(base: &str, task_id: &str) -> String {
    format!("{}/v1/tasks/{}", origin_of(base), task_id.trim())
}

/// 是否为「参考图生视频」通道（Xing-Video2.0-Reference）。
///
/// 判定依据来自官方文档：该模型必须传 `model = "Xing-Video2.0-Reference"`，
/// 提交入口是 `POST {origin}/aipaas/mllm/v1/videoGenReferenceBl/video-synthesis`。
/// 与 Xing-Video2.1 的区别：2.1 的 input.media 只吃公网 URL 且只作首/尾帧，
/// 本机静帧无法直接喂给 2.1；Reference 是唯一支持 Base64 本地图与多张参考图的通道。
fn is_teleai_video_ref(cfg: &MediaCfg) -> bool {
    let m = cfg.model.to_lowercase();
    m.contains("reference") || cfg.base_url.to_lowercase().contains("videogenreferencebl")
}

/// 通道勾选模型（models_json）：大小写不敏感去重；为空表示老配置（沿用行 model）
fn checked_models_from_str(raw: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    if let Ok(Value::Array(arr)) = serde_json::from_str::<Value>(raw) {
        for x in arr {
            let Some(s) = x.as_str() else { continue };
            let s = s.trim();
            if s.is_empty() {
                continue;
            }
            if !out.iter().any(|m| m.eq_ignore_ascii_case(s)) {
                out.push(s.to_string());
            }
        }
    }
    out
}

fn checked_models_of_row(row: &Value) -> Vec<String> {
    checked_models_from_str(row.get("models_json").and_then(|v| v.as_str()).unwrap_or(""))
}

/// 该模型是否在该通道已勾选（models_json 为空的老配置按行 model 放行）
fn row_model_checked(row: &Value, model: &str) -> bool {
    let m = model.trim();
    if m.is_empty() {
        return false;
    }
    let checked = checked_models_of_row(row);
    checked.is_empty() || checked.iter().any(|x| x.eq_ignore_ascii_case(m))
}

/// 首/尾帧/参考图文件存在、非空且可读（只做打开检查，不整文件读入，避免 UI 核对时重 IO）
fn frame_file_readable(path: &str) -> bool {
    let p = path.trim();
    if p.is_empty() {
        return false;
    }
    match fs::metadata(p) {
        Ok(m) if m.len() > 0 => fs::File::open(p).is_ok(),
        _ => false,
    }
}

/// 该通道本次是否真的能把这张本地帧送进模型：
/// - Reference：读得出文件即可（内联 Base64）；
/// - 电信非 Reference（含 2.1）：需要文件可读，且通道配了合法 frame_public_base
///   或 Base URL 是本机/局域网（可走回环代理）；否则真实请求会跳过该帧；
/// - 通用通道：不送首/尾帧。
fn frame_sendable_for_cfg(path: &str, cfg: &MediaCfg) -> bool {
    if !frame_file_readable(path) {
        return false;
    }
    if is_teleai_video_ref(cfg) {
        return true;
    }
    if is_teleai(&cfg.base_url) {
        return match crate::videoframe::frame_public_base(&cfg.extra) {
            Ok(Some(_)) => true,
            Ok(None) => crate::videoframe::base_is_local(&cfg.base_url),
            Err(_) => false,
        };
    }
    false
}

/// 视频通道当前生效模型：显式 override 优先；否则行 model（不在勾选里时回落第一项勾选模型）
fn effective_model_of(row: &Value, model_override: Option<&str>) -> String {
    if let Some(m) = norm_model_override(model_override) {
        return m.to_string();
    }
    let raw = row
        .get("model")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    let checked = checked_models_of_row(row);
    if checked.is_empty() {
        return raw;
    }
    if let Some(hit) = checked.iter().find(|m| m.eq_ignore_ascii_case(&raw)) {
        return hit.clone();
    }
    checked[0].clone()
}

/// 视频通道的输入参考能力声明（与前端 src/views/settings/modelCapabilities.ts 同口径）。
/// UI 展示与真实请求的限制都以这一份为准，避免「界面说已配、实际没送」。
#[derive(Clone, Copy, Debug)]
pub(crate) struct VideoCaps {
    pub reference_images: usize,
    pub first_frame: bool,
    pub last_frame: bool,
    pub reference_video: bool,
    pub ratio_916: bool,
    pub deprecated: bool,
}

pub(crate) fn video_caps(cfg: &MediaCfg) -> VideoCaps {
    if is_teleai_video_ref(cfg) {
        VideoCaps {
            reference_images: 6,
            first_frame: true,
            last_frame: true,
            reference_video: false,
            ratio_916: true,
            deprecated: false,
        }
    } else if is_teleai(&cfg.base_url) {
        VideoCaps {
            reference_images: 0,
            first_frame: true,
            last_frame: true,
            reference_video: false,
            ratio_916: true,
            deprecated: false,
        }
    } else {
        VideoCaps {
            reference_images: 0,
            first_frame: false,
            last_frame: false,
            reference_video: false,
            ratio_916: true,
            deprecated: false,
        }
    }
}

/// 视频请求体的三条通道分支（唯一事实源）：ratio 来自项目配置，绝不写死 9:16。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum VideoChannel {
    /// 电信 Xing-Video2.0-Reference（input.media 裸 Base64 + return_mode=1）
    TeleaiRef,
    /// 电信 Xing-Video2.1（input.media 公网 URL / 本地代理）
    Teleai,
    /// 通用 OpenAI 风格 /videos/generations
    Generic,
}

pub(crate) fn build_video_payload(
    channel: VideoChannel,
    model: &str,
    prompt: String,
    media: Vec<Value>,
    duration_sec: f64,
    ratio: &str,
) -> Value {
    let ratio = crate::videoframe::sanitize_ratio(ratio);
    match channel {
        VideoChannel::TeleaiRef => json!({
            "model": model,
            "input": { "prompt": prompt, "media": media },
            "parameters": {
                "resolution": "720P",
                "ratio": ratio,
                "duration": duration_sec,
                "watermark": false
            },
            // 拉模式：不传 callback_url，结果靠轮询 /v1/tasks/{id}
            "return_mode": 1
        }),
        VideoChannel::Teleai => {
            let input = if media.is_empty() {
                json!({ "prompt": prompt })
            } else {
                json!({ "prompt": prompt, "media": media })
            };
            json!({
                "model": model,
                "input": input,
                "parameters": {
                    "resolution": "720P",
                    "ratio": ratio,
                    "duration": duration_sec,
                    "watermark": false
                }
            })
        }
        VideoChannel::Generic => json!({
            "model": model,
            "prompt": prompt,
            "duration": duration_sec.round() as i64,
            "ratio": ratio,
        }),
    }
}

/// 一镜的参考图取材结果。UI 的参考条与真实请求共用同一份，避免「界面说 2 张、实际送 3 张」。
#[derive(Clone)]
pub(crate) struct RefPick {
    pub path: String,
    /// frame = 本镜静帧；cast = 角色参考图
    pub kind: &'static str,
    pub label: String,
    pub order: usize,
    /// 是否真正送进模型（受 6 张上限与文件是否存在约束）
    pub used: bool,
}

/// 参考图取材（单一事实源）：**只吃资产筹备的产物**——角色三视图拼图、场景图、道具图。
/// 本镜帧图（静帧）不参与：帧图不是一致性来源，资产筹备的定妆/场景/道具才是。
pub(crate) fn collect_video_refs(store: &Db, root: &Path, shot_id: &str) -> Vec<RefPick> {
    const LIMIT: usize = 6;
    let mut raw: Vec<(String, &'static str, String, bool)> = Vec::new();

    // 0) 手动「已配参考」：shot.video_refs 为非空 JSON 数组时以它为准。
    //    NULL/空串 = 走下面的自动推导；"[]" = 用户手动清空，明确不用参考图。
    let manual: Option<Vec<RefPick>> = {
        let Ok(conn) = store.0.lock() else {
            return Vec::new();
        };
        let shot = db::get_by_id(&conn, "shot", shot_id).unwrap_or(Value::Null);
        let raw_text = shot
            .get("video_refs")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        if raw_text.is_empty() {
            None
        } else {
            let parsed = serde_json::from_str::<Value>(&raw_text).ok();
            let items: Vec<(String, String, String)> = parsed
                .as_ref()
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|it| {
                            let path = it.get("path").and_then(|x| x.as_str())?.trim().to_string();
                            if path.is_empty() {
                                return None;
                            }
                            let kind = it.get("kind").and_then(|x| x.as_str()).unwrap_or("cast").to_string();
                            let label = it.get("label").and_then(|x| x.as_str()).unwrap_or("参考").to_string();
                            Some((path, kind, label))
                        })
                        .collect()
                })
                .unwrap_or_default();
            // 解析失败 / 非法内容 → 不认这份手动清单，回落自动推导（避免空清单把参考全吞掉）
            if parsed.as_ref().and_then(|v| v.as_array()).is_none() {
                None
            } else {
                let mut out: Vec<RefPick> = Vec::new();
                let mut used_slots = 0usize;
                for (path, kind, label) in items {
                    let k: &'static str = match kind.as_str() {
                        "scene" => "scene",
                        "prop" => "prop",
                        _ => "cast",
                    };
                    let exists = Path::new(&path).exists();
                    let used = exists && used_slots < LIMIT;
                    if used {
                        used_slots += 1;
                    }
                    out.push(RefPick {
                        path,
                        kind: k,
                        label,
                        order: out.len() + 1,
                        used,
                    });
                }
                Some(out)
            }
        }
    };
    if let Some(out) = manual {
        return out;
    }

    // 1) 角色（三视图拼成 1 张）+ 场景：与出图共用 build_reference_set
    if let Ok(set) = crate::refimage::build_reference_set(store, root, shot_id) {
        for (i, path) in set.paths.iter().enumerate() {
            let label = set
                .labels
                .get(i)
                .cloned()
                .unwrap_or_else(|| "资产参考".to_string());
            let kind: &'static str = if label.starts_with("场景") { "scene" } else { "cast" };
            raw.push((path.clone(), kind, label, true));
        }
    }

    // 2) 道具：镜头绑定的 prop_ids 各取一张采用图
    let prop_ids: Vec<String> = {
        let Ok(conn) = store.0.lock() else {
            return Vec::new();
        };
        db::get_by_id(&conn, "shot", shot_id)
            .ok()
            .and_then(|s| s.get("prop_ids").and_then(|v| v.as_str()).map(|x| x.to_string()))
            .and_then(|raw| serde_json::from_str::<Value>(&raw).ok())
            .and_then(|v| v.as_array().cloned())
            .map(|a| {
                a.iter()
                    .filter_map(|x| x.as_str().map(|s| s.trim().to_string()))
                    .filter(|s| !s.is_empty())
                    .collect::<Vec<String>>()
            })
            .unwrap_or_default()
    };
    for pid in prop_ids {
        let picked = {
            let Ok(conn) = store.0.lock() else {
                break;
            };
            let prop = db::get_by_id(&conn, "prop", &pid).ok().unwrap_or(Value::Null);
            if prop.is_null() {
                continue;
            }
            let name = prop
                .get("name")
                .and_then(|v| v.as_str())
                .unwrap_or(&pid)
                .to_string();
            let (imgs, _why) = crate::assets::reference_photos(&conn, "prop", &pid, &prop, 1);
            imgs.first().map(|p| (p.clone(), name))
        };
        if let Some((path, name)) = picked {
            raw.push((path, "prop", format!("道具:{name}"), true));
        }
    }

    // 同路径只留一次；used = 候选 + 文件存在 + 未超上限
    let mut seen = std::collections::HashSet::new();
    let mut out: Vec<RefPick> = Vec::new();
    let mut used_slots = 0usize;
    for (path, kind, label, candidate) in raw {
        if !seen.insert(path.clone()) {
            continue;
        }
        let exists = Path::new(&path).exists();
        let used = candidate && exists && used_slots < LIMIT;
        if used {
            used_slots += 1;
        }
        out.push(RefPick {
            path,
            kind,
            label,
            order: out.len() + 1,
            used,
        });
    }
    out
}

/// 只读：这一镜会 / 已经送进模型的参考图清单。参考条与溯源面板都用它。
/// 2027-01-01：按当前 (provider_id, model_override) 与 video_generate_core 共用 resolve_video_cfg，
/// 并按通道能力声明计算真正会送进模型的参考，不再把「已配」冒充「已送」。
#[tauri::command(rename_all = "snake_case")]
pub async fn shot_video_refs(
    app: tauri::AppHandle,
    state: State<'_, Db>,
    shot_id: String,
    provider_id: Option<String>,
    model_override: Option<String>,
) -> Result<Value, String> {
    let sid = shot_id.trim().to_string();
    if sid.is_empty() {
        return Err("缺少镜头 id".into());
    }
    let root = data_dir(&app)?;
    let picks = collect_video_refs(state.inner(), &root, &sid);
    let configured = picks.iter().filter(|p| p.used).count();
    // G-19：本地首/尾帧计划与真实请求同源（解析失败不影响参考图清单）
    let plan = crate::videoframe::resolve_video_frames(state.inner(), &sid).unwrap_or_default();
    let has_ref_file = picks.iter().any(|p| p.used && frame_file_readable(&p.path));
    let has_frames = plan.any();
    let cfg_res = resolve_video_cfg(
        state.inner(),
        provider_id.as_deref(),
        model_override.as_deref(),
        has_ref_file || has_frames,
    );
    let cfg_err = cfg_res.as_ref().err().cloned().unwrap_or_default();
    let cfg = cfg_res.as_ref().ok();
    let caps = cfg.map(video_caps);
    let teleai = cfg.map(|c| is_teleai(&c.base_url)).unwrap_or(false);
    let ref_capable = cfg.map(is_teleai_video_ref).unwrap_or(false);
    let plan_frames: Vec<&str> = [plan.first.as_ref(), plan.last.as_ref()]
        .into_iter()
        .flatten()
        .map(|f| f.path.as_str())
        .collect();
    let frames_sent = match cfg {
        Some(c) => plan_frames.iter().filter(|p| frame_sendable_for_cfg(p, c)).count(),
        None => 0,
    };
    let skipped_frames = plan_frames.len().saturating_sub(frames_sent);
    let ref_room = caps
        .map(|c| c.reference_images)
        .unwrap_or(0)
        .saturating_sub(if ref_capable { frames_sent } else { 0 });
    let mut sent_refs = 0usize;
    let sent_flags: Vec<bool> = picks
        .iter()
        .map(|p| {
            let sent = ref_capable && p.used && sent_refs < ref_room && frame_file_readable(&p.path);
            if sent {
                sent_refs += 1;
            }
            sent
        })
        .collect();
    let used = frames_sent + sent_refs;
    let note = if cfg.is_none() && !cfg_err.is_empty() {
        cfg_err
    } else if used > 0 {
        let mut s = format!(
            "本次将送 {} 张参考（首/尾帧 {} 张、资产参考图 {} 张，上限 {}）",
            used,
            frames_sent,
            sent_refs,
            caps.map(|c| c.reference_images).unwrap_or(0)
        );
        if skipped_frames > 0 {
            s.push_str(&format!(
                "；另有 {} 张首/尾帧不可读或当前通道送不了，未计入",
                skipped_frames
            ));
        }
        s
    } else if configured > 0 {
        format!(
            "本次通道「{}」不支持参考图，已配的 {} 张参考不会送进模型，按纯文字生成；要一致性请选 Xing-Video2.0-Reference",
            cfg.map(|c| c.model.as_str()).unwrap_or("未指定"),
            configured
        )
    } else if !plan_frames.is_empty() {
        if teleai && !ref_capable {
            format!(
                "本次通道「{}」只收公网 URL 首/尾帧且未配 frame_public_base（或本地帧不可读），首/尾帧未送，按纯文字生成；要一致性请选 Xing-Video2.0-Reference",
                cfg.map(|c| c.model.as_str()).unwrap_or("未指定")
            )
        } else {
            format!("首/尾帧文件不存在或不可读（{} 张），本次未送，按纯文字生成", plan_frames.len())
        }
    } else {
        "本次没有可用参考，按纯文字生成".into()
    };
    Ok(json!({
        "ok": true,
        "mode": if used > 0 { "reference_images" } else { "text_only" },
        "ratio": crate::videoframe::shot_ratio(state.inner(), &sid)
            .unwrap_or(crate::videoframe::DEFAULT_ASPECT_RATIO),
        "channel": cfg.map(|c| c.name.clone()).unwrap_or_default(),
        "model": cfg.map(|c| c.model.clone()).unwrap_or_default(),
        "ref_supported": ref_capable,
        "deprecated": caps.map(|c| c.deprecated).unwrap_or(false),
        "limit": caps.map(|c| c.reference_images).unwrap_or(0),
        "configured": configured,
        "used": used,
        "frames_sent": frames_sent,
        "refs_sent": sent_refs,
        "note": note,
        "caps": caps.map(|c| json!({
            "reference_images": c.reference_images,
            "first_frame": c.first_frame,
            "last_frame": c.last_frame,
            "reference_video": c.reference_video,
            "ratio_9_16": c.ratio_916,
            "deprecated": c.deprecated,
        })).unwrap_or(Value::Null),
        "frames": crate::videoframe::frame_plan_json(&plan),
        "refs": picks.iter().zip(sent_flags.iter()).map(|(p, sent)| json!({
            "path": p.path,
            "kind": p.kind,
            "label": p.label,
            "order": p.order,
            "used": p.used,
            "sent": sent,
        })).collect::<Vec<_>>(),
    }))
}

/// G-19：首/尾帧候选清单（本镜当前画面 → 下一镜画面 → 本镜候选图 → 资产参考图 → 已指定帧 → 已导入的本地帧）。
#[tauri::command(rename_all = "snake_case")]
pub async fn shot_video_frame_options(
    app: tauri::AppHandle,
    state: State<'_, Db>,
    shot_id: String,
) -> Result<Value, String> {
    let sid = shot_id.trim();
    if sid.is_empty() {
        return Err("缺少镜头 id".into());
    }
    let root = data_dir(&app)?;
    let (opts, plan) = crate::videoframe::collect_frame_options(state.inner(), &root, sid)?;
    Ok(json!({
        "ok": true,
        "shot_id": sid,
        "drive": plan.drive,
        "frames": crate::videoframe::frame_plan_json(&plan),
        "options": opts.iter().map(|o| json!({
            "path": o.path,
            "label": o.label,
            "kind": o.kind,
            "group": o.group,
            "name": o.path.rsplit(['/', '\\']).next().unwrap_or(""),
        })).collect::<Vec<_>>(),
    }))
}

/// G-19：本地图片导入首/尾帧素材（从电脑选图后自动复制进工程 `assets/frames/`）。
/// 已在工程 `assets/` 内的图片原样返回 imported=false，不重复复制；源文件不移动、不删除。
pub fn import_frame_from(root: &Path, raw: &str) -> Result<Value, String> {
    let p = raw.trim();
    if p.is_empty() {
        return Err(crate::videoframe::MSG_FRAME_EMPTY.into());
    }
    let path = Path::new(p);
    if !path.is_file() {
        return Err(format!(
            "{}：{}",
            crate::videoframe::MSG_FRAME_NOT_FOUND,
            crate::videoframe::file_name_or_self(p)
        ));
    }
    if crate::imgedit::inside_assets(root, p) {
        if !crate::videoframe::usable_frame_file(p) {
            return Err(crate::videoframe::MSG_FRAME_NOT_IMAGE.into());
        }
        return Ok(json!({
            "ok": true,
            "path": p,
            "name": path.file_name().map(|x| x.to_string_lossy().to_string()).unwrap_or_default(),
            "imported": false,
        }));
    }
    let meta = fs::metadata(path).map_err(|e| format!("读取本地图片失败：{e}"))?;
    if meta.len() > crate::videoframe::MAX_FRAME_IMPORT_BYTES {
        return Err(format!(
            "{}（当前 {:.1}MB）",
            crate::videoframe::MSG_FRAME_TOO_LARGE,
            meta.len() as f64 / 1048576.0
        ));
    }
    let bytes = fs::read(path).map_err(|e| format!("读取本地图片失败：{e}"))?;
    let orig = path.file_name().map(|x| x.to_string_lossy().to_string()).unwrap_or_else(|| "frame.png".into());
    let dest = crate::videoframe::import_frame_bytes(root, &orig, &bytes)?;
    let dest_str = dest.to_string_lossy().to_string();
    Ok(json!({
        "ok": true,
        "path": dest_str,
        "name": dest.file_name().map(|x| x.to_string_lossy().to_string()).unwrap_or_default(),
        "imported": true,
    }))
}

/// G-19：从电脑选一张本地图片作首/尾帧（自动复制进工程素材 `assets/frames/`）
#[tauri::command(rename_all = "snake_case")]
pub async fn shot_video_frame_import(app: tauri::AppHandle, path: String) -> Result<Value, String> {
    let root = data_dir(&app)?;
    import_frame_from(&root, &path)
}

/// 参考图生视频的提交地址：用户填到 video-synthesis 就直接用，否则按官方路径补全。
fn teleai_video_ref_submit_url(base: &str) -> String {
    let b = base.trim().trim_end_matches('/');
    if b.ends_with("/video-synthesis") {
        return b.to_string();
    }
    if b.contains("videoGenReferenceBl") {
        return format!("{b}/video-synthesis");
    }
    format!(
        "{}/aipaas/mllm/v1/videoGenReferenceBl/video-synthesis",
        origin_of(b)
    )
}

/// 本地图片转裸 Base64。
///
/// Reference 通道原文：「以 http:// 或 https:// 开头视为 URL，其余一律视为 Base64 编码数据」，
/// 没有提 前缀，所以这里只给纯 base64，不加 `...;base64,`。
fn image_file_to_base64(path: &str) -> Option<String> {
    let p = path.trim();
    if p.is_empty() || !Path::new(p).exists() {
        return None;
    }
    let bytes = fs::read(p).ok()?;
    if bytes.is_empty() {
        return None;
    }
    Some(base64::engine::general_purpose::STANDARD.encode(bytes))
}

/// 视频行是否支持资产参考图（Reference 通道：模型名含 reference 或 base_url 含 videogenreferencebl）
fn video_row_refcapable(row: &Value, override_m: Option<&str>) -> bool {
    let m = effective_model_of(row, override_m).to_lowercase();
    let u = row
        .get("base_url")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_lowercase();
    m.contains("reference") || u.contains("videogenreferencebl")
}

/// 无参考图/首尾帧时的默认视频通道：显式指定优先（走 pick_cfg_in 校验已勾选模型）；
/// 否则按优先级挑第一条启用且当前模型已勾选的通道（2.1 恢复可选，不再弃用）。
fn pick_video_text_cfg(
    store: &Db,
    provider_id: Option<&str>,
    model_override: Option<&str>,
) -> Result<MediaCfg, String> {
    if provider_id.map(|s| !s.trim().is_empty()).unwrap_or(false) {
        return pick_cfg_in(store, "video", provider_id, model_override);
    }
    let override_m = norm_model_override(model_override);
    let chosen = {
        let conn = store.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
        let rows = db::list(&conn, "provider_config", None, None)?;
        let pri = |r: &&Value| r.get("priority").and_then(|v| v.as_i64()).unwrap_or(10);
        rows.iter()
            .filter(|r| r.get("kind").and_then(|v| v.as_str()).unwrap_or("") == "video")
            .filter(|r| r.get("enabled").and_then(|v| v.as_i64()).unwrap_or(1) != 0)
            .filter(|r| {
                let m = effective_model_of(r, override_m);
                row_model_checked(r, &m)
            })
            .min_by_key(|r| pri(r))
            .and_then(|r| r.get("id").and_then(|v| v.as_str()).map(|s| s.to_string()))
    };
    match chosen {
        Some(id) => pick_cfg_in(store, "video", Some(&id), model_override),
        None => Err(
            "没有可用的视频通道：请在「设置 → 模型配置 → 视频」勾选至少一个可用模型"
                .into(),
        ),
    }
}

/// 有参考图/首尾帧时的视频通道选择：
/// - 显式指定优先（仍需模型已勾选）；
/// - 否则只在「启用且当前模型已勾选」的视频通道里选：优先支持参考图的 Reference 通道，
///   没有可用 Reference 时回落已勾选的普通视频通道（不路由到未勾选模型）。
fn pick_video_cfg_in(
    store: &Db,
    provider_id: Option<&str>,
    model_override: Option<&str>,
) -> Result<MediaCfg, String> {
    if provider_id.map(|s| !s.trim().is_empty()).unwrap_or(false) {
        return pick_cfg_in(store, "video", provider_id, model_override);
    }
    let override_m = norm_model_override(model_override);
    let chosen = {
        let conn = store.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
        let rows = db::list(&conn, "provider_config", None, None)?;
        let pri = |r: &&Value| r.get("priority").and_then(|v| v.as_i64()).unwrap_or(10);
        let eligible: Vec<&Value> = rows
            .iter()
            .filter(|r| r.get("kind").and_then(|v| v.as_str()).unwrap_or("") == "video")
            .filter(|r| r.get("enabled").and_then(|v| v.as_i64()).unwrap_or(1) != 0)
            .filter(|r| {
                let m = effective_model_of(r, override_m);
                row_model_checked(r, &m)
            })
            .collect();
        let ref_pick = eligible
            .iter()
            .copied()
            .filter(|r| video_row_refcapable(r, override_m))
            .min_by_key(|r| pri(r));
        ref_pick
            .or_else(|| eligible.iter().copied().min_by_key(|r| pri(r)))
            .and_then(|r| r.get("id").and_then(|v| v.as_str()).map(|s| s.to_string()))
    };
    match chosen {
        Some(id) => pick_cfg_in(store, "video", Some(&id), model_override),
        None => Err(
            "没有可用的视频通道：请在「设置 → 模型配置 → 视频」勾选至少一个可用模型".into(),
        ),
    }
}

/// video_generate_core 与 shot_video_refs 共用的选路入口：保证「界面说的」与「真实发的」同源
fn resolve_video_cfg(
    store: &Db,
    provider_id: Option<&str>,
    model_override: Option<&str>,
    has_refs: bool,
) -> Result<MediaCfg, String> {
    if has_refs {
        pick_video_cfg_in(store, provider_id, model_override)
    } else {
        pick_video_text_cfg(store, provider_id, model_override)
    }
}

/// 电信返回的 video_url 是签名相对路径，需拼文件网关前缀。
///
/// 两种形态都必须落到 `{origin}/aipaas-file/lm` 这条代理路径上：
/// - 带前导斜杠（实测 `Xing-Video2.1` 返回的就是这种，形如
///   `/xinghe-model/aipaas/algo_temp/task_xxx_video.mp4?X-Amz-...`）→ `{origin}/aipaas-file/lm{link}`；
/// - 裸相对路径（不含前导斜杠）→ `{origin}/aipaas-file/lm/{link}`。
/// 早期实现把「以 / 开头」直接拼成 `{origin}{link}`，漏掉代理前缀，会打到裸域名被 openresty 直接 404。
fn teleai_abs_link(base: &str, link: &str) -> String {
    let l = link.trim();
    if l.starts_with("http://") || l.starts_with("https://") {
        return l.to_string();
    }
    let o = origin_of(base);
    if l.starts_with('/') {
        format!("{o}/aipaas-file/lm{l}")
    } else {
        format!("{o}/aipaas-file/lm/{l}")
    }
}

fn videos_url(base: &str) -> String {
    let b = base.trim().trim_end_matches('/');
    if b.ends_with("/videos/generations") {
        b.to_string()
    } else if b.ends_with("/v1") {
        format!("{b}/videos/generations")
    } else if b.is_empty() {
        String::new()
    } else {
        format!("{b}/v1/videos/generations")
    }
}

/// 轮询单条任务时的地址：{prefix}/videos/generations/{task_id}
fn video_task_url(base: &str, task_id: &str) -> String {
    let list = videos_url(base);
    format!("{}/{}", list.trim_end_matches('/'), task_id.trim())
}

fn pick_str(v: &Value, keys: &[&str]) -> String {
    for k in keys {
        if let Some(s) = v.get(*k).and_then(|x| x.as_str()) {
            if !s.trim().is_empty() {
                return s.trim().to_string();
            }
        }
    }
    String::new()
}

fn pick_status(v: &Value) -> String {
    let mut st = pick_str(v, &["status", "state", "task_status"]).to_lowercase();
    if st.is_empty() {
        for holder in ["data", "result", "output"] {
            if let Some(inner) = v.get(holder) {
                let s2 = pick_str(inner, &["status", "state", "task_status"]).to_lowercase();
                if !s2.is_empty() {
                    st = s2;
                    break;
                }
            }
        }
    }
    st
}

fn video_is_done(st: &str) -> bool {
    matches!(
        st,
        "succeeded" | "success" | "completed" | "complete" | "done" | "finished" | "succeed"
    )
}

fn video_is_failed(st: &str) -> bool {
    matches!(st, "failed" | "failure" | "error" | "cancelled" | "canceled" | "rejected")
}

/// 从响应里找视频直链：额外返回**命中的字段路径**（只服务于取证日志，判定逻辑与旧实现逐行等价）。
fn pick_video_link_hit(v: &Value) -> (String, String) {
    const TOP: [&str; 5] = ["video_url", "url", "mp4", "output_url", "file_url"];
    let direct = pick_str(v, &TOP);
    if !direct.is_empty() {
        return (pick_key_of(v, &TOP), direct);
    }
    const NESTED: [&str; 4] = ["video_url", "url", "mp4", "output_url"];
    const NESTED5: [&str; 5] = ["video_url", "url", "mp4", "output_url", "video"];
    for holder in ["data", "result", "output", "content"] {
        if let Some(inner) = v.get(holder) {
            if let Some(arr) = inner.as_array() {
                for (i, it) in arr.iter().enumerate() {
                    let l = pick_str(it, &NESTED);
                    if !l.is_empty() {
                        return (format!("{holder}[{i}].{}", pick_key_of(it, &NESTED)), l);
                    }
                }
            }
            let l = pick_str(inner, &NESTED5);
            if !l.is_empty() {
                return (format!("{holder}.{}", pick_key_of(inner, &NESTED5)), l);
            }
        }
    }
    (String::new(), String::new())
}

/// 命中的键名（顺序与 pick_str 完全一致），没命中给 "-"
fn pick_key_of(v: &Value, keys: &[&str]) -> String {
    for k in keys {
        if let Some(s) = v.get(*k).and_then(|x| x.as_str()) {
            if !s.trim().is_empty() {
                return (*k).to_string();
            }
        }
    }
    "-".to_string()
}

/// 从响应里找视频直链。
fn pick_video_link(v: &Value) -> String {
    pick_video_link_hit(v).1
}

/// 取证用 URL 脱敏：scheme://host/path 完整保留，query 只留「参数名 + 值长度」，不保留原值。
/// 例：`https://h/a/b.mp4?sign=ab12&e=1700000000` → `https://h/a/b.mp4?sign=(len4)&e=(len10)`
fn sanitize_url(url: &str) -> String {
    let u = url.trim();
    let (base, query) = match u.split_once('?') {
        Some((b, q)) => (b, Some(q)),
        None => (u, None),
    };
    let base = match base.split_once('#') {
        Some((b, _)) => b,
        None => base,
    };
    let q = match query {
        None => return base.to_string(),
        Some(q) => q.split('#').next().unwrap_or(""),
    };
    if q.is_empty() {
        return base.to_string();
    }
    let parts: Vec<String> = q
        .split('&')
        .filter(|s| !s.is_empty())
        .map(|pair| match pair.split_once('=') {
            Some((k, v)) => format!("{}=(len{})", k, v.chars().count()),
            None => format!("{}=(len0)", pair),
        })
        .collect();
    format!("{}?{}", base, parts.join("&"))
}

/// 是否已经是绝对地址（决定 teleai 分支会不会再被 teleai_abs_link 改写）
fn url_is_absolute(link: &str) -> bool {
    let l = link.trim();
    l.starts_with("http://") || l.starts_with("https://")
}

fn pick_task_id(v: &Value) -> String {
    // 任务号优先取 task_id/id；request_id 只是请求流水号（如电信平台顶层 req_xxx），
    // 拿来轮询会被网关判为非法查询，所以放到最后兜底。
    let id = pick_str(v, &["task_id", "taskId", "id", "job_id"]);
    if !id.is_empty() {
        return id;
    }
    for holder in ["output", "data", "result"] {
        if let Some(inner) = v.get(holder) {
            let i2 = pick_str(inner, &["task_id", "taskId", "id", "job_id"]);
            if !i2.is_empty() {
                return i2;
            }
        }
    }
    pick_str(v, &["request_id"])
}

/// 单镜头生视频：调用视频通道（异步任务轮询），落盘 mp4 并回填 shot。
#[tauri::command(rename_all = "snake_case")]
pub async fn video_generate(
    app: tauri::AppHandle,
    state: State<'_, Db>,
    shot_id: String,
    provider_id: Option<String>,
    // 模型粒度覆盖：非空时覆盖通道行 model（空/空白回落通道默认）
    model_override: Option<String>,
    prompt: Option<String>,
    duration_sec: Option<f64>,
) -> Result<Value, String> {
    let request = json!({
        "kind": "video",
        "shot_id": shot_id.clone(),
        "provider_id": provider_id.clone(),
        "model_override": model_override.clone(),
        "prompt": prompt.clone(),
        "duration_sec": duration_sec,
    });
    let __task_row = crate::task::begin(state.inner(), "video", None, Some(shot_id.trim()), None, &request)?;
    let root = match data_dir(&app) {
        Ok(d) => d,
        Err(e) => {
            let res: Result<Value, String> = Err(e);
            crate::task::settle(state.inner(), &__task_row, &res);
            return res;
        }
    };
    // 用户点单镜生视频/重出 → 显式采用（覆盖当前视频）
    let res = video_generate_core(
        state.inner(),
        &root,
        shot_id.trim(),
        provider_id,
        prompt,
        duration_sec,
        Some(true),
        model_override,
    )
    .await;
    crate::task::settle(state.inner(), &__task_row, &res);
    res
}

/// video_generate 的真正实现：只依赖「数据库句柄 + 数据根目录」，
/// 这样 live 测试能跑与命令完全相同的代码路径（含任务行、落盘、版本/候选写入）。
pub async fn video_generate_core(
    store: &Db,
    data_root: &Path,
    shot_id: &str,
    provider_id: Option<String>,
    prompt: Option<String>,
    duration_sec: Option<f64>,
    // Some(true)：用户显式单镜重出 → 无条件覆盖 shot.video_path（旧视频留在候选中）
    adopt: Option<bool>,
    // 模型粒度覆盖（空/空白回落通道默认）
    model_override: Option<String>,
) -> Result<Value, String> {
    let (prompt_text, style, desired_sec, ratio) = {
        let conn = store.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
        let shot = db::get_by_id(&conn, "shot", shot_id.trim())?;
        if shot.is_null() {
            return Err("镜头不存在，可能已被删除".into());
        }
        let ep_id = shot.get("episode_id").and_then(|v| v.as_str()).unwrap_or("");
        let ep = db::get_by_id(&conn, "episode", ep_id)?;
        let proj_id = ep.get("project_id").and_then(|v| v.as_str()).unwrap_or("");
        let proj = db::get_by_id(&conn, "project", &proj_id)?;
        let style = proj
            .get("style_prompt")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        let from_arg = prompt.unwrap_or_default().trim().to_string();
        let from_video = shot.get("video_prompt").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
        let from_shot = shot.get("prompt").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
        let from_desc = shot.get("description").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
        let text = if !from_arg.is_empty() {
            from_arg
        } else if !from_video.is_empty() {
            from_video
        } else if !from_shot.is_empty() {
            from_shot
        } else {
            from_desc
        };
        if text.is_empty() {
            return Err("该镜头还没有画面提示词，请先填写或出图".into());
        }
        let base_secs = duration_sec
            .or_else(|| shot.get("duration_sec").and_then(|v| v.as_f64()))
            .unwrap_or(5.0);
        // G-19 时长口径：镜头在成片里占多少秒（有配音按配音+留白，无配音按镜头时长），
        // 后续再按通道区间/整数秒自适应；不再把通道下限/整秒后的值回写给分镜时长。
        let audio_dur = shot
            .get("audio_duration")
            .and_then(|v| v.as_f64())
            .filter(|d| *d > 0.0);
        let desired = shot_compose_duration(audio_dur, base_secs);
        // 画面比例取自项目配置（shot → episode → project.config_json.aspect_ratio），默认 9:16
        let ratio = crate::videoframe::project_ratio_of(&proj);

        (text, style, desired, ratio)
    };

    // 参考取材：与出图共用 refimage 参考集（角色三视图拼图 + 场景）+ 本镜静帧。
    // 必须放在上面那把锁释放之后 —— build_reference_set 内部会自己加锁。
    let ref_paths: Vec<String> = collect_video_refs(store, data_root, shot_id.trim())
        .into_iter()
        .filter(|r| r.used)
        .map(|r| r.path)
        .collect();

    // G-19：本地素材作首/尾帧（与 shot_video_refs 展示同一份计划）
    let frames = crate::videoframe::resolve_video_frames(store, shot_id.trim())?;
    let has_frames = frames.any();

    // 有可用参考图/首尾帧时优先挑「带参考能力」的视频通道；都没有就挑已勾选的默认通道。
    // 与 shot_video_refs 共用 resolve_video_cfg，保证界面展示的通道/模型/参考与真实请求同源。
    let has_ref_file = ref_paths.iter().any(|p| Path::new(p.trim()).exists());
    let cfg = resolve_video_cfg(
        store,
        provider_id.as_deref(),
        model_override.as_deref(),
        has_ref_file || has_frames,
    )?;
    let teleai = is_teleai(&cfg.base_url);
    let ref_capable = is_teleai_video_ref(&cfg);
    let teleai_ref = teleai && ref_capable;
    let url = if teleai_ref {
        teleai_video_ref_submit_url(&cfg.base_url)
    } else if teleai {
        teleai_submit_url(&cfg.base_url)
    } else {
        videos_url(&cfg.base_url)
    };
    if url.is_empty() {
        return Err("视频通道的 Base URL 为空".into());
    }
    let final_prompt = if style.is_empty() || prompt_text.contains(&style) {
        prompt_text.clone()
    } else {
        format!("{style}，{prompt_text}")
    };

    // G-19 时长自适应：按通道区间/整数秒取整；低于下限或取整偏长登记裁剪目标，超上限登记缺口
    let dur = crate::videoframe::adapt_duration(desired_sec, &crate::videoframe::duration_policy(teleai, teleai_ref));

    let client = http_client(60)?;

    // 电信 Xing-Video 用 {model, input, parameters} 三段式，时长区间为 5~15 秒；
    // Reference 通道用同一套三段式，input.media 支持裸 Base64（首帧/尾帧/reference_image）
    /* 本次实际喂进媒体的张数（参考图 + 首/尾帧）：0 表示纯文生视频，回给前端用来解释一致性 */
    let mut ref_used: usize = 0;
    let mut frame_mode: &'static str = "none";
    let mut frames_sent: Vec<&'static str> = Vec::new();
    let mut ref_note = String::new();
    let frame_pairs: [(&'static str, &Option<crate::videoframe::FramePick>); 2] = [
        ("first_frame", &frames.first),
        ("last_frame", &frames.last),
    ];
    let payload = if teleai_ref {
        let mut media: Vec<Value> = Vec::new();
        for (kind, f) in frame_pairs.iter() {
            if let Some(fr) = f {
                if let Some(b64) = image_file_to_base64(&fr.path) {
                    media.push(json!({ "type": kind, "url": b64 }));
                    frames_sent.push(kind);
                }
            }
        }
        let mut room = 6usize.saturating_sub(media.len());
        for p in ref_paths.iter() {
            if room == 0 {
                break;
            }
            if let Some(b64) = image_file_to_base64(p) {
                media.push(json!({ "type": "reference_image", "url": b64 }));
                room -= 1;
            }
        }
        if media.is_empty() {
            return Err(
                "参考图生视频需要至少一张可读的参考图或首/尾帧：先给本镜出静帧，或给角色采用一张参考图"
                    .into(),
            );
        }
        if !frames_sent.is_empty() {
            frame_mode = "inline_base64";
        }
        crate::storage::log_line(&format!(
            "视频走参考图通道（镜头 {shot_id}）：通道={} 模型={} 媒体={} 张（首尾帧={:?}） 参考图={} 张 时长计划={:?}",
            cfg.name,
            cfg.model,
            media.len(),
            frames_sent,
            ref_paths.len(),
            dur,
        ));
        ref_used = media.len();
        ref_note = format!(
            "已送 {} 张参考（资产参考图 {} 张、首/尾帧 {:?}，上限 6），按参考图一致性生成",
            ref_used,
            ref_paths.len(),
            frames_sent,
        );
        build_video_payload(
            VideoChannel::TeleaiRef,
            &cfg.model,
            final_prompt.clone(),
            media,
            dur.request_sec,
            ratio,
        )
    } else if teleai {
        // 只认公网 URL 的 2.1 通道：本地首/尾帧走回环本地代理（或通道 extra.frame_public_base）。
        // 2026-12-28 用户拍板：送不了本地帧（公网通道没配对外地址）时**静默跳过该帧**、
        // 不挡整镜生视频；跳过要记日志说明。2027-01-01 更正：该分支不送资产参考图，
        // 本次按纯文字提示词生成（旧注释「按资产参考生成」是误导）。
        let mut media: Vec<Value> = Vec::new();
        let mut proxy_mode: &'static str = "local_proxy";
        let mut frames_skipped: Vec<&'static str> = Vec::new();
        for (kind, f) in frame_pairs.iter() {
            if let Some(fr) = f {
                match crate::videoframe::frame_url_for(&fr.path, &cfg.extra, &cfg.base_url).await {
                    Ok((u, m)) => {
                        media.push(json!({ "type": kind, "url": u }));
                        frames_sent.push(kind);
                        proxy_mode = m;
                    }
                    Err(_) => {
                        frames_skipped.push(kind);
                    }
                }
            }
        }
        if !frames_skipped.is_empty() {
            crate::storage::log_line(&format!(
                "视频帧降级（镜头 {shot_id}）：通道={} 只收公网 URL 且未配 frame_public_base，\
                 已跳过本地帧 {:?}；该通道不支持资产参考图，本次未送参考，按纯文字提示词生成\
                 （要角色/场景一致性请改用 Xing-Video2.0-Reference）",
                cfg.name, frames_skipped
            ));
        }
        if !media.is_empty() {
            frame_mode = proxy_mode;
            crate::storage::log_line(&format!(
                "视频走本地帧代理（镜头 {shot_id}）：通道={} 模型={} 帧={:?} 模式={} 时长计划={:?}",
                cfg.name, cfg.model, frames_sent, frame_mode, dur
            ));
        }
        ref_note = if media.is_empty() {
            format!(
                "通道「{}」不支持资产参考图，本次未送参考，纯文字生成（已配参考 {} 张未送；要一致性请选 Xing-Video2.0-Reference）",
                cfg.model, ref_paths.len()
            )
        } else {
            format!(
                "通道「{}」不支持资产参考图，本次仅送首/尾帧 {:?}（已配参考 {} 张未送）",
                cfg.model, frames_sent, ref_paths.len()
            )
        };
        build_video_payload(
            VideoChannel::Teleai,
            &cfg.model,
            final_prompt.clone(),
            media,
            dur.request_sec,
            ratio,
        )
    } else {
        if has_frames || !ref_paths.is_empty() {
            frame_mode = "ignored";
            crate::storage::log_line(&format!(
                "视频通道不支持首/尾帧与资产参考图（镜头 {shot_id}）：通道={} 已降级为纯文生视频（参考 {} 张未送）",
                cfg.name, ref_paths.len()
            ));
        }
        ref_note = format!(
            "通道「{}」不支持参考图，本次未送参考，纯文字生成（已配参考 {} 张未送；要一致性请选 Xing-Video2.0-Reference）",
            cfg.model, ref_paths.len()
        );
        build_video_payload(
            VideoChannel::Generic,
            &cfg.model,
            final_prompt.clone(),
            vec![],
            dur.request_sec,
            ratio,
        )
    };
    let mut req = client.post(&url).json(&payload);
    if !cfg.api_key.is_empty() {
        req = req.bearer_auth(&cfg.api_key);
    }

    // 取证日志②之一：提交（只记脱敏 URL，不记 Key、不记 Body）
    crate::storage::log_line(&format!(
        "视频提交（镜头 {shot_id}）：通道={} 模型={} teleai={teleai} 提交URL={} 时长={}s（计划：{}） 轮询模板={}",
        cfg.name,
        cfg.model,
        // 参数顺序必须与格式占位一致：提交URL → 时长 → 计划 → 轮询模板
        sanitize_url(&url),
        dur.request_sec,
        dur.note,
        if teleai {
            sanitize_url(&format!("{}/v1/tasks/{{task_id}}", origin_of(&cfg.base_url)))
        } else {
            sanitize_url(&format!("{}/{{task_id}}", videos_url(&cfg.base_url).trim_end_matches('/')))
        },
    ));

    let started = std::time::Instant::now();
    let resp = client.send(req).await.map_err(|e| {
        if e.is_timeout() {
            format!("提交视频任务超时：{}", cfg.name)
        } else if e.is_connect() {
            format!("连接失败：检查 Base URL 与网络（{url}）：{e}")
        } else {
            format!("请求失败: {e}")
        }
    })?;
    let status = resp.status();
    let body: Value = resp
        .json()
        .await
        .map_err(|e| format!("响应解析失败（HTTP {status}）: {e}"))?;
    if !status.is_success() {
        let msg = body
            .get("error")
            .and_then(|e| {
                e.get("message")
                    .and_then(|m| m.as_str())
                    .or_else(|| e.as_str())
            })
            .unwrap_or("");
        return Err(format!(
            "视频通道返回 HTTP {status}{}",
            if msg.is_empty() { String::new() } else { format!(" · {msg}") }
        ));
    }

    // 情况一：同步直接给链接
    let mut link = pick_video_link(&body);
    let mut task_id = pick_task_id(&body);
    let mut last_status = pick_status(&body);

    // 取证日志②之二：提交响应里有没有直接给链接（命中字段 / 是否绝对 / 会不会被 teleai_abs_link 改写）
    if !link.is_empty() {
        let (hit_key, _) = pick_video_link_hit(&body);
        let after = if teleai {
            teleai_abs_link(&cfg.base_url, &link)
        } else {
            link.clone()
        };
        crate::storage::log_line(&format!(
            "视频提交响应直接给链接（镜头 {shot_id}）：命中字段={hit_key} 状态={last_status} 绝对地址={} 会被改写={} 原值={} → 改写后={}",
            url_is_absolute(&link),
            link.trim() != after.trim(),
            sanitize_url(&link),
            sanitize_url(&after),
        ));
        let _ = crate::task::dump_raw_body(
            "video_submit",
            &format!("shot={shot_id} hit={hit_key} link_direct=1"),
            &body.to_string(),
        );
    }

    // 情况二：异步，轮询任务
    if link.is_empty() {
        if task_id.is_empty() {
            return Err("视频通道既没有返回链接也没有返回任务 ID".into());
        }
        let poll_url = if teleai {
            teleai_task_url(&cfg.base_url, &task_id)
        } else {
            video_task_url(&cfg.base_url, &task_id)
        };
        let deadline = std::time::Instant::now() + Duration::from_secs(cfg.timeout_sec);
        // 取证日志②之三：进入轮询
        crate::storage::log_line(&format!(
            "视频进入轮询（镜头 {shot_id}）：任务号={task_id} 轮询URL={} 状态={last_status} 超时={}s 间隔=5s",
            sanitize_url(&poll_url),
            cfg.timeout_sec,
        ));
        // 轮询序号只服务于取证日志与原文落盘频次，不参与任何判定
        let mut poll_no: u32 = 0;
        loop {
            if std::time::Instant::now() >= deadline {
                crate::storage::log_line(&format!(
                    "视频轮询超时（镜头 {shot_id}）：任务号={task_id} 已轮询 {poll_no} 次 最后状态={last_status}"
                ));
                return Err(format!(
                    "视频任务轮询超时（{}s），任务号 {task_id}",
                    cfg.timeout_sec
                ));
            }
            tokio::time::sleep(Duration::from_secs(5)).await;
            poll_no += 1;
            let mut preq = client.get(&poll_url);
            if !cfg.api_key.is_empty() {
                preq = preq.bearer_auth(&cfg.api_key);
            }
            let pr = client.send(preq).await.map_err(|e| format!("轮询失败: {e}"))?;
            let pst = pr.status();
            let pb: Value = pr
                .json()
                .await
                .map_err(|e| format!("轮询响应解析失败（HTTP {pst}）: {e}"))?;
            last_status = pick_status(&pb);
            link = pick_video_link(&pb);
            // 取证日志②之四：轮询响应原文落盘（前 3 次 + 取到链接 + 失败态，避免 600s 超时刷出上百个文件）
            if poll_no <= 3 || !link.is_empty() || video_is_failed(&last_status) {
                let (dbg_key, _) = pick_video_link_hit(&pb);
                let _ = crate::task::dump_raw_body(
                    "video_poll",
                    &format!(
                        "shot={shot_id} poll_no={poll_no} http={pst} status={last_status} hit={}",
                        if dbg_key.is_empty() { "-".to_string() } else { dbg_key }
                    ),
                    &pb.to_string(),
                );
            }
            if !link.is_empty() {
                let (hit_key, _) = pick_video_link_hit(&pb);
                let after = if teleai {
                    teleai_abs_link(&cfg.base_url, &link)
                } else {
                    link.clone()
                };
                crate::storage::log_line(&format!(
                    "视频轮询取到链接（镜头 {shot_id}）：第 {poll_no} 次轮询 HTTP={pst} 状态={last_status} 命中字段={hit_key} 绝对地址={} 会被改写={} 原值={} → 改写后={}",
                    url_is_absolute(&link),
                    link.trim() != after.trim(),
                    sanitize_url(&link),
                    sanitize_url(&after),
                ));
            }
            if video_is_failed(&last_status) {
                let msg = pick_str(&pb, &["error", "message", "fail_reason", "reason"]);
                return Err(format!(
                    "视频任务失败（状态 {last_status}）{}",
                    if msg.is_empty() { String::new() } else { format!("：{msg}") }
                ));
            }
            if !link.is_empty() || video_is_done(&last_status) {
                if link.is_empty() {
                    crate::storage::log_line(&format!(
                        "视频任务已完成但没有返回链接（镜头 {shot_id}）：第 {poll_no} 次轮询 状态={last_status}"
                    ));
                    return Err(format!("视频任务已完成（{last_status}）但没有返回链接"));
                }
                break;
            }
        }
        if task_id.is_empty() {
            task_id = String::new();
        }
    }

    // 取证日志②之五：开始下载（改写前后对照：原链接 → teleai_abs_link 之后 → 实际 GET 的地址）
    let link_before_rewrite = link.clone();
    if teleai {
        link = teleai_abs_link(&cfg.base_url, &link);
    }
    crate::storage::log_line(&format!(
        "视频开始下载（镜头 {shot_id}）：teleai={teleai} 绝对地址={} 会被改写={} 原链接={} → 实际下载URL={}",
        url_is_absolute(&link_before_rewrite),
        link_before_rewrite.trim() != link.trim(),
        sanitize_url(&link_before_rewrite),
        sanitize_url(&link),
    ));
    let r = client
        .get(&link)
        .send()
        .await
        .map_err(|e| {
            crate::storage::log_line(&format!(
                "视频下载失败（镜头 {shot_id}）：传输层错误 {e}；下载URL={}",
                sanitize_url(&link)
            ));
            format!("下载视频失败: {e}（下载地址 {}）", sanitize_url(&link))
        })?;
    if !r.status().is_success() {
        let dl_status = r.status();
        crate::storage::log_line(&format!(
            "视频下载失败（镜头 {shot_id}）：HTTP {dl_status}；下载URL={}",
            sanitize_url(&link)
        ));
        return Err(format!(
            "下载视频失败: HTTP {dl_status}（下载地址 {}）",
            sanitize_url(&link)
        ));
    }
    let bytes = r.bytes().await.map_err(|e| format!("读取视频失败: {e}"))?.to_vec();
    if bytes.len() < 1024 {
        return Err(format!("下载到的视频过小（{} 字节），可能不是有效文件", bytes.len()));
    }

    let dir = data_root.join("assets").join("videos");
    fs::create_dir_all(&dir).map_err(|e| format!("创建视频目录失败: {e}"))?;
    let stem = format!("{}_{}", safe_name(shot_id.trim()), now_stamp());
    let file = dir.join(format!("{stem}.mp4"));
    let mut trim_note = String::new();
    if let Some(trim_to) = dur.trim_to {
        // G-19：通道下限/整数秒导致提交时长比镜头长 → 先落临时 raw，再裁到镜头时长作为最终产物
        let raw_dir = data_root.join("temp").join("video_raw");
        fs::create_dir_all(&raw_dir).map_err(|e| format!("创建视频临时目录失败: {e}"))?;
        let raw = raw_dir.join(format!("{stem}_raw.mp4"));
        fs::write(&raw, &bytes).map_err(|e| format!("写入视频失败: {e}"))?;
        match trim_video_to(&raw, &file, trim_to) {
            Ok(()) => {
                crate::storage::log_line(&format!(
                    "视频时长自适应（镜头 {shot_id}）：按通道提交 {}s，落盘裁剪到 {}s",
                    dur.request_sec, trim_to
                ));
            }
            Err(e) => {
                // 裁剪失败不吞掉视频：回退用未裁剪版本，并在结果/说明里写明
                fs::copy(&raw, &file)
                    .map_err(|e2| format!("裁剪视频失败（{e}），且回退写入失败：{e2}"))?;
                trim_note = format!("出片裁剪失败（{e}），保留通道原时长 {}s", dur.request_sec);
                crate::storage::log_line(&format!("视频裁剪失败（镜头 {shot_id}）：{e}，已回退原片"));
            }
        }
        // 临时原片只是裁剪中间产物：无论裁剪成功还是回退拷贝，最终产物都已落地，删掉避免长期占用磁盘
        let _ = fs::remove_file(&raw);
    } else {
        fs::write(&file, &bytes).map_err(|e| format!("写入视频失败: {e}"))?;
    }
    let path_str = file.to_string_lossy().to_string();

    // 产物分层（P3）：视频同样先进 shot_assets 候选；无当前采用时自动采用。
    let (asset_id, auto_adopted, version_no) = {
        let conn = store.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
        let shot = db::get_by_id(&conn, "shot", shot_id.trim())?;
        let current = shot.get("video_path").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
        let force_adopt = adopt.unwrap_or(false);
        let auto = !force_adopt && current.is_empty();
        // T0-2：视频记住「源静帧是哪一版」（size+mtime）——源图重出后视频即判过期
        let video_src_hash = shot
            .get("image_path")
            .and_then(|v| v.as_str())
            .and_then(crate::fingerprint::file_stamp_hash)
            .unwrap_or_default();
        let row = db::upsert(
            &conn,
            "shot_assets",
            &json!({
                "shot_id": shot_id.trim(),
                "kind": "video",
                "path": path_str,
                "task_id": task_id,
                "adopted": if auto || force_adopt { 1 } else { 0 },
                "prompt": final_prompt,
                "params_snapshot": json!({
                    "provider": cfg.name,
                    "model": cfg.model,
                    "duration_sec": dur.request_sec,
                    "duration_desired_sec": dur.desired_sec,
                    "duration_trimmed_sec": dur.trim_to,
                    "ratio": ratio,
                    "status": last_status,
                    "frame_mode": frame_mode,
                    "frames_sent": frames_sent,
                    "frames": crate::videoframe::frame_plan_json(&frames),
                }).to_string(),
            }),
        )?;
        let aid = row.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
        // P5-c：视频自带音轨时把这一镜标成 video_native（合成时保留原音、不混 TTS）
        let (_, _, v_acodec, _) = probe_media(&file);
        let native_audio = !v_acodec.trim().is_empty();
        if auto {
            db::upsert(
                &conn,
                "shot",
                &json!({
                    "id": shot_id.trim(),
                    "video_path": path_str,
                    "status": "video",
                    // 回写镜头自己的目标时长（不是通道提交秒数），分镜表/成片/视频三者口径一致
                    "duration_sec": dur.desired_sec,
                    "audio_source": if native_audio { "video_native" } else { "tts" },
                }),
            )?;
        }
        if !video_src_hash.is_empty() {
            let _ = db::upsert(
                &conn,
                "shot",
                &json!({ "id": shot_id.trim(), "video_source_hash": video_src_hash }),
            );
        }
        let candidates = db::list(&conn, "shot_assets", Some("shot_id"), Some(shot_id.trim()))?;
        (aid, auto || force_adopt, candidates.len() as i64)
    };

    // 显式重出视频：复用 adopt_asset_db（同 kind 唯一 + 更新 shot.video_path），在释放数据库锁之后调用
    if adopt.unwrap_or(false) && !asset_id.is_empty() {
        match adopt_asset_db(store, &asset_id) {
            Ok(v) => crate::applog::event(
                "video.adopt",
                "单镜重出已覆盖当前视频",
                &format!("asset_id={asset_id} path={}", v["path"].as_str().unwrap_or("-")),
            ),
            Err(e) => crate::applog::event("video.adopt_failed", "覆盖当前视频失败", &e),
        }
    }

    Ok(json!({
        "ok": true,
        "path": path_str,
        "asset_id": asset_id,
        "adopted": auto_adopted,
        "version_no": version_no,
        "provider": cfg.name,
        "model": cfg.model,
        "prompt": final_prompt,
        "bytes": bytes.len(),
        "task_id": task_id,
        "task_status": last_status,
        "latency_ms": started.elapsed().as_millis() as u64,
        // 一致性口径：reference_images = 真把参考图/首尾帧喂进去了；text_only = 只靠提示词
        "reference_mode": if ref_used > 0 || !frames_sent.is_empty() { "reference_images" } else { "text_only" },
        "reference_images": ref_used.max(frames_sent.len()),
        "reference_note": ref_note,
        // G-19：本地首/尾帧的取材与送达方式、时长自适应明细
        "frame_mode": frame_mode,
        "frames_sent": frames_sent,
        "frames": crate::videoframe::frame_plan_json(&frames),
        "duration": dur.json(),
        "ratio": ratio,
        "duration_note": if trim_note.is_empty() {
            dur.note.clone()
        } else if dur.note.is_empty() {
            trim_note.clone()
        } else {
            format!("{}；{}", dur.note, trim_note)
        },
    }))
}

/// G-19：把下载到的视频裁到镜头时长（先无损切；时长偏得多或失败再重编码兜底）。
fn trim_video_to(input: &Path, output: &Path, secs: f64) -> Result<(), String> {
    if !(secs.is_finite() && secs > 0.0) {
        return Err("裁剪时长不合法".into());
    }
    let target = format!("{secs:.3}");
    let in_s = input.to_string_lossy().to_string();
    let out_s = output.to_string_lossy().to_string();
    let run = |extra: &[&str]| -> Result<(), String> {
        let mut cmd = Command::new(ffmpeg_bin());
        cmd.args(["-y", "-hide_banner", "-loglevel", "error", "-i", &in_s, "-t", &target]);
        cmd.args(extra);
        cmd.arg(&out_s);
        let out = cmd.output().map_err(|e| format!("无法启动 ffmpeg：{e}"))?;
        if out.status.success()
            && output.exists()
            && output.metadata().map(|m| m.len() > 512).unwrap_or(false)
        {
            Ok(())
        } else {
            let tail: String = String::from_utf8_lossy(&out.stderr)
                .lines()
                .rev()
                .take(3)
                .collect::<Vec<_>>()
                .join(" | ");
            Err(format!(
                "ffmpeg 裁剪失败：{}",
                if tail.trim().is_empty() { "无输出".to_string() } else { tail }
            ))
        }
    };
    if run(&["-c", "copy", "-avoid_negative_ts", "make_zero", "-movflags", "+faststart"]).is_ok() {
        let (_, _, _, got) = probe_media(output);
        if got > 0.0 && (got - secs).abs() <= 0.4 {
            return Ok(());
        }
    }
    run(&[
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "26", "-c:a", "aac", "-b:a", "96k",
        "-movflags", "+faststart",
    ])
}

#[cfg(test)]
mod live_tts {
    use super::*;
    use crate::db::{self, Db};
    use std::path::PathBuf;
    use std::sync::Mutex;

    /// 真实通道验证：真的调电信 Xing 实时合成、真的落盘、真的写回 shot。
    /// 默认 ignore（会消耗真实额度和费用），只在这条命令下跑：
    ///   F2_LIVE_TTS_DB=<库路径> F2_LIVE_TTS_ROOT=<数据根> \
    ///   cargo test --bins live_tts_writes_audio_path_to_shot -- --ignored --nocapture
    #[tokio::test]
    #[ignore]
    async fn live_tts_writes_audio_path_to_shot() {
        let db_path = std::env::var("F2_LIVE_TTS_DB").expect("需要 F2_LIVE_TTS_DB");
        let root = PathBuf::from(std::env::var("F2_LIVE_TTS_ROOT").expect("需要 F2_LIVE_TTS_ROOT"));

        // db::open 内含 ensure_columns，等于走一遍"老库自动补列"
        let conn = db::open(std::path::Path::new(&db_path)).expect("打开真实库失败");
        let shot_id = match std::env::var("F2_LIVE_TTS_SHOT") {
            Ok(v) if !v.trim().is_empty() => v.trim().to_string(),
            _ => {
                let rows = db::list(&conn, "shot", None, None).expect("读取 shot 失败");
                rows.iter()
                    .find(|r| {
                        r.get("dialogue")
                            .and_then(|v| v.as_str())
                            .map(|s| !s.trim().is_empty())
                            .unwrap_or(false)
                    })
                    .and_then(|r| r.get("id").and_then(|v| v.as_str()).map(|s| s.to_string()))
                    .expect("库里没有带台词的镜头")
            }
        };
        let before = db::get_by_id(&conn, "shot", &shot_id).expect("读镜头失败");
        println!(
            "配音前：index_no={} dialogue={:?} audio_path={}",
            before.get("index_no").cloned().unwrap_or(Value::Null),
            before.get("dialogue").and_then(|v| v.as_str()).unwrap_or(""),
            before.get("audio_path").cloned().unwrap_or(Value::Null)
        );

        let store = Db(Mutex::new(conn));
        let out = tts_generate_core(&store, &root, Some(shot_id.clone()), None, None, None, None)
            .await
            .expect("真实配音调用失败");
        println!("tts_generate 返回：{}", serde_json::to_string_pretty(&out).unwrap());

        let path = out.get("audio_path").and_then(|v| v.as_str()).expect("返回里没有 audio_path");
        let meta = fs::metadata(path).expect("音频文件不存在");
        assert!(meta.len() > 0, "音频文件是空的");
        let dur = out.get("audio_duration").and_then(|v| v.as_f64());
        println!("落盘：{path}（{} 字节，时长 {:?}）", meta.len(), dur);

        // 重新打开库，模拟重启后读回
        let conn2 = db::open(std::path::Path::new(&db_path)).expect("重开库失败");
        let after = db::get_by_id(&conn2, "shot", &shot_id).expect("读镜头失败");
        let db_path_val = after.get("audio_path").and_then(|v| v.as_str()).unwrap_or("");
        let db_dur = after.get("audio_duration").and_then(|v| v.as_f64());
        println!("重启后读回：audio_path={db_path_val} audio_duration={db_dur:?}");
        assert_eq!(db_path_val, path, "库里的 audio_path 和落盘路径不一致");
        assert_eq!(db_dur, dur, "库里的 audio_duration 和返回值不一致");
        assert!(std::path::Path::new(db_path_val).exists(), "库里的路径指向的文件不存在");
        // 时长口径一致：配音完成后 duration_sec 必须回写成分片口径（含 0.15s 留白）
        let want_dur = (shot_compose_duration(Some(db_dur.unwrap_or(0.0)), 0.0) * 100.0).round() / 100.0;
        let db_shot_dur = after.get("duration_sec").and_then(|v| v.as_f64());
        println!("重启后读回：duration_sec={db_shot_dur:?}（口径应为 {want_dur}）");
        assert_eq!(
            db_shot_dur.map(|d| (d * 100.0).round() / 100.0),
            Some(want_dur),
            "duration_sec 没按配音口径回写"
        );
        // 重配音会替换旧音频：返回里要给出旧文件是否已删（未被其它镜头引用才删）
        println!(
            "旧音频清理：replaced_audio_removed={:?}",
            out.get("replaced_audio_removed").cloned().unwrap_or(Value::Null)
        );
        // 孤儿清理必须幂等：连跑两次结果一致，且不会动仍被引用的文件
        let dry1 = cleanup_orphan_audio(&store, &root, true).expect("孤儿体检失败");
        let dry2 = cleanup_orphan_audio(&store, &root, true).expect("孤儿体检二次失败");
        println!("孤儿体检：{} / {}", serde_json::to_string(&dry1).unwrap(), serde_json::to_string(&dry2).unwrap());
        assert_eq!(dry1.get("orphans"), dry2.get("orphans"), "孤儿体检不幂等");
    }
}

#[cfg(test)]
mod audio_duration_tests {
    use super::*;

    /// MPEG1 Layer III / 128kbps / 44100Hz / 立体声 的一帧头
    fn mpeg1_l3_frame(len: usize) -> Vec<u8> {
        let mut f = vec![0xFF, 0xFB, 0x90, 0x00];
        f.resize(len, 0);
        f
    }

    #[test]
    fn estimates_cbr_mp3_duration_from_frame_header() {
        // 10 帧 × 417 字节，128kbps → 4170*8/128000 ≈ 0.26s
        let mut bytes = Vec::new();
        for _ in 0..10 {
            bytes.extend(mpeg1_l3_frame(417));
        }
        let d = estimate_mp3_duration(&bytes).expect("应能算出时长");
        assert!((d - 0.26).abs() < 0.02, "算出的时长不对: {d}");
    }

    #[test]
    fn uses_xing_frame_count_when_present() {
        // 构造带 Xing 帧数的帧：100 帧 × 1152 / 44100 ≈ 2.61s
        let mut bytes = mpeg1_l3_frame(417);
        let tag = 4 + 32;
        bytes[tag..tag + 4].copy_from_slice(b"Xing");
        bytes[tag + 4..tag + 8].copy_from_slice(&1u32.to_be_bytes());
        bytes[tag + 8..tag + 12].copy_from_slice(&100u32.to_be_bytes());
        let d = estimate_mp3_duration(&bytes).expect("应能算出时长");
        assert!((d - 2.61).abs() < 0.02, "Xing 帧数算出的时长不对: {d}");
    }

    #[test]
    fn skips_id3_tag_before_looking_for_frame() {
        let mut bytes = b"ID3\x04\x00\x00\x00\x00\x00\x0a".to_vec();
        bytes.extend(vec![0u8; 10]);
        for _ in 0..10 {
            bytes.extend(mpeg1_l3_frame(417));
        }
        let d = estimate_mp3_duration(&bytes).expect("应能算出时长");
        assert!((d - 0.26).abs() < 0.02, "带 ID3 头时算出的时长不对: {d}");
    }

    #[test]
    fn returns_none_for_non_mp3_bytes() {
        assert!(estimate_mp3_duration(b"not an mp3 at all").is_none());
    }
}

#[cfg(test)]
mod voice_tests {
    use super::*;

    #[test]
    fn explicit_voice_wins_over_provider_model() {
        assert_eq!(resolve_voice(Some("  alex  "), "yixiaoling"), "alex");
    }

    #[test]
    fn falls_back_to_provider_model_then_official_default() {
        assert_eq!(resolve_voice(None, "xiaoyi"), "xiaoyi");
        assert_eq!(resolve_voice(Some("   "), "  "), "yixiaoling");
        assert_eq!(resolve_voice(None, ""), "yixiaoling");
    }
}

#[cfg(test)]
mod timeline_tests {
    use super::*;

    /// 配音镜头：audio_duration + 0.15 留白；无配音：clamp 到 12s；都要落在 0.5s 下限内
    #[test]
    fn shot_duration_matches_compose_rule() {
        assert!((shot_compose_duration(Some(2.99), 5.0) - 3.14).abs() < 1e-9);
        assert!((shot_compose_duration(Some(0.1), 5.0) - 0.5).abs() < 1e-9);
        assert!((shot_compose_duration(Some(29.99), 5.0) - 30.0).abs() < 1e-9);
        assert!((shot_compose_duration(None, 5.0) - 5.0).abs() < 1e-9);
        assert!((shot_compose_duration(None, 99.0) - 12.0).abs() < 1e-9);
        assert!((shot_compose_duration(Some(0.0), 3.0) - 3.0).abs() < 1e-9);
    }

    /// 叠化后总时长 = Σ时长 − fade×(n−1)，起点逐段少一个 fade；单段/超短段回落硬切
    #[test]
    fn fade_total_and_starts_subtract_overlap() {
        let lens = vec![3.0, 4.0, 2.5];
        let fade = fade_seconds(&lens);
        assert!((fade - 0.5).abs() < 1e-9);
        assert!((fade_total(&lens, fade) - (9.5 - 0.5 * 2.0)).abs() < 1e-9);
        let starts = shot_starts(&lens, fade);
        assert!((starts[0] - 0.0).abs() < 1e-9);
        assert!((starts[1] - 2.5).abs() < 1e-9);
        assert!((starts[2] - 6.0).abs() < 1e-9);
        // 硬切时退化为前缀和
        let cut = shot_starts(&lens, 0.0);
        assert!((cut[1] - 3.0).abs() < 1e-9);
        assert!((cut[2] - 7.0).abs() < 1e-9);
        // 单段不成转场；段太短（<0.25s → 40% 不足 0.1s）也不做叠化
        assert_eq!(fade_seconds(&[3.0]), 0.0);
        assert_eq!(fade_seconds(&[0.2, 5.0]), 0.0);
        assert!((fade_total(&lens, 0.0) - 9.5).abs() < 1e-9);
    }

    /// 逐接缝覆盖值必须真的生效：Single(0.35) 的接缝用 0.35，且 total 相应少 0.35
    #[test]
    fn boundary_fades_uses_per_shot_override() {
        let lens = vec![3.0, 4.0];
        let per = vec![None, Some(0.35)];
        let fades = boundary_fades(&lens, &per, true);
        assert_eq!(fades.len(), 2, "接缝数应与镜头数一致（首个恒 0）");
        assert_eq!(fades[0], 0.0, "第一镜没有入点接缝");
        assert!((fades[1] - 0.35).abs() < 1e-9, "逐镜 0.35 必须压过自动值：{fades:?}");
        let (starts, total) = starts_from_fades(&lens, &fades);
        assert!((starts[1] - 2.65).abs() < 1e-9);
        assert!((total - 6.65).abs() < 1e-9, "total 应等于 Σlens − Σfades = 7 − 0.35");
    }

    /// 自动模式（per 全 None + default_fade）必须与旧 fade_seconds / shot_starts / fade_total 等价
    #[test]
    fn boundary_fades_auto_matches_legacy_fade() {
        let lens = vec![3.0, 4.0, 2.5];
        let per = vec![None, None, None];
        let fades = boundary_fades(&lens, &per, true);
        let old_fade = fade_seconds(&lens);
        assert!((old_fade - 0.5).abs() < 1e-9);
        assert!((fades[1] - old_fade).abs() < 1e-9);
        assert!((fades[2] - old_fade).abs() < 1e-9);
        let (starts, total) = starts_from_fades(&lens, &fades);
        let old_starts = shot_starts(&lens, old_fade);
        for (a, b) in starts.iter().zip(old_starts.iter()) {
            assert!((a - b).abs() < 1e-9, "自动模式起点必须与旧逻辑一致：{starts:?} vs {old_starts:?}");
        }
        assert!((total - fade_total(&lens, old_fade)).abs() < 1e-9);
        // 相邻两镜更短的那对会得到更小的值（旧逻辑是全局最短镜一刀切）
        let fades2 = boundary_fades(&[2.0, 8.0, 1.2], &[None, None, None], true);
        assert!((fades2[1] - 0.5).abs() < 1e-9, "2s/8s 接缝取 0.5 上限");
        assert!(
            (fades2[2] - 0.48).abs() < 1e-9,
            "1.2s 参与时按 1.2×40% = 0.48（不是旧逻辑的全局 0.5）：{fades2:?}"
        );
    }

    /// 逐镜值超过「相邻较短镜 40%」时必须被夹紧，否则 xfade 会吃掉整镜
    #[test]
    fn boundary_fades_clamps_override_to_shortest_neighbor() {
        let fades = boundary_fades(&[3.0, 4.0], &[None, Some(2.0)], false);
        assert!((fades[1] - 1.2).abs() < 1e-9, "2.0 应夹到 min(3,4)×40% = 1.2：{fades:?}");
        let fades = boundary_fades(&[3.0, 1.0], &[None, Some(2.0)], false);
        assert!((fades[1] - 0.4).abs() < 1e-9, "后镜只有 1s → 上限 0.4：{fades:?}");
        // 负数/零覆盖值视为硬切
        let fades = boundary_fades(&[3.0, 4.0], &[None, Some(0.0)], true);
        assert_eq!(fades[1], 0.0, "0 覆盖值必须压过 default_fade=true");
        let fades = boundary_fades(&[3.0, 4.0], &[None, Some(-1.0)], true);
        assert_eq!(fades[1], 0.0);
    }

    /// 混合 cut 与 fade：某接缝 0、其余非 0 时，starts 仍逐接缝扣减，total = Σlens − Σfades
    #[test]
    fn boundary_fades_mixed_cut_and_fade_timeline() {
        let lens = vec![3.0, 4.0, 2.5];
        // 接缝1 = 0.5 叠化，接缝2 = 0 硬切
        let fades = boundary_fades(&lens, &[None, Some(0.5), Some(0.0)], false);
        assert!((fades[1] - 0.5).abs() < 1e-9);
        assert_eq!(fades[2], 0.0);
        let (starts, total) = starts_from_fades(&lens, &fades);
        assert!((starts[0]).abs() < 1e-9);
        assert!((starts[1] - 2.5).abs() < 1e-9, "3 − 0.5 = 2.5");
        assert!((starts[2] - 6.5).abs() < 1e-9, "2.5 + 4 − 0 = 6.5");
        assert!((total - 9.0).abs() < 1e-9, "9.5 − (0.5 + 0) = 9.0");
        // 反向：接缝1 硬切、接缝2 叠化
        let fades = boundary_fades(&lens, &[None, Some(0.0), Some(0.5)], false);
        let (starts, total) = starts_from_fades(&lens, &fades);
        assert!((starts[1] - 3.0).abs() < 1e-9);
        assert!((starts[2] - 6.5).abs() < 1e-9, "3 + 4 − 0.5 = 6.5");
        assert!((total - 9.0).abs() < 1e-9);
    }

    /// 全硬切必须退化为前缀和（与改造前 cut 分支完全一致，回归底线）
    #[test]
    fn boundary_fades_all_cut_degrades_to_prefix_sum() {
        let lens = vec![3.0, 4.0, 2.5];
        let per = vec![None, Some(0.0), Some(0.0)];
        let fades = boundary_fades(&lens, &per, true);
        assert_eq!(fades, vec![0.0, 0.0, 0.0], "default_fade=true 也被逐镜 cut 压掉");
        let (starts, total) = starts_from_fades(&lens, &fades);
        assert!((starts[0]).abs() < 1e-9);
        assert!((starts[1] - 3.0).abs() < 1e-9);
        assert!((starts[2] - 7.0).abs() < 1e-9);
        assert!((total - 9.5).abs() < 1e-9);
        // 与旧硬切口径逐值一致
        let old = shot_starts(&lens, 0.0);
        for (a, b) in starts.iter().zip(old.iter()) {
            assert!((a - b).abs() < 1e-9);
        }
    }

    /// 超短镜（0.2s）：40% 不足 0.1s，接缝必须归 0 走硬切，不能算出 0.05 这种非法叠化
    #[test]
    fn boundary_fades_sub_100ms_seam_collapses_to_cut() {
        for default_fade in [true, false] {
            let fades = boundary_fades(&[0.2, 5.0], &[None, None], default_fade);
            assert_eq!(fades[1], 0.0, "0.2×40% = 0.08 < 0.1 必须归 0（default_fade={default_fade}）");
            let fades = boundary_fades(&[0.2, 5.0], &[None, Some(0.3)], default_fade);
            assert_eq!(fades[1], 0.0, "覆盖值也要过 <0.1 归 0 的闸");
        }
        // 0.5s 镜：0.5×40% = 0.2，是合法叠化（不归 0）
        let fades = boundary_fades(&[0.5, 5.0], &[None, None], true);
        assert!((fades[1] - 0.2).abs() < 1e-9, "0.5s 镜的接缝应为 0.2：{fades:?}");
    }

    /// per 长度与 lens 不符时不能 panic（前端老数据可能只有部分字段），缺的按「自动」补齐
    #[test]
    fn boundary_fades_tolerates_mismatched_per_len() {
        let lens = vec![3.0, 4.0, 2.5];
        // 短的 per：只有接缝1 有位（[0] 是首镜占位），接缝2 缺位当自动（default_fade=true → 0.5）
        let fades = boundary_fades(&lens, &[None, Some(0.35)], true);
        assert_eq!(fades.len(), 3, "输出长度必须跟随 lens");
        assert!((fades[1] - 0.35).abs() < 1e-9, "接缝1 取 per[1] = 0.35");
        assert!((fades[2] - 0.5).abs() < 1e-9, "接缝2 缺位 → 自动 0.5：{fades:?}");
        // 长的 per 多余位忽略
        let fades = boundary_fades(&lens, &[None, Some(0.4), Some(0.4), Some(0.4)], false);
        assert_eq!(fades.len(), 3);
        assert!((fades[1] - 0.4).abs() < 1e-9);
        assert!((fades[2] - 0.4).abs() < 1e-9);
        // 空 lens / 单镜不得 panic
        assert!(boundary_fades(&[], &[], true).is_empty());
        assert_eq!(boundary_fades(&[3.0], &[None], true), vec![0.0]);
        let (starts, total) = starts_from_fades(&[], &[]);
        assert!(starts.is_empty());
        assert_eq!(total, 0.0);
        let (starts, total) = starts_from_fades(&[3.0], &[0.0]);
        assert_eq!(starts, vec![0.0]);
        assert!((total - 3.0).abs() < 1e-9);
        // 非法值（NaN / 负数镜头）不能把时间轴搞崩
        let (starts, total) = starts_from_fades(&[f64::NAN, 2.0], &[0.0, 0.5]);
        assert!(total.is_finite(), "total 必须有限：{total}");
        assert!(starts.iter().all(|s| s.is_finite()));
    }

    /// 防御性夹紧：单处接缝最多吃掉上一镜 90%，保证 starts 单调不倒退
    #[test]
    fn clamp_fades_keeps_timeline_monotonic() {
        let lens = vec![1.0, 1.0, 1.0];
        let clamped = clamp_fades(&lens, &[0.0, 5.0, 5.0]);
        assert!((clamped[1] - 0.9).abs() < 1e-9);
        assert!((clamped[2] - 0.9).abs() < 1e-9);
        let (starts, _) = starts_from_fades(&lens, &[0.0, 5.0, 5.0]);
        for w in starts.windows(2) {
            assert!(w[1] >= w[0], "起点必须单调不倒退：{starts:?}");
        }
        // 首元素恒 0，长度补到 lens 长度
        let out = clamp_fades(&[2.0, 3.0], &[9.0]);
        assert_eq!(out, vec![0.0, 0.0]);
    }


    /// ass 头部样式必须和 SUBTITLE_STYLE 语义对齐（白字 / 黑边 2px / 底部居中 / MarginV 64 / 雅黑 20）
    #[test]
    fn ass_header_carries_same_style_as_srt() {
        // 第三个字段是「时长」不是「结束时间」，end = start + dur；第 4 字段是样式名
        let cues = vec![
            ("第一句".to_string(), 0.0, 2.5, "Default".to_string()),
            ("第二句".to_string(), 3.14, 3.14, "Default".to_string()),
        ];
        let ass = build_ass_text(&cues);
        assert!(ass.contains("[Script Info]"));
        assert!(ass.contains("ScriptType: v4.00+"));
        assert!(ass.contains("Microsoft YaHei"));
        assert!(ass.contains("&H00FFFFFF"));
        assert!(ass.contains("&H80000000"));
        assert!(ass.contains(",1,2,0,2,24,24,64,1"), "样式行与 SUBTITLE_STYLE 语义不一致：{ass}");
        assert!(ass.contains("Dialogue: 0,0:00:00.00,0:00:02.50,Default,,0,0,0,,第一句"));
        assert!(ass.contains("Dialogue: 0,0:00:03.14,0:00:06.28,Default,,0,0,0,,第二句"));
        assert_eq!(ass_time(3661.5), "1:01:01.50");
    }

    /// 解析 srt 正文兜底成 ass cue：序号行/Tag 行都要跳过，时间码带逗号也要认
    #[test]
    fn parse_srt_falls_back_to_cues() {
        let srt = "1\n00:00:00,000 --> 00:00:02,500\n第一句\n\n2\n00:00:03,140 --> 00:00:06,280\n第二句\n第二行\n";
        let cues = parse_srt_cues(srt);
        assert_eq!(cues.len(), 2);
        assert_eq!(cues[0].0, "第一句");
        assert!(cues[0].1.abs() < 1e-9);
        assert!((cues[0].2 - 2.5).abs() < 1e-9);
        assert_eq!(cues[1].0, "第二句\n第二行");
        assert!((cues[1].1 - 3.14).abs() < 1e-6);
        assert!((cues[1].2 - 3.14).abs() < 1e-6);
        assert!(parse_srt_cues("").is_empty());
    }

    /// build_ass_text 必须为每条 cue 写入自己的样式名，且样式头含 Default/Large/Top 三套定义
    #[test]
    fn ass_text_per_cue_style_and_hide() {
        let styles = ass_styles_block();
        assert!(styles.contains("Style: Default,Microsoft YaHei,20,"));
        assert!(styles.contains("Style: Large,Microsoft YaHei,26,"));
        assert!(styles.contains("Style: Top,Microsoft YaHei,20,"), "Top 样式必须存在：{styles}");
        // Alignment=8 / MarginV=40 是顶部样式的关键语义
        assert!(styles.contains(",1,2,0,8,24,24,40,1"), "Top 样式须顶部居中：{styles}");

        let cues = vec![
            ("常规台词".to_string(), 0.0, 2.0, "Default".to_string()),
            ("放大台词".to_string(), 2.0, 1.5, "Large".to_string()),
            ("顶部台词".to_string(), 3.5, 1.5, "Top".to_string()),
        ];
        let ass = build_ass_text(&cues);
        let dialogues: Vec<&str> = ass.lines().filter(|l| l.starts_with("Dialogue:")).collect();
        assert_eq!(dialogues.len(), 3, "每条 cue 一行 Dialogue：{ass}");
        assert!(dialogues[0].contains(",Default,,0,0,0,,常规台词"), "{}", dialogues[0]);
        assert!(dialogues[1].contains(",Large,,0,0,0,,放大台词"), "{}", dialogues[1]);
        assert!(dialogues[2].contains(",Top,,0,0,0,,顶部台词"), "{}", dialogues[2]);
        // 空样式回落 Default
        let blank = build_ass_text(&[("空样式".to_string(), 0.0, 1.0, String::new())]);
        assert!(blank.contains("Dialogue: 0,0:00:00.00,0:00:01.00,Default,,0,0,0,,空样式"));
    }

    /// 逐镜音效床：两个镜头（1 个带 sfx）必须生成 adelay + amix 图，
    /// 输入编号从 base_idx 正确推进，并且无音效时完全不生成指令（等价改造前）。
    #[test]
    fn sfx_bed_mix_graph_built() {
        fn seg_with(sfx: Option<PathBuf>, vol: f64) -> ComposeSeg {
            ComposeSeg {
                src: PathBuf::from("x.mp4"),
                is_video: true,
                dur: 3.0,
                idx: 1,
                audio: None,
                audio_source: "none".to_string(),
                text: String::new(),
                transition: None,
                transition_sec: None,
                subtitle_mode: "show".to_string(),
                sfx,
                sfx_volume: vol,
            }
        }
        let segs = vec![
            seg_with(Some(PathBuf::from("a.wav")), 0.8),
            seg_with(None, 1.0),
            seg_with(Some(PathBuf::from("b.wav")), 1.2),
        ];
        let starts = vec![0.0, 3.0, 6.0];
        let bed = sfx_bed_parts(&segs, &starts, 7, 9.0);
        assert!(bed.has_sfx);
        assert_eq!(bed.inputs.len(), 2, "两处音效各追加一个 -i 输入");
        assert_eq!(bed.inputs[0][1], "a.wav");
        assert_eq!(bed.inputs[1][1], "b.wav");
        let graph = bed.parts.concat();
        assert!(graph.contains("anullsrc=channel_layout=stereo:sample_rate=48000"));
        assert!(graph.contains("[7:a]aresample=48000"), "首处音效输入索引=base_idx=7：{graph}");
        assert!(graph.contains("adelay=delays=0:all=1"), "首镜起点 0ms：{graph}");
        assert!(graph.contains("[8:a]aresample=48000"), "第二处音效（第三镜）=base_idx+1=8，跳过无音效镜后索引仍连续：{graph}");
        assert!(graph.contains("adelay=delays=6000:all=1"), "第三镜起点 6s=6000ms：{graph}");
        assert!(graph.contains("volume=0.800"), "音量按 shot 写入：{graph}");
        assert!(graph.contains("volume=1.200"), "音量按 shot 写入：{graph}");
        assert!(graph.contains("[sfxbase][sfx0][sfx2]amix=inputs=3:duration=longest:normalize=0[sfxbed]"), "静音轨 + 两处音效 3 路下混：{graph}");

        // 无音效：完全跳过，图与改造前等价
        let none = vec![seg_with(None, 1.0), seg_with(None, 1.0)];
        let empty = sfx_bed_parts(&none, &[0.0, 3.0], 5, 6.0);
        assert!(!empty.has_sfx);
        assert!(empty.inputs.is_empty());
        assert!(empty.parts.is_empty());
    }

    /// 混合 0/非 0 接缝：xfade 的 offset 用 starts[i] 精确推进；acrossfade 逐接缝 d 同步
    #[test]
    fn mixed_seam_chains_keep_video_and_audio_in_sync() {
        // 三镜 3/4/2.5s：接缝1=0.5、接缝2=0（硬切），starts=[0, 2.5, 6.5]
        let fades = vec![0.0, 0.5, 0.0];
        let (starts, _total) = starts_from_fades(&[3.0, 4.0, 2.5], &fades);
        let vf = xfade_chain_parts(3, &fades, &starts);
        assert_eq!(vf.len(), 2);
        assert!(vf[0].contains("duration=0.50:offset=2.500"));
        assert!(vf[1].contains("duration=0.00:offset=6.500"), "第二处硬切 d=0，offset 仍是 6.5：{}", vf[1]);
        let af = acrossfade_chain_parts(3, &fades);
        assert_eq!(af.len(), 2);
        assert!(af[0].contains("d=0.50"));
        assert!(af[1].contains("d=0.00"), "音频第二处也必须是硬切 d=0：{}", af[1]);
        // 单镜 / 零镜不得 panic、不得产出任何链
        assert!(xfade_chain_parts(1, &[0.0], &[0.0]).is_empty());
        assert!(acrossfade_chain_parts(1, &[0.0]).is_empty());
    }

    /// fades[0] 恒为 0，不能取最小接缝判断是否走 xfade（否则逐镜叠化全变死代码）
    #[test]
    fn fades_need_xfade_ignores_first_seam() {
        assert!(!fades_need_xfade(&[]));
        assert!(!fades_need_xfade(&[0.0]));
        assert!(!fades_need_xfade(&[0.0, 0.0, 0.0]));
        // 首镜永远没有入点接缝：只看后续接缝有没有 >0
        assert!(fades_need_xfade(&[0.0, 0.5]));
        assert!(fades_need_xfade(&[0.0, 0.0, 0.35, 0.0]));
        assert!(!fades_need_xfade(&[0.5]), "单镜的 fades[0] 不是真实接缝");
    }
}

#[cfg(test)]
mod live_compose {
    use super::*;
    use crate::db::{self, Db};
    use std::path::{Path, PathBuf};
    use std::sync::Mutex;

    fn srt_time(sec: f64) -> String {
        let ms = (sec.max(0.0) * 1000.0).round() as i64;
        let h = ms / 3_600_000;
        let m = (ms % 3_600_000) / 60_000;
        let s = (ms % 60_000) / 1000;
        let r = ms % 1000;
        format!("{h:02}:{m:02}:{s:02},{r:03}")
    }

    fn exists_in(row: &Value, key: &str) -> bool {
        row.get(key)
            .and_then(|v| v.as_str())
            .map(|x| !x.trim().is_empty() && Path::new(x).exists())
            .unwrap_or(false)
    }

    fn load_shots(store: &Db, eid: &str) -> Vec<Value> {
        let conn = store.0.lock().expect("数据库锁失败");
        let mut shots = db::list(&conn, "shot", Some("episode_id"), Some(eid)).expect("读 shot 失败");
        shots.sort_by_key(|s| s.get("index_no").and_then(|v| v.as_f64()).unwrap_or(0.0) as i64);
        shots
    }

    /// 真实成片验证：真跑 ffmpeg 合成，ffprobe 复核 h264+aac 两路流、时长与音量。
    /// 默认 ignore（会补一条真实配音并消耗额度），只在这条命令下跑：
    ///   F2_LIVE_COMPOSE_DB=<库路径> F2_LIVE_COMPOSE_ROOT=<数据根> \
    ///   cargo test --bins live_compose_produces_av_mp4 -- --ignored --nocapture
    #[tokio::test]
    #[ignore]
    async fn live_compose_produces_av_mp4() {
        let db_path = std::env::var("F2_LIVE_COMPOSE_DB").expect("需要 F2_LIVE_COMPOSE_DB");
        let root = PathBuf::from(std::env::var("F2_LIVE_COMPOSE_ROOT").expect("需要 F2_LIVE_COMPOSE_ROOT"));
        let conn = db::open(Path::new(&db_path)).expect("打开真实库失败");
        let episodes = db::list(&conn, "episode", None, None).expect("读 episode 失败");
        let eid = match std::env::var("F2_LIVE_COMPOSE_EP") {
            Ok(v) if !v.trim().is_empty() => v.trim().to_string(),
            _ => episodes
                .iter()
                .find_map(|e| e.get("id").and_then(|v| v.as_str()).map(|s| s.to_string()))
                .expect("库里没有剧集"),
        };
        let store = Db(Mutex::new(conn));

        // 给第一个"有素材但没配音"的镜头补一条真实配音，保证成片里有真人声
        let line = std::env::var("F2_LIVE_COMPOSE_LINE").unwrap_or_else(|_| "林渡：这单送不到，我今天白跑。".into());
        let target = load_shots(&store, &eid)
            .into_iter()
            .find(|s| (exists_in(s, "image_path") || exists_in(s, "video_path")) && !exists_in(s, "audio_path"));
        if let Some(t) = target {
            let sid = t.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
            match tts_generate_core(&store, &root, Some(sid.clone()), Some(line.clone()), None, None, None).await {
                Ok(r) => println!("补配音：shot={sid} -> {}", serde_json::to_string(&r).unwrap()),
                Err(e) => println!("补配音失败（继续用现有配音跑合成）：{e}"),
            }
        }

        // 字幕时间轴按实际参与合成的镜头时长累加（有配音按配音时长反推）
        let shots = load_shots(&store, &eid);
        let transition = std::env::var("F2_LIVE_COMPOSE_TRANSITION").unwrap_or_else(|_| "cut".into());
        let style = std::env::var("F2_LIVE_COMPOSE_SUBTITLE_STYLE").unwrap_or_else(|_| "srt".into());
        let mut cursor = 0.0f64;
        let mut srt = String::new();
        let mut n = 1;
        let mut lens: Vec<f64> = Vec::new();
        for s in &shots {
            if !(exists_in(s, "image_path") || exists_in(s, "video_path")) {
                continue;
            }
            let adur = s.get("audio_duration").and_then(|v| v.as_f64());
            let has_audio = exists_in(s, "audio_path");
            let dur = shot_compose_duration(if has_audio { adur } else { None }, s.get("duration_sec").and_then(|v| v.as_f64()).unwrap_or(3.0));
            let text = s.get("dialogue").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
            let text = if text.is_empty() {
                s.get("description").and_then(|v| v.as_str()).unwrap_or("").trim().chars().take(18).collect::<String>()
            } else {
                text
            };
            if !text.is_empty() {
                srt.push_str(&format!("{n}\n{} --> {}\n{text}\n\n", srt_time(cursor), srt_time(cursor + dur)));
                n += 1;
            }
            cursor += dur;
            lens.push(dur);
        }
        // 叠化时相邻段有重叠，成片总时长要按重叠时长扣回来（与 compose_render_core 同口径）
        let expect_fade = if transition == "fade" { fade_seconds(&lens) } else { 0.0 };
        let expect_total = fade_total(&lens, expect_fade);
        println!("预期成片时长：{expect_total:.2}s（{transition}，fade={expect_fade:.2}s，{n} 条字幕），字幕条目：{}", n - 1);

        // 可选：带 BGM 再跑一遍，验证下混分支（F2_LIVE_COMPOSE_BGM=<音频文件>）
        let bgm = std::env::var("F2_LIVE_COMPOSE_BGM").ok().filter(|v| Path::new(v).exists());
        println!("BGM：{bgm:?}");
        let params = ComposeParams {
            episode_id: eid.clone(),
            width: Some(1080),
            height: Some(1920),
            fps: Some(30),
            srt_path: None,
            srt_text: Some(srt),
            bgm_path: bgm.clone(),
            bgm_volume: Some(0.25),
            subtitle: Some(true),
            include_voice: Some(true),
            transition: Some(transition.clone()),
            subtitle_style: Some(style.clone()),
            only_shot_id: None,
        };
        let out = compose_render_core(&store, &root, params, None).await.expect("真实合成失败");
        println!("compose_render 返回：{}", serde_json::to_string_pretty(&out).unwrap());

        let path = out.get("path").and_then(|v| v.as_str()).unwrap_or("").to_string();
        assert!(Path::new(&path).exists(), "成片文件不存在：{path}");
        assert_eq!(out.get("nb_streams").and_then(|v| v.as_u64()), Some(2), "成片应是 1 视频 + 1 音频两路流");
        assert_eq!(out.get("video_codec").and_then(|v| v.as_str()), Some("h264"), "视频编码不是 h264");
        assert_eq!(out.get("audio_codec").and_then(|v| v.as_str()), Some("aac"), "音频编码不是 aac");
        let dur = out.get("duration_sec").and_then(|v| v.as_f64()).unwrap_or(0.0);
        assert!(dur > 0.0, "成片时长无效");
        assert!(
            (dur - expect_total).abs() < 0.6,
            "成片时长 {dur} 与镜头时长之和 {expect_total} 偏差过大（音画没对齐）"
        );
        let mv = out.get("mean_volume_db").and_then(|v| v.as_f64());
        println!("mean_volume_db = {mv:?}");
        assert!(mv.map(|x| x > -70.0).unwrap_or(false), "音轨疑似全静音：{mv:?}");
        assert_eq!(out.get("subtitle_burned").and_then(|v| v.as_bool()), Some(true), "字幕没烧进画面");
        assert_eq!(out.get("transition").and_then(|v| v.as_str()), Some(transition.as_str()), "返回的转场与请求不一致");
        assert_eq!(out.get("subtitle_style").and_then(|v| v.as_str()), Some(style.as_str()), "返回的字幕格式与请求不一致");
        let sub_file = out.get("subtitle_file").and_then(|v| v.as_str()).unwrap_or("");
        assert!(Path::new(sub_file).exists(), "字幕文件没落盘：{sub_file}");
        assert!(
            sub_file.to_lowercase().ends_with(&format!(".{style}")),
            "字幕文件后缀与 subtitle_style 不符：{sub_file}"
        );
        if expect_fade > 0.0 {
            assert_eq!(out.get("fade_sec").and_then(|v| v.as_f64()), Some(expect_fade), "fade 时长与预期不一致");
        }
        // 成片信息要写回 episode，重开应用能从库里读到
        let ep = out.get("episode").cloned().unwrap_or(serde_json::Value::Null);
        println!("episode 回写：{}", serde_json::to_string(&ep).unwrap());
        assert_eq!(ep.get("compose_path").and_then(|v| v.as_str()), Some(path.as_str()), "episode.compose_path 没写回");
        assert_eq!(ep.get("compose_streams").and_then(|v| v.as_i64()), Some(2), "episode.compose_streams 没写回");
        assert_eq!(ep.get("compose_subtitle").and_then(|v| v.as_i64()), Some(1), "episode.compose_subtitle 没写回");
        assert!(
            ep.get("compose_at").and_then(|v| v.as_str()).map(|s| s.len() >= 19).unwrap_or(false),
            "episode.compose_at 没写回"
        );
        let size = fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
        println!("成片落盘：{path}（{size} 字节，{dur}s）");
        if bgm.is_some() {
            assert_eq!(out.get("bgm").and_then(|v| v.as_str()), bgm.as_deref(), "BGM 没记进返回值");
        }
    }
}

#[cfg(test)]
mod live_task {
    use super::*;
    use crate::task;

    /// 复制真实库到 temp，避免测试污染用户数据。
    fn copy_db(tag: &str) -> (PathBuf, PathBuf) {
        let src = std::path::PathBuf::from("target/debug/data/project.db");
        let dir = std::env::current_dir().unwrap().join("temp");
        std::fs::create_dir_all(&dir).unwrap();
        let dst = dir.join(format!("live_task_{tag}.db"));
        let _ = std::fs::remove_file(&dst);
        std::fs::copy(&src, &dst).expect("复制库失败：先跑一次应用生成 project.db");
        (dst, dir.join(format!("live_task_root_{tag}")))
    }

    fn pick_shot_with_prompt(store: &Db) -> String {
        let conn = store.0.lock().unwrap();
        let shots = db::list(&conn, "shot", None, None).unwrap();
        for s in shots {
            let p = s.get("prompt").and_then(|v| v.as_str()).unwrap_or("").trim();
            if !p.is_empty() {
                return s.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
            }
        }
        panic!("库里没有带出图提示词的镜头");
    }

    /// 真实跑一次单镜出图任务：验证 queued→running→completed、request_json 快照与 result_path 落库。
    #[tokio::test]
    #[ignore = "真实调用图像通道，手动 cargo test --bins -- --ignored 运行"]
    async fn live_task_image_records_status_flow() {
        let (db_path, root) = copy_db("image");
        let conn = db::open(&db_path).unwrap();
        let store = Db(std::sync::Mutex::new(conn));
        let shot_id = pick_shot_with_prompt(&store);

        let request = json!({
            "kind": "image",
            "shot_id": shot_id,
            "provider_id": Value::Null,
            "prompt": Value::Null,
            "size": Value::Null,
        });
        let tid = task::begin(&store, "image", None, Some(shot_id.trim()), None, &request).unwrap();
        {
            let conn = store.0.lock().unwrap();
            let row = db::get_by_id(&conn, "job", &tid).unwrap();
            eprintln!("[task-live] after begin: status={} request_json={}", row["status"], row["request_json"]);
            assert_eq!(row["status"], json!("running"), "begin 后应处于 running");
        }

        // 防重复：同镜头同类型再来一次必须被拒
        let dup = task::begin(&store, "image", None, Some(shot_id.trim()), None, &request);
        eprintln!("[task-live] duplicate submit => {:?}", dup.as_ref().err());
        assert!(dup.is_err(), "同镜头已有未完成任务时应拒绝新提交");

        let res = image_generate_core(&store, &root, shot_id.trim(), None, None, None, None, None).await;
        task::settle(&store, &tid, &res);
        let conn = store.0.lock().unwrap();
        let row = db::get_by_id(&conn, "job", &tid).unwrap();
        eprintln!(
            "[task-live] after settle: status={} result_path={} error_message={}",
            row["status"], row["result_path"], row["error_message"]
        );
        eprintln!("[task-live] request_json={}", row["request_json"]);
        assert_eq!(row["status"], json!("completed"), "成功任务应为 completed");
        assert!(
            row["result_path"].as_str().map(|s| !s.is_empty()).unwrap_or(false),
            "completed 任务必须写 result_path"
        );
        let shot = db::get_by_id(&conn, "shot", shot_id.trim()).unwrap();
        eprintln!("[task-live] shot.image_path={}", shot["image_path"]);
        assert!(!shot["image_path"].is_null(), "产物路径应写回 shot.image_path");
    }

    /// 失败任务：把图像通道的模型名改坏，验证三层错误落库、原文落盘、request_json 可读。
    #[tokio::test]
    #[ignore = "真实调用图像通道，手动 cargo test --bins -- --ignored 运行"]
    async fn live_task_failure_records_three_layers() {
        let (db_path, root) = copy_db("fail");
        let conn = db::open(&db_path).unwrap();
        let store = Db(std::sync::Mutex::new(conn));
        let shot_id = pick_shot_with_prompt(&store);

        // 改坏模型名：上游必然报错，用来验证失败链路
        {
            let conn = store.0.lock().unwrap();
            let rows = db::list(&conn, "provider_config", Some("kind"), Some("image")).unwrap();
            let ids: Vec<String> = rows
                .iter()
                .filter(|r| r.get("enabled").and_then(|v| v.as_i64()).unwrap_or(1) != 0)
                .filter_map(|r| r.get("id").and_then(|v| v.as_str()).map(|s| s.to_string()))
                .collect();
            assert!(!ids.is_empty(), "库里没有可用的 image 通道");
            // 把所有 enabled 的 image 通道都改坏：pick_cfg 按 priority 选，只改一条可能选不中。
            // 只改模型名时部分通道会兜底返回默认图，所以要连 Base URL 一起指向不可达地址。
            for id in ids {
                db::upsert(
                    &conn,
                    "provider_config",
                    &json!({
                        "id": id,
                        "model": "no-such-model-xyz",
                        "base_url": "http://127.0.0.1:9/v1",
                    }),
                )
                .unwrap();
            }
        }

        let request = json!({
            "kind": "image",
            "shot_id": shot_id,
            "provider_id": Value::Null,
            "prompt": Value::Null,
            "size": Value::Null,
        });
        let tid = task::begin(&store, "image", None, Some(shot_id.trim()), None, &request).unwrap();
        let res = image_generate_core(&store, &root, shot_id.trim(), None, None, None, None, None).await;
        eprintln!("[task-fail] upstream err={:?}", res.as_ref().err());
        assert!(res.is_err(), "改坏模型名后应当失败");
        task::settle(&store, &tid, &res);

        let conn = store.0.lock().unwrap();
        let row = db::get_by_id(&conn, "job", &tid).unwrap();
        eprintln!(
            "[task-fail] status={} code={} message={}",
            row["status"], row["error_code"], row["error_message"]
        );
        let detail = row["error_detail"].as_str().unwrap_or("");
        eprintln!("[task-fail] detail(head)={}", detail.chars().take(180).collect::<String>());
        assert!(row["status"] == json!("failed") || row["status"] == json!("action_required"));
        assert!(!row["error_code"].is_null(), "必须有 error_code");
        assert!(!row["error_message"].is_null(), "必须有人话 error_message");
        assert!(!detail.is_empty(), "必须有脱敏原文 error_detail");
        assert!(detail.contains("task_raw_"), "error_detail 里应带原文存档路径");

        // 重试：能读到 request_json（这里只校验可解析与关键字段，不真的再花一次钱）
        let raw = row["request_json"].as_str().unwrap_or("");
        let req: Value = serde_json::from_str(raw).expect("request_json 应可解析");
        eprintln!("[task-fail] replayable request={}", req);
        assert_eq!(req["kind"], json!("image"));
        assert_eq!(req["shot_id"], json!(shot_id));
    }

    /// 拆镜重建的库层验证：旧镜头软删（deleted_at 非空）、新镜头保留产物与正文指纹。
    #[tokio::test]
    #[ignore = "改动副本库，手动 cargo test --bins -- --ignored 运行"]
    async fn live_shot_rebuild_softdelete_keeps_assets() {
        let (db_path, _root) = copy_db("rebuild");
        let conn = db::open(&db_path).unwrap();

        // 找一个既有产物、集内镜头数 > 1 的集
        let all = db::list(&conn, "shot", None, None).unwrap();
        let mut target_ep = String::new();
        for s in &all {
            let has_asset = ["image_path", "video_path", "audio_path"]
                .iter()
                .any(|k| s.get(*k).and_then(|v| v.as_str()).map(|x| !x.trim().is_empty()).unwrap_or(false));
            if has_asset {
                if let Some(ep) = s.get("episode_id").and_then(|v| v.as_str()) {
                    target_ep = ep.to_string();
                    break;
                }
            }
        }
        assert!(!target_ep.is_empty(), "库里没有带产物的镜头，先跑一次出图");

        let shots = db::list(&conn, "shot", Some("episode_id"), Some(&target_ep)).unwrap();
        let mut with_asset = 0;
        let mut sample_path = String::new();
        for s in &shots {
            if let Some(p) = s.get("image_path").and_then(|v| v.as_str()).map(|x| x.trim().to_string()) {
                if !p.is_empty() {
                    with_asset += 1;
                    if sample_path.is_empty() {
                        sample_path = p;
                    }
                }
            }
        }
        eprintln!("[rebuild-live] episode={target_ep} shots={} with_asset={with_asset}", shots.len());
        assert!(with_asset > 0);

        // 1) 软删旧镜头（与前端 planShotRebuild 同规则）
        let now = chrono::Local::now().format("%Y-%m-%dT%H:%M:%S%.3f").to_string();
        for s in &shots {
            let id = s.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
            db::upsert(&conn, "shot", &json!({ "id": id, "deleted_at": now })).unwrap();
        }
        // 2) 按集号迁移产物到新镜头（只写第 1 镜做验证）
        let first = shots
            .iter()
            .find(|s| s.get("index_no").and_then(|v| v.as_i64()).unwrap_or(1) == 1)
            .cloned();
        let carry = first
            .as_ref()
            .and_then(|s| s.get("image_path").and_then(|v| v.as_str()).map(|x| x.to_string()))
            .unwrap_or(sample_path.clone());
        let new_row = db::upsert(
            &conn,
            "shot",
            &json!({
                "episode_id": target_ep,
                "index_no": 1,
                "description": "rebuild-check",
                "prompt": "rebuild-check",
                "status": "draft",
                "image_path": carry,
                "source_script_hash": "hash-rebuild-check",
            }),
        )
        .unwrap();
        let new_id = new_row.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();

        // 3) 读回校验
        let after = db::list(&conn, "shot", Some("episode_id"), Some(&target_ep)).unwrap();
        let soft_deleted = after
            .iter()
            .filter(|s| !s.get("deleted_at").and_then(|v| v.as_str()).unwrap_or("").trim().is_empty())
            .count();
        let live = after
            .iter()
            .filter(|s| s.get("deleted_at").and_then(|v| v.as_str()).unwrap_or("").trim().is_empty())
            .count();
        let new_shot = db::get_by_id(&conn, "shot", &new_id).unwrap();
        eprintln!(
            "[rebuild-live] after: soft_deleted={soft_deleted} live={live} new.image_path={} new.hash={}",
            new_shot["image_path"], new_shot["source_script_hash"]
        );
        assert_eq!(soft_deleted, shots.len(), "旧镜头应全部软删");
        assert!(live >= 1, "新镜头应是活行");
        assert_eq!(new_shot["image_path"], json!(carry), "产物应迁移到新镜头");
        assert_eq!(new_shot["source_script_hash"], json!("hash-rebuild-check"));
    }
}

/// 某个镜头的候选产物列表（新的在前），含「是否当前采用」。
#[tauri::command(rename_all = "snake_case")]
pub async fn shot_assets_list(state: State<'_, Db>, shot_id: String) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let mut rows = db::list(&conn, "shot_assets", Some("shot_id"), Some(shot_id.trim()))?;
    rows.retain(|r| {
        r.get("deleted_at")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().is_empty())
            .unwrap_or(true)
    });
    rows.sort_by(|a, b| {
        let ka = a.get("created_at").and_then(|v| v.as_str()).unwrap_or("");
        let kb = b.get("created_at").and_then(|v| v.as_str()).unwrap_or("");
        kb.cmp(ka)
    });
    Ok(Value::Array(rows))
}

/// 显式采用某个候选（不依赖 tauri State，便于测试直接跑）。
///
/// P6-3：整个采用动作放在**一个事务**里——候选 adopted 标记、shot.image_path、
/// 以及「采用即回流」写进 asset_photos 的照片，要么一起成功，要么一起回滚，
/// 不允许出现「镜头用了新图，资产库却没有这张图」的半成品状态。
pub fn adopt_asset_db(store: &Db, asset_id: &str) -> Result<Value, String> {
    let conn = store.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let asset = db::get_by_id(&conn, "shot_assets", asset_id.trim())?;
    if asset.is_null() {
        return Err("候选产物不存在，可能已被删除".into());
    }
    let shot_id = asset.get("shot_id").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
    let kind = asset.get("kind").and_then(|v| v.as_str()).unwrap_or("image").to_string();
    let path = asset.get("path").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let task_id = asset.get("task_id").and_then(|v| v.as_str()).unwrap_or("").to_string();
    // P6-2：候选自带草案标记（「参考待绑定」），采用时原样带到镜头上，合成据此跳过
    let draft = asset.get("draft").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
    if shot_id.is_empty() || path.is_empty() {
        return Err("候选产物缺少镜头或路径，无法采用".into());
    }

    conn.execute_batch("BEGIN IMMEDIATE;")
        .map_err(|e| format!("开启采用事务失败: {e}"))?;

    let result: Result<Value, String> = (|| {
        let siblings = db::list(&conn, "shot_assets", Some("shot_id"), Some(&shot_id))?;
        for sib in siblings {
            let same_kind = sib.get("kind").and_then(|v| v.as_str()).unwrap_or("") == kind;
            if !same_kind {
                continue;
            }
            let sid = sib.get("id").and_then(|v| v.as_str()).unwrap_or("");
            if sid.is_empty() {
                continue;
            }
            let want = if sid == asset_id.trim() { 1 } else { 0 };
            let _ = db::upsert(&conn, "shot_assets", &json!({ "id": sid, "adopted": want }));
        }

        let mut patch = json!({ "id": shot_id });
        match kind.as_str() {
            "video" => {
                patch["video_path"] = json!(path);
                patch["status"] = json!("video");
                // P5：手动采用带音轨的视频候选，同样要把音频来源标成 video_native
                let (_, _, acodec, _) = probe_media(Path::new(&path));
                if !acodec.trim().is_empty() {
                    patch["audio_source"] = json!("video_native");
                }
            }
            "audio" => {
                patch["audio_path"] = json!(path);
            }
            _ => {
                patch["image_path"] = json!(path);
                patch["status"] = json!("imaged");
                patch["image_draft"] = json!(if draft.is_empty() { 0 } else { 1 });
            }
        }
        if !task_id.is_empty() {
            patch["adopted_from_task_id"] = json!(task_id);
        }
        let shot = db::upsert(&conn, "shot", &patch)?;

        // 只有画面候选回流资产照片表：音频 / 视频不进「照片」表。
        // D1 修复：草案图（draft 非空）回流时只留档、不定妆，必须把 draft 标志一起传下去。
        let backflow = if kind == "image" {
            crate::assets::backflow_from_shot(&conn, &shot_id, &path, !draft.is_empty())?
        } else {
            Value::Array(Vec::new())
        };

        Ok(json!({
            "ok": true,
            "kind": kind,
            "path": path,
            "draft": if draft.is_empty() { Value::Null } else { json!(draft) },
            "shot": shot,
            "backflow": backflow,
        }))
    })();

    match result {
        Ok(v) => {
            conn.execute_batch("COMMIT;")
                .map_err(|e| format!("提交采用事务失败: {e}"))?;
            Ok(v)
        }
        Err(e) => {
            let _ = conn.execute_batch("ROLLBACK;");
            Err(e)
        }
    }
}

/// 采用某个候选产物的命令壳。
#[tauri::command(rename_all = "snake_case")]
pub async fn shot_asset_adopt(state: State<'_, Db>, asset_id: String) -> Result<Value, String> {
    adopt_asset_db(state.inner(), &asset_id)
}

#[cfg(test)]
mod live_asset {
    use super::*;

    fn copy_db(tag: &str) -> (std::path::PathBuf, std::path::PathBuf) {
        let src = std::path::PathBuf::from("target/debug/data/project.db");
        let dir = std::env::current_dir().unwrap().join("temp");
        std::fs::create_dir_all(&dir).unwrap();
        let dst = dir.join(format!("live_task_{tag}.db"));
        let _ = std::fs::remove_file(&dst);
        std::fs::copy(&src, &dst).expect("复制库失败：先跑一次应用生成 project.db");
        (dst, dir.join(format!("live_task_root_{tag}")))
    }

    fn pick_shot_with_prompt(store: &Db) -> String {
        let conn = store.0.lock().unwrap();
        let shots = db::list(&conn, "shot", None, None).unwrap();
        for s in shots {
            let p = s.get("prompt").and_then(|v| v.as_str()).unwrap_or("").trim();
            if !p.is_empty() {
                return s.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
            }
        }
        panic!("库里没有带出图提示词的镜头");
    }

    /// 采用流程：生成只追加候选（第二张 adopted=0），点采用后 shot.image_path 与
    /// adopted_from_task_id 更新，且同 kind 只有一个候选是 adopted。
    #[tokio::test]
    #[ignore = "真实调用图像通道，手动 cargo test --bins -- --ignored 运行"]
    async fn live_shot_asset_adopt_flow() {
        let (db_path, root) = copy_db("adopt");
        let conn = db::open(&db_path).unwrap();
        let store = Db(std::sync::Mutex::new(conn));
        let shot_id = pick_shot_with_prompt(&store);

        // 清掉该镜头已有的候选与当前产物，保证从零开始
        {
            let conn = store.0.lock().unwrap();
            for a in db::list(&conn, "shot_assets", Some("shot_id"), Some(shot_id.trim())).unwrap() {
                if let Some(id) = a.get("id").and_then(|v| v.as_str()) {
                    let _ = db::upsert(&conn, "shot_assets", &json!({ "id": id, "deleted_at": "p3-test" }));
                }
            }
            db::upsert(&conn, "shot", &json!({ "id": shot_id.trim(), "image_path": Value::Null })).unwrap();
        }

        let r1 = image_generate_core(&store, &root, shot_id.trim(), None, None, None, None, None)
            .await
            .expect("第一张生成失败");
        eprintln!("[adopt-live] first: asset_id={} adopted={}", r1["asset_id"], r1["adopted"]);
        assert_eq!(r1["adopted"], json!(true), "没有当前产物时应自动采用第一张");

        let r2 = image_generate_core(&store, &root, shot_id.trim(), None, None, None, None, None)
            .await
            .expect("第二张生成失败");
        eprintln!("[adopt-live] second: asset_id={} adopted={}", r2["asset_id"], r2["adopted"]);
        assert_eq!(r2["adopted"], json!(false), "已有当前产物时第二张只进候选，不覆盖");

        {
            let conn = store.0.lock().unwrap();
            let rows = db::list(&conn, "shot_assets", Some("shot_id"), Some(shot_id.trim())).unwrap();
            let alive: Vec<_> = rows
                .iter()
                .filter(|r| r.get("deleted_at").and_then(|v| v.as_str()).unwrap_or("").is_empty())
                .collect();
            eprintln!("[adopt-live] candidates={} adopted_flags={:?}", alive.len(),
                alive.iter().map(|r| r.get("adopted").and_then(|v| v.as_i64()).unwrap_or(0)).collect::<Vec<_>>());
            assert!(alive.len() >= 2);
        }

        // 采用第二张
        let second_id = r2["asset_id"].as_str().unwrap().to_string();
        let adopted = adopt_asset_db(&store, &second_id).expect("采用失败");
        eprintln!("[adopt-live] after adopt: path={} shot_image={}", adopted["path"], adopted["shot"]["image_path"]);
        {
            let conn = store.0.lock().unwrap();
            let shot = db::get_by_id(&conn, "shot", shot_id.trim()).unwrap();
            assert_eq!(shot["image_path"], adopted["path"], "shot.image_path 应指向被采用的候选");
            let rows = db::list(&conn, "shot_assets", Some("shot_id"), Some(shot_id.trim())).unwrap();
            let adopted_count = rows
                .iter()
                .filter(|r| r.get("kind").and_then(|v| v.as_str()) == Some("image"))
                .filter(|r| r.get("adopted").and_then(|v| v.as_i64()).unwrap_or(0) == 1)
                .count();
            eprintln!("[adopt-live] adopted_count(image)={adopted_count}");
            assert_eq!(adopted_count, 1, "同 kind 只能有一个 adopted");
        }
    }
}

/// 前端既可能传绝对路径，也可能传 assetUrl（http://asset.localhost/<urlencoded>），
/// 这里统一还原成文件路径。
fn decode_asset_src(raw: &str) -> String {
    let mut s = raw.trim().to_string();
    for marker in ["asset.localhost/", "asset://localhost/"] {
        if let Some(i) = s.find(marker) {
            s = s[i + marker.len()..].to_string();
            break;
        }
    }
    // 手写百分号解码：只处理 %XX，够用且不引依赖
    let bytes = s.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).unwrap_or("");
            if let Ok(v) = u8::from_str_radix(hex, 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

/// 把磁盘路径转成 Tauri asset 协议 URL（与前端 encodeURIComponent 口径一致）。
/// 后端直接给出 URL，前端就不必再自己拼，避免「裸路径当 src」这类错误重犯。
fn to_asset_url(path: &str) -> String {
    let mut out = String::from("http://asset.localhost/");
    for b in path.as_bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => out.push(*b as char),
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

/// 缩略图：预览一律走它，避免 Lightbox 直接解码原图把渲染进程顶爆。
#[tauri::command(rename_all = "snake_case")]
pub async fn image_thumb(
    app: tauri::AppHandle,
    path: String,
    max: Option<u32>,
) -> Result<Value, String> {
    let root = data_dir(&app)?;
    let px = max.unwrap_or(crate::refimage::THUMB_MAX).clamp(160, 2048);
    let src = decode_asset_src(&path);
    let out = crate::refimage::ensure_thumb(&root, &src, px)?;
    let bytes = std::fs::metadata(&out).map(|m| m.len()).unwrap_or(0);
    // path 给后端/日志用；url 是前端 <img src> 唯一该用的形态
    let url = to_asset_url(&out);
    Ok(json!({ "path": out, "url": url, "max": px, "bytes": bytes }))
}

/// 手动重新探测某通道的参考图能力（设置页按钮）。
/// 只做一次 edits 试探：用一个 1x1 的占位图 + 极短 prompt，失败即写 none。
#[tauri::command(rename_all = "snake_case")]
pub async fn image_ref_probe(
    app: tauri::AppHandle,
    state: State<'_, Db>,
    provider_id: Option<String>,
    model_override: Option<String>,
) -> Result<Value, String> {
    let cfg = pick_cfg(
        &state,
        "image",
        provider_id.as_deref(),
        model_override.as_deref(),
    )?;
    let root = data_dir(&app)?;
    let dir = root.join("cache").join("probe");
    fs::create_dir_all(&dir).map_err(|e| format!("创建探测目录失败: {e}"))?;
    let probe = dir.join("probe_1x1.png");
    if !probe.exists() {
        let img = image::RgbImage::from_pixel(8, 8, image::Rgb([128, 128, 128]));
        img.save_with_format(&probe, image::ImageFormat::Png)
            .map_err(|e| format!("写探测图失败: {e}"))?;
    }
    let files = vec![probe.to_string_lossy().to_string()];
    // 探测也走同一套两级链路：edits → generations + extra_body.image
    match generate_with_refs(&cfg, "测试参考图通道是否可用", "1024x1024", &files, "").await {
        RefOutcome::Ok(bytes, mode) => {
            let _ = crate::refimage::write_capability_for(
                state.inner(),
                &cfg.id,
                &cfg.model,
                mode,
                "手动探测：参考图出图成功",
            );
            Ok(json!({
                "ok": true,
                "supports_reference": true,
                "mode": mode,
                "bytes": bytes.len(),
                "provider": cfg.name,
            }))
        }
        RefOutcome::Unsupported(note) => {
            let _ = crate::refimage::write_capability_for(
                state.inner(),
                &cfg.id,
                &cfg.model,
                "none",
                &note,
            );
            Ok(json!({
                "ok": false,
                "supports_reference": false,
                "unsupported": true,
                "error": note,
                "provider": cfg.name,
            }))
        }
        RefOutcome::Failed(e) => Ok(json!({
            "ok": false,
            "supports_reference": false,
            "unsupported": false,
            "error": e,
            "provider": cfg.name,
        })),
    }
}

#[cfg(test)]
mod live_refpipe {
    use super::*;

    fn copy_db(tag: &str) -> (std::path::PathBuf, std::path::PathBuf) {
        let src = std::path::PathBuf::from("target/debug/data/project.db");
        let dir = std::env::current_dir().unwrap().join("temp");
        std::fs::create_dir_all(&dir).unwrap();
        let dst = dir.join(format!("live_{tag}.db"));
        // 副本必须连 -wal / -shm 一起处理：只拷 .db 会丢掉未 checkpoint 的事务，
        // 通道配置（模型名/Base URL）恰好就在 WAL 里，会被读成旧值。
        for suf in ["", "-wal", "-shm"] {
            let _ = std::fs::remove_file(format!("{}{}", dst.display(), suf));
        }
        std::fs::copy(&src, &dst).expect("复制库失败：先跑一次应用生成 project.db");
        for suf in ["-wal", "-shm"] {
            let sp = std::path::PathBuf::from(format!("{}{}", src.display(), suf));
            if sp.exists() {
                let _ = std::fs::copy(&sp, std::path::PathBuf::from(format!("{}{}", dst.display(), suf)));
            }
        }
        (dst, dir.join(format!("live_root_{tag}")))
    }

    fn pick_shot_with_prompt(store: &Db) -> String {
        let conn = store.0.lock().unwrap();
        let shots = db::list(&conn, "shot", None, None).unwrap();
        for s in shots {
            let p = s.get("prompt").and_then(|v| v.as_str()).unwrap_or("").trim();
            if !p.is_empty() {
                return s.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
            }
        }
        panic!("库里没有带出图提示词的镜头");
    }

    /// A+B+C+D 端到端：参考图 adopted → 拼图 → 缩略图 → 单镜出图（打印参考图是否被带进请求）
    #[tokio::test]
    #[ignore = "真实调用图像通道，手动 cargo test --bins -- --ignored 运行"]
    async fn live_reference_pipeline() {
        let (db_path, root) = copy_db("refpipe");
        let conn = db::open(&db_path).unwrap();
        let store = Db(std::sync::Mutex::new(conn));

        // 1) 找一个有 ref_images 的角色，把第一张设为 casting_ref（模拟「采用参考图」）
        let (char_id, char_name, casting) = {
            let conn = store.0.lock().unwrap();
            let chars = db::list(&conn, "character", None, None).unwrap();
            let mut picked = None;
            for c in chars {
                let refs = c.get("ref_images").and_then(|v| v.as_str()).unwrap_or("");
                let first = refs.split('\n').map(|x| x.trim()).find(|x| !x.is_empty());
                if let Some(p) = first {
                    let id = c.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
                    let name = c.get("name").and_then(|v| v.as_str()).unwrap_or("").to_string();
                    picked = Some((id, name, p.to_string()));
                    break;
                }
            }
            let (id, name, p) = picked.expect("库里没有带参考图的角色，先到资产页出图");
            db::upsert(&conn, "character", &json!({ "id": id, "casting_ref": p })).unwrap();
            (id, name, p)
        };
        eprintln!("[ref-live] character={char_name} casting_ref={casting}");

        // 2) 找到一个镜头，把该角色挂上去（模拟拆镜写 character_ids）
        let shot_id = pick_shot_with_prompt(&store);
        {
            let conn = store.0.lock().unwrap();
            db::upsert(
                &conn,
                "shot",
                &json!({ "id": shot_id.trim(), "character_ids": json!([char_id]).to_string() }),
            )
            .unwrap();
        }

        // 3) 缩略图（预览减负）
        let thumb = crate::refimage::ensure_thumb(&root, &casting, 1600).expect("缩略图失败");
        let tb = std::fs::metadata(&thumb).map(|m| m.len()).unwrap_or(0);
        let ob = std::fs::metadata(&casting).map(|m| m.len()).unwrap_or(0);
        eprintln!("[ref-live] thumb={thumb} thumb_bytes={tb} origin_bytes={ob}");

        // 4) 三视图拼图（省 token）
        let cells = vec![casting.clone(), casting.clone(), casting.clone()];
        let (sheet, w, h, bytes) = crate::refimage::build_refsheet(&root, "live_test", &cells).expect("拼图失败");
        eprintln!("[ref-live] refsheet={sheet} size={w}x{h} bytes={bytes}");

        // 5) 参考集组装
        let set = crate::refimage::build_reference_set(&store, &root, shot_id.trim()).expect("组参考集失败");
        eprintln!("[ref-live] refset paths={:?} labels={:?} dropped={:?}", set.paths, set.labels, set.dropped);

        // 6) 真实出图（打印请求体关键字段，看参考图有没有被带进去）
        std::env::set_var("F2_LOG_REQ", "1");
        let res = image_generate_core(&store, &root, shot_id.trim(), None, None, None, None, None).await;
        match res {
            Ok(v) => eprintln!(
                "[ref-live] image ok path={} reference_used={} mode={} paths={:?} downgrade={}",
                v["path"], v["reference_used"], v["reference_mode"], v["reference_paths"], v["reference_downgrade"]
            ),
            Err(e) => eprintln!("[ref-live] image ERR {e}"),
        }

        // 7) 崩溃日志可写
        crate::applog::append("[selftest] live_reference_pipeline 写入一行");
        let logp = crate::applog::log_file();
        eprintln!("[ref-live] log={} exists={}", logp.display(), logp.exists());
        assert!(logp.exists(), "日志文件应可创建");
    }

    /// 专门探一次 agnes 通道：它是否支持 /v1/images/edits。
    #[tokio::test]
    #[ignore = "真实调用图像通道，手动 cargo test --bins -- --ignored 运行"]
    async fn live_agnes_ref_probe() {
        let (db_path, root) = copy_db("agnes");
        let conn = db::open(&db_path).unwrap();
        let store = Db(std::sync::Mutex::new(conn));
        let cfg = {
            let conn = store.0.lock().unwrap();
            let rows = db::list(&conn, "provider_config", Some("kind"), Some("image")).unwrap();
            let mut pick = None;
            for r in rows {
                let name = r.get("name").and_then(|v| v.as_str()).unwrap_or("").to_lowercase();
                if name.contains("agnes") {
                    pick = Some(r);
                    break;
                }
            }
            let row = pick.expect("库里没有 agnes 图像通道");
            let enc = row.get("api_key_enc").and_then(|v| v.as_str()).unwrap_or("");
            let key = if enc.is_empty() { String::new() } else { dpapi::unprotect(enc).unwrap_or_default() };
            MediaCfg {
                id: row.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                name: row.get("name").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                base_url: row.get("base_url").and_then(|v| v.as_str()).unwrap_or("").trim().to_string(),
                api_key: key,
                model: row.get("model").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                extra: row.get("extra").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                timeout_sec: 120,
            }
        };
        eprintln!("[agnes-probe] channel={} model={} base={}", cfg.name, cfg.model, cfg.base_url);
        let dir = root.join("cache").join("probe");
        std::fs::create_dir_all(&dir).unwrap();
        let probe = dir.join("probe.png");
        image::RgbImage::from_pixel(8, 8, image::Rgb([128, 128, 128]))
            .save_with_format(&probe, image::ImageFormat::Png)
            .unwrap();
        std::env::set_var("F2_LOG_REQ", "1");
        let files = vec![probe.to_string_lossy().to_string()];
        // 走生产同一条三级链路：edits → generations + extra_body.image → 纯文字
        match generate_with_refs(&cfg, "测试参考图通道", "1024x1024", &files, "").await {
            RefOutcome::Ok(b, mode) => {
                eprintln!("[agnes-probe] SUPPORTS ref mode={mode} bytes={}", b.len())
            }
            RefOutcome::Unsupported(note) => {
                eprintln!("[agnes-probe] NOT supported: {note}");
                // 降级：纯文生图仍要能出图
                match call_image_api(&cfg, "一个简单的灰色方块", "1024x1024").await {
                    Ok(b) => eprintln!("[agnes-probe] fallback t2i OK bytes={}", b.len()),
                    Err(e2) => eprintln!("[agnes-probe] fallback t2i ERR {e2}"),
                }
            }
            RefOutcome::Failed(e) => eprintln!("[agnes-probe] HARD ERR {e}"),
        }
    }
}

/// 音色试听：不绑镜头、不写库，只落一个音频文件。
pub async fn tts_preview_core(store: &Db, root: &Path, opts: TtsOptions) -> Result<Value, String> {
    tts_generate_core_ex(store, root, None, opts).await
}

#[cfg(test)]
mod audio_route_tests {
    use super::*;

    #[test]
    fn tts_source_ignores_video_track() {
        assert_eq!(resolve_audio_source("tts", true, true), "tts");
        assert_eq!(resolve_audio_source("tts", true, false), "none");
        assert_eq!(resolve_audio_source("", true, true), "tts");
    }

    #[test]
    fn video_native_prefers_video_then_falls_back_to_tts() {
        assert_eq!(resolve_audio_source("video_native", true, true), "video_native");
        assert_eq!(resolve_audio_source("video_native", true, false), "video_native");
        assert_eq!(resolve_audio_source("video_native", false, true), "tts");
        assert_eq!(resolve_audio_source("video_native", false, false), "none");
    }

    #[test]
    fn none_source_is_silent() {
        assert_eq!(resolve_audio_source("none", true, true), "none");
        assert_eq!(resolve_audio_source("none", false, false), "none");
    }
}

#[cfg(test)]
mod live_p5 {
    use super::*;

    fn copy_db(tag: &str) -> (std::path::PathBuf, std::path::PathBuf) {
        let src = std::path::PathBuf::from("target/debug/data/project.db");
        let dir = std::env::current_dir().unwrap().join("temp");
        std::fs::create_dir_all(&dir).unwrap();
        let dst = dir.join(format!("live_{tag}.db"));
        // 副本必须连 -wal / -shm 一起处理：只拷 .db 会丢掉未 checkpoint 的事务，
        // 通道配置（模型名/Base URL）恰好就在 WAL 里，会被读成旧值。
        for suf in ["", "-wal", "-shm"] {
            let _ = std::fs::remove_file(format!("{}{}", dst.display(), suf));
        }
        std::fs::copy(&src, &dst).expect("复制库失败：先跑一次应用生成 project.db");
        for suf in ["-wal", "-shm"] {
            let sp = std::path::PathBuf::from(format!("{}{}", src.display(), suf));
            if sp.exists() {
                let _ = std::fs::copy(&sp, std::path::PathBuf::from(format!("{}{}", dst.display(), suf)));
            }
        }
        (dst, dir.join(format!("live_root_{tag}")))
    }

    /// P5 真实链路：角色音色 → 单镜配音；素材库 BGM → 合成；audio_source 分流
    #[tokio::test]
    #[ignore = "真实调用语音通道与 ffmpeg，手动 cargo test --bins -- --ignored 运行"]
    async fn live_p5_audio_pipeline() {
        let (db_path, root) = copy_db("p5");
        let conn = db::open(&db_path).unwrap();
        let store = Db(std::sync::Mutex::new(conn));

        // ---- 1) 角色音色 → 单镜配音 ----
        let (shot_id, char_id, char_name) = {
            let conn = store.0.lock().unwrap();
            let shots = db::list(&conn, "shot", None, None).unwrap();
            let mut picked = None;
            for s0 in &shots {
                let dlg = s0.get("dialogue").and_then(|v| v.as_str()).unwrap_or("");
                if dlg.trim().chars().count() >= 4 {
                    picked = s0.get("id").and_then(|v| v.as_str()).map(|x| x.to_string());
                    break;
                }
            }
            let sid = picked.expect("库里没有带台词的镜头");
            let chars = db::list(&conn, "character", None, None).unwrap();
            let (cid, cname) = chars
                .first()
                .and_then(|c| {
                    Some((
                        c.get("id").and_then(|v| v.as_str())?.to_string(),
                        c.get("name").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                    ))
                })
                .expect("库里没有角色");
            // 挂到镜头上，并写入 adopted 音色
            db::upsert(&conn, "shot", &json!({ "id": sid, "character_ids": json!([cid]).to_string() })).unwrap();
            let ep = db::get_by_id(&conn, "episode", "ep_demo_p1_1").unwrap();
            let pid = ep.get("project_id").and_then(|v| v.as_str()).unwrap_or("proj_demo_p1").to_string();
            db::upsert(
                &conn,
                "voice_profile",
                &json!({
                    "project_id": pid,
                    "character_id": cid,
                    "voice": "yixiaoling",
                    "rate": 1.0,
                    "adopted": 1,
                }),
            )
            .unwrap();
            (sid, cid, cname)
        };
        eprintln!("[p5-live] shot={shot_id} character={char_name}({char_id})");
        let tts = tts_generate_core(&store, &root, Some(shot_id.clone()), None, None, None, None).await;
        match tts {
            Ok(v) => eprintln!(
                "[p5-live] tts ok voice_source={} provider={} voice={} path={} dur={} audio_source={}",
                v["voice_source"], v["provider"], v["voice"], v["path"], v["audio_duration"], v["audio_source"]
            ),
            Err(e) => eprintln!("[p5-live] tts ERR {e}"),
        }

        // ---- 2) 素材库导入 BGM 并用于合成 ----
        let src_bgm = std::env::current_dir().unwrap().join("temp").join("bgm_test.wav");
        if !src_bgm.exists() {
            let _ = std::process::Command::new(ffmpeg_bin())
                .args(["-y", "-f", "lavfi", "-i", "sine=frequency=440:duration=3", "-ac", "2", "-ar", "48000"])
                .arg(&src_bgm)
                .status();
        }
        let imported = {
            let conn = store.0.lock().unwrap();
            let dir = root.join("assets").join("media").join("bgm");
            std::fs::create_dir_all(&dir).unwrap();
            let dst = dir.join("p5_bgm.wav");
            std::fs::copy(&src_bgm, &dst).ok();
            let dur = probe_duration_pub(&dst.to_string_lossy()).unwrap_or(0.0);
            db::upsert(
                &conn,
                "media_asset",
                &json!({"kind":"bgm","name":"P5 测试 BGM","path":dst.to_string_lossy(),"duration_sec":dur}),
            )
            .unwrap()
        };
        let asset_id = imported.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
        eprintln!("[p5-live] imported bgm id={asset_id} path={}", imported["path"]);

        let params = ComposeParams {
            episode_id: "ep_demo_p1_1".to_string(),
            width: Some(1080),
            height: Some(1920),
            fps: Some(30),
            srt_path: None,
            srt_text: None,
            bgm_path: Some(asset_id.clone()),
            bgm_volume: Some(0.25),
            subtitle: Some(false),
            include_voice: Some(true),
            transition: Some("cut".to_string()),
            subtitle_style: None,
            only_shot_id: None,
        };
        match compose_render_core(&store, &root, params, None).await {
            Ok(v) => eprintln!(
                "[p5-live] compose ok path={} nb_streams={} audio_stats={} bgm={} bgm_name={}",
                v["path"], v["nb_streams"], v["audio_stats"], v["bgm"], v["bgm_asset_name"]
            ),
            Err(e) => eprintln!("[p5-live] compose ERR {e}"),
        }

        // ---- 3) audio_source=video_native：造一个自带音轨的视频镜头 ----
        let vdir = root.join("assets").join("videos");
        std::fs::create_dir_all(&vdir).unwrap();
        let vpath = vdir.join("p5_native_test.mp4");
        let _ = std::process::Command::new(ffmpeg_bin())
            .args([
                "-y",
                "-f", "lavfi", "-i", "color=c=navy:s=1080x1920:d=3",
                "-f", "lavfi", "-i", "sine=frequency=660:duration=3",
                "-shortest",
                "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac",
                "-t", "3",
            ])
            .arg(&vpath)
            .status();
        let (_, _, acodec, _) = probe_media(&vpath);
        eprintln!("[p5-live] native test video acodec={acodec:?}");
        {
            let conn = store.0.lock().unwrap();
            db::upsert(
                &conn,
                "shot",
                &json!({
                    "id": shot_id,
                    "video_path": vpath.to_string_lossy(),
                    "audio_source": "video_native",
                }),
            )
            .unwrap();
        }
        let params2 = ComposeParams {
            episode_id: "ep_demo_p1_1".to_string(),
            width: Some(1080),
            height: Some(1920),
            fps: Some(30),
            srt_path: None,
            srt_text: None,
            bgm_path: None,
            bgm_volume: Some(0.25),
            subtitle: Some(false),
            include_voice: Some(true),
            transition: Some("cut".to_string()),
            subtitle_style: None,
            only_shot_id: None,
        };
        match compose_render_core(&store, &root, params2, None).await {
            Ok(v) => eprintln!(
                "[p5-live] compose(video_native) ok nb_streams={} audio_stats={} sources={}",
                v["nb_streams"], v["audio_stats"], v["audio_sources"]
            ),
            Err(e) => eprintln!("[p5-live] compose(video_native) ERR {e}"),
        }
    }

    /// 语速生效：rate=1.0 与 1.5 各配一次，对比音频时长；并验证 adopt 视频后 audio_source 变 video_native。
    #[tokio::test]
    #[ignore = "真实调用语音通道，手动 cargo test --bins -- --ignored 运行"]
    async fn live_p5_rate_and_video_native_adopt() {
        let (db_path, root) = copy_db("rate");
        let conn = db::open(&db_path).unwrap();
        let store = Db(std::sync::Mutex::new(conn));

        let (shot_id, cid, pid) = {
            let conn = store.0.lock().unwrap();
            let shots = db::list(&conn, "shot", None, None).unwrap();
            let sid = shots
                .iter()
                .find(|s| {
                    s.get("dialogue").and_then(|v| v.as_str()).unwrap_or("").trim().chars().count() >= 6
                })
                .and_then(|s| s.get("id").and_then(|v| v.as_str()).map(|x| x.to_string()))
                .expect("没有带台词的镜头");
            let chars = db::list(&conn, "character", None, None).unwrap();
            let cid = chars
                .first()
                .and_then(|c| c.get("id").and_then(|v| v.as_str()).map(|x| x.to_string()))
                .expect("没有角色");
            db::upsert(&conn, "shot", &json!({ "id": sid, "character_ids": json!([cid]).to_string() })).unwrap();
            (sid, cid, "proj_demo_p1".to_string())
        };

        // rate=1.0
        {
            let conn = store.0.lock().unwrap();
            db::upsert(&conn, "voice_profile", &json!({
                "project_id": pid, "character_id": cid, "voice": "yixiaoling", "rate": 1.0, "adopted": 1
            })).unwrap();
        }
        let slow = tts_generate_core(&store, &root, Some(shot_id.clone()), None, None, None, None).await;
        // rate=1.5
        {
            let conn = store.0.lock().unwrap();
            for r in db::list(&conn, "voice_profile", None, None).unwrap() {
                if let Some(id) = r.get("id").and_then(|v| v.as_str()) {
                    let _ = db::upsert(&conn, "voice_profile", &json!({ "id": id, "adopted": 0 }));
                }
            }
            db::upsert(&conn, "voice_profile", &json!({
                "project_id": pid, "character_id": cid, "voice": "yixiaoling", "rate": 1.5, "adopted": 1
            })).unwrap();
        }
        let fast = tts_generate_core(&store, &root, Some(shot_id.clone()), None, None, None, None).await;

        match (&slow, &fast) {
            (Ok(a), Ok(b)) => {
                eprintln!(
                    "[rate-live] rate=1.0 dur={:?} applied={} | rate=1.5 dur={:?} applied={} method={}",
                    a["audio_duration"], a["rate_applied"], b["audio_duration"], b["rate_applied"], b["rate_method"]
                );
                let d1 = a["audio_duration"].as_f64().unwrap_or(0.0);
                let d2 = b["audio_duration"].as_f64().unwrap_or(0.0);
                eprintln!("[rate-live] 时长比 {:.3}（期望 < 1，约 1/1.5）", if d1 > 0.0 { d2 / d1 } else { 0.0 });
            }
            _ => {
                eprintln!("[rate-live] slow={:?} fast={:?}", slow.as_ref().err(), fast.as_ref().err());
            }
        }

        // adopt 带音轨视频 → audio_source 自动 video_native
        let vdir = root.join("assets").join("videos");
        std::fs::create_dir_all(&vdir).unwrap();
        let vpath = vdir.join("p5_adopt_native.mp4");
        let _ = std::process::Command::new(ffmpeg_bin())
            .args([
                "-y", "-f", "lavfi", "-i", "color=c=teal:s=540x960:d=2",
                "-f", "lavfi", "-i", "sine=frequency=440:duration=2",
                "-shortest", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-t", "2",
            ])
            .arg(&vpath)
            .status();
        let asset = {
            let conn = store.0.lock().unwrap();
            db::upsert(&conn, "shot_assets", &json!({
                "shot_id": shot_id, "kind": "video", "path": vpath.to_string_lossy(), "adopted": 0
            })).unwrap()
        };
        let aid = asset.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let adopted = adopt_asset_db(&store, &aid).expect("采用失败");
        let src_after = {
            let conn = store.0.lock().unwrap();
            db::get_by_id(&conn, "shot", &shot_id).unwrap()["audio_source"].clone()
        };
        eprintln!(
            "[rate-live] adopt video: shot.video_path={} audio_source={} (adopt 返回 path={})",
            adopted["shot"]["video_path"], src_after, adopted["path"]
        );
        assert_eq!(src_after, json!("video_native"), "采用带音轨视频后 audio_source 应为 video_native");
    }

    /// video_generate_core：与出图同一条任务路径（begin → core → settle），
    /// 用最短时长 3s 跑一次，验证返回体、产物落盘与 audio_source 判定。
    #[tokio::test]
    #[ignore = "真实调用视频通道，手动 cargo test --bins -- --ignored 运行"]
    async fn live_task_video_core_runs() {
        fn pick_shot_with_prompt_local(store: &Db) -> String {
            let conn = store.0.lock().unwrap();
            for s in db::list(&conn, "shot", None, None).unwrap() {
                let p = s.get("prompt").and_then(|v| v.as_str()).unwrap_or("").trim();
                if !p.is_empty() {
                    return s.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
                }
            }
            panic!("库里没有带出图提示词的镜头");
        }
        let (db_path, root) = copy_db("videocore");
        let conn = db::open(&db_path).unwrap();
        let store = Db(std::sync::Mutex::new(conn));
        let shot_id = pick_shot_with_prompt_local(&store);

        let request = json!({
            "kind": "video",
            "shot_id": shot_id,
            "provider_id": Value::Null,
            "prompt": Value::Null,
            "duration_sec": 3.0,
        });
        let tid = crate::task::begin(&store, "video", None, Some(shot_id.trim()), None, &request).unwrap();
        let res = video_generate_core(&store, &root, shot_id.trim(), None, None, Some(3.0), None, None).await;
        crate::task::settle(&store, &tid, &res);

        let conn = store.0.lock().unwrap();
        let row = db::get_by_id(&conn, "job", &tid).unwrap();
        eprintln!(
            "[video-core] task status={} code={} msg={}",
            row["status"], row["error_code"], row["error_message"]
        );
        match &res {
            Ok(v) => {
                eprintln!(
                    "[video-core] ok path={} bytes={} task_id={} status={}",
                    v["path"], v["bytes"], v["task_id"], v["task_status"]
                );
                assert_eq!(row["status"], json!("completed"));
                assert!(!v["path"].as_str().unwrap_or("").is_empty());
            }
            Err(e) => {
                // 上游不支持 3 秒档 / 余额或权限不足时允许跳过，但必须留下原因
                eprintln!("[video-core] SKIP 原因：{e}");
                assert!(
                    e.contains("HTTP") || e.contains("超时") || e.contains("时长") || e.contains("不支持"),
                    "失败也应是可解释的上游原因"
                );
                assert!(row["status"] == json!("failed") || row["status"] == json!("action_required"));
            }
        }
    }
}

/// 一次性数据迁移：把历史角色的 ref_images 按 views_json 重建（每 view 只留最新、front 优先）。
/// 只改列表，**不删任何磁盘文件**。
#[tauri::command(rename_all = "snake_case")]
pub async fn assets_dedup_refs(state: State<'_, Db>, dry_run: Option<bool>) -> Result<Value, String> {
    const VIEW_ORDER: [&str; 5] = ["front", "side", "back", "face", "detail"];
    let dry = dry_run.unwrap_or(false);
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let mut report: Vec<Value> = Vec::new();
    let mut touched = 0usize;
    for table in ["character", "prop", "location"] {
        let rows = db::list(&conn, table, None, None)?;
        for r in rows {
            let id = r.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
            if id.is_empty() {
                continue;
            }
            let before: Vec<String> = r
                .get("ref_images")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .split(['\n', ';'])
                .map(|x| x.trim().to_string())
                .filter(|x| !x.is_empty())
                .collect();
            let views = parse_views_json(r.get("views_json").and_then(|v| v.as_str()).unwrap_or(""));
            let mut ordered: Vec<Value> = Vec::new();
            for k in VIEW_ORDER {
                if let Some(v) = views
                    .iter()
                    .find(|v| v.get("key").and_then(|x| x.as_str()) == Some(k))
                {
                    ordered.push(v.clone());
                }
            }
            for v in &views {
                let key = v.get("key").and_then(|x| x.as_str()).unwrap_or("");
                if !VIEW_ORDER.contains(&key) {
                    ordered.push(v.clone());
                }
            }
            let mut after: Vec<String> = Vec::new();
            for v in &ordered {
                if let Some(p) = v.get("image").and_then(|x| x.as_str()) {
                    let p = p.trim();
                    if !p.is_empty() && !after.iter().any(|x| x == p) {
                        after.push(p.to_string());
                    }
                }
            }
            if after.is_empty() || after == before {
                continue;
            }
            touched += 1;
            report.push(json!({
                "table": table,
                "id": id,
                "name": r.get("name").cloned().unwrap_or(Value::Null),
                "before": before.len(),
                "after": after.len(),
                "kept": after,
            }));
            if !dry {
                db::upsert(&conn, table, &json!({ "id": id, "ref_images": after.join("\n") }))?;
            }
        }
    }
    Ok(json!({ "ok": true, "dry_run": dry, "touched": touched, "items": report }))
}


/// G-18 姿态参考选择器：本镜候选 / 角色定妆图 / 外部姿态图 三组来源、归属与导入（内存库 + 临时目录）。
#[cfg(test)]
mod pose_selector_tests {
    use super::*;
    use rusqlite::Connection;

    fn write_png(path: &Path, rgb: [u8; 3]) {
        if let Some(dir) = path.parent() {
            fs::create_dir_all(dir).unwrap();
        }
        image::RgbaImage::from_pixel(8, 8, image::Rgba([rgb[0], rgb[1], rgb[2], 255]))
            .save(path)
            .unwrap();
    }

    struct Env {
        store: Db,
        root: PathBuf,
        outside: PathBuf,
        base: String,
        old: String,
        lin_front: String,
        lin_side: String,
        ext_old: String,
        outside_img: String,
    }

    fn setup(tag: &str) -> Env {
        let tmp = std::env::temp_dir();
        let root = tmp.join(format!("f2_g18_posesel_{tag}"));
        let outside = tmp.join(format!("f2_g18_posesel_{tag}_out"));
        let _ = fs::remove_dir_all(&root);
        let _ = fs::remove_dir_all(&outside);
        for d in ["assets/images", "assets/refs", "assets/pose_refs"] {
            fs::create_dir_all(root.join(d)).unwrap();
        }
        fs::create_dir_all(&outside).unwrap();
        let s = |p: &Path| p.to_string_lossy().to_string();
        let base = s(&root.join("assets/images/g18_base.png"));
        let old = s(&root.join("assets/images/g18_old.png"));
        let lin_front = s(&root.join("assets/refs/lin_front.png"));
        let lin_side = s(&root.join("assets/refs/lin_side.png"));
        let zhou_front = s(&root.join("assets/refs/zhou_front.png"));
        let c3_img = s(&root.join("assets/refs/c3.png"));
        // assets/pose_refs 里的路径由 read_dir 产出（Windows 下为反斜杠），期望值用同样的 chained join
        let ext_old = s(&root.join("assets").join("pose_refs").join("pose_ext_20261226_010000.png"));
        let outside_img = s(&outside.join("upload_outside.png"));
        write_png(Path::new(&base), [200, 20, 20]);
        write_png(Path::new(&old), [20, 200, 20]);
        write_png(Path::new(&lin_front), [10, 10, 200]);
        write_png(Path::new(&lin_side), [10, 100, 200]);
        write_png(Path::new(&zhou_front), [90, 10, 200]);
        write_png(Path::new(&c3_img), [1, 1, 1]);
        write_png(Path::new(&ext_old), [220, 220, 0]);
        write_png(Path::new(&outside_img), [5, 5, 5]);

        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(db::SCHEMA).unwrap();
        let up = |table: &str, row: Value| db::upsert(&conn, table, &row).unwrap();
        up("project", json!({ "id": "p1", "title": "姿态选择器" }));
        up("episode", json!({ "id": "e1", "project_id": "p1", "index_no": 1 }));
        up("character", json!({ "id": "c1", "project_id": "p1", "name": "林晴", "created_at": "2026-01-01T00:00:01" }));
        up("character", json!({ "id": "c2", "project_id": "p1", "name": "周野", "created_at": "2026-01-01T00:00:02" }));
        up("character", json!({ "id": "c3", "project_id": "p1", "name": "已删角色", "deleted_at": "2026-12-01T00:00:00Z" }));
        up("shot", json!({ "id": "s1", "episode_id": "e1", "index_no": 1, "character_ids": "[\"c1\"]", "image_path": base }));
        // 本镜候选：基准（当前画面）、旧候选、已软删候选、非图片候选
        up("shot_assets", json!({ "id": "sa_base", "shot_id": "s1", "kind": "image", "path": base, "adopted": 1, "created_at": "2026-12-20T10:00:00" }));
        up("shot_assets", json!({ "id": "sa_old", "shot_id": "s1", "kind": "image", "path": old, "adopted": 0, "created_at": "2026-12-19T10:00:00" }));
        up("shot_assets", json!({ "id": "sa_del", "shot_id": "s1", "kind": "image", "path": old, "adopted": 0, "deleted_at": "2026-12-20T11:00:00" }));
        up("shot_assets", json!({ "id": "sa_vid", "shot_id": "s1", "kind": "video", "path": old, "adopted": 0 }));
        // 角色定妆图：林晴 正面(基准)/侧面/外部实拍图(工程外)/与当前画面同图；周野 正面；已删角色 正面
        let photo = |id: &str, cid: &str, p: &str, vk: &str, adopted: i64, name: &str, created: &str| {
            up("asset_photos", json!({
                "id": id, "project_id": "p1", "asset_type": "character", "asset_id": cid,
                "name": name, "path": p, "view_key": vk, "adopted": adopted, "source": "gen",
                "created_at": created,
            }));
        };
        photo("ap1", "c1", &lin_front, "front", 1, "正面", "2026-12-20T01:00:00");
        photo("ap2", "c1", &lin_side, "side", 0, "45° 侧面", "2026-12-20T02:00:00");
        photo("ap3", "c1", &outside_img, "", 0, "实拍图", "2026-12-20T03:00:00");
        photo("ap6", "c1", &base, "front", 0, "同当前画面", "2026-12-20T06:00:00");
        photo("ap4", "c2", &zhou_front, "front", 1, "正面", "2026-12-20T04:00:00");
        photo("ap5", "c3", &c3_img, "front", 1, "正面", "2026-12-20T05:00:00");

        Env {
            store: Db(std::sync::Mutex::new(conn)),
            root,
            outside,
            base,
            old,
            lin_front,
            lin_side,
            ext_old,
            outside_img,
        }
    }

    fn cleanup(env: &Env) {
        let _ = fs::remove_dir_all(&env.root);
        let _ = fs::remove_dir_all(&env.outside);
    }

    #[test]
    fn lists_three_groups_with_labels_and_asset_flags() {
        let env = setup("groups");
        let conn = env.store.0.lock().unwrap();
        let v = shot_pose_refs_core(&conn, &env.root, "s1").unwrap();
        let items = v["items"].as_array().unwrap();
        let groups: Vec<&str> = items.iter().map(|x| x["group"].as_str().unwrap()).collect();
        // 固定组序：本镜候选 → 角色定妆图 → 外部姿态图
        assert_eq!(groups, vec!["shot", "shot", "sheet", "sheet", "sheet", "sheet", "external"], "{groups:?}");
        assert_eq!(v["counts"], json!({ "shot": 2, "sheet": 4, "external": 1 }));
        assert_eq!(v["base_image"].as_str().unwrap(), env.base);
        assert_eq!(items[0]["kind"], "current");
        assert_eq!(items[0]["label"].as_str().unwrap(), "当前画面 · g18_base.png");
        assert_eq!(items[0]["usable"], true);
        assert_eq!(items[0]["needs_import"], false);
        assert_eq!(items[1]["label"].as_str().unwrap(), "候选 · g18_old.png");
        // 已软删候选、视频候选都不列：旧候选路径只出现一次，候选组恰好 2 项
        assert_eq!(items.iter().filter(|x| x["path"] == env.old).count(), 1);
        assert_eq!(items.iter().filter(|x| x["group"] == "shot").count(), 2);

        // 定妆图：本镜绑定的林晴在前（in_shot=true），同项目其它角色周野在后；已删角色不列
        assert_eq!(items[2]["label"], "林晴 · 正面");
        assert_eq!(items[2]["character_id"], "c1");
        assert_eq!(items[2]["character_name"], "林晴");
        assert_eq!(items[2]["in_shot"], true);
        assert_eq!(items[2]["adopted"], true);
        assert_eq!(items[2]["usable"], true);
        assert_eq!(items[2]["path"].as_str().unwrap(), env.lin_front);
        assert_eq!(items[3]["label"], "林晴 · 45° 侧面");
        assert_eq!(items[3]["path"].as_str().unwrap(), env.lin_side);
        // 工程外的实拍定妆图：能选但要先导入
        assert_eq!(items[4]["character_name"], "林晴");
        assert_eq!(items[4]["label"], "林晴 · 实拍图");
        assert_eq!(items[4]["usable"], false);
        assert_eq!(items[4]["needs_import"], true);
        assert_eq!(items[4]["path"].as_str().unwrap(), env.outside_img);
        assert_eq!(items[5]["label"], "周野 · 正面");
        assert_eq!(items[5]["in_shot"], false);
        // 与当前画面同一张图的定妆图被去重（先到先得：候选组已列）
        assert!(!items.iter().any(|x| x["group"] == "sheet" && x["path"] == env.base));
        assert!(!items.iter().any(|x| x["character_id"] == "c3"), "已删角色的定妆图不应出现");

        // 外部姿态图：已导入 assets/pose_refs/ 的直接可用
        assert_eq!(items[6]["label"], "外部姿态图 · pose_ext_20261226_010000.png");
        assert_eq!(items[6]["path"].as_str().unwrap(), env.ext_old);
        assert_eq!(items[6]["usable"], true);
        assert_eq!(items[6]["needs_import"], false);
        // 不存在的镜头给中文原因
        assert!(shot_pose_refs_core(&conn, &env.root, "no_such").unwrap_err().contains("镜头不存在"));
        drop(conn);
        cleanup(&env);
    }

    #[test]
    fn import_copies_into_project_assets_and_new_external_item_appears() {
        let env = setup("import");
        let conn = env.store.0.lock().unwrap();
        // 工程外图片：导入后落在 assets/pose_refs/，返回新路径
        let first = import_pose_ref_from(&env.root, &env.outside_img).unwrap();
        assert_eq!(first["imported"], true);
        let p1 = first["path"].as_str().unwrap().to_string();
        assert!(Path::new(&p1).is_file());
        assert!(p1.starts_with(&env.root.join("assets").join("pose_refs").to_string_lossy().to_string()));
        assert!(Path::new(&p1).file_name().unwrap().to_string_lossy().starts_with("pose_upload_outside_"));
        assert!(crate::imgedit::inside_assets(&env.root, &p1));        // 再导入同一张：不覆盖旧图（新文件名）
        let second = import_pose_ref_from(&env.root, &env.outside_img).unwrap();
        let p2 = second["path"].as_str().unwrap().to_string();
        assert_ne!(p1, p2);
        assert!(Path::new(&p1).is_file() && Path::new(&p2).is_file());

        // 已在工程 assets/ 内的定妆图：原样返回，不重复复制
        let inside = import_pose_ref_from(&env.root, &env.lin_front).unwrap();
        assert_eq!(inside["imported"], false);
        assert_eq!(inside["path"].as_str().unwrap(), env.lin_front);

        // 选择器刷新：外部组多了两张新导入的图（新→旧在前），定妆图与候选组不受影响
        let v = shot_pose_refs_core(&conn, &env.root, "s1").unwrap();
        assert_eq!(v["counts"], json!({ "shot": 2, "sheet": 4, "external": 3 }));
        let ext: Vec<&str> = v["items"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|x| x["group"] == "external")
            .map(|x| x["path"].as_str().unwrap())
            .collect();
        assert!(ext.contains(&p1.as_str()) && ext.contains(&p2.as_str()) && ext.contains(&env.ext_old.as_str()));

        // 坏输入：中文原因且不落盘
        let before = fs::read_dir(env.root.join("assets/pose_refs")).unwrap().count();
        assert!(import_pose_ref_from(&env.root, "  ").unwrap_err().contains("没有选择"));
        assert!(import_pose_ref_from(&env.root, &env.outside.join("nope.png").to_string_lossy())
            .unwrap_err()
            .contains("不存在"));
        let note = env.outside.join("note.png");
        fs::write(&note, b"not an image at all").unwrap();
        assert!(import_pose_ref_from(&env.root, &note.to_string_lossy())
            .unwrap_err()
            .contains("不是可识别的图片"));
        assert_eq!(fs::read_dir(env.root.join("assets/pose_refs")).unwrap().count(), before);
        drop(conn);
        cleanup(&env);
    }
}

/// P6-3：采用即回流（事务内）——在内存库上验证，不依赖真实通道与磁盘。
#[cfg(test)]
mod adopt_backflow_tests {
    use super::*;
    use rusqlite::Connection;

    fn store() -> Db {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(db::SCHEMA).unwrap();
        db::upsert(&conn, "project", &json!({ "id": "p1", "title": "t" })).unwrap();
        db::upsert(&conn, "episode", &json!({ "id": "e1", "project_id": "p1", "index_no": 1 })).unwrap();
        db::upsert(&conn, "character", &json!({ "id": "c1", "project_id": "p1", "name": "林渡" })).unwrap();
        db::upsert(
            &conn,
            "shot",
            &json!({ "id": "s1", "episode_id": "e1", "index_no": 2, "character_ids": "[\"c1\"]" }),
        )
        .unwrap();
        Db(std::sync::Mutex::new(conn))
    }

    fn candidate(store: &Db, id: &str, kind: &str, path: &str) -> String {
        let conn = store.0.lock().unwrap();
        let row = db::upsert(
            &conn,
            "shot_assets",
            &json!({ "id": id, "shot_id": "s1", "kind": kind, "path": path, "adopted": 0 }),
        )
        .unwrap();
        row["id"].as_str().unwrap().to_string()
    }

    fn photo_count(store: &Db) -> usize {
        let conn = store.0.lock().unwrap();
        let n: i64 = conn
            .query_row("SELECT count(*) FROM asset_photos", [], |r| r.get(0))
            .unwrap();
        n as usize
    }

    /// 采用画面候选：候选 adopted + shot.image_path + 资产照片回流一次做完
    #[test]
    fn adopt_image_writes_backflow_in_same_transaction() {
        let s = store();
        let a = candidate(&s, "sa1", "image", "D:/data/images/a.jpg");
        let out = adopt_asset_db(&s, &a).unwrap();
        assert_eq!(out["kind"], json!("image"));
        assert_eq!(out["shot"]["image_path"], json!("D:/data/images/a.jpg"));
        let back = out["backflow"].as_array().unwrap().clone();
        assert_eq!(back.len(), 1);
        assert_eq!(back[0]["adopted"], json!(true), "角色还没有参考图 → 这张自动采用参考图");

        let conn = s.0.lock().unwrap();
        let row: (String, String, String, i64) = conn
            .query_row(
                "SELECT asset_id, source, source_shot_id, adopted FROM asset_photos",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .unwrap();
        assert_eq!(row.0, "c1");
        assert_eq!(row.1, "from_shot");
        assert_eq!(row.2, "s1");
        assert_eq!(row.3, 1);
    }

    /// 换一张再采用：镜头换图、候选唯一 adopted，但角色参考图不被动走
    #[test]
    fn second_adopt_keeps_first_casting() {
        let s = store();
        let a = candidate(&s, "sa1", "image", "D:/data/images/a.jpg");
        let b = candidate(&s, "sa2", "image", "D:/data/images/b.jpg");
        adopt_asset_db(&s, &a).unwrap();
        let out = adopt_asset_db(&s, &b).unwrap();
        assert_eq!(out["shot"]["image_path"], json!("D:/data/images/b.jpg"));
        assert_eq!(photo_count(&s), 2, "第二张也要回流进资产库");
        let conn = s.0.lock().unwrap();
        let adopted_path: String = conn
            .query_row(
                "SELECT path FROM asset_photos WHERE adopted = 1",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(adopted_path, "D:/data/images/a.jpg", "已有参考图不被覆盖");
        let adopted_candidates: i64 = conn
            .query_row("SELECT count(*) FROM shot_assets WHERE adopted = 1", [], |r| r.get(0))
            .unwrap();
        assert_eq!(adopted_candidates, 1);
    }

    /// 音频候选不进照片表
    #[test]
    fn adopt_audio_does_not_touch_asset_photos() {
        let s = store();
        let a = candidate(&s, "sa_audio", "audio", "D:/data/audio/a.mp3");
        adopt_asset_db(&s, &a).unwrap();
        assert_eq!(photo_count(&s), 0);
    }

    /// 事务性：中途失败必须整体回滚，不能留下「镜头换了图、资产库没图」的半成品
    #[test]
    fn adopt_rolls_back_on_failure() {
        let s = store();
        let a = candidate(&s, "sa1", "image", "D:/data/images/a.jpg");
        {
            let conn = s.0.lock().unwrap();
            conn.execute_batch(
                "CREATE TRIGGER fail_shot_image BEFORE UPDATE OF image_path ON shot
                 BEGIN SELECT RAISE(ABORT, 'boom'); END;",
            )
            .unwrap();
        }
        let err = adopt_asset_db(&s, &a).unwrap_err();
        assert!(err.contains("采用") || err.contains("失败"), "应报错：{err}");

        // 回滚后：候选仍是 adopted=0，资产库没有照片，镜头没有 image_path
        let conn = s.0.lock().unwrap();
        let cand_adopted: i64 = conn
            .query_row("SELECT adopted FROM shot_assets WHERE id = 'sa1'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(cand_adopted, 0, "候选 adopted 应随事务回滚");
        let n: i64 = conn.query_row("SELECT count(*) FROM asset_photos", [], |r| r.get(0)).unwrap();
        assert_eq!(n, 0, "回流照片应随事务回滚");
        let img: Option<String> = conn
            .query_row("SELECT image_path FROM shot WHERE id = 's1'", [], |r| r.get(0))
            .unwrap();
        assert!(img.unwrap_or_default().is_empty());
    }
}


/// P6-3 真实数据验证：拿真实库的**副本**走一遍「分镜采用 → 回流资产照片表」，
/// 核对照片数与 adopted 状态。真实库本身不动（历史镜头的 character_ids 是 NULL，回流本就无事发生）。
#[cfg(test)]
mod live_backflow {
    use super::*;

    fn copy_db() -> std::path::PathBuf {
        let src = std::path::PathBuf::from("target/debug/data/project.db");
        let dir = std::env::current_dir().unwrap().join("temp");
        std::fs::create_dir_all(&dir).unwrap();
        let dst = dir.join("live_backflow.db");
        let _ = std::fs::remove_file(&dst);
        std::fs::copy(&src, &dst).expect("复制库失败：先跑一次应用生成 project.db");
        dst
    }

    #[test]
    #[ignore = "跑真实库副本：核对采用即回流的照片数与 adopted 状态"]
    fn live_backflow_on_real_copy() {
        let dst = copy_db();
        let conn = db::open(&dst).expect("打开副本库失败");
        let store = Db(std::sync::Mutex::new(conn));

        // 真实图：直接用分镜已产出的两张图当候选产物
        let img_dir = std::path::PathBuf::from("target/debug/data/assets/images");
        let mut imgs: Vec<String> = std::fs::read_dir(&img_dir)
            .expect("读图片目录失败")
            .filter_map(|x| x.ok())
            .map(|e| e.path().to_string_lossy().to_string())
            .filter(|p| p.to_lowercase().ends_with(".jpg"))
            .collect();
        imgs.sort();
        assert!(imgs.len() >= 2, "至少需要两张真实分镜图");
        let (img_a, img_b) = (imgs[0].clone(), imgs[1].clone());

        let (shot_id, char_id, char_name) = {
            let conn = store.0.lock().unwrap();
            let ch = db::list(&conn, "character", None, None)
                .unwrap()
                .into_iter()
                .find(|c| c.get("name").and_then(|v| v.as_str()) == Some("林渡"))
                .expect("真实库里应有角色「林渡」");
            let shot = db::list(&conn, "shot", None, None)
                .unwrap()
                .into_iter()
                .next()
                .expect("真实库里应有镜头");
            let shot_id = shot.get("id").and_then(|v| v.as_str()).unwrap().to_string();
            // 历史镜头 character_ids 全是 NULL，这里在副本上补上，模拟「重新拆镜后」的正常场景
            db::upsert(&conn, "shot", &json!({ "id": shot_id, "character_ids": "[\"char_demo_1\"]" })).unwrap();
            (
                shot_id,
                ch.get("id").and_then(|v| v.as_str()).unwrap().to_string(),
                ch.get("name").and_then(|v| v.as_str()).unwrap().to_string(),
            )
        };

        let count_photos = |store: &Db, adopted_only: bool| -> i64 {
            let conn = store.0.lock().unwrap();
            let sql = if adopted_only {
                "SELECT count(*) FROM asset_photos WHERE asset_type='character' AND asset_id='char_demo_1' AND adopted=1 AND deleted_at IS NULL"
            } else {
                "SELECT count(*) FROM asset_photos WHERE asset_type='character' AND asset_id='char_demo_1' AND deleted_at IS NULL"
            };
            conn.query_row(sql, [], |r| r.get(0)).unwrap()
        };

        let before = count_photos(&store, false);
        let before_adopted = count_photos(&store, true);
        eprintln!("[backflow-live] 起点：{char_name} 照片 {before} 张，adopted {before_adopted} 张");

        // 两张候选（同一镜头），依次采用
        let (a_id, b_id) = {
            let conn = store.0.lock().unwrap();
            let a = db::upsert(
                &conn,
                "shot_assets",
                &json!({ "shot_id": shot_id, "kind": "image", "path": img_a, "adopted": 0 }),
            )
            .unwrap();
            let b = db::upsert(
                &conn,
                "shot_assets",
                &json!({ "shot_id": shot_id, "kind": "image", "path": img_b, "adopted": 0 }),
            )
            .unwrap();
            (
                a["id"].as_str().unwrap().to_string(),
                b["id"].as_str().unwrap().to_string(),
            )
        };

        let r1 = adopt_asset_db(&store, &a_id).expect("第一次采用失败");
        let back = r1["backflow"].as_array().cloned().unwrap_or_default();
        eprintln!(
            "[backflow-live] 采用 A：回流 {:?} → 照片 {} 张，adopted {}",
            back,
            count_photos(&store, false),
            count_photos(&store, true)
        );
        assert_eq!(count_photos(&store, false), before + 1, "采用一张图应回流一张照片");

        let r2 = adopt_asset_db(&store, &b_id).expect("第二次采用失败");
        let back2 = r2["backflow"].as_array().cloned().unwrap_or_default();
        eprintln!(
            "[backflow-live] 采用 B：回流 {:?} → 照片 {} 张，adopted {}",
            back2,
            count_photos(&store, false),
            count_photos(&store, true)
        );
        assert_eq!(count_photos(&store, false), before + 2, "第二张也要回流");
        assert_eq!(r2["shot"]["image_path"], json!(img_b), "镜头当前采用要换成 B");
        let adopted_path: String = {
            let conn = store.0.lock().unwrap();
            conn.query_row(
                "SELECT path FROM asset_photos WHERE asset_type='character' AND asset_id='char_demo_1' AND adopted=1 AND deleted_at IS NULL",
                [],
                |r| r.get(0),
            )
            .unwrap()
        };
        // 旧库 casting_ref 为空 → 第一张回流图应自动采用参考图并保持不被第二张抢走
        eprintln!("[backflow-live] 当前参考图 = {adopted_path}");
        assert_eq!(adopted_path, img_a, "已自动采用参考图的第一张不应被后续回流覆盖");
        assert_eq!(count_photos(&store, true), 1);

        // 就绪状态：有 adopted 之后角色应变为 ready
        let rows = crate::assets::list_with_status(&store.0.lock().unwrap(), "character", None).unwrap();
        let lin = rows.iter().find(|r| r["id"] == json!(char_id)).unwrap();
        eprintln!(
            "[backflow-live] 就绪状态：ready={} photo_count={} adopted_path={}",
            lin["ready"], lin["photo_count"], lin["adopted_path"]
        );
        assert_eq!(lin["ready"], json!(true), "有提示词 + 有参考图 → 就绪");
        assert_eq!(lin["photo_count"], json!(before + 2));

        drop(store);
        let _ = std::fs::remove_file(&dst);
    }
}


/// P6-2：草案判定与合成剔除口径（纯函数）
#[cfg(test)]
mod draft_gate_tests {
    use super::*;

    #[test]
    fn draft_only_when_characters_without_reference() {
        // 有角色但没参考图 → 草案
        assert_eq!(draft_reason_of(true, true), "图为草案");
        // 有角色且有参考图 → 正式
        assert_eq!(draft_reason_of(true, false), "");
        // 空镜（没有关联角色）→ 不参与判定，永远正式
        assert_eq!(draft_reason_of(false, true), "");
        assert_eq!(draft_reason_of(false, false), "");
    }

    #[test]
    fn compose_skips_only_draft_still_images() {
        // 草案静帧 → 剔除
        assert!(compose_skips_draft(false, true, true));
        // 同镜头已经有视频 → 视频是正式产物，照常合成
        assert!(!compose_skips_draft(true, true, true));
        // 正式静帧 → 合成
        assert!(!compose_skips_draft(false, true, false));
        // 根本没有图 → 走「缺素材」计数，不算草案
        assert!(!compose_skips_draft(false, false, true));
    }
}

/// P7 取证日志的纯函数单测：脱敏、命中字段、以及「拼接规则未被改动」三条底线。
#[cfg(test)]
mod observability_tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn sanitize_url_keeps_path_and_masks_query_values() {
        assert_eq!(
            sanitize_url(
                "https://api-maas.teleai.com.cn/aipaas-file/lm/a/b.mp4?sign=0123456789abcdef&e=1700000000"
            ),
            "https://api-maas.teleai.com.cn/aipaas-file/lm/a/b.mp4?sign=(len16)&e=(len10)"
        );
        // 没 query 时原样返回
        assert_eq!(sanitize_url("https://h/p/x.mp4"), "https://h/p/x.mp4");
        // 空串不 panic
        assert_eq!(sanitize_url("   "), "");
        // fragment 不参与脱敏输出
        assert_eq!(sanitize_url("https://h/x.mp4?k=1#frag"), "https://h/x.mp4?k=(len1)");
    }

    #[test]
    fn pick_video_link_hit_reports_field_path() {
        // 顶层 video_url
        assert_eq!(pick_video_link(&json!({"video_url": "https://a/b.mp4"})), "https://a/b.mp4");
        let (k, v) = pick_video_link_hit(&json!({"video_url": "https://a/b.mp4"}));
        assert_eq!((k.as_str(), v.as_str()), ("video_url", "https://a/b.mp4"));
        // 嵌套 output.video_url
        let (k2, v2) = pick_video_link_hit(&json!({"output": {"video_url": "lm/x.mp4"}}));
        assert_eq!((k2.as_str(), v2.as_str()), ("output.video_url", "lm/x.mp4"));
        // 数组元素 data[0].url
        let (k3, v3) = pick_video_link_hit(&json!({"data": [{"url": "p.mp4"}]}));
        assert_eq!((k3.as_str(), v3.as_str()), ("data[0].url", "p.mp4"));
        // 取不到就是空（与旧实现一致）
        assert_eq!(pick_video_link(&json!({"status": "running"})), "");
        assert_eq!(pick_video_link_hit(&json!({"status": "running"})).0, "");
    }

    #[test]
    fn teleai_abs_link_rules_are_untouched() {
        let base = "https://api-maas.teleai.com.cn";
        assert!(url_is_absolute("https://cdn.example.com/x.mp4"));
        assert!(!url_is_absolute("lm/x.mp4"));
        assert!(!url_is_absolute("/v1/x.mp4"));
        // 绝对地址原样放行
        assert_eq!(teleai_abs_link(base, "https://cdn/x.mp4"), "https://cdn/x.mp4");
        // 相对地址一律落到 /aipaas-file/lm 代理下：带前导斜杠拼 {origin}/aipaas-file/lm{link}，
        // 裸相对路径拼 {origin}/aipaas-file/lm/{link}
        assert_eq!(
            teleai_abs_link(base, "/v1/x.mp4"),
            "https://api-maas.teleai.com.cn/aipaas-file/lm/v1/x.mp4"
        );
        assert_eq!(
            teleai_abs_link(base, "lm/x.mp4"),
            "https://api-maas.teleai.com.cn/aipaas-file/lm/lm/x.mp4"
        );
    }

    /// 回归：Xing-Video2.1 返回的是**带前导斜杠**的签名路径，
    /// 必须拼成 {origin}/aipaas-file/lm{link} 才能命中文件网关（裸域名会被 openresty 直接 404）。
    /// 下面这条地址形态已实测返回 HTTP 200、3.4MB MP4。
    #[test]
    fn teleai_video_signed_path_gets_gateway_prefix() {
        let base = "https://api-maas.teleai.com.cn";
        let link = "/xinghe-model/aipaas/algo_temp/task_ef084a36f8334c79a4b8bca668f45375_1796819895_video.mp4?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=LTAIxxx%2F20261209%2Fcn-north-1%2Fs3%2Faws4_request&X-Amz-Date=20261209T102000Z&X-Amz-Expires=3600&X-Amz-SignedHeaders=host&X-Amz-Signature=6f1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c";
        let want = "https://api-maas.teleai.com.cn/aipaas-file/lm/xinghe-model/aipaas/algo_temp/task_ef084a36f8334c79a4b8bca668f45375_1796819895_video.mp4?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=LTAIxxx%2F20261209%2Fcn-north-1%2Fs3%2Faws4_request&X-Amz-Date=20261209T102000Z&X-Amz-Expires=3600&X-Amz-SignedHeaders=host&X-Amz-Signature=6f1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c";
        assert_eq!(teleai_abs_link(base, link), want);
        // 同一规则下，签名查询串必须原样保留（不能被截断或改写）
        assert!(teleai_abs_link(base, link).ends_with("&X-Amz-Signature=6f1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c"));
        // 反例保护：不能再退化成「裸域名 + 原路径」
        assert_ne!(
            teleai_abs_link(base, link),
            "https://api-maas.teleai.com.cn/xinghe-model/aipaas/algo_temp/task_ef084a36f8334c79a4b8bca668f45375_1796819895_video.mp4?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=LTAIxxx%2F20261209%2Fcn-north-1%2Fs3%2Faws4_request&X-Amz-Date=20261209T102000Z&X-Amz-Expires=3600&X-Amz-SignedHeaders=host&X-Amz-Signature=6f1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c"
        );
        // 带前导斜杠 / 不带前导斜杠，最终都必须落在 /aipaas-file/lm 下
        assert!(teleai_abs_link(base, "/a/b.mp4").contains("/aipaas-file/lm/a/b.mp4"));
        assert!(teleai_abs_link(base, "a/b.mp4").contains("/aipaas-file/lm/a/b.mp4"));
    }
}

#[cfg(test)]
mod text_anchor_tests {
    use super::*;

    /// 纯文生图的一致性锁：带名字 + 外观锚点，且必须写死「不许换装/换脸/改年龄感」
    #[test]
    fn anchor_block_carries_name_and_hard_rules() {
        let chars = vec![
            ("陈小满".to_string(), "黑发，脸颊有旧疤，深蓝反光条工装".to_string()),
            ("周砚".to_string(), "寸头，左耳缺角，灰白中山装".to_string()),
        ];
        let s = text_anchor_block(&chars);
        assert!(s.starts_with("角色一致性硬约束："));
        assert!(s.contains("陈小满（黑发，脸颊有旧疤，深蓝反光条工装）"));
        assert!(s.contains("周砚（寸头，左耳缺角，灰白中山装）"));
        assert!(s.contains("不得换装、换脸或改变年龄感"));
    }

    /// 空镜（没有角色）不能被塞进一致性约束；只有名字没有外观也不拼
    #[test]
    fn anchor_block_is_empty_without_usable_anchor() {
        assert_eq!(text_anchor_block(&[]), "");
        assert_eq!(text_anchor_block(&[("无名".to_string(), "   ".to_string())]), "");
    }

    /// 没有名字时只保留外观锚点，不能拼出「（……）」这种残缺括号
    #[test]
    fn anchor_block_handles_missing_name() {
        let s = text_anchor_block(&[("".to_string(), "银发，白袍".to_string())]);
        assert!(s.contains("银发，白袍"));
        assert!(!s.contains("（）"));
    }
}

#[cfg(test)]
mod sheet_prompt_tests {
    use super::*;

    const ANCHOR: &str = "男性，二十七八岁，洗白的深灰冲锋衣，黑色工装裤，旧跑鞋";

    /// G-17 三视图服装完整锁：正面/侧面/背面都必须带「上装、下装、鞋齐全 + 服装完整不裁切」
    #[test]
    fn full_body_views_carry_complete_outfit_lock() {
        for key in ["front", "side", "back"] {
            let s = sheet_view_prompt("电影感写实", ANCHOR, "正面站姿", key);
            assert!(s.contains(ANCHOR), "{key} 必须带锚点原句");
            assert!(s.contains("全身完整入镜"), "{key} 缺全身入镜：{s}");
            assert!(s.contains("上装、下装、鞋齐全"), "{key} 缺服装齐全：{s}");
            assert!(s.contains("服装完整不裁切、不缺件、不换装"), "{key} 缺服装完整锁：{s}");
        }
        let side = sheet_view_prompt("电影感写实", ANCHOR, "侧身站姿", "side");
        assert!(side.contains("同一个人物、同套服装与配色，以正面视角为基准，只改变观察角度"));
        assert!(side.contains("电影感写实"));
        // 提示词已含锚点时不再重复拼一遍
        let with_anchor = format!("{ANCHOR}，正面站姿，纯灰背景");
        let s = sheet_view_prompt("", ANCHOR, &with_anchor, "front");
        assert_eq!(s.matches(ANCHOR).count(), 1, "锚点不许重复出现：{s}");
    }

    /// 特写视角不套「全身入镜」（否则会逼模型给特写留全身），改用细节一致锁
    #[test]
    fn closeup_views_use_detail_lock_instead_of_full_body() {
        for key in ["face", "detail", "closeup_face"] {
            let s = sheet_view_prompt("", ANCHOR, "面部特写", key);
            assert!(s.contains(SHEET_CLOSEUP_LOCK), "{key} 缺细节一致锁：{s}");
            assert!(!s.contains("全身完整入镜"), "{key} 是特写，不该要求全身：{s}");
            assert!(s.contains("服装与配饰细节必须与正面锚点完全一致"));
        }
    }
}

#[cfg(test)]
mod ref_gen_unit_tests {
    use super::*;

    fn tiny_png(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join("f2studio_ref_gen_unit");
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join(format!("t_{tag}.png"));
        image::RgbImage::from_pixel(2, 2, image::Rgb([7, 8, 9]))
            .save_with_format(&p, image::ImageFormat::Png)
            .unwrap();
        p
    }

#[test]
    fn proxy_is_direct_by_default_and_only_uses_explicit_config() {
        // 默认直连
        set_proxy(false, None);
        assert!(proxy_url().is_none(), "默认必须直连");
        // 环境变量不再被读取（旧行为是读 HTTPS_PROXY）
        std::env::set_var("HTTPS_PROXY", "http://127.0.0.1:2080");
        assert!(proxy_url().is_none(), "不得读环境变量代理");
        // 显式开启 + 合法地址才启用
        set_proxy(true, Some("127.0.0.1:7897".into()));
        assert_eq!(proxy_url().as_deref(), Some("http://127.0.0.1:7897"));
        // 地址非法 → 等于没开
        set_proxy(true, Some("   ".into()));
        assert!(proxy_url().is_none());
        // 关闭立即回到直连
        set_proxy(true, Some("http=127.0.0.1:7897;https=127.0.0.1:7897".into()));
        assert_eq!(proxy_url().as_deref(), Some("http://127.0.0.1:7897"));
        set_proxy(false, Some("http://127.0.0.1:7897".into()));
        assert!(proxy_url().is_none(), "关掉开关必须直连");
        std::env::remove_var("HTTPS_PROXY");
    }

    #[test]
    fn data_uri_carries_mime_and_payload() {
        let p = tiny_png("uri");
        let uri = image_file_to_data_uri(&p.to_string_lossy()).expect("应能转成 data uri");
        assert!(uri.starts_with("data"));
        assert!(uri.contains("image/png"));
        assert!(uri.contains("base64,"));
        assert!(uri.len() > 60, "payload 不应为空：len={}", uri.len());
    }

    /// 参考取材：静帧排最前、角色定妆随后；界面参考条与真实请求都用这一份结果。
    #[test]
    fn collect_video_refs_excludes_frame_and_uses_assets() {
        let dir = std::env::temp_dir().join(format!("f2studio_refpick_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let db_path = dir.join("rp.db");
        let _ = std::fs::remove_file(&db_path);
        let conn = crate::db::open(&db_path).expect("建库");
        let frame = tiny_png("rp_frame");
        let cast = tiny_png("rp_cast");
        crate::db::upsert(&conn, "project", &json!({ "id": "p_rp", "title": "测试项目" })).unwrap();
        crate::db::upsert(
            &conn,
            "character",
            &json!({ "id": "c_rp", "name": "测试角色", "project_id": "p_rp" }),
        )
        .unwrap();
        crate::db::upsert(
            &conn,
            "asset_photos",
            &json!({
                "id": "ap_rp_1",
                "asset_type": "character",
                "asset_id": "c_rp",
                "path": cast.to_string_lossy(),
                "view_key": "front",
                "adopted": 1
            }),
        )
        .unwrap();

        crate::db::upsert(
            &conn,
            "episode",
            &json!({ "id": "ep_rp", "project_id": "p_rp", "index_no": 1, "title": "测试集" }),
        )
        .unwrap();
        let shot = json!({
            "id": "s_rp",
            "episode_id": "ep_rp",
            "index_no": 1,
            "image_path": frame.to_string_lossy(),
            "character_ids": "c_rp"
        });
        crate::db::upsert(&conn, "shot", &shot).unwrap();
        let store = crate::db::Db(std::sync::Mutex::new(conn));
        let picks = collect_video_refs(&store, &dir, "s_rp");
        let conn = store.0.lock().unwrap();
        // 关键契约：本镜帧图（静帧）绝不进入视频参考——参考只吃资产筹备的角色/场景/道具。
        assert!(
            picks.iter().all(|x| x.kind != "frame"),
            "帧图不得进入视频参考：{:?}",
            picks.iter().map(|x| (x.kind, x.label.clone())).collect::<Vec<_>>()
        );
        assert!(
            picks
                .iter()
                .all(|x| x.kind == "cast" || x.kind == "scene" || x.kind == "prop"),
            "参考来源只能是 cast / scene / prop"
        );
        drop(conn);
        let _ = std::fs::remove_file(&db_path);
    }

    /// 没静帧、角色也没采用图 → 取材为空，界面据此显示「纯文字」。
    #[test]
    fn collect_video_refs_empty_means_text_only() {
        let dir = std::env::temp_dir().join(format!("f2studio_refpick_empty_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let db_path = dir.join("rp2.db");
        let _ = std::fs::remove_file(&db_path);
        let conn = crate::db::open(&db_path).expect("建库");
        let store = crate::db::Db(std::sync::Mutex::new(conn));
        assert!(collect_video_refs(&store, &dir, "s_missing").is_empty());
        drop(store);
        let _ = std::fs::remove_file(&db_path);
    }

    /// 视频参考通道的判定与地址补全：Reference 走 Base64 多图，2.1 不支持本地图。
    #[test]
    fn video_reference_channel_routing() {
        let mk = |model: &str, base: &str| MediaCfg {
            id: "p".into(),
            name: "t".into(),
            base_url: base.into(),
            api_key: String::new(),
            model: model.into(),
            timeout_sec: 60,
            extra: String::new(),
        };

        let r = mk("Xing-Video2.0-Reference", "https://api-maas.teleai.com.cn");
        assert!(is_teleai_video_ref(&r), "Reference 模型必须识别为参考通道");
        assert_eq!(
            teleai_video_ref_submit_url(&r.base_url),
            "https://api-maas.teleai.com.cn/aipaas/mllm/v1/videoGenReferenceBl/video-synthesis"
        );

        let plain = mk("Xing-Video2.1", "https://api-maas.teleai.com.cn");
        assert!(!is_teleai_video_ref(&plain), "2.1 不是参考通道");

        // 已经写全提交地址的，原样沿用，不再二次拼接
        let full = mk(
            "Xing-Video2.0-Reference",
            "https://x.example.com/aipaas/mllm/v1/videoGenReferenceBl/video-synthesis",
        );
        assert_eq!(teleai_video_ref_submit_url(&full.base_url), full.base_url);

        // 裸 Base64：Reference 通道原文只按 http(s) 前缀区分 URL，其余按 Base64，不能带 data 前缀
        let p = tiny_png("vref");
        let b = image_file_to_base64(&p.to_string_lossy()).expect("应能转成裸 base64");
        assert!(!b.starts_with("data"), "不能带 data URI 前缀：{}", &b[..b.len().min(16)]);
        assert!(b.len() > 20, "payload 不应为空");
        assert!(image_file_to_base64("definitely_not_here_7c1.png").is_none());
    }

    /// 三条视频通道的请求体 ratio 必须跟随项目配置，非法/缺失回落 9:16；不写死。
    #[test]
    fn video_payload_ratio_follows_project_config_across_channels() {
        let media = vec![json!({ "type": "first_frame", "url": "AAAA" })];
        for ratio in ["9:16", "16:9", "1:1", "4:3", "3:4", "21:9"] {
            let r = build_video_payload(
                VideoChannel::TeleaiRef,
                "Xing-Video2.0-Reference",
                "p".into(),
                media.clone(),
                5.0,
                ratio,
            );
            assert_eq!(r["parameters"]["ratio"], json!(ratio));
            assert_eq!(r["return_mode"], json!(1));

            let t = build_video_payload(VideoChannel::Teleai, "Xing-Video2.1", "p".into(), media.clone(), 5.0, ratio);
            assert_eq!(t["parameters"]["ratio"], json!(ratio));
            assert_eq!(t["input"]["media"], json!(media));

            let g = build_video_payload(VideoChannel::Generic, "m", "p".into(), vec![], 5.0, ratio);
            assert_eq!(g["ratio"], json!(ratio));
            assert_eq!(g["duration"], json!(5));
        }
        for bad in ["", "32:9", "16:9\";evil"] {
            assert_eq!(
                build_video_payload(VideoChannel::TeleaiRef, "m", "p".into(), vec![], 5.0, bad)["parameters"]["ratio"],
                json!("9:16")
            );
            assert_eq!(
                build_video_payload(VideoChannel::Teleai, "m", "p".into(), vec![], 5.0, bad)["parameters"]["ratio"],
                json!("9:16")
            );
            assert_eq!(
                build_video_payload(VideoChannel::Generic, "m", "p".into(), vec![], 5.0, bad)["ratio"],
                json!("9:16")
            );
        }
    }

    /// shot → episode → project.config_json.aspect_ratio → 实际请求体 ratio 的完整链路。
    #[test]
    fn video_payload_ratio_uses_shot_project_chain() {
        let dir = std::env::temp_dir().join(format!("f2studio_payload_ratio_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let conn = crate::db::open(&dir.join("r.db")).unwrap();
        let store = crate::db::Db(std::sync::Mutex::new(conn));
        {
            let c = store.0.lock().unwrap();
            crate::db::upsert(&c, "project", &json!({"id":"p1","title":"P1","config_json": r#"{"aspect_ratio":"16:9"}"#})).unwrap();
            crate::db::upsert(&c, "episode", &json!({"id":"e1","project_id":"p1"})).unwrap();
            crate::db::upsert(&c, "shot", &json!({"id":"s1","episode_id":"e1"})).unwrap();
            crate::db::upsert(&c, "project", &json!({"id":"p2","title":"P2","config_json": "{}"})).unwrap();
            crate::db::upsert(&c, "episode", &json!({"id":"e2","project_id":"p2"})).unwrap();
            crate::db::upsert(&c, "shot", &json!({"id":"s2","episode_id":"e2"})).unwrap();
        }
        let ratio1 = crate::videoframe::shot_ratio(&store, "s1").unwrap();
        assert_eq!(
            build_video_payload(VideoChannel::TeleaiRef, "m", "p".into(), vec![], 5.0, ratio1)["parameters"]["ratio"],
            json!("16:9")
        );
        let ratio2 = crate::videoframe::shot_ratio(&store, "s2").unwrap();
        assert_eq!(
            build_video_payload(VideoChannel::Generic, "m", "p".into(), vec![], 5.0, ratio2)["ratio"],
            json!("9:16")
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn data_uri_missing_file_is_none() {
        assert!(image_file_to_data_uri("definitely_not_here_9f3a.png").is_none());
        assert!(image_file_to_data_uri("").is_none());
    }

    #[test]
    fn generations_url_normalizes_base() {
        assert_eq!(
            images_url("https://api.example.com/v1"),
            "https://api.example.com/v1/images/generations"
        );
        assert_eq!(
            images_url("https://api.example.com"),
            "https://api.example.com/v1/images/generations"
        );
        assert_eq!(
            images_url("https://api.example.com/v1/images/generations/"),
            "https://api.example.com/v1/images/generations"
        );
        assert_eq!(images_url(""), "");
    }

    fn cfg_of(base: &str, model: &str) -> MediaCfg {
        MediaCfg {
            id: "unit".into(),
            name: "unit".into(),
            base_url: base.into(),
            api_key: String::new(),
            model: model.into(),
            timeout_sec: 30,
            extra: String::new(),
        }
    }

    #[test]
    fn teleai_skips_generations_branch() {
        // 星辰走异步 multimodal，不该往 OpenAI 的 generations 上撞
        let cfg = cfg_of("https://api-maas.teleai.com.cn/v1", "Xing-Image2.0-Subject");
        assert!(is_teleai_image(&cfg));
    }

    #[tokio::test]
    async fn generations_without_existing_files_errors_before_network() {
        let cfg = cfg_of("https://api.example.com/v1", "agnes-image-2.5-flash");
        let files = vec!["no_such_ref_5c1.png".to_string()];
        let out = call_image_generations_with_refs(&cfg, "p", "1024x1024", &files).await;
        let err = out.expect_err("没有文件时应在本地就失败");
        assert!(err.contains("参考图文件都不存在"), "实际：{err}");
    }
}

#[cfg(test)]
mod video_frame_tests {
    use super::*;

    fn write_png(path: &Path) {
        if let Some(d) = path.parent() {
            std::fs::create_dir_all(d).unwrap();
        }
        image::RgbImage::from_pixel(4, 6, image::Rgb([9, 8, 7]))
            .save_with_format(path, image::ImageFormat::Png)
            .unwrap();
    }

    #[test]
    fn frame_import_copies_local_image_and_keeps_source() {
        let root = std::env::temp_dir().join(format!("f2studio_vf_import_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(root.join("assets")).unwrap();
        let outside = root.join("ext").join("up_frame.png");
        write_png(&outside);
        let src_bytes = std::fs::read(&outside).unwrap();

        let r = import_frame_from(&root, &outside.to_string_lossy()).unwrap();
        assert_eq!(r["ok"], true);
        assert_eq!(r["imported"], true);
        let p = PathBuf::from(r["path"].as_str().unwrap());
        assert!(p.starts_with(root.join("assets").join("frames")), "{p:?}");
        assert_eq!(std::fs::read(&p).unwrap(), src_bytes, "副本必须与源逐字节一致");
        assert!(outside.exists(), "复制不得移动/删除源文件");

        // 已在工程 assets 内：原样返回 imported=false，不重复复制
        let inside = root.join("assets").join("images").join("still.png");
        write_png(&inside);
        let before = std::fs::read_dir(root.join("assets").join("frames")).unwrap().count();
        let r2 = import_frame_from(&root, &inside.to_string_lossy()).unwrap();
        assert_eq!(r2["imported"], false);
        assert_eq!(r2["path"].as_str().unwrap(), inside.to_string_lossy());
        let after = std::fs::read_dir(root.join("assets").join("frames")).unwrap().count();
        assert_eq!(before, after, "工程内图片不应再复制一份");
    }

    #[test]
    fn frame_import_rejects_empty_missing_and_non_image_with_chinese_reasons() {
        let root = std::env::temp_dir().join(format!("f2studio_vf_err_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();
        let txt = root.join("note.txt");
        std::fs::write(&txt, "not an image").unwrap();

        let e1 = import_frame_from(&root, "  ").unwrap_err();
        assert!(e1.contains("没有选择要导入的本地图片"), "{e1}");
        let e2 = import_frame_from(&root, &root.join("no_such.png").to_string_lossy()).unwrap_err();
        assert!(e2.contains("不存在"), "{e2}");
        let e3 = import_frame_from(&root, &txt.to_string_lossy()).unwrap_err();
        assert!(e3.contains("不是可识别的图片"), "{e3}");
        assert!(!root.join("assets").join("frames").exists(), "失败调用不得落盘");
    }

    #[test]
    fn teleai_ref_channel_detected_without_media_flag() {
        let cfg = MediaCfg {
            id: "p".into(),
            name: "n".into(),
            base_url: "http://127.0.0.1:18766/video-synthesis".into(),
            api_key: String::new(),
            model: "Xing-Video2.0-Reference".into(),
            timeout_sec: 60,
            extra: String::new(),
        };
        assert!(is_teleai(&cfg.base_url));
        assert!(is_teleai_video_ref(&cfg));
        let plain = MediaCfg { model: "Xing-Video2.1".into(), ..cfg };
        assert!(!is_teleai_video_ref(&plain));
    }
}

/// 模型粒度切换（纯内存库，不联网）：media 的 cfg 解析同样认 model_override
#[cfg(test)]
mod model_override_tests {
    use super::*;

    fn store_with_channel(kind: &str) -> Db {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        conn.execute_batch(db::SCHEMA).unwrap();
        db::upsert(
            &conn,
            "provider_config",
            &json!({
                "id": "prov_a",
                "kind": kind,
                "name": "A通道",
                "base_url": "https://example.invalid/v1",
                "model": "A",
                "models_json": "[\"A\",\"B\"]",
                "enabled": 1,
                "priority": 1
            }),
        )
        .unwrap();
        Db(std::sync::Mutex::new(conn))
    }

    #[test]
    fn pick_cfg_applies_model_override_and_falls_back_to_row_model() {
        let store = store_with_channel("image");
        let cfg = pick_cfg_in(&store, "image", Some("prov_a"), Some("B")).unwrap();
        assert_eq!(cfg.model, "B", "override 非空应覆盖通道行 model");
        let cfg = pick_cfg_in(&store, "image", Some("prov_a"), None).unwrap();
        assert_eq!(cfg.model, "A", "无 override 应取通道行 model");
        let cfg = pick_cfg_in(&store, "image", Some("prov_a"), Some("  ")).unwrap();
        assert_eq!(cfg.model, "A", "空白 override 应视为未传");
        let cfg = pick_cfg_in(&store, "image", None, Some("B")).unwrap();
        assert_eq!(cfg.model, "B", "自动选通道时 override 同样生效");

        // 视频通道选择（含 Reference 兜底分支）也要透传 override
        let vstore = store_with_channel("video");
        let cfg = pick_video_cfg_in(&vstore, Some("prov_a"), Some("B")).unwrap();
        assert_eq!(cfg.model, "B");
        let cfg = pick_video_cfg_in(&vstore, None, Some("B")).unwrap();
        assert_eq!(cfg.model, "B");
    }

    #[test]
    fn character_design_settings_map_ratio_quality_ref_cap_and_segmented_prompt() {
        assert_eq!(image_size_from_ratio(Some("9:16"), "1k"), "720x1280");
        assert_eq!(image_size_from_ratio(Some("16:9"), "2k"), "2560x1440");
        assert_eq!(image_size_from_ratio(Some("1:1"), "4k"), "3072x3072");
        assert_eq!(image_size_from_ratio(None, ""), "720x1280");
        assert_eq!(quality_param_of("1k", true), "standard");
        assert_eq!(quality_param_of("2k", true), "highres");
        assert_eq!(quality_param_of("2k", false), "high");

        let store = store_with_channel("image");
        {
            let conn = store.0.lock().unwrap();
            let _ = conn.execute_batch("ALTER TABLE provider_config ADD COLUMN capabilities TEXT;");
        }
        assert_eq!(read_ref_cap(&store, "prov_a", "A").0, MAX_IMAGE_REFS);
        write_ref_cap_max(&store, "prov_a", "A", 3, "通道上限 3");
        assert_eq!(read_ref_cap(&store, "prov_a", "A").0, 3);
        write_ref_cap_max(&store, "prov_a", "A", 0, "未知能力");
        assert_eq!(read_ref_cap(&store, "prov_a", "A").0, MAX_IMAGE_REFS, "<=0 与前端 refLimitOf 口径一致");
        // 换模型后旧能力缓存不生效
        assert_eq!(read_ref_cap(&store, "prov_a", "B").0, MAX_IMAGE_REFS);

        let seg = "特写+三视图+局部细节\n【面部特写】窄长脸\n【三视图】脚底对齐\n【局部细节】1. 发饰：金属\n【画风】写实厚涂";
        let out = segmented_sheet_prompt("写实厚涂", "短寸黑发", seg, "front");
        assert!(out.contains("\n【面部特写】") && out.contains("\n【三视图】"), "{out}");
        assert!(out.contains("\n短寸黑发\n【面部特写】"), "分段提示词前置 canonical 锚点：{out}");
        assert!(out.contains(SHEET_OUTFIT_LOCK), "{out}");
        assert!(!out.contains("写实厚涂，特写+三视图"), "分段提示词不逗号乱串");
        let plain = segmented_sheet_prompt("写实厚涂", "短寸黑发", "正面站姿", "front");
        assert!(plain.contains("短寸黑发，正面站姿"), "{plain}");
    }

    #[test]
    fn character_prompt_persists_roundtrip_and_needs_no_look_gaps() {
        let store = store_with_channel("image");
        db::upsert(&store.0.lock().unwrap(), "project", &json!({ "id": "p1", "title": "P1" })).unwrap();
        let prompt = "特写+三视图\n【面部特写】林渡\n【三视图】脚底对齐\n【画风】写实厚涂";
        db::upsert(
            &store.0.lock().unwrap(),
            "character",
            &json!({ "id": "c1", "project_id": "p1", "name": "林渡", "sheet_prompt": prompt, "appearance": prompt, "views_json": "[]" }),
        )
        .unwrap();
        {
            let conn = store.0.lock().unwrap();
            let row = db::get_by_id(&conn, "character", "c1").unwrap();
            assert_eq!(row["sheet_prompt"], json!(prompt));
            assert_eq!(row["appearance"], json!(prompt));
            assert_eq!(row["views_json"], json!("[]"));
            assert_eq!(crate::look::canonical_anchor(&row), prompt);
            assert!(row.get("look_json").is_none() || row["look_json"].is_null(), "look_json 为空也应可出图");
        }
        // 部分更新：只改 sheet_prompt 不抹掉其它列
        db::upsert(&store.0.lock().unwrap(), "character", &json!({ "id": "c1", "sheet_prompt": "新提示词" })).unwrap();
        let row = db::get_by_id(&store.0.lock().unwrap(), "character", "c1").unwrap();
        assert_eq!(row["sheet_prompt"], json!("新提示词"));
        assert_eq!(row["name"], json!("林渡"));
    }
}

/// 2027-01-01 能力声明 / 2.1 与 Reference 选路同源
#[cfg(test)]
mod video_capability_tests {
    use super::*;

    fn mk_cfg(model: &str, base: &str) -> MediaCfg {
        MediaCfg {
            id: "p".into(),
            name: "n".into(),
            base_url: base.into(),
            api_key: String::new(),
            model: model.into(),
            timeout_sec: 60,
            extra: String::new(),
        }
    }

    fn store_with_video(rows: &[Value]) -> Db {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        conn.execute_batch(db::SCHEMA).unwrap();
        for r in rows {
            db::upsert(&conn, "provider_config", r).unwrap();
        }
        Db(std::sync::Mutex::new(conn))
    }

    fn video_row(id: &str, model: &str, priority: i64) -> Value {
        json!({
            "id": id,
            "kind": "video",
            "name": id,
            "base_url": "https://api-maas.teleai.com.cn/v1",
            "model": model,
            "models_json": format!("[\"{model}\"]"),
            "enabled": 1,
            "priority": priority,
        })
    }

    #[test]
    fn video_caps_declares_reference_and_frame_only_21() {
        let r = video_caps(&mk_cfg("Xing-Video2.0-Reference", "https://api-maas.teleai.com.cn/v1"));
        assert_eq!(r.reference_images, 6);
        assert!(r.first_frame && r.last_frame && !r.reference_video && !r.deprecated);

        let v21 = video_caps(&mk_cfg("Xing-Video2.1", "https://api-maas.teleai.com.cn/v1"));
        assert_eq!(v21.reference_images, 0, "2.1 不吃资产参考图");
        assert!(v21.first_frame && v21.last_frame, "2.1 支持首/尾帧");
        assert!(!v21.deprecated, "2.1 恢复可选，不再标弃用");

        let generic = video_caps(&mk_cfg("wanx2.1-t2v-turbo", "https://example.invalid/v1"));
        assert_eq!(generic.reference_images, 0);
        assert!(!generic.first_frame && !generic.last_frame);
    }

    #[test]
    fn auto_route_prefers_checked_reference_when_refs_exist() {
        // 2.1 优先级更高（1），Reference 优先级 10：无参考按优先级选 2.1；有参考优先已勾选的 Reference
        let store = store_with_video(&[
            video_row("p21", "Xing-Video2.1", 1),
            video_row("pref", "Xing-Video2.0-Reference", 10),
        ]);
        let text = resolve_video_cfg(&store, None, None, false).unwrap();
        assert_eq!(text.id, "p21", "无参考时 2.1 恢复可选，按优先级生效");
        assert_eq!(text.model, "Xing-Video2.1");
        let with_refs = resolve_video_cfg(&store, None, None, true).unwrap();
        assert_eq!(with_refs.id, "pref", "有参考优先走已勾选的 Reference 通道");
        assert_eq!(video_caps(&with_refs).reference_images, 6);

        // 显式指定已勾选的 2.1 仍尊重用户选择（不吃参考图，UI/事实栏会提示）
        let explicit = resolve_video_cfg(&store, Some("p21"), None, true).unwrap();
        assert_eq!(explicit.id, "p21");
        assert_eq!(video_caps(&explicit).reference_images, 0);
    }

    #[test]
    fn unchecked_reference_is_not_routed_and_unchecked_override_is_rejected() {
        // Reference 未勾选（models_json 只有 2.1）：有参考时也不能路由到 Reference，按已勾选的 2.1 走
        let store = store_with_video(&[json!({
            "id": "pref",
            "kind": "video",
            "name": "pref",
            "base_url": "https://api-maas.teleai.com.cn/v1",
            "model": "Xing-Video2.0-Reference",
            "models_json": "[\"Xing-Video2.1\"]",
            "enabled": 1,
            "priority": 1,
        })]);
        let cfg = resolve_video_cfg(&store, None, None, true).unwrap();
        assert_eq!(cfg.model, "Xing-Video2.1", "未勾选的 Reference 不得被路由");
        assert_eq!(video_caps(&cfg).reference_images, 0);

        // 显式覆盖未勾选模型直接拒绝；行 model 未勾选时回落第一项勾选模型
        let store2 = store_with_video(&[json!({
            "id": "p",
            "kind": "video",
            "name": "p",
            "base_url": "https://api-maas.teleai.com.cn/v1",
            "model": "Xing-Video2.1",
            "models_json": "[\"Xing-Video2.1\",\"Xing-Video2.0-Reference\"]",
            "enabled": 1,
            "priority": 1,
        })]);
        let err = match pick_cfg_in(&store2, "video", Some("p"), Some("NotChecked")) {
            Ok(_) => panic!("未勾选的 override 必须拒绝"),
            Err(e) => e,
        };
        assert!(err.contains("未在该通道勾选"), "{}", err);
        let fallback = pick_cfg_in(&store2, "video", Some("p"), None).unwrap();
        assert_eq!(fallback.model, "Xing-Video2.1");
    }

    #[test]
    fn frames_sent_only_counts_readable_and_sendable_frames() {
        let dir = std::env::temp_dir().join(format!("f2studio_video_frames_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let good = dir.join("good.png");
        let empty = dir.join("empty.png");
        fs::write(&good, b"fakepng").unwrap();
        fs::write(&empty, b"").unwrap();
        let good_s = good.to_string_lossy().to_string();
        let empty_s = empty.to_string_lossy().to_string();
        let missing_s = dir.join("missing.png").to_string_lossy().to_string();

        // Reference：文件存在且可读才计
        let rcfg = mk_cfg("Xing-Video2.0-Reference", "https://api-maas.teleai.com.cn/v1");
        assert!(frame_sendable_for_cfg(&good_s, &rcfg));
        assert!(!frame_sendable_for_cfg(&empty_s, &rcfg));
        assert!(!frame_sendable_for_cfg(&missing_s, &rcfg));

        // 电信非 Reference（2.1）：只收公网 URL；未配 frame_public_base 且非本机地址时不计
        let tcfg = mk_cfg("Xing-Video2.1", "https://api-maas.teleai.com.cn/v1");
        assert!(!frame_sendable_for_cfg(&good_s, &tcfg), "公网通道未配中转地址时不能高估");
        let mut with_base = mk_cfg("Xing-Video2.1", "https://api-maas.teleai.com.cn/v1");
        with_base.extra = r#"{"frame_public_base":"https://relay.example.com/assets"}"#.into();
        assert!(frame_sendable_for_cfg(&good_s, &with_base));
        assert!(!frame_sendable_for_cfg(&missing_s, &with_base));
        let lcfg = mk_cfg("Xing-Video2.1", "http://127.0.0.1:18080/video-synthesis/v1");
        assert!(frame_sendable_for_cfg(&good_s, &lcfg));

        // 通用通道不送首/尾帧
        let gcfg = mk_cfg("wanx2.1-t2v-turbo", "https://example.invalid/v1");
        assert!(!frame_sendable_for_cfg(&good_s, &gcfg));

        let _ = fs::remove_dir_all(&dir);
    }
}
