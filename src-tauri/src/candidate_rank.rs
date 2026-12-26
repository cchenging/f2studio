// G-29 候选自动选优：对已有候选按确定性规则本地打分并标「推荐」。
// 不调外部视觉模型、不新增依赖；评分口径在 candidateRank.ts 中同构，便于界面即时渲染。

use std::collections::HashSet;
use std::path::{Path, PathBuf};

use serde_json::{json, Value};

use crate::db::{self, Db};

const MIN_BYTES: u64 = 4 * 1024;
const MAX_BYTES: u64 = 8 * 1024 * 1024;
const TARGET_RATIO: f64 = 9.0 / 16.0;

/// 确定性 FNV-1a 64，跨进程稳定；用于内容重复判定（跨重启也不变）。
fn fnv1a(bytes: &[u8]) -> String {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in bytes {
        h ^= *b as u64;
        h = h.wrapping_mul(0x1000_0000_01b3);
    }
    format!("{h:016x}")
}

fn txt(v: &Value, key: &str) -> String {
    v.get(key).and_then(|x| x.as_str()).unwrap_or("").trim().to_string()
}

fn num(v: &Value, key: &str) -> Option<f64> {
    v.get(key).and_then(|x| x.as_f64())
}

fn failed_status(v: &Value) -> bool {
    let s = txt(v, "status").to_lowercase();
    let st = txt(v, "job_status").to_lowercase();
    const BAD: &[&str] = &["failed", "error", "failed_gen", "cancelled", "canceled", "timeout"];
    BAD.iter().any(|k| s == *k || st == *k)
        || !txt(v, "draft").is_empty()
        || !txt(v, "error").is_empty()
        || !txt(v, "deleted_at").is_empty()
}

/// 纯像素清晰度：缩到 64×64 灰度图后算 Sobel 梯度标准差（拉普拉斯方差的轻量替代）。
/// 纯色/糊图分低，纹理与边缘丰富的图分高；无图像解码能力时返回 None。
fn clarity_score(bytes: &[u8]) -> Option<f64> {
    let img = image::load_from_memory(bytes).ok()?;
    let (w, h) = (img.width(), img.height());
    if w == 0 || h == 0 {
        return None;
    }
    let small = img.resize_exact(64, 64, image::imageops::FilterType::Triangle).to_luma8();
    let mut sum = 0.0_f64;
    let mut sum2 = 0.0_f64;
    let mut n = 0.0_f64;
    for y in 1..63usize {
        for x in 1..63usize {
            let at = |dx: isize, dy: isize| -> f64 {
                let xx = (x as isize + dx) as u32;
                let yy = (y as isize + dy) as u32;
                small.get_pixel(xx, yy)[0] as f64
            };
            let gx = -at(-1, -1) + at(1, -1) - 2.0 * at(-1, 0) + 2.0 * at(1, 0) - at(-1, 1) + at(1, 1);
            let gy = -at(-1, -1) - 2.0 * at(0, -1) - at(1, -1) + at(-1, 1) + 2.0 * at(0, 1) + at(1, 1);
            let g = (gx * gx + gy * gy).sqrt() / 4.0;
            sum += g;
            sum2 += g * g;
            n += 1.0;
        }
    }
    if n == 0.0 {
        return None;
    }
    let mean = sum / n;
    Some((sum2 / n - mean * mean).max(0.0).sqrt())
}

fn size_score(bytes: u64) -> f64 {
    if bytes == 0 || bytes < MIN_BYTES {
        0.0
    } else if bytes < 16 * 1024 {
        6.0
    } else if bytes <= MAX_BYTES {
        15.0
    } else {
        10.0
    }
}

/// 9:16 竖图合规 + 最小边长。无尺寸信息给中性分 10（不因为元数据缺失而误杀）。
fn dimension_score(w: Option<f64>, h: Option<f64>) -> f64 {
    let (w, h) = match (w, h) {
        (Some(w), Some(h)) if w > 0.0 && h > 0.0 => (w, h),
        _ => return 10.0,
    };
    let short = w.min(h);
    let long = w.max(h);
    if short < 288.0 || long < 512.0 {
        return 2.0;
    }
    let ratio = w / h;
    let dev = (ratio - TARGET_RATIO).abs();
    if dev <= 0.06 {
        20.0
    } else if dev <= 0.15 {
        12.0
    } else {
        5.0
    }
}

fn round1(v: f64) -> f64 {
    (v * 10.0).round() / 10.0
}

/// 对一组候选打分（保持输入顺序），返回每项分数、原因与唯一 recommended_id。
/// 分数构成：状态 30 + 清晰度 25 + 文件大小 15 + 尺寸合规 20 + 非重复 10。
pub fn rank_value(items: &[Value]) -> Value {
    let mut seen: HashSet<String> = HashSet::new();
    let mut rows: Vec<Value> = Vec::with_capacity(items.len());
    let mut best: Option<(f64, String)> = None;
    let mut best_dup: Option<(f64, String)> = None;

    for item in items {
        let id = txt(item, "id");
        let path = txt(item, "path");
        let reasons: Vec<String> = Vec::new();
        let mut reasons = reasons;
        let has_meta = num(item, "width").is_some() && num(item, "height").is_some();
        let eligible = (!path.is_empty() || has_meta) && !failed_status(item);
        if !eligible {
            reasons.push(if failed_status(item) { "生成失败或草案" } else { "无文件路径与尺寸信息" }.into());
            rows.push(json!({
                "id": id, "score": 0.0, "eligible": false, "duplicate": false,
                "clarity": 0.0, "recommended": false, "reasons": reasons,
            }));
            continue;
        }

        // 字节内容（真重复 + 真实清晰度）：读不到文件时退回元数据口径，不报错。
        let bytes: Option<Vec<u8>> = if path.is_empty() { None } else { std::fs::read(&path).ok() };
        let size = bytes.as_ref().map(|b| b.len() as u64)
            .or_else(|| num(item, "size_bytes").map(|v| v.max(0.0) as u64))
            .unwrap_or(0);
        let w = num(item, "width").or_else(|| bytes.as_deref().and_then(|b| image::load_from_memory(b).ok().map(|i| i.width() as f64)));
        let h = num(item, "height").or_else(|| bytes.as_deref().and_then(|b| image::load_from_memory(b).ok().map(|i| i.height() as f64)));
        let hash = match bytes.as_deref() {
            Some(b) if !b.is_empty() => fnv1a(b),
            _ => fnv1a(format!("{}|{}|{:?}x{:?}|{}", path, size, w, h, id).as_bytes()),
        };
        let duplicate = !seen.insert(hash);
        if duplicate {
            reasons.push("与前面候选重复".into());
        }

        let clarity = match bytes.as_deref().and_then(clarity_score) {
            Some(v) => (v / 24.0 * 18.0).clamp(0.0, 18.0)
                + ((w.unwrap_or(0.0).min(h.unwrap_or(0.0)) - 288.0).clamp(0.0, 512.0) / 512.0 * 7.0),
            None => match (w, h) {
                (Some(w), Some(h)) if w > 0.0 && h > 0.0 => {
                    let base = (w.min(h) - 256.0).clamp(0.0, 768.0) / 768.0 * 25.0;
                    if (w / h - TARGET_RATIO).abs() <= 0.15 { base } else { base * 0.7 }
                }
                _ => 12.5,
            },
        };
        let score_size = size_score(size);
        let score_dim = dimension_score(w, h);
        let mut score = 30.0 + clarity.clamp(0.0, 25.0) + score_size + score_dim + if duplicate { 0.0 } else { 10.0 };
        if duplicate {
            score = (score - 25.0).max(0.0);
        }
        if size < MIN_BYTES {
            reasons.push("文件过小".into());
        } else if size > MAX_BYTES {
            reasons.push("文件偏大".into());
        }
        if score_dim < 20.0 {
            reasons.push("尺寸或比例不合规".into());
        }
        if score >= 80.0 && !duplicate {
            reasons.push("综合质量较高".into());
        }
        let score = round1(score);
        let row = json!({
            "id": id, "score": score, "eligible": true, "duplicate": duplicate,
            "clarity": round1(clarity), "recommended": false, "reasons": reasons,
        });
        if !duplicate {
            let cand = (score, row["id"].as_str().unwrap_or("").to_string());
            let better = match &best {
                None => true,
                Some((bs, bid)) => cand.0 > *bs || (cand.0 == *bs && cand.1 < *bid),
            };
            if better {
                best = Some(cand);
            }
        } else {
            let cand = (score, id.clone());
            let better = match &best_dup {
                None => true,
                Some((bs, bid)) => cand.0 > *bs || (cand.0 == *bs && cand.1 < *bid),
            };
            if better {
                best_dup = Some(cand);
            }
        }
        rows.push(row);
    }

    // 没有非重复候选时，也不强行推荐重复图；人可自行决定。
    let recommended_id = best.map(|(_, id)| id).unwrap_or_default();
    if !recommended_id.is_empty() {
        for row in &mut rows {
            if row["id"].as_str() == Some(recommended_id.as_str()) {
                row["recommended"] = json!(true);
            }
        }
    }
    json!({ "items": rows, "recommended_id": recommended_id })
}

fn resolve_path(root: &Path, p: &str) -> PathBuf {
    let pb = PathBuf::from(p);
    if pb.is_absolute() || root.as_os_str().is_empty() {
        pb
    } else {
        root.join(pb)
    }
}

/// 供前端批量打分的 Tauri 命令：item 里可带 status/draft/width/height/path；
/// 后端读取真实文件字节以计算清晰度、文件大小与内容重复，返回推荐结果。
#[tauri::command(rename_all = "snake_case")]
pub fn candidate_rank(items: Vec<Value>) -> Result<Value, String> {
    let root = crate::storage::current_root();
    let normalized: Vec<Value> = items
        .into_iter()
        .map(|mut item| {
            if let Some(obj) = item.as_object_mut() {
                let p = obj.get("path").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
                if !p.is_empty() {
                    obj.insert("path".into(), json!(resolve_path(&root, &p).to_string_lossy().to_string()));
                }
            }
            item
        })
        .collect();
    Ok(rank_value(&normalized))
}

/// 读取候选表行并打分（shot_assets / asset_photos 共用同一口径）。
/// shot_assets 行本身没有 status/尺寸列，这里按 task_id 补 job 状态、按真实文件补清晰度与尺寸。
pub fn rank_rows(conn: &rusqlite::Connection, table: &str, parent_key: &str, parent_id: &str) -> Result<Value, String> {
    let mut rows = db::list(conn, table, Some(parent_key), Some(parent_id))?;
    let root = crate::storage::current_root();
    if table == "shot_assets" {
        for row in &mut rows {
            let task_id = txt(row, "task_id");
            if !task_id.is_empty() {
                if let Ok(job) = db::get_by_id(conn, "job", &task_id) {
                    let status = txt(&job, "status");
                    if !status.is_empty() {
                        row.as_object_mut().map(|m| m.insert("status".into(), json!(status)));
                    }
                    let error = txt(&job, "error");
                    if !error.is_empty() {
                        row.as_object_mut().map(|m| m.insert("error".into(), json!(error)));
                    }
                }
            }
            let path = txt(row, "path");
            if !path.is_empty() {
                let resolved = resolve_path(&root, &path);
                if let Ok(bytes) = std::fs::read(&resolved) {
                    if let Ok(img) = image::load_from_memory(&bytes) {
                        if let Some(m) = row.as_object_mut() {
                            m.insert("path".into(), json!(resolved.to_string_lossy().to_string()));
                            m.insert("width".into(), json!(img.width()));
                            m.insert("height".into(), json!(img.height()));
                            m.insert("size_bytes".into(), json!(bytes.len()));
                        }
                    }
                }
            }
        }
    }
    Ok(rank_value(&rows))
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::Connection;

    fn mem() -> Connection {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch(crate::db::SCHEMA).unwrap();
        c
    }

    #[test]
    fn score_gates_failed_draft_and_empty() {
        let v = rank_value(&[
            json!({"id":"a","path":"","status":"completed"}),
            json!({"id":"b","path":"x.png","status":"failed"}),
            json!({"id":"c","path":"x.png","draft":"参考待绑定"}),
            json!({"id":"d","path":"x.png","status":"error"}),
        ]);
        let items = v["items"].as_array().unwrap();
        assert!(items.iter().all(|r| r["eligible"] == json!(false) && r["score"] == json!(0.0)));
        assert_eq!(v["recommended_id"], json!(""));
    }

    #[test]
    fn recommends_best_on_dimensions_size_and_success() {
        let good = json!({"id":"good","path":"","status":"completed","width":1080,"height":1920,"size_bytes":860_000});
        let small = json!({"id":"small","path":"","status":"completed","width":320,"height":568,"size_bytes":2_000});
        let square = json!({"id":"square","path":"","status":"completed","width":1200,"height":1200,"size_bytes":860_000});
        let v = rank_value(&[small.clone(), square.clone(), good.clone()]);
        assert_eq!(v["recommended_id"], json!("good"));
        let by_id: std::collections::HashMap<&str, &Value> = v["items"].as_array().unwrap().iter()
            .map(|r| (r["id"].as_str().unwrap(), r)).collect();
        assert!(by_id["good"]["score"].as_f64().unwrap() > by_id["square"]["score"].as_f64().unwrap());
        assert!(by_id["square"]["score"].as_f64().unwrap() > by_id["small"]["score"].as_f64().unwrap());
    }

    #[test]
    fn detects_duplicates_and_never_recommends_them() {
        let dir = std::env::temp_dir().join(format!("f2studio_g29_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let img = image::RgbaImage::from_fn(64, 64, |x, y| {
            image::Rgba([((x * 7 + y * 11) % 255) as u8, ((x * 3) % 255) as u8, ((y * 5) % 255) as u8, 255])
        });
        let path = dir.join("a.png");
        img.save(&path).unwrap();
        let p = path.to_string_lossy().to_string();
        let mut low = image::RgbaImage::from_fn(64, 64, |_, _| image::Rgba([250, 250, 250, 255]));
        low.put_pixel(0, 0, image::Rgba([0, 0, 0, 255]));
        let other = dir.join("b.png");
        low.save(&other).unwrap();

        let v = rank_value(&[
            json!({"id":"1","path":p,"status":"completed","width":1080,"height":1920}),
            json!({"id":"2","path":p,"status":"completed","width":1080,"height":1920}),
        ]);
        let items = v["items"].as_array().unwrap();
        assert_eq!(items[1]["duplicate"], json!(true));
        assert_ne!(v["recommended_id"], json!("2"));

        let sharp = rank_value(&[
            json!({"id":"sharp","path":p,"status":"completed","width":1080,"height":1920}),
            json!({"id":"flat","path":other.to_string_lossy(),"status":"completed","width":1080,"height":1920}),
        ]);
        let map: std::collections::HashMap<&str, &Value> = sharp["items"].as_array().unwrap().iter()
            .map(|r| (r["id"].as_str().unwrap(), r)).collect();
        assert!(map["sharp"]["clarity"].as_f64().unwrap() > map["flat"]["clarity"].as_f64().unwrap());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn ranks_rows_from_db() {
        let c = mem();
        let dir = std::env::temp_dir().join(format!("f2studio_g29_rows_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let img = image::RgbaImage::from_fn(108, 192, |x, y| {
            image::Rgba([((x * 7 + y * 11) % 255) as u8, ((x * 3) % 255) as u8, ((y * 5) % 255) as u8, 255])
        });
        let path = dir.join("ok.png");
        img.save(&path).unwrap();
        let p = path.to_string_lossy().to_string();

        db::upsert(&c, "job", &json!({"id":"j1","status":"failed","error":"生成失败"})).unwrap();
        db::upsert(&c, "shot_assets", &json!({
            "id":"a1","shot_id":"s1","kind":"image","task_id":"j1","path":p,"adopted":0
        })).unwrap();
        db::upsert(&c, "shot_assets", &json!({
            "id":"a2","shot_id":"s1","kind":"image","path":p,"adopted":0
        })).unwrap();
        let v = rank_rows(&c, "shot_assets", "shot_id", "s1").unwrap();
        assert_eq!(v["recommended_id"], json!("a2"));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
