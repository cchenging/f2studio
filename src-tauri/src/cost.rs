//! B2-08 成本护栏（后端）。
//!
//! 需求口径（B2-08 / 附录 G.1）：
//! - 付费动作执行前展示「预计调用次数 × 单价」的估算金额，界面一律标注「估算值」；
//! - 单价只从 `provider_config.price_in / price_out` 读，计算代码里不出现任何具体价格常量
//!   （唯一带价格的是下面的 `PRICE_BASELINE` 基准表，它只负责把刊例价**写进数据库**，不参与计算）；
//! - 无公开刊例的通道（price_in 与 price_out 都是 NULL）→ 金额显示「未知」，只计调用次数，
//!   不参与金额阻断、不计入预算累计；两列都是 0 表示「已知免费」→ 金额 0，照常计次；
//! - 跨单位先折算到元再求和：
//!   image = 元/张（price_out）、video = 元/秒（price_out，720p 档取 extra.price_out_720p）、
//!   tts = 元/万字（price_out）、text = price_in 元/百万输入 Token + price_out 元/百万输出 Token；
//! - 单集预算上限 = `project.episode_budget`（元），NULL 或 <=0 视为不限；
//! - 累计口径：本集按 episode 维度、本项目按 project 维度（`job.scope_project_id` 为空时
//!   顺着 episode / shot 反查归属）；失败次数单独统计且不计费。
//!
//! 这一层只做四件事：报价（quote）、预算判定（guard）、累计统计（summary）、完成后回写 job.cost。
use crate::db::{self, Db};
use rusqlite::Connection;
use serde_json::{json, Map, Value};
use tauri::State;

/// 计费类型（与 provider_config.kind 同值域）。compose 这类本地合成不计费，不在表里。
pub const PRICE_KINDS: [&str; 4] = ["image", "video", "text", "tts"];

/// 计量单位：报价文案里直接拼给用户看，避免各页面各写一套。
pub fn unit_label(kind: &str) -> &'static str {
    match kind {
        "image" => "张",
        "video" => "秒",
        "tts" => "万字",
        "text" => "百万 Tokens",
        _ => "",
    }
}

/// 一条通道的单价快照。None = 该档没有刊例（未知），Some(0.0) = 已知免费。
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct Price {
    /// price_in：text 按百万输入 Token 计，其它类型不用
    pub input: Option<f64>,
    /// price_out：image 元/张、video 元/秒、tts 元/万字、text 每百万输出 Token
    pub output: Option<f64>,
    /// video 高码率档（720p）单价，存在 extra.price_out_720p
    pub out_720p: Option<f64>,
}

impl Price {
    /// 是否至少有一档单价可读：false 就是「未知」，只计次不折算金额。
    pub fn known(&self) -> bool {
        self.input.is_some() || self.output.is_some()
    }
}

/// 金额保留 4 位：单价本身是小数（0.067 元/张），不截断会把 0.20100000000000004 这种噪音塞给界面。
fn round4(v: f64) -> f64 {
    (v * 10000.0).round() / 10000.0
}

fn as_num(v: Option<&Value>) -> Option<f64> {
    v.and_then(|x| x.as_f64())
}

/// 从 provider_config 行里解析单价。NULL 与 0 必须区分开，所以只认 as_f64（NULL → None）。
pub fn price_from_row(row: &Value) -> Price {
    let extra = row.get("extra").and_then(|v| v.as_str()).unwrap_or("");
    let out_720p = serde_json::from_str::<Value>(extra)
        .ok()
        .and_then(|v| v.get("price_out_720p").and_then(|x| x.as_f64()));
    Price {
        input: as_num(row.get("price_in")),
        output: as_num(row.get("price_out")),
        out_720p,
    }
}

/// 分辨率是否属于高码率档（720p 及更高）。
/// 基准只有 480p / 720p 两档，「缺分辨率按 480p」，所以判定只做「是不是高清」。
pub fn is_hi_res(resolution: &str) -> bool {
    let r = resolution.trim().to_ascii_lowercase();
    if r.is_empty() {
        return false;
    }
    ["720", "1080", "1280", "1920", "2k", "4k", "hd"]
        .iter()
        .any(|k| r.contains(k))
}

/// 折算到「元」的那一档单价。getter 里带档位回落：没配 720p 档就仍用 480p 单价，避免凭空造价。
pub fn unit_price(kind: &str, price: &Price, resolution: &str) -> Option<f64> {
    match kind {
        "video" => {
            if is_hi_res(resolution) {
                price.out_720p.or(price.output)
            } else {
                price.output
            }
        }
        "image" | "tts" | "text" => price.output,
        _ => None,
    }
}

/// 计价：units 按 kind 的计量单位（张 / 秒 / 字 / Token）。None = 单价未知，不阻断、不计金额。
pub fn amount_of(kind: &str, price: &Price, units: f64, resolution: &str) -> Option<f64> {
    let p = unit_price(kind, price, resolution)?;
    if !units.is_finite() || units <= 0.0 {
        return Some(0.0);
    }
    let amount = match kind {
        "tts" => p * units / 10_000.0,
        "text" => p * units / 1_000_000.0,
        _ => p * units,
    };
    Some(round4(amount))
}

/// 文本按「输入 Token + 输出 Token」两段计价（同一条通道两个价目）。
pub fn amount_of_text(price: &Price, in_tokens: f64, out_tokens: f64) -> Option<f64> {
    if !price.known() {
        return None;
    }
    let i = price.input.unwrap_or(0.0) * in_tokens.max(0.0) / 1_000_000.0;
    let o = price.output.unwrap_or(0.0) * out_tokens.max(0.0) / 1_000_000.0;
    Some(round4(i + o))
}

/// 预算判定：budget <= 0 或不限；否则 used + ask 不能超过上限。
pub fn budget_allows(budget: f64, used: f64, ask: f64) -> bool {
    if !(budget > 0.0) {
        return true;
    }
    used.max(0.0) + ask.max(0.0) <= budget + 1e-9
}

/// 报价文案：界面直接显示这句，金额一律带「估算值」。
pub fn quote_label(known: bool, amount: Option<f64>) -> String {
    match (known, amount) {
        (true, Some(a)) => format!("预计 ¥{a:.2}（估算值）"),
        _ => "花费未知（该通道无刊期单价，只计调用次数）".to_string(),
    }
}

// ---------- 通道查找 ----------

fn provider_row(conn: &Connection, id: &str) -> Result<Option<Value>, String> {
    let row = db::get_by_id(conn, "provider_config", id)?;
    if row.is_null() {
        Ok(None)
    } else {
        Ok(Some(row))
    }
}

/// 按优先级取该类型唯一可用通道：`job.provider` 为空时用它兜底（与 providers::pick_enabled 同口径）。
pub fn pick_provider(conn: &Connection, kind: &str) -> Result<Option<Value>, String> {
    let rows = db::list(conn, "provider_config", None, None)?;
    let mut best: Option<Value> = None;
    let mut best_pri = i64::MAX;
    for r in rows {
        if r.get("kind").and_then(|v| v.as_str()).unwrap_or("") != kind {
            continue;
        }
        if r.get("enabled").and_then(|v| v.as_i64()).unwrap_or(1) == 0 {
            continue;
        }
        let pri = r.get("priority").and_then(|v| v.as_i64()).unwrap_or(10);
        if pri < best_pri {
            best_pri = pri;
            best = Some(r);
        }
    }
    Ok(best)
}

/// 结果里带了 provider / model 时按名字精确回查（这是真正跑过的那条通道，比按优先级猜准）。
pub fn provider_by_name(conn: &Connection, kind: &str, name: &str, model: &str) -> Result<Option<Value>, String> {
    let n = name.trim();
    if n.is_empty() {
        return Ok(None);
    }
    let m = model.trim();
    let rows = db::list(conn, "provider_config", None, None)?;
    let mut loose: Option<Value> = None;
    for r in rows {
        if r.get("kind").and_then(|v| v.as_str()).unwrap_or("") != kind {
            continue;
        }
        if r.get("name").and_then(|v| v.as_str()).unwrap_or("").trim() != n {
            continue;
        }
        let rm = r.get("model").and_then(|v| v.as_str()).unwrap_or("").trim();
        if !m.is_empty() && rm == m {
            return Ok(Some(r));
        }
        if loose.is_none() {
            loose = Some(r);
        }
    }
    Ok(loose)
}

// ---------- 累计统计 ----------

/// 一次汇总的结果。金额只累加 completed 任务的 job.cost；失败只计次。
#[derive(Debug, Default, Clone, Copy)]
struct Tally {
    calls: i64,
    completed: i64,
    failed: i64,
    cancelled: i64,
    running: i64,
    unpriced: i64,
    cost: f64,
}

fn tally(conn: &Connection, scope_where: &str, arg: &str) -> Result<Tally, String> {
    let sql = format!(
        "SELECT
           COUNT(*),
           COALESCE(SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END), 0),
           COALESCE(SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END), 0),
           COALESCE(SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END), 0),
           COALESCE(SUM(CASE WHEN status IN ('queued', 'running', 'action_required') THEN 1 ELSE 0 END), 0),
           COALESCE(SUM(CASE WHEN status = 'completed' AND COALESCE(cost, 0) <= 0 THEN 1 ELSE 0 END), 0),
           COALESCE(SUM(CASE WHEN status = 'completed' THEN COALESCE(cost, 0) ELSE 0 END), 0)
         FROM job
         WHERE COALESCE(deleted_at, '') = '' AND ({scope_where})"
    );
    conn.query_row(&sql, rusqlite::params![arg], |r| {
        Ok(Tally {
            calls: r.get(0)?,
            completed: r.get(1)?,
            failed: r.get(2)?,
            cancelled: r.get(3)?,
            running: r.get(4)?,
            unpriced: r.get(5)?,
            cost: r.get(6)?,
        })
    })
    .map_err(|e| format!("统计任务累计失败: {e}"))
}

/// 本集的归属口径：老任务只有 episode_id，也有按 shot 反查的，三条路都要认。
fn episode_scope(conn: &Connection) -> Result<String, String> {
    let has_shot = db::table_exists(conn, "shot")?;
    let mut w = "episode_id = ?1 OR COALESCE(scope_episode_id, '') = ?1".to_string();
    if has_shot {
        w.push_str(" OR shot_id IN (SELECT id FROM shot WHERE episode_id = ?1)");
    }
    Ok(w)
}

/// 本项目的归属口径：优先 scope_project_id；为空时顺 episode / shot 反查。
fn project_scope(conn: &Connection) -> Result<String, String> {
    let mut w = "COALESCE(scope_project_id, '') = ?1 OR episode_id IN (SELECT id FROM episode WHERE project_id = ?1)".to_string();
    if db::table_exists(conn, "shot")? {
        w.push_str(
            " OR shot_id IN (SELECT s.id FROM shot s JOIN episode e ON e.id = s.episode_id WHERE e.project_id = ?1)",
        );
    }
    Ok(w)
}

fn summary_json(scope: &str, id: &str, t: Tally, budget: f64) -> Value {
    let unlimited = !(budget > 0.0);
    json!({
        "scope": scope,
        "id": id,
        // 调用次数：所有落库任务都算（含失败、取消），这才是「烧了几次」
        "calls": t.calls,
        "completed": t.completed,
        "failed": t.failed,
        "cancelled": t.cancelled,
        "running": t.running,
        // 已完成但金额为 0 的次数：免费通道与「单价未知」都在这里，界面提示「未计费」
        "unpriced_calls": t.unpriced,
        "estimated_cost": round4(t.cost),
        "cost_label": format!("¥{:.2}", round4(t.cost)),
        "estimate": true,
        "episode_budget": round4(budget),
        "budget_unlimited": unlimited,
        "budget_used": round4(t.cost),
        "budget_remaining": if unlimited { Value::Null } else { json!(round4(budget - t.cost)) },
        "over_budget": !unlimited && t.cost > budget + 1e-9,
        "note": "估算值：单价取自通道配置的 price_in / price_out，实际以供应商账单为准",
    })
}

/// 预算上限：project.episode_budget，NULL / <=0 = 不限。老库没这列时按 0 处理（不限），不报错。
pub fn read_budget(conn: &Connection, project_id: &str) -> Result<f64, String> {
    let row = db::get_by_id(conn, "project", project_id)?;
    if row.is_null() {
        return Err("项目不存在，可能已被删除".into());
    }
    Ok(row.get("episode_budget").and_then(|v| v.as_f64()).unwrap_or(0.0))
}

// ---------- 单价基准（只写库，不参与计算） ----------

/// 一条刊例基准。`model_key` / `name_key` 都是**包含匹配**（不区分大小写）：
/// 用户改过通道名、或者模型带了 -Subject / -Reference 后缀也要能对上。
pub struct BaselinePrice {
    pub kind: &'static str,
    pub model_key: &'static str,
    pub name_key: &'static str,
    pub price_in: Option<f64>,
    pub price_out: Option<f64>,
    pub price_out_720p: Option<f64>,
    pub note: &'static str,
}

/// 单价基准表（来源：B2-08_price_baseline_20261225.md，需求附录 G.1，单位人民币元；
/// 外币按 2026-12-25 中间价 1 USD = 6.7004 CNY 折算）。
/// 这里只负责把刊例价写进 provider_config，业务计算一律回头读库。
pub const PRICE_BASELINE: &[BaselinePrice] = &[
    BaselinePrice {
        kind: "image",
        model_key: "agnes",
        name_key: "agnes",
        price_in: Some(0.0),
        price_out: Some(0.067),
        price_out_720p: None,
        note: "10 美元/千张 ≈ 0.067 元/张；活动期免费时把 price_out 改 0 即可（0 = 已知免费）",
    },
    BaselinePrice {
        kind: "image",
        model_key: "xing-image",
        name_key: "xing-image",
        price_in: None,
        price_out: None,
        price_out_720p: None,
        note: "无公开刊例：price_in / price_out 留空 = 未知，只计调用次数，不做金额阻断",
    },
    BaselinePrice {
        kind: "video",
        model_key: "xing-video",
        name_key: "xing-video",
        price_in: Some(0.0),
        price_out: Some(0.22),
        price_out_720p: Some(0.48),
        note: "480p 0.22 元/秒、720p 0.48 元/秒（720p 档存 extra.price_out_720p）；缺分辨率按 480p",
    },
    BaselinePrice {
        kind: "text",
        model_key: "xing4.1-preview",
        name_key: "xing4.1",
        price_in: Some(1.5),
        price_out: Some(6.0),
        price_out_720p: None,
        note: "price_in 1.5 元/百万输入 Token、price_out 6 元/百万输出 Token",
    },
    BaselinePrice {
        kind: "tts",
        model_key: "yixiaoling",
        name_key: "语音合成",
        price_in: Some(0.0),
        price_out: Some(2.4),
        price_out_720p: None,
        note: "2.4 元/万字（price_out 按万字计）",
    },
    BaselinePrice {
        kind: "text",
        model_key: "opencode",
        name_key: "magpie",
        price_in: Some(0.0),
        price_out: Some(0.0),
        price_out_720p: None,
        note: "本机通道，免费：0 元但照常计次（0 ≠ 未知）",
    },
];

/// 按 kind + 模型 / 名称匹配基准行。先认模型（更准），模型为空再退到通道名。
pub fn baseline_for(kind: &str, model: &str, name: &str) -> Option<&'static BaselinePrice> {
    let m = model.trim().to_ascii_lowercase();
    let n = name.trim().to_ascii_lowercase();
    PRICE_BASELINE.iter().find(|b| {
        b.kind == kind
            && ((!m.is_empty() && m.contains(b.model_key)) || n.contains(&b.name_key.to_ascii_lowercase()))
    })
}

/// 把基准单价写进库里现存的通道记录。
///
/// 幂等 + 不覆盖人工填写的价格：只处理「price_in 与 price_out 都是 0 / 空」的记录；
/// 用户已经填过非 0 单价就直接跳过，重复执行只会有 0 元的空写。
pub fn seed_price_baseline(conn: &Connection) -> Result<Vec<Value>, String> {
    let rows = db::list(conn, "provider_config", None, None)?;
    let mut out: Vec<Value> = Vec::new();
    for row in rows {
        let id = row.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let kind = row.get("kind").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let name = row.get("name").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let model = row.get("model").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let cur = price_from_row(&row);
        let filled_by_user = cur.input.map(|v| v != 0.0).unwrap_or(false)
            || cur.output.map(|v| v != 0.0).unwrap_or(false);
        if filled_by_user {
            out.push(json!({
                "id": id, "kind": kind, "name": name, "changed": false,
                "reason": "已有非 0 单价，保留人工填写值",
            }));
            continue;
        }
        let Some(b) = baseline_for(&kind, &model, &name) else {
            out.push(json!({
                "id": id, "kind": kind, "name": name, "changed": false,
                "reason": "基准表里没有匹配项，价格保持原样",
            }));
            continue;
        };
        // 已经和基准一致就什么都不写：重复执行必须是真空写，不能每跑一次都刷新 updated_at
        if cur.input == b.price_in && cur.output == b.price_out && cur.out_720p == b.price_out_720p {
            out.push(json!({
                "id": id, "kind": kind, "name": name, "changed": false,
                "reason": "价格与基准一致，无需改动",
            }));
            continue;
        }
        let mut patch = Map::new();
        patch.insert("id".into(), json!(id));
        patch.insert("price_in".into(), json!(b.price_in));
        patch.insert("price_out".into(), json!(b.price_out));
        // 720p 档只能塞进 extra；只有 extra 为空或是合法 JSON 对象时才合并，绝不覆盖别人的键
        if let Some(p7) = b.price_out_720p {
            let raw = row.get("extra").and_then(|v| v.as_str()).unwrap_or("").trim();
            let mut obj = if raw.is_empty() {
                Map::new()
            } else {
                match serde_json::from_str::<Value>(raw) {
                    Ok(Value::Object(m)) => m,
                    _ => Map::new(),
                }
            };
            obj.insert("price_out_720p".into(), json!(p7));
            patch.insert("extra".into(), json!(Value::Object(obj).to_string()));
        }
        let saved = db::upsert(conn, "provider_config", &Value::Object(patch))?;
        out.push(json!({
            "id": saved.get("id").cloned().unwrap_or(Value::Null),
            "kind": kind,
            "name": name,
            "model": model,
            "changed": true,
            "price_in": b.price_in,
            "price_out": b.price_out,
            "price_out_720p": b.price_out_720p,
            "note": b.note,
        }));
    }
    Ok(out)
}

// ---------- 完成后回写 job.cost ----------

/// 从任务请求快照里取「本次实际的计量数」：图片 1 张、视频 N 秒、配音 N 字。
/// 取不到就返回 None —— 宁可金额未知，也不要拿默认值编一个数出来。
pub fn units_of(kind: &str, request: &Value, result: &Value, dialogue: &str) -> Option<f64> {
    match kind {
        // 一次出图调用就是一张（批量出图 = 多条任务，逐条累加）
        "image" => Some(1.0),
        "video" => request
            .get("duration_sec")
            .and_then(|v| v.as_f64())
            .or_else(|| result.get("duration_sec").and_then(|v| v.as_f64())),
        "tts" => {
            let from_arg = request.get("text").and_then(|v| v.as_str()).unwrap_or("").trim();
            let text = if from_arg.is_empty() { dialogue.trim() } else { from_arg };
            if text.is_empty() {
                None
            } else {
                // 与 tts_generate_core 同口径：协议单次上限 500 字，超了也只按 500 字计
                Some(text.chars().count().min(500) as f64)
            }
        }
        _ => None,
    }
}

fn text_of(v: Option<&Value>) -> String {
    v.and_then(|x| x.as_str()).unwrap_or("").trim().to_string()
}

/// 任务完成时把估算费用写回 job.cost。
///
/// - 已经是正数就原样返回（重试 / 多次 settle 不重复计费）；
/// - 通道单价未知（NULL）→ 写 0 并返回 0：金额未知但不是失败，调用次数照计；
/// - 只有 image / video / tts 会走到付费通道，compose 这类本地合成直接 0。
pub(crate) fn write_back_job_cost(conn: &Connection, job_id: &str, result: &Value) -> Result<f64, String> {
    let job = db::get_by_id(conn, "job", job_id)?;
    if job.is_null() {
        return Ok(0.0);
    }
    let kind = job.get("kind").and_then(|v| v.as_str()).unwrap_or("").to_string();
    if !PRICE_KINDS.contains(&kind.as_str()) {
        return Ok(0.0);
    }
    let existing = job.get("cost").and_then(|v| v.as_f64()).unwrap_or(0.0);
    if existing > 0.0 {
        return Ok(existing);
    }
    let request: Value = job
        .get("request_json")
        .and_then(|v| v.as_str())
        .and_then(|s| serde_json::from_str::<Value>(s).ok())
        .unwrap_or(Value::Null);

    // 真正跑过的通道：优先用结果里回带的 provider / model，其次任务行，最后按优先级兜底
    let res_provider = text_of(result.get("provider"));
    let res_model = text_of(result.get("model"));
    let job_provider = text_of(job.get("provider"));
    let job_model = text_of(job.get("model"));
    let row = if !res_provider.is_empty() {
        provider_by_name(conn, &kind, &res_provider, &res_model)?
    } else if !job_provider.is_empty() {
        provider_by_name(conn, &kind, &job_provider, &job_model)?
    } else {
        pick_provider(conn, &kind)?
    };
    let Some(row) = row else {
        return Ok(0.0);
    };
    let price = price_from_row(&row);
    if !price.known() {
        // 无刊例：金额留 0，调用次数已由任务行记录，不阻断
        return Ok(0.0);
    }

    // 配音文本可能来自镜头台词：只有 tts 需要回查
    let dialogue = if kind == "tts" {
        let sid = text_of(job.get("shot_id"));
        if sid.is_empty() {
            String::new()
        } else {
            let shot = db::get_by_id(conn, "shot", &sid)?;
            shot.get("dialogue").and_then(|v| v.as_str()).unwrap_or("").to_string()
        }
    } else {
        String::new()
    };

    let Some(units) = units_of(&kind, &request, result, &dialogue) else {
        return Ok(0.0);
    };
    let resolution = [
        text_of(request.get("resolution")),
        text_of(request.get("size")),
        text_of(result.get("resolution")),
        text_of(result.get("size")),
    ]
    .into_iter()
    .find(|s| !s.is_empty())
    .unwrap_or_default();
    let Some(amount) = amount_of(&kind, &price, units, &resolution) else {
        return Ok(0.0);
    };
    db::upsert(conn, "job", &json!({ "id": job_id, "cost": amount }))?;
    Ok(amount)
}

// ---------- 命令 ----------

/// 报价：执行前算「预计调用次数 × 单价」。kind 不传通道时按优先级取该类型可用通道。
#[tauri::command(rename_all = "snake_case")]
pub fn cost_quote(
    state: State<'_, Db>,
    kind: String,
    provider_id: Option<String>,
    // 模型粒度覆盖（仅影响回显的 model 名；计价仍按通道行 price_from_row，同通道换模型不单独计价）
    model_override: Option<String>,
    units: Option<f64>,
    resolution: Option<String>,
    input_tokens: Option<f64>,
) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let kind = kind.trim().to_string();
    if !PRICE_KINDS.contains(&kind.as_str()) {
        // 合成这类本地动作不计费：明确返回 0，别让界面显示「未知」
        return Ok(json!({
            "kind": kind, "known": true, "amount": 0.0, "unit_price": 0.0,
            "units": 0.0, "unit_label": "", "estimate": true,
            "label": "本动作不产生通道调用费用（估算值 0）",
            "basis": "本地合成 / 不上云，不计费",
        }));
    }
    let row = match provider_id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(pid) => provider_row(&conn, pid)?,
        None => pick_provider(&conn, &kind)?,
    };
    let Some(row) = row else {
        return Ok(json!({
            "kind": kind, "known": false, "amount": Value::Null, "unit_price": Value::Null,
            "units": units.unwrap_or(0.0), "unit_label": unit_label(&kind), "estimate": true,
            "label": "花费未知（该类型还没有可用通道）",
            "basis": "没有可用通道，无法报价",
        }));
    };
    let price = price_from_row(&row);
    let res = resolution.unwrap_or_default();
    let u = units.unwrap_or(1.0);
    let amount = if kind == "text" {
        amount_of_text(&price, input_tokens.unwrap_or(0.0), u)
    } else {
        amount_of(&kind, &price, u, &res)
    };
    let known = price.known();
    let up = unit_price(&kind, &price, &res).or(price.output);
    let basis = match up {
        Some(p) if kind == "tts" => format!("{p} 元/万字 × {u} 字（估算值）"),
        Some(p) if kind == "text" => format!(
            "{p} 元/百万输出 Token × {u} Token（估算值，输入另计 {:.4} 元/百万）",
            price.input.unwrap_or(0.0)
        ),
        Some(p) if kind == "video" => format!(
            "{p} 元/秒 × {u} 秒（{}；估算值）",
            if is_hi_res(&res) { "720p 档" } else { "480p 档，缺分辨率按 480p" }
        ),
        Some(p) => format!("{p} 元/{} × {u} {}", unit_label(&kind), unit_label(&kind)),
        None => "该通道 price_in / price_out 都为空，金额未知".to_string(),
    };
    Ok(json!({
        "kind": kind,
        "provider_id": row.get("id").cloned().unwrap_or(Value::Null),
        "provider_name": row.get("name").cloned().unwrap_or(Value::Null),
        "model": match model_override.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            Some(m) => Value::String(m.to_string()),
            None => row.get("model").cloned().unwrap_or(Value::Null),
        },
        "units": u,
        "unit_label": unit_label(&kind),
        "unit_price": up,
        "amount": amount,
        "known": known,
        "estimate": true,
        "label": quote_label(known, amount),
        "basis": basis,
    }))
}

/// 本集累计（纯函数版，供 G-24 洞察复用）：调用次数 / 失败次数 / 估算费用。
pub fn episode_summary_value(conn: &Connection, episode_id: &str) -> Result<Value, String> {
    let eid = episode_id.trim();
    if eid.is_empty() {
        return Err("episode_id 不能为空".into());
    }
    let where_sql = episode_scope(conn)?;
    let t = tally(conn, &where_sql, eid)?;
    let ep = db::get_by_id(conn, "episode", eid)?;
    let pid = ep.get("project_id").and_then(|v| v.as_str()).unwrap_or("");
    let budget = if pid.is_empty() {
        0.0
    } else {
        read_budget(conn, pid).unwrap_or(0.0)
    };
    Ok(summary_json("episode", eid, t, budget))
}

/// 本集累计：调用次数 / 失败次数 / 估算费用。
#[tauri::command(rename_all = "snake_case")]
pub fn cost_episode_summary(state: State<'_, Db>, episode_id: String) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    episode_summary_value(&conn, &episode_id)
}

/// 本项目累计：调用次数 / 失败次数 / 估算费用 + 单集预算上限。
#[tauri::command(rename_all = "snake_case")]
pub fn cost_project_summary(state: State<'_, Db>, project_id: String) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let pid = project_id.trim();
    if pid.is_empty() {
        return Err("project_id 不能为空".into());
    }
    let budget = read_budget(&conn, pid)?;
    let where_sql = project_scope(&conn)?;
    let t = tally(&conn, &where_sql, pid)?;
    Ok(summary_json("project", pid, t, budget))
}

/// 读单集预算上限（元）。0 / null 都表示不限。
#[tauri::command(rename_all = "snake_case")]
pub fn cost_budget_get(state: State<'_, Db>, project_id: String) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let pid = project_id.trim();
    let budget = read_budget(&conn, pid)?;
    Ok(json!({
        "project_id": pid,
        "episode_budget": round4(budget),
        "unlimited": !(budget > 0.0),
        "label": if budget > 0.0 { format!("单集预算上限 ¥{budget:.2}（估算值）") } else { "单集预算不限".to_string() },
    }))
}

/// 设置单集预算上限（元）。传 0 = 取消限制；负数、NaN 一律拒绝。
#[tauri::command(rename_all = "snake_case")]
pub fn cost_budget_set(
    state: State<'_, Db>,
    project_id: String,
    episode_budget: f64,
) -> Result<Value, String> {
    if !episode_budget.is_finite() || episode_budget < 0.0 {
        return Err("单集预算上限必须是不小于 0 的数字（0 表示不限）".into());
    }
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let pid = project_id.trim();
    let row = db::get_by_id(&conn, "project", pid)?;
    if row.is_null() {
        return Err("项目不存在，可能已被删除".into());
    }
    let saved = db::upsert(&conn, "project", &json!({ "id": pid, "episode_budget": episode_budget }))?;
    let v = saved.get("episode_budget").and_then(|x| x.as_f64()).unwrap_or(episode_budget);
    crate::applog::event(
        "cost.budget_set",
        "设置单集预算上限",
        &format!("project={pid} budget={v}"),
    );
    Ok(json!({
        "ok": true,
        "project_id": pid,
        "episode_budget": round4(v),
        "unlimited": !(v > 0.0),
        "label": if v > 0.0 { format!("单集预算上限 ¥{v:.2}（估算值）") } else { "单集预算不限".to_string() },
    }))
}

/// 预算判定：执行前问一句「这一单还能不能下」。超限返回 allowed=false + 原因，前端据此阻断。
#[tauri::command(rename_all = "snake_case")]
pub fn cost_guard_check(
    state: State<'_, Db>,
    project_id: String,
    episode_id: Option<String>,
    amount: f64,
) -> Result<Value, String> {
    if !amount.is_finite() || amount < 0.0 {
        return Err("amount 必须是不小于 0 的数字".into());
    }
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let pid = project_id.trim();
    let budget = read_budget(&conn, pid)?;
    // 已用金额按「本集」口径算：预算就是单集上限，跟整项目累计无关
    let used = match episode_id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(eid) => {
            let where_sql = episode_scope(&conn)?;
            tally(&conn, &where_sql, eid)?.cost
        }
        None => {
            let where_sql = project_scope(&conn)?;
            tally(&conn, &where_sql, pid)?.cost
        }
    };
    let unlimited = !(budget > 0.0);
    let allowed = budget_allows(budget, used, amount);
    Ok(json!({
        "allowed": allowed,
        "unlimited": unlimited,
        "budget": round4(budget),
        "used": round4(used),
        "amount": round4(amount),
        "projected": round4(used + amount),
        "remaining": if unlimited { Value::Null } else { json!(round4(budget - used)) },
        "estimate": true,
        "reason": if unlimited {
            "未设置单集预算上限，不阻断".to_string()
        } else if allowed {
            format!("估算 ¥{:.2} 未超单集上限 ¥{:.2}（已用 ¥{:.2}）", amount, budget, used)
        } else {
            format!(
                "估算费用超单集预算上限：已用 ¥{used:.2} + 本次 ¥{amount:.2} > 上限 ¥{budget:.2}，已阻断执行"
            )
        },
    }))
}

/// 把单价基准写进库里现存通道（幂等，不覆盖人工填写的非 0 单价）。
#[tauri::command(rename_all = "snake_case")]
pub fn cost_price_baseline_apply(state: State<'_, Db>) -> Result<Value, String> {
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;
    let items = seed_price_baseline(&conn)?;
    let changed = items
        .iter()
        .filter(|r| r.get("changed").and_then(|v| v.as_bool()).unwrap_or(false))
        .count();
    Ok(json!({
        "ok": true,
        "total": items.len(),
        "changed": changed,
        "items": items,
        "note": "单价只写库不改代码；price_in / price_out 为空表示无公开刊例（金额未知，只计次）",
    }))
}

#[cfg(test)]
mod tests {
    //! 回归测试：报价折算 / 预算判定 / 累计统计 / 完成回写 / 基准落库。
    //! 全部用内存库跑，不碰真实数据。
    use super::*;

    fn mem() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(crate::db::SCHEMA).unwrap();
        // job / project 的 scope_* / episode_budget 都是老库补列，测试里同样走一遍迁移
        crate::db::ensure_columns(&conn).unwrap();
        conn
    }

    fn add_provider(conn: &Connection, id: &str, kind: &str, name: &str, model: &str, pin: Value, pout: Value, extra: Option<&str>) -> Value {
        let mut payload = json!({
            "id": id, "kind": kind, "name": name, "model": model,
            "price_in": pin, "price_out": pout, "priority": 10, "enabled": 1,
        });
        if let Some(e) = extra {
            payload["extra"] = json!(e);
        }
        db::upsert(conn, "provider_config", &payload).unwrap()
    }

    fn add_job(conn: &Connection, id: &str, kind: &str, status: &str, cost: f64, episode: Option<&str>, project: Option<&str>) -> Value {
        db::upsert(
            conn,
            "job",
            &json!({
                "id": id, "kind": kind, "status": status, "cost": cost,
                "episode_id": episode, "scope_episode_id": episode,
                "scope_project_id": project,
            }),
        )
        .unwrap()
    }

    /// NULL 与 0 必须分开：NULL = 无刊例（未知，不阻断）；0 = 已知免费（金额 0，照常计次）。
    #[test]
    fn price_null_means_unknown_zero_means_free() {
        let unknown = price_from_row(&json!({"price_in": Value::Null, "price_out": Value::Null}));
        assert!(!unknown.known(), "两列都为 NULL 必须判定为未知");
        assert_eq!(amount_of("image", &unknown, 3.0, ""), None);

        let free = price_from_row(&json!({"price_in": 0.0, "price_out": 0.0}));
        assert!(free.known(), "0 是已知免费，不是未知");
        assert_eq!(amount_of("image", &free, 3.0, ""), Some(0.0));
    }

    /// 图片按张：10 美元/千张折 0.067 元/张，3 张 = 0.201 元。
    #[test]
    fn image_amount_is_per_sheet() {
        let p = Price { input: Some(0.0), output: Some(0.067), out_720p: None };
        assert_eq!(amount_of("image", &p, 3.0, ""), Some(0.201));
        // 批量出图 16 张：一次报价就要能算出来，而不是让前端自己乘
        assert_eq!(amount_of("image", &p, 16.0, ""), Some(1.072));
    }

    /// 视频按秒并分档：480p 0.22、720p 0.48；缺分辨率按 480p。
    #[test]
    fn video_amount_per_second_picks_tier() {
        let p = Price { input: Some(0.0), output: Some(0.22), out_720p: Some(0.48) };
        assert_eq!(amount_of("video", &p, 5.0, ""), Some(1.1), "缺分辨率按 480p");
        assert_eq!(amount_of("video", &p, 5.0, "480p"), Some(1.1));
        assert_eq!(amount_of("video", &p, 5.0, "1280x720"), Some(2.4));
        // 没配 720p 档时不能凭空造价，回落 480p 档
        let only_sd = Price { input: Some(0.0), output: Some(0.22), out_720p: None };
        assert_eq!(amount_of("video", &only_sd, 5.0, "720p"), Some(1.1));
    }

    /// 配音按万字：2.4 元/万字，500 字 = 0.12 元。
    #[test]
    fn tts_amount_per_ten_thousand_chars() {
        let p = Price { input: Some(0.0), output: Some(2.4), out_720p: None };
        assert_eq!(amount_of("tts", &p, 500.0, ""), Some(0.12));
        assert_eq!(amount_of("tts", &p, 10_000.0, ""), Some(2.4));
    }

    /// 文本按百万 Token 两段计价：输入 1.5 / 输出 6。
    #[test]
    fn text_amount_uses_in_and_out_prices() {
        let p = Price { input: Some(1.5), output: Some(6.0), out_720p: None };
        // 20 万输出 Token = 1.2 元；10 万输入 = 0.15 元；合计 1.35
        assert_eq!(amount_of_text(&p, 100_000.0, 200_000.0), Some(1.35));
        assert_eq!(amount_of("text", &p, 1_000_000.0, ""), Some(6.0));
    }

    /// 预算判定：0 / 负数视为不限；超限必须阻断。
    #[test]
    fn budget_blocks_only_when_over_limit() {
        assert!(budget_allows(0.0, 999.0, 999.0), "0 = 不限");
        assert!(budget_allows(-1.0, 999.0, 999.0), "负数也按不限处理");
        assert!(budget_allows(10.0, 6.0, 4.0), "刚好用满允许");
        assert!(!budget_allows(10.0, 6.0, 4.01), "超出一分钱就要阻断");
        assert!(!budget_allows(10.0, 12.0, 0.1), "已经超了，再小的动作也阻断");
    }

    /// 本集累计：调次 / 失败 / 取消分开计，费用只累加 completed 的正数 cost。
    #[test]
    fn episode_summary_counts_calls_and_cost() {
        let conn = mem();
        db::upsert(&conn, "project", &json!({"id": "p1", "title": "甲"})).unwrap();
        db::upsert(&conn, "episode", &json!({"id": "e1", "project_id": "p1", "index_no": 1})).unwrap();
        db::upsert(&conn, "episode", &json!({"id": "e2", "project_id": "p1", "index_no": 2})).unwrap();
        add_job(&conn, "j1", "image", "completed", 0.201, Some("e1"), Some("p1"));
        add_job(&conn, "j2", "video", "completed", 2.4, Some("e1"), Some("p1"));
        add_job(&conn, "j3", "image", "failed", 0.0, Some("e1"), Some("p1"));
        add_job(&conn, "j4", "tts", "cancelled", 0.0, Some("e1"), Some("p1"));
        add_job(&conn, "j5", "image", "running", 0.0, Some("e1"), Some("p1"));
        // 另一集的任务不能混进本集
        add_job(&conn, "j9", "image", "completed", 9.9, Some("e2"), Some("p1"));

        let t = tally(&conn, &episode_scope(&conn).unwrap(), "e1").unwrap();
        assert_eq!(t.calls, 5);
        assert_eq!(t.completed, 2);
        assert_eq!(t.failed, 1);
        assert_eq!(t.cancelled, 1);
        assert_eq!(t.running, 1);
        assert_eq!(round4(t.cost), 2.601, "只累加本集 completed 的费用");
    }

    /// 本项目累计：scope_project_id 为空的媒体任务要靠 episode 反查回来，不能漏算。
    #[test]
    fn project_summary_falls_back_to_episode_owner() {
        let conn = mem();
        db::upsert(&conn, "project", &json!({"id": "p1", "title": "甲"})).unwrap();
        db::upsert(&conn, "project", &json!({"id": "p2", "title": "乙"})).unwrap();
        db::upsert(&conn, "episode", &json!({"id": "e1", "project_id": "p1", "index_no": 1})).unwrap();
        db::upsert(&conn, "episode", &json!({"id": "e2", "project_id": "p2", "index_no": 1})).unwrap();
        // 媒体任务只写 episode_id，不写 scope_project_id（现状就是这样）
        add_job(&conn, "j1", "image", "completed", 0.067, Some("e1"), None);
        add_job(&conn, "j2", "video", "failed", 0.0, Some("e1"), None);
        add_job(&conn, "j3", "image", "completed", 0.5, Some("e1"), Some("p1"));
        add_job(&conn, "j4", "image", "completed", 9.9, Some("e2"), Some("p2"));

        let t = tally(&conn, &project_scope(&conn).unwrap(), "p1").unwrap();
        assert_eq!(t.calls, 3, "p2 的任务不能算进 p1");
        assert_eq!(t.failed, 1);
        assert_eq!(round4(t.cost), 0.567);
    }

    /// 单价未知的通道：金额未知 → 不进金额、不阻断；调用次数照计。
    #[test]
    fn unknown_price_counts_calls_only() {
        let conn = mem();
        db::upsert(&conn, "project", &json!({"id": "p1", "title": "甲"})).unwrap();
        db::upsert(&conn, "episode", &json!({"id": "e1", "project_id": "p1", "index_no": 1})).unwrap();
        add_job(&conn, "j1", "image", "completed", 0.0, Some("e1"), Some("p1"));
        let t = tally(&conn, &episode_scope(&conn).unwrap(), "e1").unwrap();
        assert_eq!(t.calls, 1);
        assert_eq!(t.unpriced, 1, "金额 0 的完成次数要单列，界面提示「未计费」");
        assert_eq!(round4(t.cost), 0.0);
        assert!(budget_allows(0.0, 0.0, 0.0));
    }

    /// 完成回写：图片任务写 0.067；重复调用不翻倍；未知单价的通道写 0。
    #[test]
    fn write_back_job_cost_is_idempotent() {
        let conn = mem();
        db::upsert(&conn, "project", &json!({"id": "p1", "title": "甲"})).unwrap();
        db::upsert(&conn, "episode", &json!({"id": "e1", "project_id": "p1", "index_no": 1})).unwrap();
        add_provider(&conn, "pv1", "image", "Agnes AI", "agnes-image-2.5-flash", json!(0.0), json!(0.067), None);
        db::upsert(
            &conn,
            "job",
            &json!({"id": "j1", "kind": "image", "status": "completed", "episode_id": "e1",
                    "request_json": "{\"kind\":\"image\"}", "shot_id": Value::Null}),
        )
        .unwrap();

        let first = write_back_job_cost(&conn, "j1", &json!({"provider": "Agnes AI", "model": "agnes-image-2.5-flash"})).unwrap();
        assert_eq!(first, 0.067);
        let again = write_back_job_cost(&conn, "j1", &json!({"provider": "Agnes AI"})).unwrap();
        assert_eq!(again, 0.067, "已计费的任务不能被重复累加");
        let row = db::get_by_id(&conn, "job", "j1").unwrap();
        assert_eq!(row["cost"].as_f64().unwrap(), 0.067);
    }

    /// 完成回写：视频按请求里的时长折算，配音按台词字数折算（上限 500 字）。
    #[test]
    fn write_back_uses_seconds_and_chars() {
        let conn = mem();
        add_provider(&conn, "pv1", "video", "电信 Xing-Video", "Xing-Video2.1", json!(0.0), json!(0.22), None);
        add_provider(&conn, "pa1", "tts", "电信 实时语音合成", "yixiaoling", json!(0.0), json!(2.4), None);
        db::upsert(&conn, "project", &json!({"id": "p1", "title": "甲"})).unwrap();
        db::upsert(&conn, "episode", &json!({"id":"e1","project_id":"p1","index_no":1})).unwrap();
        db::upsert(&conn, "shot", &json!({"id": "s1", "episode_id": "e1", "dialogue": "这是一句台词"})).unwrap();
        db::upsert(
            &conn,
            "job",
            &json!({"id": "jv", "kind": "video", "status": "completed", "episode_id": "e1",
                    "request_json": "{\"kind\":\"video\",\"duration_sec\":5.0}"}),
        )
        .unwrap();
        let vc = write_back_job_cost(&conn, "jv", &json!({"provider": "电信 Xing-Video", "duration_sec": 5.0})).unwrap();
        assert_eq!(vc, 1.1, "5 秒 × 0.22 元/秒");

        db::upsert(
            &conn,
            "job",
            &json!({"id": "jt", "kind": "tts", "status": "completed", "episode_id": "e1", "shot_id": "s1",
                    "request_json": "{\"kind\":\"tts\"}"}),
        )
        .unwrap();
        let tc = write_back_job_cost(&conn, "jt", &json!({"provider": "电信 实时语音合成"})).unwrap();
        assert_eq!(tc, 0.0014, "6 字 × 2.4 元/万字，保留 4 位");
    }

    /// 单价基准落库：只填空着的通道，用户填过的不覆盖；未知刊例留 NULL。
    #[test]
    fn seed_baseline_fills_empty_prices_only() {
        let conn = mem();
        add_provider(&conn, "pa", "image", "Agnes AI", "agnes-image-2.5-flash", json!(0.0), json!(0.0), None);
        add_provider(&conn, "px", "image", "电信 Xing-Image2.0", "Xing-Image2.0-Subject", json!(0.0), json!(0.0), None);
        add_provider(&conn, "pv", "video", "电信 Xing-Video", "Xing-Video2.1", json!(0.0), json!(0.0), Some(""));
        add_provider(&conn, "pt", "text", "电信 Xing4.1-Preview", "Xing4.1-Preview", json!(0.0), json!(0.0), Some(""));
        add_provider(&conn, "ps", "tts", "电信 实时语音合成", "yixiaoling", json!(0.0), json!(0.0), Some(""));
        add_provider(&conn, "pm", "text", "magpie  opencode ", "opencode-zen-free", json!(0.0), json!(0.0), Some(""));
        // 人工已经填过 1.23 的通道：必须原样保留
        add_provider(&conn, "pkeep", "image", "Agnes 备用", "agnes-backup", json!(0.0), json!(1.23), None);

        let out = seed_price_baseline(&conn).unwrap();
        assert_eq!(out.len(), 7);

        let get = |id: &str| db::get_by_id(&conn, "provider_config", id).unwrap();
        assert_eq!(get("pa")["price_out"].as_f64().unwrap(), 0.067);
        assert_eq!(get("px").get("price_out"), Some(&Value::Null), "无刊例必须是 NULL（未知）");
        assert_eq!(get("px").get("price_in"), Some(&Value::Null));
        assert_eq!(get("pv")["price_out"].as_f64().unwrap(), 0.22);
        assert_eq!(get("pv")["price_out_720p"], Value::Null, "720p 档在 extra 里，不是顶层列");
        let pv_extra: Value = serde_json::from_str(get("pv")["extra"].as_str().unwrap()).unwrap();
        assert_eq!(pv_extra["price_out_720p"].as_f64().unwrap(), 0.48);
        assert_eq!(get("pt")["price_in"].as_f64().unwrap(), 1.5);
        assert_eq!(get("pt")["price_out"].as_f64().unwrap(), 6.0);
        assert_eq!(get("ps")["price_out"].as_f64().unwrap(), 2.4);
        assert_eq!(get("pm")["price_out"].as_f64().unwrap(), 0.0, "本机免费通道 0 元");
        assert_eq!(get("pkeep")["price_out"].as_f64().unwrap(), 1.23, "人工填写的单价不能被覆盖");

        // 幂等：再跑一遍结果不变
        seed_price_baseline(&conn).unwrap();
        assert_eq!(get("pa")["price_out"].as_f64().unwrap(), 0.067);
        assert_eq!(get("pkeep")["price_out"].as_f64().unwrap(), 1.23);
    }

    /// 计量数取值：视频没传时长就返回 None（金额未知），绝不拿默认时长编数字。
    #[test]
    fn units_of_video_requires_duration() {
        assert_eq!(units_of("image", &json!({}), &json!({}), ""), Some(1.0));
        assert_eq!(units_of("video", &json!({}), &json!({}), ""), None);
        assert_eq!(units_of("video", &json!({"duration_sec": 4.0}), &json!({}), ""), Some(4.0));
        assert_eq!(units_of("video", &json!({}), &json!({"duration_sec": 6.0}), ""), Some(6.0));
        // 配音：请求里的文本优先，其次镜头台词；超过 500 字按 500 字计
        assert_eq!(units_of("tts", &json!({"text": "一二三"}), &json!({}), "台词"), Some(3.0));
        assert_eq!(units_of("tts", &json!({}), &json!({}), "台词"), Some(2.0));
        assert_eq!(units_of("tts", &json!({"text": "字".repeat(800)}), &json!({}), ""), Some(500.0));
        assert_eq!(units_of("tts", &json!({}), &json!({}), "  "), None);
    }

    /// 预算读写：项目不存在要报错，0 = 不限，负数拒绝。
    #[test]
    fn budget_read_write_roundtrip() {
        let conn = mem();
        db::upsert(&conn, "project", &json!({"id": "p1", "title": "甲"})).unwrap();
        assert_eq!(read_budget(&conn, "p1").unwrap(), 0.0, "新项目默认不限");
        db::upsert(&conn, "project", &json!({"id": "p1", "episode_budget": 12.5})).unwrap();
        assert_eq!(read_budget(&conn, "p1").unwrap(), 12.5);
        assert!(read_budget(&conn, "nope").is_err());
        // 老库没有 episode_budget 列时按 0 处理，不报错
        let old = Connection::open_in_memory().unwrap();
        old.execute_batch(
            "CREATE TABLE project (id TEXT PRIMARY KEY, title TEXT NOT NULL); INSERT INTO project (id,title) VALUES ('p9','老项目');",
        )
        .unwrap();
        assert_eq!(read_budget(&old, "p9").unwrap(), 0.0);
    }

    /// 报价文案：已知金额带「估算值」，未知要说清「只计调用次数」。
    #[test]
    fn quote_label_marks_estimate_and_unknown() {
        assert_eq!(quote_label(true, Some(0.201)), "预计 ¥0.20（估算值）");
        assert!(quote_label(false, None).contains("花费未知"));
        assert_eq!(unit_label("image"), "张");
        assert_eq!(unit_label("video"), "秒");
        assert_eq!(unit_label("tts"), "万字");
        assert_eq!(unit_label("text"), "百万 Tokens");
    }

    /// 分辨率分档判定：只有明确的 HD 数字才算 720p 档。
    #[test]
    fn hi_res_detection() {
        assert!(!is_hi_res(""));
        assert!(!is_hi_res("480p"));
        assert!(is_hi_res("720p"));
        assert!(is_hi_res("1280x720"));
        assert!(is_hi_res("1080p"));
    }

    /// 真实库副本：老库补出 project.episode_budget（REAL）+ 基准单价能落到真实 5 条通道上。
    /// 只跑副本，不碰真实数据（真实库写入见 seed_real_db_authorized）。
    #[test]
    fn real_db_copy_budget_column_and_seed() {
        let src = std::path::PathBuf::from("target/debug/data/project.db");
        if !src.exists() {
            eprintln!("[cost] 跳过：没有真实库 {src:?}");
            return;
        }
        let dir = std::env::current_dir().unwrap().join("temp");
        std::fs::create_dir_all(&dir).unwrap();
        let dst = dir.join("cost_real_copy.db");
        // 测试卫生：副本的 -wal / -shm 必须一起清，否则上一轮 WAL 会被回放
        let _ = std::fs::remove_file(&dst);
        for suffix in ["-wal", "-shm"] {
            let mut p = dst.clone().into_os_string();
            p.push(suffix);
            let _ = std::fs::remove_file(std::path::PathBuf::from(p));
        }
        std::fs::copy(&src, &dst).expect("复制库失败");

        let conn = db::open(&dst).expect("打开副本库应触发补列");

        // ① 老库补列：episode_budget 必须被补成 REAL
        let cols: Vec<(String, String)> = {
            let mut stmt = conn.prepare("PRAGMA table_info(project)").unwrap();
            stmt.query_map([], |r| Ok((r.get::<_, String>(1)?, r.get::<_, String>(2)?)))
                .unwrap()
                .map(|r| r.unwrap())
                .collect()
        };
        let budget_col = cols.iter().find(|(n, _)| n == "episode_budget");
        let (_, ty) = budget_col.expect("副本库未补出 project.episode_budget");
        assert_eq!(ty.to_ascii_uppercase(), "REAL", "episode_budget 必须是 REAL：{cols:?}");

        // ② 基准落库：只改价格为空（0 / NULL）的记录，不新增通道
        let before = db::list(&conn, "provider_config", None, None).unwrap();
        let before_n = before.len();
        // 真实库可能已经落过价（seed_real_db_authorized 跑过），先把「跑之前是不是全空」记下来
        let all_empty = before.iter().all(|r| {
            let p = price_from_row(r);
            p.input.unwrap_or(0.0) == 0.0 && p.output.unwrap_or(0.0) == 0.0
        });
        let seeded = seed_price_baseline(&conn).unwrap();
        let after = db::list(&conn, "provider_config", None, None).unwrap();
        assert_eq!(after.len(), before_n, "基准落库不得新增通道记录");
        let changed = seeded.iter().filter(|x| x.get("changed").and_then(|v| v.as_bool()) == Some(true)).count();
        eprintln!("[cost] 副本通道 {before_n} 条，落价前全空={all_empty}，本次落价 {changed} 条");
        if all_empty {
            assert!(changed > 0, "落价前价格全空，应当至少落一条");
        }

        // ③ 落完价格后，报价必须能算出金额（图片 0.067 元/张）
        let row = after
            .iter()
            .find(|r| r.get("kind").and_then(|v| v.as_str()) == Some("image")
                && r.get("name").and_then(|v| v.as_str()).unwrap_or("").contains("Agnes"))
            .cloned();
        if let Some(row) = row {
            let price = price_from_row(&row);
            assert!(price.known(), "Agnes 落价后应算已知：{row:?}");
            assert_eq!(amount_of("image", &price, 3.0, ""), Some(0.201));
        }

        // ④ 幂等：再跑一次，全部标记为「未改动」
        let again = seed_price_baseline(&conn).unwrap();
        assert!(
            again.iter().all(|x| x.get("changed").and_then(|v| v.as_bool()) == Some(false)),
            "重复执行不得再改价格：{again:?}"
        );
        db::flush_on_exit(&conn);
    }

    /// 对真实库执行基准落库（用户已授权写入）。跑前已备份 project.db。
    #[test]
    #[ignore = "用户已授权：把单价基准写进真实库 provider_config"]
    fn seed_real_db_authorized() {
        // 默认写开发库；用 F2_COST_SEED_DB 可以指定别的真实库（如应用数据目录里的老库）
        let p = std::env::var("F2_COST_SEED_DB")
            .map(std::path::PathBuf::from)
            .unwrap_or_else(|_| std::path::PathBuf::from("target/debug/data/project.db"));
        eprintln!("[seed] 目标库 = {}", p.display());
        let conn = db::open(&p).expect("打开真实库失败");
        let before = db::list(&conn, "provider_config", None, None).unwrap().len();
        let items = seed_price_baseline(&conn).unwrap();
        let after = db::list(&conn, "provider_config", None, None).unwrap();
        for r in &after {
            eprintln!(
                "[seed] {} | {} | {} | in={:?} out={:?} | extra={}",
                r.get("kind").and_then(|v| v.as_str()).unwrap_or(""),
                r.get("name").and_then(|v| v.as_str()).unwrap_or(""),
                r.get("model").and_then(|v| v.as_str()).unwrap_or(""),
                r.get("price_in"),
                r.get("price_out"),
                r.get("extra").and_then(|v| v.as_str()).unwrap_or("")
            );
        }
        let changed = items.iter().filter(|x| x.get("changed").and_then(|v| v.as_bool()) == Some(true)).count();
        eprintln!("[seed] 通道 {} -> {} 条，本次落价 {} 条", before, after.len(), changed);
        assert_eq!(after.len(), before, "落价不得新增通道记录");
        assert!(changed > 0, "真实库应有落价记录");
        db::flush_on_exit(&conn);
    }
}
