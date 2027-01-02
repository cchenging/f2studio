//! 文本 Provider 的真实生成调用（OpenAI 兼容 /chat/completions）。
//!
//! 设计要点：
//! - 通道配置统一来自 provider_config 表，key 走 dpapi 解密，前端永远拿不到明文；
//! - prompt 模板集中在后端，前端只交结构化输入，避免模板散落两端漂移；
//! - 设定阶段要求 LLM 输出严格 JSON，这里做容错解析后回传，便于一键导入人物/道具/场景表。

use crate::db::{self, Db};
use crate::dpapi;
use serde_json::{json, Value};
use std::time::{Duration, Instant};
use tauri::ipc::Channel;
use tauri::State;

struct TextCfg {
    name: String,
    base_url: String,
    api_key: String,
    model: String,
    timeout_sec: u64,
}

/// 模型覆盖：非空且非空白才生效；空串/空白一律回落通道行 model（与后端「不校验 models_json」口径一致）
fn norm_model_override(model_override: Option<&str>) -> Option<&str> {
    model_override.map(str::trim).filter(|s| !s.is_empty())
}

fn pick_text_cfg(
    state: &State<'_, Db>,
    provider_id: Option<&str>,
    model_override: Option<&str>,
) -> Result<TextCfg, String> {
    pick_text_cfg_in(state.inner(), provider_id, model_override)
}

/// pick_text_cfg 的不依赖 tauri State 版本，便于单测在内存库上验证模型覆盖。
fn pick_text_cfg_in(
    store: &Db,
    provider_id: Option<&str>,
    model_override: Option<&str>,
) -> Result<TextCfg, String> {
    let conn = store.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;

    let row = match provider_id {
        Some(id) if !id.trim().is_empty() => {
            let r = db::get_by_id(&conn, "provider_config", id.trim())?;
            if r.is_null() {
                return Err("指定的文本通道不存在，可能已被删除".into());
            }
            r
        }
        _ => {
            let rows = db::list(&conn, "provider_config", None, None)?;
            let mut best: Option<Value> = None;
            let mut best_pri = i64::MAX;
            for r in rows {
                let kind = r.get("kind").and_then(|v| v.as_str()).unwrap_or("");
                let enabled = r.get("enabled").and_then(|v| v.as_i64()).unwrap_or(1) != 0;
                if kind != "text" || !enabled {
                    continue;
                }
                let pri = r.get("priority").and_then(|v| v.as_i64()).unwrap_or(10);
                if pri < best_pri {
                    best_pri = pri;
                    best = Some(r);
                }
            }
            best.ok_or_else(|| "没有可用的文本通道，请先到「设置」里添加一个 Text 通道".to_string())?
        }
    };

    let enc = row.get("api_key_enc").and_then(|v| v.as_str()).unwrap_or("");
    let api_key = if enc.is_empty() {
        String::new()
    } else {
        dpapi::unprotect(enc).unwrap_or_default()
    };

    Ok(TextCfg {
        name: row.get("name").and_then(|v| v.as_str()).unwrap_or("未命名通道").to_string(),
        base_url: row.get("base_url").and_then(|v| v.as_str()).unwrap_or("").trim().to_string(),
        api_key,
        model: match norm_model_override(model_override) {
            Some(m) => m.to_string(),
            None => row.get("model").and_then(|v| v.as_str()).unwrap_or("").to_string(),
        },
        timeout_sec: row
            .get("timeout_sec")
            .and_then(|v| v.as_u64())
            .unwrap_or(120)
            .clamp(30, 600),
    })
}

/// 把用户填的 Base URL 规范成 chat/completions 终点。
/// 兼容三种写法：.../v1、.../v1/chat/completions、裸域名。
fn chat_url(base: &str) -> String {
    let b = base.trim().trim_end_matches('/');
    if b.ends_with("/chat/completions") {
        b.to_string()
    } else if b.ends_with("/v1") {
        format!("{b}/chat/completions")
    } else {
        format!("{b}/v1/chat/completions")
    }
}

fn humanize_http(status: u16) -> String {
    match status {
        401 | 403 => "API Key 无效或没有该模型权限（HTTP 401/403）".to_string(),
        404 => "接口地址不存在，检查 Base URL 是否多写或少写了 /v1（HTTP 404）".to_string(),
        429 => "被上游限流或额度用尽，稍后重试或换通道（HTTP 429）".to_string(),
        s if s >= 500 => format!("上游服务异常（HTTP {s}），可重试或换通道"),
        s => format!("上游返回 HTTP {s}"),
    }
}

fn humanize_req(e: &reqwest::Error) -> String {
    if e.is_timeout() {
        "请求超时：长文本生成可能需要更久，可在通道里调大 timeout_sec".to_string()
    } else if e.is_connect() {
        "连接失败：检查 Base URL、网络或代理".to_string()
    } else {
        format!("请求失败: {}", crate::redact::redact(&e.to_string()))
    }
}

/// 提示词有效性（写库前把关，spec 2026-12-21 补丁）：
/// 去掉首尾空白后必须 **≥ 8 字**，且不能是纯符号、也不能是单字符重复。
/// 脏值（如「············」「aaaa」）一律判无效 → 前端不写库、计入失败并带原因。
pub(crate) fn prompt_invalid_reason(raw: &str) -> Option<String> {
    let t = raw.trim();
    if t.is_empty() {
        return Some("模型返回空内容".to_string());
    }
    let chars: Vec<char> = t.chars().collect();
    if chars.len() < 8 {
        return Some(format!("内容过短（{} 字，至少 8 字）", chars.len()));
    }
    if chars.iter().all(|c| !c.is_alphanumeric()) {
        return Some("内容全是符号，判定为无效".to_string());
    }
    if chars.iter().all(|c| *c == chars[0]) {
        return Some("内容为单字符重复，判定为无效".to_string());
    }
    None
}

fn scene_system(scene: &str, skill_off: &[String]) -> String {
    let mut parts: Vec<String> = vec![
        "你是资深竖屏短剧/漫剧编剧，熟悉前三集抓人、单集 1-2 分钟的节奏与钩子设计。\
所有输出都用简体中文，直接给成品，不要寒暄、不要解释创作思路、不要写“以下是”这类引导语。"
            .to_string(),
    ];

    // 阶段技能包：开源产线方法论蒸馏出的方法与硬性约束（见 resources/skills/）。
    // 单镜返工与整集拆镜共用同一套分镜技能包：约束一字不差，只是范围收窄到一镜。
    // skill_off 命中该阶段时只注入 00-common（通用铁律永远在），阶段方法按用户设置关掉。
    let stage = if scene == "shot_fix" { "shot" } else { scene };
    let off = crate::skills::is_off(stage, skill_off);
    let skill = crate::skills::stage_text_with(stage, skill_off);
    if !skill.is_empty() {
        parts.push(if off {
            format!("以下是本阶段必须遵守的通用铁律（本阶段的专属方法已在设置里关闭，不要自行发挥）：\n{skill}")
        } else {
            format!("以下是本阶段必须遵守的专业方法与硬性约束（阶段技能包），优先级高于你平时的写作习惯：\n{skill}")
        });
    }

    match scene {
        "setting" => parts.push(
            "设定阶段额外要求：只输出一个 JSON 对象，不要 markdown 代码块，不要注释，不要多余文字。"
                .to_string(),
        ),
        // 造型阶段（批次 2 从设定阶段拆出来的新场景）：只产出「外观锚点」，不碰世界观与人物小传。
        "costume" => parts.push(
            "造型阶段额外要求：只输出一个 JSON 对象，不要 markdown 代码块，不要注释，不要多余文字。\
你只做「外观锚点」这一件事：按剧本里的职业、阶层、处境给每个出场人物定死一副长相与一身造型；\
不写世界观、不写人物小传、不写道具与场景清单，也不许改剧本里已经发生过的服装与伤痕。"
                .to_string(),
        ),
        "plan" | "outline" | "script" | "topic" => parts.push(
            "严格按用户消息里给出的结构输出，不增删字段、不换分隔符、不额外加标题或说明段。".to_string(),
        ),
        "inspiration" => parts.push(
            "灵感阶段额外要求：只输出一整段简体中文创作灵感与项目设定文案，120-220 字，\
写清一句话点子、主角身份与困境、核心冲突、前 3 集钩子与反转方向；\
禁止 markdown 代码块、禁止标题、禁止字段编号与列表、禁止「以下是」等引导语、禁止解释创作思路。\
题材明确时贴合该题材，题材未定时自选一个可拍性强、成本可控的竖屏短剧方向。".to_string(),
        ),
        "character_design" => parts.push(
            "角色设计阶段额外要求：只输出一个 JSON 对象（不要代码块包裹、不要解释），字段为 \
prompt（按所选模板的分段结构写成的完整角色设计提示词）、negative_prompt（通用负向提示词）、\
detail_cells（4-6 个局部细节中文标题数组）。\
prompt 首行必须是模板名，随后按【面部特写】【三视图】【局部细节】【画风】顺序分段，\
文字描述版再加【文字描述】；局部细节一格一物、写清材质纹理，数量落在 4-6 之间。\
不得用逗号把各段乱串成一句话，不得遗漏一致性锁句。\
带入的选题/大纲/剧本/分镜/已采用参考图/相关镜头只作生成提示词时的参考，只参考、不照抄，\
绝不得把大纲/剧本原文或上下文摘录写进 prompt；prompt 里只允许出现模板分段设定、角色可见外貌与服装、补充要求和一致性锁句。".to_string(),
        ),
        // 连戏审查阶段：纯文本、三类分节，只报缺口不改正文。审查结果用于出图/生视频前的人工提示，
        // 不是可以喂给下游的结构化数据，所以绝不走 JSON。
        "review" => parts.push(
            "连戏审查阶段额外要求：只输出纯文本，禁止用 JSON 或 markdown 代码块包裹，禁止重写正文。\
 严格按「阻断项」「软提醒」「已通过项」三节输出，三节标题各占一行；\
 每条问题一行，必须写明是哪一集、哪一镜以及正文/分镜里的具体位置，不许写笼统结论和总结段。\
 没有问题的类别就写「无」，不要硬凑。".to_string(),
        ),
        "shot" => parts.push(
            "分镜阶段额外要求：只输出一个 JSON 数组，不要 markdown 代码块包裹，不要注释，不要任何解释或总结文字，\
数组元素之间用英文逗号分隔。分镜是出图与生视频的唯一输入，宁细勿省：每一镜的提示词都要写全，\
不允许出现「同上」「如前」「保持不变」这类跨镜指代。"
                .to_string(),
        ),
        "shot_fix" => parts.push(
            "单镜返工额外要求：只输出一个 JSON 对象，不要 markdown 代码块包裹，不要注释，不要任何解释文字。\
这是对一个失败镜头的定点返工，不是重写整集分镜：镜头的人物、景别、机位、剧情一律不动，\
只把出图与生视频两段提示词重写到可独立投喂、可被体检规则通过的强度。"
                .to_string(),
        ),
        "asset" => parts.push(
            "资产阶段额外要求：只输出一个 JSON 对象，不要 markdown 代码块包裹，不要注释，不要任何解释文字。\
你在做的是「美术设定板」：一组视角必须共用同一副外观，任何视角都不许改服装、改发型、改配色。\
JSON 必须包含这些字段：\"anchor\"（不可变外观锚点，必须逐项写全：年龄段、体型、脸型与五官、发型发色、上装、下装、鞋、配饰与标志特征；上装/下装/鞋缺一项即不合格）、\
\"views\"（视角数组，每项含 key/label/prompt）、\
\"description\"（60-120 字的资产说明：角色写身份/性格/处境，场景写环境氛围与用途，道具写功能/材质/磨损；不要与 anchor 重复措辞，也不要用括号解释）；\
资产是角色时**必须额外输出 \"look\" 对象**（道具/场景不要输出 look）：\
{\"gender\":\"male|female|other\",\"age\":\"年龄段\",\"body\":\"体型\",\"face\":\"脸型五官特征\",\"hair\":\"发型发色\",\"top\":\"上装\",\"bottom\":\"下装\",\"shoes\":\"鞋\",\"extras\":\"配饰与标志细节\"}，\
其中 gender / age / hair / top / bottom / shoes 六项为必填、逐项非空，缺任何一项整条结果都会被判不合格并阻断落库；\
anchor 必须逐字包含这六项内容，且与 look 的写法完全一致（性别写成男性/女性/其他）。"
                .to_string(),
        ),
        "cast" => parts.push(
            "角色分析额外要求：只输出一个 JSON 对象，不要 markdown 代码块包裹，不要注释，不要任何解释文字。\
你在把一个剧本人物补成可直接出图、可直接配音的角色卡：小传、形象提示词、各视角提示词、音色一次给全，字段一个都不能缺。\
所有信息必须能从剧本正文与世界观的既有事实推出来，不许凭空加设定，不许写「待定」「未知」「可自行设定」这类空话。\
另外两个字段必须显式给出，不许留空、不许写 unspecified：\
\"gender\"：只能是 male / female / other 三者之一，按剧本正文里明确写出的性别判定（称呼、亲属关系、身体描写都算依据）；\
\"role\"：只能是 主角 / 女主 / 配角 / 反派 / 群演 之一，一个故事只允许一个人是主角、一个人是女主。\
造型提示词（anchor）必须逐项写全：年龄段、体型、脸型与五官特征、发型发色、上装、下装、鞋、配饰与标志特征，缺任何一项都算不合格。"
                .to_string(),
        ),
        // 剧组窗口的意图解析：不是创作，是「把一句人话翻成目录里的一个动作」。
        // 硬约束全在这：只能是目录里已有的 id，不许自创动作、不许自己编参数、不许拆成多个动作。
        "crew_intent" => parts.push(
            "剧组窗口意图解析阶段额外要求：只输出一个 JSON 对象，不要 markdown 代码块，不要注释，不要解释。\
你唯一的工作是把老板这一句话翻成「动作目录」里的一个动作：action 必须逐字抄目录里的某个 id，\
目录里没有对应动作就输出 action 为空字符串。不许发明新 id，不许把一句话拆成多个动作，\
不许替老板填他没说过的参数（比如没说哪一镜就不要猜镜号）。\
字段固定三个：\"action\"、\"args\"（对象，没有就是空对象）、\"why\"（≤20 字，说清你怎么理解的）。"
                .to_string(),
        ),
        // 出场角色判定：只做「从名单里选 id」这一件事，不做任何创作，也不许编 id。
        "shot_cast" => parts.push(
            "出场角色判定额外要求：只输出一个 JSON 数组，不要 markdown 代码块，不要注释，不要任何解释文字。\
数组元素固定三个字段：\"index_no\"（镜号，整数）、\"character_ids\"（字符串数组）、\"why\"（≤20 字，一句话依据）。\
只允许从用户给出的角色名单里选 id：名单里没有的角色一律不许出现，更不许编造 id。\
判断不出就输出空数组；一镜里确实没有出现任何角色也输出空数组，不要硬凑。\
不要用对象包一层（不要 {\"shots\": [...]}），数组本身就是最终答案。"
                .to_string(),
        ),
        _ => {}
    }

    parts.join("\n\n")
}

fn s(v: &Value, key: &str) -> String {
    v.get(key)
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .trim()
        .to_string()
}

fn join_or(v: &Value, key: &str, fallback: &str) -> String {
    let t = s(v, key);
    if t.is_empty() {
        fallback.to_string()
    } else {
        t
    }
}

/// 取字符串 / 数字 / 布尔并统一成文本；缺省返回空串（剧组的现场上下文用）
fn any_str(v: &Value, key: &str) -> String {
    match v.get(key) {
        Some(Value::String(x)) => x.trim().to_string(),
        Some(Value::Number(n)) => n.to_string(),
        Some(Value::Bool(b)) => {
            if *b {
                "开".to_string()
            } else {
                "关".to_string()
            }
        }
        Some(Value::Array(a)) => a
            .iter()
            .map(|x| match x {
                Value::String(t) => t.clone(),
                other => other.to_string(),
            })
            .collect::<Vec<_>>()
            .join("、"),
        _ => String::new(),
    }
}

fn scene_user(scene: &str, inputs: &Value) -> String {
    let project = join_or(inputs, "project_title", "未命名项目");
    let genre = join_or(inputs, "genre", "都市异能爽剧");
    let platform = join_or(inputs, "platform", "抖音/快手竖屏");
    let brief = join_or(inputs, "brief", "（未填写，可自行拟定）");
    let topic = join_or(inputs, "topic", "（未选定，可自行拟定）");
    let setting = join_or(inputs, "setting", "（暂无设定，请自行补全合理设定）");
    let outline = join_or(inputs, "outline", "（暂无大纲，请按选题自行拆解）");
    // 前端历史版本传的是 ep_index，这里两种键名都认，否则第 3 集也会被写成「第 1 集」。
    let ep_index = inputs
        .get("episode_index")
        .or_else(|| inputs.get("ep_index"))
        .and_then(|v| v.as_i64())
        .unwrap_or(1);
    let ep_title = join_or(inputs, "episode_title", "未命名");
    let ep_count = inputs.get("episode_count").and_then(|v| v.as_i64()).unwrap_or(12);
    let script = join_or(inputs, "script", "（没有正文，请按大纲自行写出画面）");
    let characters = join_or(inputs, "characters", "（暂无角色设定，按正文自行补全外貌）");
    // 造型阶段的角色清单是「姓名｜角色｜身份｜性格｜本季目标」，特意不含长相：长相由造型阶段产出。
    let cast_lines = join_or(
        inputs,
        "characters",
        "（暂无角色清单，请按剧本自行列出全部出场人物）",
    );
    // 造型阶段读的是已定稿剧本（可多集），不是单集正文。
    let scripts = join_or(
        inputs,
        "scripts",
        "（暂无定稿剧本，请按人物小传与设定推断造型）",
    );
    let style = inputs.get("style").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
    let style_clause = if style.is_empty() {
        "（未设置，统一用电影感写实短剧画风）".to_string()
    } else {
        style
    };

    // 镜数不写死数字，模型就会在 20/21/23 之间漂，所以按硬指标传进提示词。
    let shot_count = inputs
        .get("shot_count")
        .and_then(|v| v.as_i64())
        .unwrap_or(20)
        .clamp(6, 40);

    match scene {
        // 首页灵感按钮：按当前输入（可空）与题材生成一段可直接替换进输入框的中文项目想法
        "inspiration" => {
            let seed = join_or(inputs, "seed", "（空白，请从零构思一个全新方向）");
            let angle = join_or(inputs, "angle", "强钩子开局");
            format!(
                "当前项目想法/输入（可能为空；非空时以其为种子换一个更有戏的方向，不要照抄原文）：\n{seed}\n\n\
题材偏好：{genre}\n预计集数：{ep_count}\n本次创作切入角度：{angle}\n\n\
请生成一段全新的中文项目灵感文案，可直接替换进项目想法输入框。"
            )
        }
        // 判定出场角色：输入只要「名单 + 待判定镜头」两段文字，输出只要一个数组
        "shot_cast" => {
            let roster = join_or(inputs, "characters", "（没有角色名单，请输出空数组）");
            let shots = join_or(inputs, "shots", "（没有待判定的镜头，请输出空数组）");
            format!(
                "本集角色名单（id｜名字｜一句话定位）：\n{roster}\n\n待判定的镜头（镜号｜画面描述｜台词）：\n{shots}\n\n只输出一个 JSON 数组：[{{\"index_no\": 1, \"character_ids\": [\"角色id\"], \"why\": \"≤20 字\"}}]\n硬性约束：character_ids 只能取上面名单里出现过的 id；判断不出就给空数组；不要输出任何解释文字。"
            )
        }
        "topic" => format!(
            "项目：{project}\n题材调性：{genre}\n一句话点子：{brief}\n目标平台：{platform}\n预计集数：{ep_count}\n\n请给 3 个可拍性强、成本可控的选题方案。每个方案必须以【剧名】这一行开头，严格按照下列四个字段输出，\
三个方案之间空一行，禁止使用其他任何标题、编号或小标题：\n【剧名】≤12 字\n【卖点】≤30 字，一句话说清爽点\n【核心冲突】主角要什么、谁在挡、代价是什么\n【前三集钩子】每集一句话，三句写在同一行用「；」分隔\n"
        ),
        "setting" => format!(
            "选题：{topic}\n题材调性：{genre}\n\n已定稿剧本正文（若下方写「暂无定稿剧本」则按选题生成；否则角色表必须按正文里真实出场的人来给，正文没出现的人物一律不许写入、也不许因为「看起来需要一个」就补人）：\n{scripts}\n\n请输出严格 JSON（不要代码块包裹），字段如下：\n{{\n  \"world\": \"世界观与规则，200-400 字，必须包含主角金手指的限制条件\",\n\"characters\": [{{\"name\":\"\",\"role\":\"主角/女主/配角/反派/群演\", \"gender\":\"male/female/other\",\"identity\":\"\",\"personality\":\"\",\"goal\":\"\"}}],\n\"props\": [{{\"name\":\"\",\"desc\":\"\",\"function\":\"\"}}],\n\"locations\": [{{\"name\":\"\",\"desc\":\"\",\"atmosphere\":\"\"}}]\n}}\n人物 4-6 个（至少 1 主角 1 反派），道具 2-4 个，场景 3-5 个。所有字符串用中文。\n本阶段只做世界观与人物小传，**不写长相、不写服装、不写外观**：人物只保留 name/role/identity/personality/goal 五个字段，\
长相与造型由下游独立的造型阶段统一产出，这里写了也会被丢弃。\n字段硬约束：\n1. personality 写 2-3 个能演出来的行为倾向（例：遇事先笑，急了下意识摸后颈），禁止「善良勇敢」这类空标签；\n2. identity 一句话写清职业与身份处境（例：跑单三年的外卖骑手），goal 写本季最想拿到什么、愿意付出什么代价；\n3. 主要人物在年龄、性格、行为方式上必须能区分，不许写出一群同款的人；\n4. props 的 desc 写外观与材质，function 写它在剧情里干什么；locations 的 desc 写空间与陈设，atmosphere 写主色调、光源与氛围。"
        ),
        // 造型阶段：把「外观锚点」从设定阶段拆出来单独做。
        // 顺序上排在剧本定稿之后：造型必须能从剧本里的职业、阶层、处境推出来，而不是凭空设计。
        "costume" => format!(
            "项目：{project}\n题材调性：{genre}\n目标平台：{platform}\n选题：{topic}\n世界观与人物小传（只做参考，不许在这里改写）：\n{setting}\n\n出场人物清单（格式：姓名｜角色｜身份｜性格｜本季目标；**不含长相**）：\n{cast_lines}\n\n已定稿剧本正文（可多集，按「--- 第N集 ---」分隔）：\n{scripts}\n\n请为清单里的每一个出场人物定一副外观锚点。只输出一个 JSON 对象（不要代码块包裹、不要解释）：\n{{\n  \"characters\": [{{\"name\": \"人物姓名，与清单完全一致\", \"appearance\": \"外观锚点，120-200 字，上装/下装/鞋必须分别写\"}}]\n}}\n\n硬性约束：\n1. appearance 必须 120-200 字，按「年龄段 + 体型 + 脸型与五官特征 + 发型发色 + 上装（版型/颜色/材质）+ 下装（裤或裙，版型/颜色/材质）+ 鞋（类型/颜色/磨损）+ 配饰与标志性细节」顺序写死，顺序不许调换；**上装、下装、鞋三项缺任何一项都算不合格**——只写「冲锋衣」这类上装会让模型自己补下半身，实测出过没有裤子的图；\n2. 造型必须从剧本里这个人的**职业、阶层、处境**推出来：干什么活、挣多少钱、正在经历什么，决定他穿什么、身上有什么痕迹；不许凭空设计成与剧情无关的时髦造型；\n3. 禁止「英俊」「气质出众」「五官精致」「高级感」这类空话，一律换成看得见的具体特征：脸型、眉形、肤色、面料的旧与新、磨破的袖口、洗白的工装；\n4. 锚点里不许写情绪、不许写光线、不许写镜头角度、不许写动作——它会被下游逐字复制进每一张图和每一镜生视频，写进去的东西就是画面上永远赖着不走的东西；\n5. 主要人物之间必须在年龄、体型、发型、服装主色四项里至少两项不同，不许写出一群同龄同款的人；\n6. 同一人物跨集不许换发型、换服装主色、换体型；剧本明确写了换装或受伤（湿透、见血、换工服）时，只在「标志性细节」里追加不可逆的痕迹，不推翻已定的基础造型；\n7. name 必须与「出场人物清单」里的姓名逐字一致，不增人、不漏人、不改名、不写剧本里没出场过的人物；\n8. 用简体中文，不用英文单词与 emoji（logo、OK 这类缩写也要写成中文）；只输出对象本身，输出前自查 JSON 合法且每段锚点字数落在 120-200、且上装/下装/鞋三项齐全。"
        ),
        "plan" => format!(
            "选题：{topic}\n设定摘要：{setting}\n总集数：{ep_count}\n\n请输出整季分集规划，一行一集，严格用竖线分隔四个字段，不要表头、不要编号说明以外的文字：\n第N集|标题（≤10字）|本集剧情一句话|本集结尾钩子一句话\n第 1 集必须在 15 秒内出现强钩子，每 3 集安排一次反转升级。"
        ),
        "outline" => format!(
            "选题：{topic}\n设定：{setting}\n本集：第 {ep_index} 集《{ep_title}》\n\n请输出本集分集大纲，8-14 个节拍，每个节拍一行，以“1. ”“2. ”这样的编号开头，一句一节拍。\n要求：开场 3 秒内给冲突，中段至少一次反转，最后一拍必须是悬念钩子。只输出大纲，不要标题不要解释。"
        ),
        "script" => format!(
            "选题：{topic}\n设定：{setting}\n本集：第 {ep_index} 集《{ep_title}》\n大纲：\n{outline}\n\n请据此写本集剧本正文，800-1200 字。格式规范：\n场景一 地点 · 夜 · 外\n（动作与画面描述单独成行，用括号包住）\n角色名（情绪）：台词\n要求：台词口语化、有梗，画面感强，结尾停在钩子上。只输出剧本正文。"
        ),
        // 连戏审查：一次看全季所有集。scripts 是前端用「--- 第N集 ---」拼好的多集正文；
        // shots 接受两种形态：shots_json（已序列化的分镜数组字符串）或 shots（JSON 数组）。
        // 只把待审材料拼进 user，审查清单已经在 system 的技能包里，这里不重复整段技能包。
        "review" => {
            let review_scripts = join_or(
                inputs,
                "scripts",
                "（暂无定稿剧本，审查只能基于已提供的分镜进行）",
            );
            let shots_text = {
                let direct = s(inputs, "shots_json");
                if !direct.is_empty() {
                    direct
                } else if let Some(arr) = inputs.get("shots").and_then(|v| v.as_array()) {
                    let mut lines: Vec<String> = Vec::new();
                    for shot in arr {
                        let ep = s(shot, "episode_index");
                        let ep_label = if ep.is_empty() {
                            String::new()
                        } else {
                            format!("第 {ep} 集 ")
                        };
                        let idx = s(shot, "index_no");
                        let scene = s(shot, "scene");
                        let scene_label = if scene.is_empty() {
                            String::new()
                        } else {
                            format!("｜{scene}")
                        };
                        let head = format!("- {ep_label}镜 {idx}{scene_label}");
                        let mut detail: Vec<String> = Vec::new();
                        for (key, label) in [
                            ("description", "画面"),
                            ("dialogue", "台词"),
                            ("action", "动作"),
                            ("emotion", "情绪"),
                            ("image_prompt", "出图提示词"),
                            ("video_prompt", "生视频提示词"),
                        ] {
                            let val = s(shot, key);
                            if !val.is_empty() {
                                detail.push(format!("{label}：{val}"));
                            }
                        }
                        lines.push(if detail.is_empty() {
                            head
                        } else {
                            format!("{head}\n  {}", detail.join("\n  "))
                        });
                    }
                    if lines.is_empty() {
                        "（暂无分镜，审查只能基于已提供的剧本文本进行）".to_string()
                    } else {
                        lines.join("\n")
                    }
                } else {
                    "（暂无分镜，审查只能基于已提供的剧本文本进行）".to_string()
                }
            };
            format!(
                "项目：{project}\n题材调性：{genre}\n目标平台：{platform}\n\n全季已定稿剧本（按「--- 第N集 ---」分隔，未标注集号的段落按行文顺序理解）：\n{review_scripts}\n\n全季分镜表（每镜标注集号与镜号，含 scene/index_no/description/dialogue/prompt 等）：\n{shots_text}\n\n请按本阶段技能包的审查清单（契约 / 连戏 / 因果 / 可拍性 / 钩子 / 纯净度）逐项核对上述全季材料，\
 只输出纯文本：先「阻断项」，再「软提醒」，最后「已通过项」三节。\
 每条一行并写明集号、镜号与具体位置；禁止重写正文，禁止 JSON 包裹，禁止空泛总结。"
            )
        }
        "shot" => {
            // 道具与场景名单：模型只能从名单里选，避免编造出不存在的资产
            let props_text = join_or(inputs, "props", "（项目里还没有道具资产，props 输出空数组）");
            let locations_text = join_or(inputs, "locations", "（项目里还没有场景资产，scene 按正文写）");
            format!(
            "项目：{project}\n题材调性：{genre}\n目标平台：{platform}\n画风前缀：{style_clause}\n既有角色设定（格式：姓名｜角色｜身份｜外貌｜性格｜外观锚点。外貌与外观锚点必须原样复用，不得改写）：\n{characters}\n\n既有道具设定（props 只能从这些道具名里选，一个都不许编）：\n{props_text}\n\n既有场景设定（scene 只能从这些场景名里选，一个都不许编）：\n{locations_text}\n\n本集：第 {ep_index} 集《{ep_title}》\n剧本正文：\n{script}\n\n请把上述正文拆成可直接投喂出图与生视频模型的分镜表。只输出一个 JSON 数组（不要代码块包裹、不要解释），每镜一个对象，字段与写法如下：\n[{{\n\"index_no\": 1,\n\"scene\": \"场景名，与正文一致\",\n\"shot_size\": \"大远景/远景/全景/中景/近景/特写/大特写 之一\",\n\"camera\": \"固定/推/拉/摇/移/跟/升降 之一（运镜：镜头怎么动）\",\n\"camera_position\": \"平视正面/平视侧面/过肩/主观视角/背面/俯拍/仰拍/低角度/高角度 之一（机位：从哪儿拍；与运镜是两回事，同一镜可以既是过肩又是推）\",\n\"duration_sec\": 5,\n\"description\": \"这一镜发生什么，40-80 字，写清人物动作、表情与情绪变化\",\n\"action\": \"本镜一个连续动作，写成「起手姿态 → 终态」，≤40 字，例：右手撑住桌沿 → 整箱货被掀翻在地\",\n\"emotion\": \"情绪走向「起始 → 结束」，≤20 字，例：强撑镇定 → 崩不住\",\n\"lighting\": \"光位与光线质感，≤30 字，写清主光方向、色温或明暗反差，例：左侧窗外冷白侧逆光，暗部压深\",\n\"scene_note\": \"本镜补充陈设，≤40 字，只写这一镜特有的道具/环境细节；没有就留空字符串\",\n\"cast_state\": [{{\"id\": \"角色 id 或姓名\", \"state\": \"本镜造型状态，≤40 字，例：外套湿透贴身、袖口卷起\"}}],\n  \"props\": [\"本镜出现的道具名，必须来自道具名单；没有就输出空数组\"],\n\"dialogue\": \"本镜台词，格式「角色：台词」，多人用 —— 分隔；无台词留空字符串\",\n\"image_prompt\": \"出图提示词，110-190 字，依次写全：主体人物（姓名+外观锚点原句+本镜表情）、造型状态、动作姿态、环境与背景细节、光线与氛围、景别与机位（用 camera_position 的词，不要写运镜）、画风关键词。每一镜独立成句，不得指代其他镜头\",\n\"video_prompt\": \"生视频提示词，60-120 字，依次写清：镜头如何运动（推/拉/摇/移/跟的方向与速度）、人物动作的起始与结束状态、物理细节（衣角发丝、光影流动、尘土水花）、情绪走向；不要出现文字、字幕、水印、分屏与多机位切换\"\n}}]\n\n硬性约束：\n1. duration_sec 夹在 1.5-8 秒；一个连续动作超过 8 秒必须拆成两镜，不要用一个长镜头糊过去；\n2. 必须恰好输出 {shot_count} 镜，index_no 从 1 连续编号到 {shot_count}，不多一个也不少一个；全片时长总和控制在 55-75 秒；\n3. 每镜只写一个连续动作，人物名与「既有角色设定」一致；\n4. 出场角色的外观锚点原句必须逐字出现在 image_prompt 里（姓名之后紧跟），发型、体型、脸型、服装主色、标志性特征一个字都不许改、不许缩写、不许同义替换；同一角色跨镜的锚点文字必须完全相同；该角色没有锚点时，就按外貌字段原样复用；\n5. image_prompt 与 video_prompt 必须能脱离上下文单独使用，两段都要写满，不允许互相引用，也不允许只写一句概括；\n6. 台词镜头在 image_prompt 里要写清口型状态与表情，在 video_prompt 里要写清说话动作；\n7. camera_position、action、emotion、lighting 每一镜都必须写，不许留空、不许写「无」「同上」；cast_state 只写本镜出场且造型有变化的角色，没有造型变化就输出空数组；\n8. camera 只写运镜、camera_position 只写机位，两者不许互相顶替（不许把「推」写进 camera_position，也不许把「过肩」写进 camera）；\n9. props 里的每一个道具名都必须逐字出现在道具名单里；名单为空或本镜确实没有道具就输出空数组 []，不许编造；\n10. 输出前自检：JSON 合法（引号、逗号、括号），且数组条数正好等于 {shot_count}，只输出数组本身。"
            )
        }
        // 单镜定点返工：只重写这一镜的出图/生视频提示词，镜头本身的字段一律不碰。
        "shot_fix" => {
            let idx = inputs.get("shot_index").and_then(|v| v.as_i64()).unwrap_or(1);
            let size = join_or(inputs, "shot_size", "中景");
            let camera = join_or(inputs, "camera", "固定");
            let dur = inputs
                .get("duration_sec")
                .and_then(|v| v.as_f64())
                .unwrap_or(3.0);
            let desc = join_or(inputs, "description", "（本镜没有画面描述，按台词补全合理画面）");
            let line = join_or(inputs, "dialogue", "（无台词）");
            let old_img = join_or(inputs, "current_prompt", "（原出图提示词为空）");
            let old_vid = join_or(inputs, "current_video_prompt", "（原生视频提示词为空）");
            let ctx = join_or(inputs, "context", "（没有前后镜信息）");
            let bad = join_or(inputs, "issues", "");
            let bad_clause = if bad.is_empty() {
                String::new()
            } else {
                format!("\n上一轮体检没通过的问题，这次必须逐条真改掉（不是绕开不提）：\n{bad}\n")
            };
            format!(
                "项目画风：{style_clause}\n本镜：第 {idx} 镜｜{size}｜{camera}｜{dur} 秒\n画面描述：{desc}\n台词：{line}\n前后镜剧情（只帮你理解上下文，不许写进提示词，更不许指代前后镜）：{ctx}\n出场角色（格式：姓名｜外观锚点。锚点原句必须逐字写进出图提示词）：\n{characters}\n原出图提示词：{old_img}\n原生视频提示词：{old_vid}\n{bad_clause}\n请重写这一镜的两段提示词，只输出一个 JSON 对象（不要代码块包裹、不要任何解释）：\n{{\n\"image_prompt\": \"出图提示词，110-190 字，依次写全：主体人物（姓名+外观锚点原句+本镜表情）、动作姿态、环境与背景细节、光线与氛围、景别与机位、画风关键词\",\n\"video_prompt\": \"生视频提示词，60-120 字，依次写清：镜头如何运动（推/拉/摇/移/跟的方向与速度）、人物动作的起始与结束状态、物理细节（衣角发丝、光影流动、尘土水花）、情绪走向\",\n\"note\": \"一句话说明这次改了什么\"\n}}\n\n硬性约束：\n1. 镜头内容以「画面描述」为准，不许改人物、不许改景别与机位、不许增删剧情；\n2. 出场角色的外观锚点原句必须逐字出现在 image_prompt 里（姓名之后紧跟），发型、体型、脸型、服装主色、标志性特征一个字都不许改、不许缩写、不许同义替换；该角色没有锚点时按外貌字段原样复用；\n3. 两段提示词都必须能脱离上下文单独使用，不许出现「同上」「如前」「见上」「保持一致」这类跨镜指代；\n4. image_prompt 只写单张单视角，不许出现三视图、多视角拼版、分屏、画中画、九宫格这类多视图词；\n5. 简体中文，不许出现英文单词、emoji、参考图路径、规则编号与返工备注；\n6. 不许用「精致」「高级感」「氛围感」「质感拉满」这类空泛形容词充数；\n7. 有台词的镜头：image_prompt 写清口型状态与表情，video_prompt 写清说话动作；\n8. video_prompt 里不要出现文字、字幕、水印、分屏与多机位切换；\n9. 字数区间是硬指标，差五个字以内都算不合格；输出前自查 JSON 合法。"
            )
        }
        "asset" => {
            let kind = join_or(inputs, "asset_kind", "character");
            let kind_label = match kind.trim() {
                "prop" => "道具",
                "location" => "场景",
                _ => "角色",
            };
            let aname = join_or(inputs, "asset_name", "未命名资产");
            let adesc = join_or(inputs, "asset_desc", "（没有描述，请按名称补全合理外观）");
            let world = join_or(inputs, "world", "（未提供世界观，按资产描述自行推断）");
            let refs = join_or(inputs, "shot_refs", "（本集没有引用该资产的镜头）");
            let plan = match kind.trim() {
                "prop" => "3 个视角：front=正面全貌、angle45=45 度斜侧、detail=材质与细节特写（磨损、纹路、反光、铭刻）",
                "location" => "3 个视角：wide=大全景（交代空间与体量）、reverse=反打（相反机位的同一空间）、detail=环境细节特写（材质、陈设、光源）",
                _ => "5 个视角：front=正面全身站姿、side=45 度侧身站姿、back=背面全身、face=面部特写（五官/发型/中性表情）、detail=服装配饰细节特写（面料、配饰、标志性物件）",
            };
            // 角色比道具/场景多一层风险：脸和身材跨视角最容易漂，单独加硬约束；
            // G-17：角色必须输出结构化 look（6 项必填），缺项整条阻断，不落库不花钱。
            let (extra, check_no) = if kind.trim() == "character" {
                (
                    "\n11. 角色专属：anchor 里必须写死年龄段（例「二十七八岁」）、体型（例「偏瘦、肩窄」）与一处脸型或五官特征（例「窄长脸、左眉尾旧疤」），后面每个视角都靠它复述同一张脸；\
                     \n12. 角色专属：全部视角同一张脸、同一副身材，禁止换脸；禁止美颜滤镜、磨皮精修、网红脸与过度对称的建模感五官，皮肤要有毛孔、瑕疵与真实纹路，不要把角色画成十八岁；\
                     \n13. 角色专属（IP 造型锁）：look 的 gender / age / hair / top / bottom / shoes 六项必须逐项非空——gender 只能是 male / female / other；age 写年龄段；hair 写发型发色；top 写上装版型/颜色/材质；bottom 写下装（裤或裙）版型/颜色/材质；shoes 写鞋的类型/颜色/磨损；缺任何一项整条结果判不合格并阻断落库；\
                     \n14. 角色专属：anchor 必须逐字包含 look 六项的内容，且顺序固定（男性/女性/其他 → 年龄段 → 体型 → 脸型五官 → 发型发色 → 上装 → 下装 → 鞋 → 配饰）；跨集不许改发型、改服装主色、改体型。",
                    14,
                )
            } else {
                ("", 10)
            };
            let anchor_hint = if kind.trim() == "character" {
                "；角色必须含年龄段、体型与一处脸型或五官特征"
            } else {
                ""
            };
            let look_field = if kind.trim() == "character" {
                "  \"look\": {\"gender\": \"male 或 female 或 other\", \"age\": \"年龄段\", \"body\": \"体型\", \"face\": \"脸型与五官特征\", \"hair\": \"发型发色\", \"top\": \"上装\", \"bottom\": \"下装\", \"shoes\": \"鞋\", \"extras\": \"配饰与标志细节\"},\n"
            } else {
                ""
            };
            format!(
                "资产类型：{kind_label}（{kind}）\n资产名称：{aname}\n既有描述：{adesc}\n项目画风：{style_clause}\n世界观与设定：{world}\n本集引用该资产的镜头：\n{refs}\n\n请为这个资产做一张多视角美术设定板，目标是让后续每一次出图都锁死同一副外观。只输出一个 JSON 对象（不要代码块包裹、不要解释）：\n{{\n  \"anchor\": \"一致性锚点：把不可变的外观压成一句话，40-70 字，按「主体+发型/材质+服装/结构+主色+标志性特征」顺序写死，不写角度、不写光线、不写情绪{anchor_hint}\",\n{look_field}  \"views\": [{{\"key\": \"视角键\", \"label\": \"中文视角名\", \"prompt\": \"该视角的出图提示词，160-300 字，七段式\"}}]\n}}\n\n视角规划：{plan}\n\n每条 prompt 的七段结构（顺序固定，缺段即不合格）：\n① 主体：谁/什么东西，一句点明；\n② 锁定词：anchor 原句逐字复制；\n③ 视角姿态：本视角独有的朝向与身体状态（正面站姿 / 45 度侧身 / 背面 / 面部 / 局部特写）；\n④ 取景构图：景别、主体在画幅中的占比、居中、头顶与脚底留白、不裁切；\n⑤ 背景光位：设定板纯中性灰背景，或该资产固定场景的可见陈设，加主光方向与冷暖明暗；\n⑥ 材质质感：面料、金属、木纹、磨损、反光、缝线的具体质感；\n⑦ 画风与排除项：统一画风词收尾（项目画风为「{style_clause}」时按此写），并跟一句无文字、无水印、无品牌标识、单张单视角。\n\n硬性约束：\n1. views 的条数与 key 必须严格按视角规划，不多不少，顺序也一致；\n2. 每个 prompt 必须以 anchor 的原句逐字开头，只在其后追加该视角独有的角度、景别、姿态与取景描述，禁止改写 anchor 里的任何外观细节；\n3. 一张图只画一个视角：禁止三视图、多视角拼版、分屏、画中画，禁止同一画面出现同一主体的两个姿态；\n4. 同一资产的所有视角共用同一套服装、材质、配色、标志物，禁止在某个视角里换衣服、换发型、换颜色、换体型；全身视角（正面/侧面/背面）必须写明「全身完整入镜、上装/下装/鞋齐全、服装完整不裁切」；\n5. 面部与细节视角只放大既有设计，禁止新增纹身、花纹、配饰、补丁等设定外元素；\n6. 每个 prompt 都要能脱离上下文单独投喂出图模型，不出现「同上」「同前」「见其他视角」「保持一致」这类指代；\n7. 设定板是静帧：不写情绪、不写台词、不写剧情冲突，表情统一中性，不写推拉摇移等镜头运动；\n8. 全部用简体中文，除 key 外不要出现英文单词与 emoji（logo、OK 这类缩写也要写成中文），不要形容词堆砌（「精致」「高级感」这类空话一律不许），质感必须落到具体名词；\n9. 每条 prompt 控制在 160-300 字：超过 300 字先砍形容词与重复限定，不许削减七段中的任何一段。{extra}\n{check_no}. 输出前自检：JSON 合法、views 条数等于规划、每条 prompt 都以 anchor 开头且长度落在 160-300 字，只输出对象本身。"
            )
        }
        "cast" => {
            let ptitle = join_or(inputs, "project_title", "（未提供项目名）");
            let genre = join_or(inputs, "genre", "（未提供题材）");
            let platform = join_or(inputs, "platform", "（未提供平台）");
            let world = join_or(inputs, "world", "（未提供世界观，按剧本正文自行推断）");
            let style = join_or(inputs, "style", "（未提供画风）");
            let script = join_or(inputs, "script", "（本集没有正文，按项目名与已有人物设定合理推断）");
            let roster = join_or(inputs, "roster", "（项目里还没有别的角色）");
            let name = join_or(inputs, "name", "未命名角色");
            let hint = join_or(inputs, "hint", "（没有额外要求）");
            let existing = join_or(inputs, "existing", "（这个人还没有任何既有设定，全部由你补）");
            format!(
                "项目：{ptitle}\n题材：{genre}\n平台：{platform}\n项目画风：{style}\n世界观与设定：{world}\n\n本项目已有角色（用来定这个人的站位与辈分，不要和这些人的性格、外形撞车）：\n{roster}\n\n本集正文（按它抓这个人物的身份、处境、说话方式与穿着线索）：\n{script}\n\n要补的角色：{name}\n已有设定（非空的部分要沿用，不要改掉已有事实）：{existing}\n补充要求：{hint}\n\n只输出一个 JSON 对象：\n{{\n\"role\": \"身份定位：这个人是什么角色（主角/女主/男主/反派/配角/群像之一）+ 与主线的站位，20-40 字\",\n\"gender\": \"male 或 female 或 other\",\n\"identity\": \"身份设定：职业、年龄感、社会关系、当前处境，80-150 字，写具体，不写性格\",\n\"personality\": \"性格：说话方式与行为习惯，60-120 字，落到可演的动作与台词习惯，不写空泛形容词堆砌\",\n\"goal\": \"目标：这一季里他/她最想要什么、最怕失去什么，40-80 字\",\n\"appearance\": \"外观描述：年龄感、体型、脸型五官、发型发色、服装款式与材质、配色、随身物件，80-150 字，全部落到具体名词\",\n\"anchor\": \"形象提示词：不可变外观压成一句话，40-70 字，按「主体+年龄体型+发型+服装结构与材质+主色+标志性特征」写死，不写角度、不写光线、不写情绪\",\n\"views\": [{{\"key\": \"视角键\", \"label\": \"中文视角名\", \"prompt\": \"该视角的出图提示词，160-300 字，七段式\"}}],\n\"voice\": {{\"rate\": 1.0, \"emotion\": \"情绪基线两到四个字\", \"desc\": \"音色描述：音高、音色质地、语速、口音或说话习惯，15-30 字\"}}\n}}\n\nviews 固定 5 条，顺序与 key 不许改：front=正面全身、side=45 度侧面全身、back=背面全身、face=面部特写、detail=服饰细节特写。\n\n每条 prompt 的七段结构（顺序固定，缺段即不合格）：\n① 主体：谁，一句点明；\n② 锁定词：anchor 原句逐字复制；\n③ 视角姿态：本视角独有的朝向与身体状态；\n④ 取景构图：景别、主体占幅、居中、头顶与脚底留白、不裁切；\n⑤ 背景光位：设定板纯中性灰背景 + 主光方向与明暗；\n⑥ 材质质感：面料、皮肤、毛发、金属、磨损的具体质感；\n⑦ 画风与排除项：统一画风词收尾（项目画风为「{style}」时按此写），并跟一句无文字、无水印、无品牌标识、单张单视角。\n\n硬性约束：\n1. views 必须 5 条，key 与顺序严格按上面写，一条都不许少；\n2. 每条 prompt 必须以 anchor 的原句逐字开头，只在其后追加该视角独有的角度、景别、姿态与取景描述；\n3. 一张图只画一个视角：禁止三视图、多视角拼版、分屏、画中画；\n4. 5 个视角共用同一套服装、发型、配色、体型，禁止换装换色；\n5. 面部与细节视角只放大既有设计，禁止新增纹身、花纹、配饰等设定外元素；\n6. 每条 prompt 都要能脱离上下文单独投喂出图模型，不出现「同上」「保持一致」这类指代；\n7. 设定板是静帧：不写情绪、不写台词、不写剧情冲突，表情统一中性；\n8. 全部用简体中文，除 key 外不出现英文单词与 emoji，不许空泛形容词（「精致」「高级感」这类），质感必须落到具体名词；\n9. 每条 prompt 控制在 160-300 字，超过先砍形容词，不许削减七段中的任何一段；\n10. voice.rate 取 0.8-1.25 之间的小数，不要写字符串；\n11. 输出前自检：JSON 合法、views 正好 5 条、每条都以 anchor 开头且长度落在 160-300 字，只输出对象本身。"
            )
        }
        // 剧组窗口：把「动作目录 + 老板原话」一起给模型，输出只能是目录里的一个 id。
        "crew_intent" => {
            let say = join_or(inputs, "text", "（空）");
            let catalog = join_or(inputs, "catalog", "（目录为空，只能输出空 action）");
            // 现场上下文：只帮模型判断「这镜」「这集」指谁，不许拿来替老板编参数
            let pick = |k: &str, d: &str| {
                let t = any_str(inputs, k);
                if t.is_empty() {
                    d.to_string()
                } else {
                    t
                }
            };
            let ep = pick("episode_no", "未指定");
            let shot = pick("selected_shot_id", "未选中任何镜");
            let failed = pick("failed_tasks", "（没有失败任务）");
            let auto = pick("auto_run", "关");
            format!(
                "动作目录（id｜说法）：\n{catalog}\n\n现场（只用于判断「这镜」「这集」指谁，不许当成参数硬填）：\n- 当前集：{ep}\n- 当前选中镜：{shot}\n- 最近失败任务：{failed}\n- 全自动：{auto}\n\n老板这一句原话：\n{say}\n\n只输出一个 JSON 对象：{{\"action\": \"目录里的某个 id，没有就给空字符串\", \"args\": {{}}, \"why\": \"≤20 字\"}}\n硬性约束：action 必须逐字来自上面的目录，不许自创；一句话只对应一个动作；没提到的参数一律留空对象。\
现场信息只用来理解指代，不许把集号、镜号等现场值自动塞进 args —— 老板没说就不填。"
            )
        }
        "character_design" => {
            let tpl = join_or(inputs, "template_name", "短漫剧-角色设计-特写+三视图+局部细节 · 中文");
            let short = join_or(inputs, "template_short_name", "特写+三视图+局部细节");
            let lang = join_or(inputs, "lang", "zh");
            let card = join_or(inputs, "character_card", "（暂无 9 行角色信息）");
            let genre = join_or(inputs, "genre", "（未提供题材）");
            let style = join_or(inputs, "style", "（未提供画风）");
            let world = join_or(inputs, "world", "（未提供世界观）");
            let adopted = join_or(inputs, "adopted_ref", "（暂无已采用参考图）");
            let shots = join_or(inputs, "shot_refs", "（暂无相关分镜描述）");
            let custom = join_or(inputs, "custom_req", "（无自定义要求）");
            let cells = join_or(inputs, "detail_cells_hint", "发饰 / 眼部与瞳色 / 手部 / 随身配饰 / 衣领袖口 / 鞋履 / 纹身与痕迹 / 职业道具");
            let neg = join_or(inputs, "negative_prompt", "多余手指，畸形手，换脸，五官不一致，三视图不一致，服装不一致，缺下装，缺鞋，裁切脚部，文字，字幕，水印，logo，模糊，低清晰度");
            let ctx = |k: &str, label: &str| -> String {
                let v = join_or(inputs, k, "");
                if v.trim().is_empty() {
                    String::new()
                } else {
                    format!("\n{label}：\n{v}\n")
                }
            };
            let en = lang.trim() == "en";
            let sections = if en {
                "[Face Close-up] / [Three-View Turnaround] / [Detail Cells] / [Art Style]"
            } else {
                "【面部特写】/【三视图】/【局部细节】/【画风】"
            };
            let extra_section = if join_or(inputs, "with_bio", "") == "1" {
                if en { " / [Character Bio]" } else { " / 【文字描述】" }
            } else {
                ""
            };
            let detail_rule = if join_or(inputs, "with_detail", "") == "1" {
                if en {
                    "Include [Detail Cells] with 4-6 numbered cells, one item per cell, each specifying material and texture."
                } else {
                    "【局部细节】必须 4-6 格，一格一物，每格写清材质、纹理、磨损与位置，只从角色已有的发饰/瞳/手/配饰/衣领袖口/鞋/纹身/职业道具里挑最有辨识度的"
                }
            } else {
                ""
            };
            format!(
                "模板：{tpl}\n首行模板名：{short}\n语言：{}\n\n角色 9 行剧中信息：\n{card}\n项目题材：{genre}\n项目画风：{style}\n世界观：{world}\n已采用参考图信息：{adopted}\n相关分镜描述：\n{shots}\n自定义要求：{custom}\n\n候选局部细节特征：{cells}\n{}{}{}{}\n\n只输出一个 JSON 对象（不要代码块包裹、不要解释）：\n{{\n  \"prompt\": \"首行逐字为「{short}」，随后按 {sections}{extra_section} 顺序分段写完整角色设计提示词；段落之间用换行分隔，不许逗号乱串；末尾附一致性锁句（同一人物/同一套服装配色/不得换脸换装/三视图脚底对齐）\",\n  \"negative_prompt\": \"通用负向提示词，覆盖多余手指、换脸、服装不一致、三视图不一致、模糊、水印等\",\n  \"detail_cells\": [\"4-6 个局部细节标题\"]\n}}\n\n硬性约束：\n1. prompt 首行必须是模板名「{short}」，各段标题一字不差、顺序固定；\n2. 【面部特写】写清脸型/发型/五官/瞳色/肤色/神态/光线，全部落到具体名词，禁止「精致」「高级感」空话；\n3. 【三视图】写清正面/侧面/背面并排、脚底对齐、体型/服装/发型完全一致、自然站姿；\n4. {detail_rule}\n5. 【画风】跟项目画风写清质感/色调/光线；文字描述版再加【文字描述】人物小传与身份气质；\n6. 角色 9 行信息和带入的选题/大纲/剧本/分镜/已采用参考图/相关镜头只作参考、不照抄，不得把大纲/剧本原文、上下文摘录或剧情动作写进 prompt 与设定板；\n7. negative_prompt 直接给可用的提示词文本，不要解释；detail_cells 为 4-6 项中文标题数组（英文模板也给中文标题即可），与【局部细节】格数一致。\n默认负向提示词参考：{neg}",
                if en { "英文" } else { "简体中文" },
                ctx("topic", "选题"),
                ctx("outline", "大纲"),
                ctx("script", "剧本"),
                ctx("storyboard", "分镜"),
            )
        }
        other => format!("未知阶段 {other}，请直接按选题输出一集短剧大纲。"),
    }
}

/// 从一行里取出 tag 之后的值；值若在下一行，则回落取下一行。
fn grab_field(block: &str, tag: &str) -> String {
    let lines: Vec<&str> = block.lines().collect();
    for (i, line) in lines.iter().enumerate() {
        if let Some(pos) = line.find(tag) {
            let rest = line[pos + tag.len()..]
                .trim_start_matches(['】', '：', ':', ' ', '　'])
                .trim()
                .to_string();
            if !rest.is_empty() {
                return rest;
            }
            if let Some(next) = lines.get(i + 1) {
                let n = next.trim();
                if !n.is_empty() && !n.starts_with('【') {
                    return n.to_string();
                }
            }
        }
    }
    String::new()
}

fn looks_like_title_line(line: &str) -> bool {
    line.contains("【剧名】")
        || line.starts_with("剧名：")
        || line.starts_with("剧名:")
        || (line.starts_with('《') && line.contains('》'))
}

/// 把「3 个选题方案」的整段文本切成结构化数组，供前端做成可点选的方案卡。
/// 这一步是选题阶段「三选一」的前提：没有结构化选项，下游阶段只能拿到三段混在一起的文本。
fn parse_topic_options(text: &str) -> Vec<Value> {
    let mut blocks: Vec<Vec<String>> = Vec::new();
    for raw in text.lines() {
        let line = raw.trim();
        if line.is_empty() || line.starts_with("---") || line.starts_with("***") {
            continue;
        }
        if looks_like_title_line(line) {
            blocks.push(vec![line.to_string()]);
        } else if let Some(last) = blocks.last_mut() {
            last.push(line.to_string());
        }
    }

    let mut out: Vec<Value> = Vec::new();
    for (i, lines) in blocks.iter().enumerate() {
        let block = lines.join("\n");
        let mut name = grab_field(&block, "【剧名】");
        if name.is_empty() {
            name = grab_field(&block, "剧名");
        }
        name = name.trim_matches(|c: char| c == '《' || c == '》' || c == '#' || c.is_whitespace()).to_string();
        if name.is_empty() {
            name = format!("方案{}", i + 1);
        }
        let selling = grab_field(&block, "【卖点】");
        let conflict = grab_field(&block, "【核心冲突】");
        let hooks = grab_field(&block, "【前三集钩子】");
        out.push(json!({
            "index": i + 1,
            "name": name,
            "selling": selling,
            "conflict": conflict,
            "hooks": hooks,
            "raw": block,
        }));
    }
    out
}

// ---------------------------------------------------------------- JSON 清洗层
//
// 模型吐 JSON 的常见畸形（每一种都能把严格解析打死）：
// 1. 用 ```json 围栏包裹，甚至先给一段「示例块」再给正文块；
// 2. 前后带「好的，以下是设定：」「以上。」这类解说文字；
// 3. 花括号里夹 // 或 /* */ 注释；
// 4. 最后一个元素后面多一个逗号；
// 5. 用中文引号当 JSON 引号、字符串里带裸换行或制表符；
// 6. 顶层被包一层 { "shots": [...] } 或 [{...}]。
// 解析按「原文 → 围栏正文 → 清洗 + 配平切片」递进，任一命中即返回。

/// 去掉 BOM、零宽字符与首尾空白。
fn tidy_json_text(s: &str) -> &str {
    s.trim_matches(|c: char| {
        c.is_whitespace() || c == '\u{feff}' || c == '\u{200b}' || c == '\u{200c}' || c == '\u{200d}'
    })
}

/// 取最后一个 ``` 围栏里的正文；没有围栏返回 None。
/// 取最后一段，是因为模型常先给「输出示例」再给正文，正文在后。
fn last_fence_body(text: &str) -> Option<String> {
    let mut best: Option<String> = None;
    let mut rest = text;
    while let Some(i) = rest.find("```") {
        let after = &rest[i + 3..];
        // 跳过 ```json 这类语言标记：正文从首个换行之后开始
        let body = match after.find('\n') {
            Some(p) => &after[p + 1..],
            None => break,
        };
        match body.find("```") {
            Some(end) => {
                let seg = body[..end].trim();
                if !seg.is_empty() {
                    best = Some(seg.to_string());
                }
                rest = &body[end + 3..];
            }
            None => {
                // 围栏没闭合：正文就是到结尾，直接收
                let seg = body.trim();
                if !seg.is_empty() {
                    best = Some(seg.to_string());
                }
                break;
            }
        }
    }
    best
}

/// 把畸形 JSON 洗成可解析文本：去注释、去尾逗号、字符串内控制字符转义、
/// 全角引号/括号/逗号归一到半角。字符串内容与转义序列尽量保持原样。
/// `aggressive` 为真时，用英文引号开的字符串里再出现中文引号会被转义成 \"，
/// 用来救「值内夹中文引号」这种把定界符搞乱的情况。
fn clean_json_text(input: &str, aggressive: bool) -> String {
    let chars: Vec<char> = input.chars().collect();
    let mut out = String::with_capacity(input.len() + 32);
    let mut i = 0usize;
    let mut in_str = false;
    // 记录开串用的是英文引号还是中文左引号：中文引号开的串只能用中文右引号闭合，
    // 否则「他说“你好”」这类值内引号会把字符串边界算错。
    let mut quote: char = '"';
    let mut esc = false;
    while i < chars.len() {
        let c = chars[i];
        if in_str {
            if esc {
                out.push(c);
                esc = false;
            } else if c == '\\' {
                out.push(c);
                esc = true;
            } else if quote == '"' && c == '"' {
                out.push('"');
                in_str = false;
            } else if quote != '"' && (c == '\u{201d}' || c == '\u{201c}' || c == '"') {
                out.push('"');
                in_str = false;
            } else if c == '\n' {
                out.push_str("\\n");
            } else if c == '\r' {
                // 裸 CR 直接丢弃，避免 \r\n 被转成两个转义
            } else if c == '\t' {
                out.push_str("\\t");
            } else if (c as u32) < 0x20 {
                out.push(' ');
            } else if aggressive && (c == '\u{201c}' || c == '\u{201d}') {
                out.push_str("\\\"");
            } else {
                out.push(c);
            }
            i += 1;
            continue;
        }
        // —— 以下都在字符串外 ——
        if c == '/' && i + 1 < chars.len() && chars[i + 1] == '/' {
            i += 2;
            while i < chars.len() && chars[i] != '\n' {
                i += 1;
            }
            continue;
        }
        if c == '/' && i + 1 < chars.len() && chars[i + 1] == '*' {
            i += 2;
            while i + 1 < chars.len() && !(chars[i] == '*' && chars[i + 1] == '/') {
                i += 1;
            }
            i = (i + 2).min(chars.len());
            continue;
        }
        if c == ',' {
            let mut j = i + 1;
            while j < chars.len() && chars[j].is_whitespace() {
                j += 1;
            }
            if j < chars.len() && (chars[j] == '}' || chars[j] == ']') {
                // 尾逗号：丢掉
                i += 1;
                continue;
            }
            out.push(',');
            i += 1;
            continue;
        }
        if c == '"' {
            in_str = true;
            quote = '"';
            out.push('"');
            i += 1;
            continue;
        }
        if c == '\u{201c}' {
            in_str = true;
            quote = '\u{201c}';
            out.push('"');
            i += 1;
            continue;
        }
        if c == '\u{201d}' {
            out.push('"');
            i += 1;
            continue;
        }
        if c == '\u{2018}' || c == '\u{2019}' {
            out.push('\'');
            i += 1;
            continue;
        }
        if c == '\u{ff1a}' {
            // 全角冒号：只有紧跟 key 的引号后面才是字段分隔符，其余是正文标点
            let prev = out.chars().rev().find(|x| !x.is_whitespace());
            out.push(if prev == Some('"') { ':' } else { c });
            i += 1;
            continue;
        }
        if c == '\u{ff0c}' {
            out.push(',');
            i += 1;
            continue;
        }
        if c == '\u{ff5b}' {
            out.push('{');
            i += 1;
            continue;
        }
        if c == '\u{ff5d}' {
            out.push('}');
            i += 1;
            continue;
        }
        if c == '\u{ff3b}' {
            out.push('[');
            i += 1;
            continue;
        }
        if c == '\u{ff3d}' {
            out.push(']');
            i += 1;
            continue;
        }
        out.push(c);
        i += 1;
    }
    out
}

/// 从文本里切出第一个配平完整的结构（open/close 成对），跳过字符串与转义。
/// 相比「首个 { 到末个 }」，这样不会把两段代码块之间的解说吞进来。
fn balanced_slice(s: &str, open: char, close: char) -> Option<&str> {
    let mut depth = 0i32;
    let mut in_str = false;
    let mut esc = false;
    let mut start: Option<usize> = None;
    for (i, c) in s.char_indices() {
        if in_str {
            if esc {
                esc = false;
            } else if c == '\\' {
                esc = true;
            } else if c == '"' {
                in_str = false;
            }
            continue;
        }
        if c == '"' {
            in_str = true;
        } else if c == open {
            if depth == 0 {
                start = Some(i);
            }
            depth += 1;
        } else if c == close && depth > 0 {
            depth -= 1;
            if depth == 0 {
                if let Some(st) = start {
                    return Some(&s[st..=i]);
                }
            }
        }
    }
    None
}

/// 三级递进解析：原文 → 围栏正文 → 清洗 + 配平切片。
fn parse_json_value(text: &str) -> Option<Value> {
    let t = tidy_json_text(text);
    if t.is_empty() {
        return None;
    }
    // 1) 原文本身就是合法 JSON（最常见，先走快路径，避免清洗改动原意）
    if let Ok(v) = serde_json::from_str::<Value>(t) {
        return Some(v);
    }
    let mut cands: Vec<String> = Vec::new();
    // 2) 优先取最后一个围栏正文
    if let Some(f) = last_fence_body(t) {
        cands.push(f);
    }
    cands.push(t.to_string());
    for cand in cands {
        for aggressive in [false, true] {
            let cleaned = clean_json_text(&cand, aggressive);
            let trimmed = cleaned.trim();
            if trimmed.is_empty() {
                continue;
            }
            if let Ok(v) = serde_json::from_str::<Value>(trimmed) {
                return Some(v);
            }
            // 3) 配平括号取第一个完整对象 / 数组
            for (open, close) in [('{', '}'), ('[', ']')] {
                if let Some(sl) = balanced_slice(&cleaned, open, close) {
                    if let Ok(v) = serde_json::from_str::<Value>(sl) {
                        return Some(v);
                    }
                }
            }
        }
    }
    None
}

/// 容错提取 JSON 对象：允许围栏、注释、尾逗号、首尾解说、全角引号、字符串内裸换行；
/// 还兼容模型把单个对象包成 [{...}]。
fn extract_json(text: &str) -> Option<Value> {
    match parse_json_value(text)? {
        Value::Object(o) => Some(Value::Object(o)),
        Value::Array(mut a) if a.len() == 1 && a[0].is_object() => Some(a.remove(0)),
        _ => None,
    }
}

/// 容错提取 JSON 数组：同上；还兼容被包一层 { "shots": [...] } 的情况。
fn extract_json_array(text: &str) -> Option<Vec<Value>> {
    let v = parse_json_value(text)?;
    if let Some(a) = v.as_array() {
        return Some(a.clone());
    }
    let o = v.as_object()?;
    for k in ["shots", "data", "items", "list", "result"] {
        if let Some(a) = o.get(k).and_then(|x| x.as_array()) {
            return Some(a.clone());
        }
    }
    None
}

/// 文本里花括号/方括号是否配平（只看字符串外），用于判断「疑似被截断」。
fn brackets_balanced(s: &str) -> bool {
    let mut curly = 0i32;
    let mut square = 0i32;
    let mut in_str = false;
    let mut esc = false;
    for c in s.chars() {
        if in_str {
            if esc {
                esc = false;
            } else if c == '\\' {
                esc = true;
            } else if c == '"' {
                in_str = false;
            }
            continue;
        }
        match c {
            '"' => in_str = true,
            '{' => curly += 1,
            '}' => curly -= 1,
            '[' => square += 1,
            ']' => square -= 1,
            _ => {}
        }
    }
    curly == 0 && square == 0
}

/// SSE 增量累积器：content 与 reasoning_content 分开收，finish_reason 记最后一次非空值。
#[derive(Default)]
struct StreamAcc {
    content: String,
    reasoning: String,
    finish_reason: String,
    /// tool calling：流式返回的函数名与拼接中的 arguments
    tool_name: String,
    tool_args: String,
    scan: usize,
    n: usize,
}

/// 解析一行 SSE 数据。返回 true 表示收到 [DONE]，可收尾。
fn feed_sse_line<F: Fn(Value) + Send + Sync>(
    line: &str,
    acc: &mut StreamAcc,
    usage: &mut Option<Value>,
    emit: &F,
) -> bool {
    let l = line.trim();
    if l.is_empty() || l.starts_with(':') || l.starts_with("event:") || l.starts_with("id:") {
        return false;
    }
    let data = l.strip_prefix("data: ").unwrap_or(l).trim();
    if data.is_empty() {
        return false;
    }
    if data == "[DONE]" {
        return true;
    }
    let Ok(v) = serde_json::from_str::<Value>(data) else {
        return false;
    };
    if let Some(u) = v.get("usage") {
        if !u.is_null() {
            *usage = Some(u.clone());
        }
    }
    let Some(c0) = v.pointer("/choices/0") else {
        return false;
    };
    if let Some(t) = c0.pointer("/delta/content").and_then(|x| x.as_str()) {
        acc.content.push_str(t);
    }
    if let Some(t) = c0.pointer("/delta/reasoning_content").and_then(|x| x.as_str()) {
        acc.reasoning.push_str(t);
    }
    // tool calling：function.arguments 是分片拼接的，这里按到达顺序累加
    if let Some(tc) = c0.pointer("/delta/tool_calls/0") {
        if let Some(n) = tc.pointer("/function/name").and_then(|x| x.as_str()) {
            if !n.is_empty() {
                acc.tool_name = n.to_string();
            }
        }
        if let Some(a) = tc.pointer("/function/arguments").and_then(|x| x.as_str()) {
            acc.tool_args.push_str(a);
        }
    }
    if let Some(f) = c0.pointer("/finish_reason").and_then(|x| x.as_str()) {
        if !f.is_empty() {
            acc.finish_reason = f.to_string();
        }
    }
    feed_scan(acc, emit);
    false
}
/// 逐镜回吐：从累加内容里按花括号配对切出完整 JSON 对象，切到一个发一个。
fn feed_scan<F: Fn(Value) + Send + Sync>(acc: &mut StreamAcc, emit: &F) {
    loop {
        let rest = &acc.content[acc.scan..];
        let Some(i) = rest.find('{') else {
            return;
        };
        let s = acc.scan + i;
        let mut depth = 0i32;
        let mut end = 0usize;
        let mut hit = false;
        for (k, c) in acc.content[s..].char_indices() {
            if c == '{' {
                depth += 1;
            } else if c == '}' {
                depth -= 1;
                if depth == 0 {
                    end = s + k;
                    hit = true;
                    break;
                }
            }
        }
        if !hit {
            acc.scan = s;
            return;
        }
        if let Ok(v) = serde_json::from_str::<Value>(&acc.content[s..=end]) {
            if v.is_object() {
                acc.n += 1;
                emit(json!({"type": "shot", "n": acc.n, "shot": v}));
            }
        }
        acc.scan = end + 1;
    }
}
/// 一次流式请求的累积结果。
#[derive(Default)]
struct StreamOutcome {
    content: String,
    reasoning: String,
    finish_reason: String,
    usage: Option<Value>,
    first_ms: u64,
    /// tool calling 的产物：name 与拼接后的 arguments
    tool_name: String,
    tool_args: String,
}

impl StreamOutcome {
    /// 取最终文本：content 为空而 reasoning 非空时，说明模型只吐了思考过程，
    /// 退回用 reasoning 兜（并标记 from_reasoning，前端能据此判断是模型没写完还是格式歪）。
    fn pick_text(&self) -> (String, bool) {
        if self.content.is_empty() && !self.reasoning.is_empty() {
            (self.reasoning.clone(), true)
        } else {
            (self.content.clone(), false)
        }
    }
}

/// 跑一次流式请求。成功返回累积结果；失败返回 (HTTP 码, 说明)，
/// 码 0 表示网络 / 读流 / 超时这类非 HTTP 错误。
async fn run_stream<F: Fn(Value) + Send + Sync>(
    client: &reqwest::Client,
    cfg: &TextCfg,
    payload: &Value,
    emit: &F,
) -> Result<StreamOutcome, (u16, String)> {
    let mut req = client
        .post(chat_url(&cfg.base_url))
        .header("Content-Type", "application/json")
        .json(payload);
    if !cfg.api_key.is_empty() {
        req = req.bearer_auth(&cfg.api_key);
    }
    let started = Instant::now();
    let mut resp = req
        .send()
        .await
        .map_err(|e| (0u16, humanize_req(&e)))?;
    if !resp.status().is_success() {
        let code = resp.status().as_u16();
        let t = resp.text().await.unwrap_or_default();
        return Err((code, t));
    }
    emit(json!({"type": "start", "model": cfg.model.clone()}));
    let mut acc = StreamAcc::default();
    let mut usage: Option<Value> = None;
    let mut buf = String::new();
    let mut got_first = false;
    let mut first_ms = 0u64;
    let mut done = false;
    let idle = Duration::from_secs(cfg.timeout_sec.max(30));
    while !done {
        let wait = if got_first {
            idle
        } else {
            idle + Duration::from_secs(120)
        };
        let part = match tokio::time::timeout(wait, resp.chunk()).await {
            Ok(Ok(p)) => p,
            Ok(Err(e)) => return Err((0, format!("读取流失败：{e}"))),
            Err(_) => {
                return Err((
                    0,
                    format!(
                        "请求超时：{} 秒没等到数据，可在通道里调大 timeout_sec",
                        wait.as_secs()
                    ),
                ))
            }
        };
        let Some(bytes) = part else {
            break;
        };
        if !got_first {
            got_first = true;
            first_ms = started.elapsed().as_millis() as u64;
            emit(json!({"type": "first_byte", "ms": first_ms}));
        }
        buf.push_str(&String::from_utf8_lossy(&bytes));
        while let Some(pos) = buf.find('\n') {
            let line: String = buf.drain(..=pos).collect();
            if feed_sse_line(&line, &mut acc, &mut usage, emit) {
                done = true;
                break;
            }
        }
    }
    if !done && !buf.trim().is_empty() {
        feed_sse_line(&buf, &mut acc, &mut usage, emit);
    }
    Ok(StreamOutcome {
        content: std::mem::take(&mut acc.content),
        reasoning: std::mem::take(&mut acc.reasoning),
        finish_reason: acc.finish_reason.clone(),
        usage,
        first_ms,
        tool_name: std::mem::take(&mut acc.tool_name),
        tool_args: std::mem::take(&mut acc.tool_args),
    })
}

/// 按场景解析结构化结果。
fn parse_scene(scene: &str, text: &str) -> Option<Value> {
    match scene {
        "shot" | "shot_cast" => extract_json_array(text).map(Value::Array),
        "setting" | "asset" | "shot_fix" | "costume" | "cast" | "crew_intent" | "character_design" => extract_json(text),
        _ => None,
    }
}

/// 结构化结果是否「能用」：不只是能解析，还要有实质内容。
/// 设定阶段如果解析出空对象（人物/道具/场景全空、world 也没有），按失败处理并触发纠正重试。
fn scene_parsed_ok(scene: &str, v: Option<&Value>) -> bool {
    let Some(v) = v else { return false };
    let arr_len = |key: &str| -> usize {
        v.get(key)
            .and_then(|x| x.as_array())
            .map(|a| a.len())
            .unwrap_or(0)
    };
    match scene {
        "shot" => v.as_array().map(|a| !a.is_empty()).unwrap_or(false),
        // 出场角色判定：只要是个数组就算解析成功（空数组＝一个都没判出来，合法）
        "shot_cast" => v.as_array().is_some(),
        // 剧组意图：只要求是个对象且带 action 字段（空字符串表示「目录里没有这个动作」，也算合法解析）
        "crew_intent" => v
            .as_object()
            .map(|_| v.get("action").map(|a| a.is_string()).unwrap_or(false))
            .unwrap_or(false),
        "setting" => v
            .as_object()
            .map(|_| {
                let world_ok = v
                    .get("world")
                    .and_then(|x| x.as_str())
                    .map(|s| !s.trim().is_empty())
                    .unwrap_or(false);
                world_ok || arr_len("characters") + arr_len("props") + arr_len("locations") > 0
            })
            .unwrap_or(false),
        "asset" => arr_len("views") > 0,
        // 角色设计模板：必须真的给出分段 prompt，空对象按失败重试
        "character_design" => v
            .get("prompt")
            .and_then(|x| x.as_str())
            .map(|s| !s.trim().is_empty())
            .unwrap_or(false),
        // 角色分析：至少要给出形象提示词或小传里的任一实质字段，空对象按失败重试。
        "cast" => {
            let text_ok = |k: &str| -> bool {
                v.get(k)
                    .and_then(|x| x.as_str())
                    .map(|s| !s.trim().is_empty())
                    .unwrap_or(false)
            };
            (text_ok("anchor") || text_ok("appearance") || text_ok("identity")) && arr_len("views") > 0
        }
        // 造型阶段：必须真的产出了至少一条非空锚点，空数组/全空串都算失败。
        "costume" => v
            .get("characters")
            .and_then(|x| x.as_array())
            .map(|a| {
                a.iter().any(|c| {
                    c.get("appearance")
                        .and_then(|x| x.as_str())
                        .map(|s| !s.trim().is_empty())
                        .unwrap_or(false)
                })
            })
            .unwrap_or(false),
        "shot_fix" => v
            .as_object()
            .map(|o| {
                o.get("image_prompt")
                    .and_then(|x| x.as_str())
                    .map(|s| !s.trim().is_empty())
                    .unwrap_or(false)
                    || o.get("video_prompt")
                        .and_then(|x| x.as_str())
                        .map(|s| !s.trim().is_empty())
                        .unwrap_or(false)
            })
            .unwrap_or(false),
        _ => true,
    }
}

/// 构造「纠正重试」用的请求体：system 追加硬性 JSON 约束，末尾追加一条明确的重发指令，
/// temperature 降到 0.2 减少随机性。只用于失败后的第 2 次请求。
fn build_retry_payload(base: &Value, scene: &str) -> Value {
    let mut p = base.clone();
    p["temperature"] = json!(0.2);
    let (open, close) = if scene == "shot" { ('[', ']') } else { ('{', '}') };
    if let Some(msgs) = p.get_mut("messages").and_then(|m| m.as_array_mut()) {
        if let Some(sys) = msgs.get_mut(0) {
            let cur = sys
                .get("content")
                .and_then(|c| c.as_str())
                .unwrap_or("")
                .to_string();
            sys["content"] = json!(format!(
                "{cur}\n\n【最终约束】上一次输出无法被解析成 JSON，这一次只允许输出 JSON 本身：\
不要任何解释、不要前后缀文字、不要 markdown 代码块围栏、不要注释、不要尾逗号；\
第一个字符必须是 {open}，最后一个字符必须是 {close}；所有键和字符串必须用英文双引号，\
字符串内部不能出现裸换行。"
            ));
        }
        msgs.push(json!({
            "role": "user",
            "content": "上一次输出无法解析为 JSON。请重新输出一次，只输出合法的 JSON 本身，不要任何其他字符。"
        }));
    }
    p
}

/// 给前端读的失败原因：把「截断 / 只吐思考 / 括号不配平 / 结构缺失」区分开，
/// 不再笼统地说「模型没返回可解析的 JSON」。
fn parse_fail_reason(
    scene: &str,
    text: &str,
    truncated: bool,
    from_reasoning: bool,
    finish_reason: &str,
) -> String {
    if finish_reason == "length" || truncated {
        return format!("上游在 max_tokens 处被截断（finish_reason={finish_reason}），JSON 不完整");
    }
    if from_reasoning {
        return "模型没有返回正文，只在思考过程里给了内容（from_reasoning=true）".to_string();
    }
    if !brackets_balanced(text) {
        return "输出的 JSON 括号不配平，疑似被截断".to_string();
    }
    if scene == "shot" {
        return "输出的不是可解析的 JSON 数组（可能是对象、或带围栏/注释的文本）".to_string();
    }
    "输出的 JSON 结构不完整或关键字段缺失".to_string()
}

/// 原始返回落盘目录：环境变量 F2_LLM_RAW_DIR 优先，否则当前工作目录下的 temp。
fn raw_dump_dir() -> std::path::PathBuf {
    if let Ok(d) = std::env::var("F2_LLM_RAW_DIR") {
        let d = d.trim().to_string();
        if !d.is_empty() {
            return std::path::PathBuf::from(d);
        }
    }
    let base = std::env::current_dir().unwrap_or_else(|_| std::path::PathBuf::from("."));
    base.join("temp")
}

/// 解析失败时把原始返回落盘（文件名 llm_raw_<scene>_<时间戳>.txt），便于事后复盘。
/// 落盘失败不影响主流程，返回 None。
fn save_raw_response(
    scene: &str,
    cfg: &TextCfg,
    outcome: &StreamOutcome,
    attempts: usize,
    reason: &str,
) -> Option<String> {
    let dir = raw_dump_dir();
    if std::fs::create_dir_all(&dir).is_err() {
        return None;
    }
    let now = chrono::Local::now();
    let path = dir.join(format!("llm_raw_{scene}_{}.txt", now.format("%Y%m%d_%H%M%S")));
    let body = format!(
        "scene: {scene}\nprovider: {}\nmodel: {}\nfinish_reason: {}\nfrom_reasoning: {}\nattempts: {attempts}\nparse_error: {reason}\nfirst_byte_ms: {}\ndumped_at: {}\n\n===== reasoning =====\n{}\n\n===== content =====\n{}\n",
        cfg.name,
        cfg.model,
        outcome.finish_reason,
        outcome.content.is_empty() && !outcome.reasoning.is_empty(),
        outcome.first_ms,
        now.format("%Y-%m-%d %H:%M:%S"),
        outcome.reasoning,
        outcome.content,
    );
    std::fs::write(&path, body).ok()?;
    Some(path.to_string_lossy().to_string())
}

#[tauri::command(rename_all = "snake_case")]
pub async fn llm_generate(
    state: State<'_, Db>,
    scene: String,
    provider_id: Option<String>,
    // 模型粒度覆盖：非空时覆盖通道行 model 字段（空/空白回落通道默认）
    model_override: Option<String>,
    inputs: Value,
    on_event: Channel<Value>,
) -> Result<Value, String> {
    let cfg = pick_text_cfg(&state, provider_id.as_deref(), model_override.as_deref())?;
    if cfg.base_url.is_empty() {
        return Err("该文本通道没有填 Base URL".into());
    }
    if cfg.model.is_empty() {
        return Err("该文本通道没有填模型名".into());
    }

    let emit = |v: Value| {
        let _ = on_event.send(v);
    };
    generate_core(&cfg, &scene, &inputs, &emit).await
}

/// 各阶段的默认输出预算（token）。推理型模型会先烧 reasoning 再出 content，
/// 预算必须按「输出量 + reasoning」给，不能按输出字数估。
fn default_max_tokens(scene: &str) -> u64 {
    match scene {
        // 分镜阶段每镜要写两段 60-150 字的提示词，20 镜就要上万 token，这里给到上限。
        "shot" => 20000,
        // 实测：推理型模型（seaglass-alpha-free）跑一次单镜返工要烧掉 1.7 万 completion token
        // 才吐出 124 字的 JSON，给 4000 会在中途被 length 截断、content 直接为空。
        // 所以返工与资产设定板都必须按推理模型的用量留预算，不能按输出字数估。
        "shot_fix" => 16000,
        // 设定阶段是「world 200-400 字 + 4~6 人物×六字段（appearance 硬性 40-70 字）+ 2~4 道具 + 3~5 场景」，
        // 按 prompt 下限就 ≥1500 汉字；推理型模型还要先烧一遍 reasoning。
        // 旧值落到 `_ => 3000`，被 length 截断后 content 直接为空，前端只看到「没返回可解析的 JSON」。
        "setting" => 20000,
        // 造型阶段：4-6 个人物 × 40-70 字锚点 + 推理型模型的 reasoning，与资产设定板同级。
        "costume" => 12000,
        "asset" => 12000,
        "character_design" => 12000,
        // 角色分析：小传五字段 + 形象提示词 + 5 条 160-300 字视角提示词 + 音色，按推理模型用量留足。
        "cast" => 16000,
        // 出场角色判定：输出只有一个数组（最多几十条），但要留推理模型的 reasoning 预算
        "shot_cast" => 6000,
        "script" => 8000,
        // 连戏审查要一次读完整季剧本+分镜再逐项核对并分三类输出，预算高于默认 4000。
        "review" => 8000,
        // 规划要在推理模型上跑：实测 4000 会在第 3 集前后被 length 截断，
        // 而且模型常先写英文草稿再给正文，预算必须按「草稿 + 正文」一起给。
        "plan" => 10000,
        "outline" | "topic" => 4000,
        "video" => 3500,
        // 灵感：一段 120-220 字中文项目想法，给推理模型留足预算
        "inspiration" => 1500,
        _ => 4000,
    }
}

/// 真正干活的部分：组装 payload → 流式请求 → 解析 → 失败纠正重试 → 原文落盘。
/// 从 llm_generate 抽出来，是为了让单测与 live 测试能直接打这条生产路径。
async fn generate_core<F: Fn(Value) + Send + Sync>(
    cfg: &TextCfg,
    scene: &str,
    inputs: &Value,
    on_event: &F,
) -> Result<Value, String> {
    let temperature = inputs
        .get("temperature")
        .and_then(|v| v.as_f64())
        .unwrap_or(if matches!(scene, "setting" | "costume" | "shot" | "shot_fix" | "asset" | "cast" | "character_design") { 0.6 } else { 0.85 });
    let default_max = default_max_tokens(scene);
    let max_tokens = inputs
        .get("max_tokens")
        .and_then(|v| v.as_u64())
        .unwrap_or(default_max)
        .clamp(512, 20000);

    // 需要严格 JSON 的阶段：解析失败会自动纠正重试一次，且失败时把原始返回落盘。
    let json_scene = crate::contract::is_json_scene(scene);

    let started = Instant::now();
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(900))
        .build()
        .map_err(|e| e.to_string())?;

    // ---- 三级契约链：tool calling → response_format.json_object → 纯 prompt ----
    // 只对 JSON 场景尝试前两级；文本场景（plan/outline/script）直接走 prompt，避免破坏既有解析器。
    let schema = crate::contract::schema_for(scene);
    // 前端设置里的「禁用技能包」：逗号串或数组都行，未登记项直接忽略
    let skill_off = crate::skills::parse_skill_off(inputs.get("skill_off"));
    let base_payload = json!({
        "model": cfg.model.clone(),
        "messages": [
            {"role": "system", "content": scene_system(scene, &skill_off)},
            {"role": "user", "content": scene_user(scene, inputs)}
        ],
        "temperature": temperature,
        "max_tokens": max_tokens,
        "stream": true
    });
    let mut modes: Vec<&str> = if json_scene && schema.is_some() {
        vec!["tool", "json_object", "prompt"]
    } else {
        vec!["prompt"]
    };
    // 排错用：F2_CONTRACT_MODE_OVERRIDE=json_object|prompt 可强制从某一级开始，
    // 方便在「上游支持 tools 但怀疑契约太严」时验证降级路径。
    if let Ok(m) = std::env::var("F2_CONTRACT_MODE_OVERRIDE") {
        match m.trim() {
            "tool" => modes = vec!["tool", "json_object", "prompt"],
            "json_object" => modes = vec!["json_object", "prompt"],
            "prompt" => modes = vec!["prompt"],
            _ => {}
        }
    }

    let mut contract_mode = "prompt";
    let mut contract_errors: Vec<Value> = Vec::new();
    let mut outcome: Option<StreamOutcome> = None;
    for (idx, mode) in modes.iter().enumerate() {
        let mut payload = base_payload.clone();
        match *mode {
            "tool" => {
                let sc = schema.clone().unwrap_or_else(|| json!({"type": "object"}));
                payload["tools"] = json!([{
                    "type": "function",
                    "function": {
                        "name": format!("emit_{scene}"),
                        "description": scene_system(scene, &skill_off),
                        "parameters": sc,
                    }
                }]);
                payload["tool_choice"] = json!({"type": "function", "function": {"name": format!("emit_{scene}")}});
            }
            "json_object" => {
                payload["response_format"] = json!({"type": "json_object"});
            }
            _ => {}
        }
        match run_stream(&client, cfg, &payload, on_event).await {
            Ok(o) => {
                let got_tool = !o.tool_args.trim().is_empty();
                let has_content = !o.content.trim().is_empty();
                if *mode == "tool" && !got_tool {
                    // 上游没走 tool calling：有内容也降级重试一次，保证契约更严的那条路不白跑
                    on_event(json!({"type": "contract_downgrade", "from": "tool", "reason": if has_content { "no_tool_calls" } else { "empty" }}));
                    if idx + 1 < modes.len() {
                        continue;
                    }
                }
                contract_mode = mode;
                outcome = Some(o);
                break;
            }
            Err((code, body)) => {
                // 该模式不被支持（400/422/404/500）：降级下一条，不整体失败
                if matches!(code, 400 | 422 | 404 | 500) && idx + 1 < modes.len() {
                    on_event(json!({"type": "contract_downgrade", "from": mode, "http": code}));
                    continue;
                }
                if code == 0 {
                    return Err(body);
                }
                return Err(format!("{}：{}", humanize_http(code), crate::redact::redact(&body)));
            }
        }
    }
    let mut outcome = outcome.ok_or_else(|| "所有契约模式都失败：上游既不可用也不返回内容".to_string())?;

    let mut attempts = 1usize;
    // tool 模式下正文在 arguments 里；解析失败时先用流式修复器兜一次
    let (mut text, mut from_reasoning) = if contract_mode == "tool" && !outcome.tool_args.trim().is_empty() {
        (outcome.tool_args.clone(), false)
    } else {
        outcome.pick_text()
    };
    let mut parsed_json = if json_scene {
        parse_scene(scene, &text).or_else(|| crate::contract::repair_partial_json(&text))
    } else {
        None
    };
    if let Some(v) = parsed_json.as_ref() {
        if json_scene {
            contract_errors = crate::contract::validate(scene, v);
        }
    }

    let need_retry = json_scene && (parsed_json.is_none() || !scene_parsed_ok(scene, parsed_json.as_ref()) || !contract_errors.is_empty());
    if need_retry {
        attempts = 2;
        let mut retry_payload = base_payload.clone();
        if contract_mode == "tool" {
            let sc = schema.clone().unwrap_or_else(|| json!({"type": "object"}));
            retry_payload["tools"] = json!([{
                "type": "function",
                "function": {"name": format!("emit_{scene}"), "description": scene_system(scene, &skill_off), "parameters": sc}
            }]);
            retry_payload["tool_choice"] = json!({"type": "function", "function": {"name": format!("emit_{scene}")}});
        } else if contract_mode == "json_object" {
            retry_payload["response_format"] = json!({"type": "json_object"});
        }
        // 把「解析失败原因」或「字段级错误」明确回给模型，只重试一次
        let hint = if !contract_errors.is_empty() {
            crate::contract::errors_hint(&contract_errors, schema.as_ref())
        } else {
            format!(
                "{}。请重新输出一次，只输出合法 JSON 本身，不要任何其他字符。",
                parse_fail_reason(scene, &text, false, from_reasoning, &outcome.finish_reason)
            )
        };
        if let Some(msgs) = retry_payload.get_mut("messages").and_then(|m| m.as_array_mut()) {
            msgs.push(json!({"role": "user", "content": hint}));
        }
        retry_payload["temperature"] = json!(0.2);
        on_event(json!({
            "type": "retry_contract",
            "mode": contract_mode,
            "errors": contract_errors,
            "reason": if contract_errors.is_empty() { "parse_failed".to_string() } else { "field_invalid".to_string() }
        }));
        if let Ok(o2) = run_stream(&client, cfg, &retry_payload, on_event).await {
            let t2 = if contract_mode == "tool" && !o2.tool_args.trim().is_empty() {
                o2.tool_args.clone()
            } else {
                o2.pick_text().0
            };
            if !t2.trim().is_empty() {
                let p2 = parse_scene(scene, &t2).or_else(|| crate::contract::repair_partial_json(&t2));
                if p2.is_some() {
                    contract_errors = if json_scene {
                        crate::contract::validate(scene, p2.as_ref().unwrap())
                    } else {
                        Vec::new()
                    };
                }
                text = t2;
                from_reasoning = false;
                parsed_json = p2;
                outcome = o2;
            }
        }
    }
    let response_format_dropped = contract_mode != "json_object" && json_scene;
    if text.is_empty() {
        let finish_reason = outcome.finish_reason.clone();
        let hint = if finish_reason == "length" {
            "上游在 max_tokens 处被截断（finish_reason=length），把该阶段的 max_tokens 调大或换个非推理模型"
        } else {
            "上游返回内容为空，可能被安全策略拦截，或该模型不支持当前场景"
        };
        return Err(hint.into());
    }

    let finish_reason = outcome.finish_reason.clone();
    let parsed_ok = !json_scene || scene_parsed_ok(scene, parsed_json.as_ref());
    let truncated = finish_reason == "length" || (json_scene && !parsed_ok && !brackets_balanced(&text));
    on_event(json!({"type": "done", "first_ms": outcome.first_ms}));

    let mut out = json!({
        "ok": true,
        "scene": scene,
        "text": text,
        "model": cfg.model.clone(),
        "provider": cfg.name.clone(),
        "latency_ms": started.elapsed().as_millis() as u64,
        "usage": outcome.usage.clone().unwrap_or(Value::Null),
        "finish_reason": finish_reason,
        "from_reasoning": from_reasoning,
        "truncated": truncated,
        "attempts": attempts,
        "retried": attempts > 1,
        "response_format_dropped": response_format_dropped,
        // P3：本次实际走的契约路径（tool / json_object / prompt）与字段级错误
        "contract_mode": contract_mode,
        "contract_errors": contract_errors,
        "contract_tool": if outcome.tool_name.is_empty() { Value::Null } else { json!(outcome.tool_name) },
    });

    // 解析失败兜底观测：原因透给前端，原始返回落盘（目录可用 F2_LLM_RAW_DIR 覆盖）。
    if json_scene && !parsed_ok {
        let reason = parse_fail_reason(scene, &text, truncated, from_reasoning, &finish_reason);
        out["parse_error"] = json!(reason);
        if let Some(p) = save_raw_response(scene, cfg, &outcome, attempts, &reason) {
            out["raw_path"] = json!(p);
        }
    }

    // 剧组窗口：把解析出的动作原样回给前端，前端只认目录里存在的 id，白名单校验在 TS 侧。
    if scene == "crew_intent" {
        if let Some(parsed) = extract_json(&text) {
            out["crew"] = parsed;
        }
    }

    // 出场角色判定：数组原样回前端；写不写库由前端「先出清单确认」决定
    if scene == "shot_cast" {
        out["shot_cast"] = Value::Array(extract_json_array(&text).unwrap_or_default());
    }

    if scene == "setting" || scene == "costume" {
        if let Some(parsed) = extract_json(&text) {
            out["parsed"] = parsed;
        }
    }

    // 选题阶段必须回传结构化方案，前端才能做「三选一」，而不是把三段文本一起丢给下游。
    if scene == "topic" {
        let options = parse_topic_options(&text);
        out["options"] = Value::Array(options);
    }

    // 分镜阶段回传结构化镜头数组；解析失败时前端回落本地规则，不至于整集断掉。
    if scene == "shot" {
        let mut shots = extract_json_array(&text).unwrap_or_default();
        // 镜数漂移时按目标截断/标注，前端照实提示，不静默写库。
        let want = inputs
            .get("shot_count")
            .and_then(|v| v.as_i64())
            .unwrap_or(20)
            .clamp(6, 40) as usize;
        let got = shots.len();
        if got > want {
            shots.truncate(want);
        }
        for (i, s) in shots.iter_mut().enumerate() {
            s["index_no"] = json!(i + 1);
        }
        out["shots"] = Value::Array(shots);
        out["shot_count_target"] = json!(want);
        out["shot_count_got"] = json!(got);
    }

    // 资产阶段回传结构化的「一致性锚点 + 多视角提示词」，前端据此做设定板与逐视角出图。
    if scene == "asset" {
        let mut sheet = extract_json(&text).unwrap_or_else(|| json!({}));
        // 兼容模型直接吐数组、或包了一层 views 的情况，统一成 { anchor, views }
        if sheet.is_array() {
            sheet = json!({ "anchor": "", "views": sheet });
        } else if sheet.get("views").is_none() && sheet.get("views_json").is_some() {
            let inner = sheet["views_json"].clone();
            sheet = json!({ "anchor": sheet.get("anchor").cloned().unwrap_or(json!("")), "views": inner });
        }
        let mut anchor = sheet
            .get("anchor")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        let mut views: Vec<Value> = sheet
            .get("views")
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default();
        // 视角必须有 key / label / prompt，缺 prompt 的直接丢掉，避免前端出空图。
        views.retain(|v| {
            v.get("prompt")
                .and_then(|p| p.as_str())
                .map(|p| !p.trim().is_empty())
                .unwrap_or(false)
        });
        // 提示词兜底：模型常漏掉「以 anchor 原句开头」，这里统一补齐，
        // 保证落库的提示词本身就是可用的，而不是靠出图时再拼一次。
        if !anchor.is_empty() {
            for v in views.iter_mut() {
                if let Some(p) = v
                    .get("prompt")
                    .and_then(|x| x.as_str())
                    .map(|s| s.trim().to_string())
                {
                    if !p.contains(&anchor) {
                        let tail = p
                            .trim_start_matches(['，', ',', '。', '；', '：', ' '])
                            .to_string();
                        v["prompt"] = json!(format!("{anchor}，{tail}"));
                    }
                }
            }
        }
        for (i, v) in views.iter_mut().enumerate() {
            let key = v.get("key").and_then(|x| x.as_str()).unwrap_or("").trim().to_string();
            if key.is_empty() {
                v["key"] = json!(format!("view{}", i + 1));
            }
            if v.get("label").and_then(|x| x.as_str()).unwrap_or("").trim().is_empty() {
                v["label"] = json!(format!("视角 {}", i + 1));
            }
        }
        // 资产说明（可选）：模型给了就带出去，前端只在原描述为空时回填，不覆盖人工写的
        let description = sheet
            .get("description")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        // G-17：角色必须回传结构化 look，6 项必填缺一项即阻断（清空 anchor 与 views，任何入口都写不进库）
        let kind_raw = inputs
            .get("asset_kind")
            .and_then(|v| v.as_str())
            .unwrap_or("character")
            .trim()
            .to_string();
        let kind_is_character = !matches!(kind_raw.as_str(), "prop" | "location");
        let look = crate::look::normalize_look(sheet.get("look"));
        let mut invalid_reason = prompt_invalid_reason(&anchor).unwrap_or_default();
        if kind_is_character {
            let missing = crate::look::gaps(&look);
            if !missing.is_empty() {
                invalid_reason = format!(
                    "造型 6 项必填未齐（缺 {}）：本次锚点与视角不落库",
                    missing.join("、")
                );
                anchor.clear();
                views.clear();
            }
        }
        let look_json = if kind_is_character {
            Value::Object(
                look.iter()
                    .map(|(k, v)| (k.clone(), Value::String(v.clone())))
                    .collect(),
            )
        } else {
            Value::Null
        };
        // 写库前把关：无效提示词不落库，把原因回给前端（前端据此计失败并保留缺提示词状态）
        out["asset_sheet"] = json!({
            "anchor": anchor,
            "views": Value::Array(views),
            "description": description,
            "look": look_json,
            "invalid_reason": invalid_reason,
        });
    }

    // 角色设计模板阶段回传分段提示词 + 负向提示词 + 局部细节格标题。
    if scene == "character_design" {
        let card = extract_json(&text).unwrap_or_else(|| json!({}));
        let prompt = card
            .get("prompt")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        let negative_prompt = card
            .get("negative_prompt")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        let cells: Vec<String> = card
            .get("detail_cells")
            .and_then(|v| v.as_array())
            .map(|a| {
                a.iter()
                    .filter_map(|x| x.as_str().map(|s| s.trim().to_string()).filter(|s| !s.is_empty()))
                    .take(6)
                    .collect()
            })
            .unwrap_or_default();
        out["character_design"] = json!({
            "prompt": prompt,
            "negative_prompt": negative_prompt,
            "detail_cells": cells,
        });
    }

    // 角色分析阶段回传结构化角色卡：小传五字段 + 形象提示词 + 各视角提示词 + 音色建议。
    // 前端拿到后直接落库，不需要用户再手填；生图仍然由用户手动触发。
    if scene == "cast" {
        let card = extract_json(&text).unwrap_or_else(|| json!({}));
        let pick = |k: &str| -> String {
            card.get(k)
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string()
        };
        let anchor = pick("anchor");
        let mut views: Vec<Value> = card
            .get("views")
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default();
        // 缺提示词的视角直接丢掉，避免前端出空图。
        views.retain(|v| {
            v.get("prompt")
                .and_then(|p| p.as_str())
                .map(|p| !p.trim().is_empty())
                .unwrap_or(false)
        });
        // 模型常漏掉「以 anchor 原句开头」，这里统一补齐，落库的提示词本身就是可用的。
        if !anchor.is_empty() {
            for v in views.iter_mut() {
                if let Some(p) = v
                    .get("prompt")
                    .and_then(|x| x.as_str())
                    .map(|s| s.trim().to_string())
                {
                    if !p.contains(&anchor) {
                        let tail = p
                            .trim_start_matches(['，', ',', '。', '；', '：', ' '])
                            .to_string();
                        v["prompt"] = json!(format!("{anchor}，{tail}"));
                    }
                }
            }
        }
        // 视角按固定槽位排序：正面 → 侧面 → 背面 → 面部 → 细节，未知 key 排在后面。
        let order = ["front", "side", "back", "face", "detail"];
        for (i, v) in views.iter_mut().enumerate() {
            let key = v
                .get("key")
                .and_then(|x| x.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            if key.is_empty() {
                v["key"] = json!(format!("view{}", i + 1));
            }
            if v.get("label")
                .and_then(|x| x.as_str())
                .unwrap_or("")
                .trim()
                .is_empty()
            {
                v["label"] = json!(format!("视角 {}", i + 1));
            }
        }
        views.sort_by_key(|v| {
            let key = v.get("key").and_then(|x| x.as_str()).unwrap_or("");
            order
                .iter()
                .position(|k| *k == key)
                .unwrap_or(order.len())
        });
        let gender = {
            let g = pick("gender").to_lowercase();
            match g.as_str() {
                "male" | "female" | "other" => g,
                _ => "unspecified".to_string(),
            }
        };
        let voice = card.get("voice").cloned().unwrap_or_else(|| json!({}));
        let vpick = |k: &str| -> String {
            voice
                .get(k)
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string()
        };
        let rate = voice
            .get("rate")
            .and_then(|v| v.as_f64())
            .unwrap_or(1.0)
            .clamp(0.5, 2.0);
        out["cast"] = json!({
            "role": pick("role"),
            "gender": gender,
            "identity": pick("identity"),
            "personality": pick("personality"),
            "goal": pick("goal"),
            "appearance": pick("appearance"),
            "anchor": anchor,
            "views": Value::Array(views),
            "voice": {
                "rate": rate,
                "emotion": vpick("emotion"),
                "desc": vpick("desc"),
            },
        });
    }

    // 单镜返工只回两段提示词，前端据此定点覆盖，镜头其余字段一律不动。
    if scene == "shot_fix" {
        let fix = extract_json(&text).unwrap_or_else(|| json!({}));
        let pick = |k: &str| {
            fix.get(k)
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string()
        };
        out["fix"] = json!({
            "image_prompt": pick("image_prompt"),
            "video_prompt": pick("video_prompt"),
            "note": pick("note"),
        });
    }

    Ok(out)
}

/// 供后续阶段（分镜/出图提示词）复用：拿通道原始配置做轻量校验。
#[allow(dead_code)]
pub fn text_ready(state: &State<'_, Db>) -> bool {
    pick_text_cfg(state, None, None).is_ok()
}

/// 把一段模型原文落盘到 temp，供解析失败时复盘。
/// 目录规则与 parse 失败自动落盘一致：`F2_LLM_RAW_DIR` 优先，否则当前工作目录下的 `temp`。
#[tauri::command(rename_all = "snake_case")]
pub async fn llm_dump_raw(name: String, text: String) -> Result<String, String> {
    let dir = raw_dump_dir();
    std::fs::create_dir_all(&dir).map_err(|e| format!("创建目录失败：{e}"))?;
    let safe: String = name
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
        .collect();
    let stem = if safe.is_empty() {
        "raw".to_string()
    } else {
        safe
    };
    let path = dir.join(format!(
        "llm_raw_{}_{}.txt",
        stem,
        chrono::Local::now().format("%Y%m%d_%H%M%S")
    ));
    std::fs::write(&path, text).map_err(|e| format!("写入失败：{e}"))?;
    Ok(path.to_string_lossy().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 提示词有效性：纯符号 / 过短 / 单字符重复都判无效，正常中文通过
    #[test]
    fn prompt_validity_rejects_dirty_output() {
        assert!(prompt_invalid_reason("····················").is_some(), "纯符号必须判无效");
        assert!(prompt_invalid_reason("短").is_some(), "过短必须判无效");
        assert!(prompt_invalid_reason("        ").is_some(), "空白必须判无效");
        assert!(prompt_invalid_reason("aaaaaaaa").is_some(), "单字符重复必须判无效");
        assert!(prompt_invalid_reason("深灰立领外套，左肩磨白，袖口卷起").is_none(), "正常中文应通过");
    }

    /// 核心回归：带 ```json 围栏 + // 与 /* */ 注释 + 尾逗号的畸形输出必须能解析。
    #[test]
    fn extract_json_cleans_fence_comments_and_trailing_comma() {
        let raw = r#"好的，下面是我生成的设定：
```json
{
  // 世界设定
  "world": "修仙界与都市双界并存",
  /* 人物列表 */
  "characters": [
    {"name": "林渡", "role": "主角", "identity": "跨界者", "personality": "谨慎", "appearance": "二十五岁，精瘦，短发黑，灰夹克", "goal": "活下去"},
  ],
  "props": [{"name": "保温箱", "desc": "旧铁皮箱", "function": "跨界护体"}],
  "locations": [{"name": "界门", "desc": "废墟中的裂缝", "atmosphere": "阴冷"}]
}
```
以上是设定，请查收。"#;
        let v = extract_json(raw).expect("带围栏+注释+尾逗号的 JSON 应能解析");
        assert_eq!(v["world"], json!("修仙界与都市双界并存"));
        assert_eq!(v["characters"].as_array().unwrap().len(), 1);
        assert_eq!(v["characters"][0]["role"], json!("主角"));
        assert_eq!(v["props"].as_array().unwrap()[0]["function"], json!("跨界护体"));
        assert_eq!(
            v["locations"].as_array().unwrap()[0]["atmosphere"],
            json!("阴冷")
        );
    }

    /// 多段围栏（先示例、后正文）应取最后一段，不能把两段之间的解说吞进来。
    #[test]
    fn extract_json_takes_last_fence_block() {
        let raw = "格式示例：\n```json\n{\"world\": \"示例\"}\n```\n正文：\n```json\n{\"world\": \"正式内容\", \"characters\": [{\"name\": \"甲\"}]}\n```\n";
        let v = extract_json(raw).unwrap();
        assert_eq!(v["world"], json!("正式内容"));
        assert_eq!(v["characters"][0]["name"], json!("甲"));
    }

    /// 配平括号取第一个完整对象，而不是「首个 { 到末个 }」（否则会吞进尾部噪声）。
    #[test]
    fn extract_json_uses_balanced_first_object() {
        let raw = "{\"world\": \"x\"} 后面还有解说 {不是 JSON}";
        let v = extract_json(raw).unwrap();
        assert_eq!(v["world"], json!("x"));
    }

    /// 全角引号 + 全角冒号。
    #[test]
    fn extract_json_handles_fullwidth_quotes() {
        let raw = "{“world”： “双世界并存”, “characters”： []}";
        let v = extract_json(raw).unwrap();
        assert_eq!(v["world"], json!("双世界并存"));
    }

    /// 字符串内的裸换行必须被转义，而不是让整段解析失败。
    #[test]
    fn extract_json_handles_raw_newline_in_string() {
        let raw = "{\n \"world\": \"第一行\n第二行\",\n \"characters\": []\n}";
        let v = extract_json(raw).unwrap();
        assert_eq!(v["world"], json!("第一行\n第二行"));
    }

    /// 本来就是合法 JSON 时要走快路径，不能因为「清洗」改动值里的 // 和中文标点。
    #[test]
    fn extract_json_keeps_valid_payload_intact() {
        let raw = "{\"world\": \"他说：「不要动」// 不是注释\", \"characters\": []}";
        let v = extract_json(raw).unwrap();
        assert_eq!(v["world"], json!("他说：「不要动」// 不是注释"));
    }

    /// 截断的输出必须判失败，并给出「截断」而不是笼统原因。
    #[test]
    fn truncated_json_is_rejected_with_reason() {
        let raw = "{\"world\": \"长文本\", \"characters\": [{\"name\": \"林渡\", \"appearance\": \"二十五岁，精瘦";
        assert!(extract_json(raw).is_none(), "截断的 JSON 不应解析成功");
        assert!(!brackets_balanced(raw));
        let reason = parse_fail_reason("setting", raw, false, false, "length");
        assert!(reason.contains("截断"), "reason={reason}");
    }

    /// 分镜阶段：围栏 + 注释 + 尾逗号的数组同样要能解析。
    #[test]
    fn extract_json_array_cleans_shot_output() {
        let raw = "```json\n[\n {\"index_no\": 1, \"image_prompt\": \"a\",},\n // 第二镜\n {\"index_no\": 2, \"image_prompt\": \"b\"}\n]\n```";
        let arr = extract_json_array(raw).unwrap();
        assert_eq!(arr.len(), 2);
        assert_eq!(arr[1]["image_prompt"], json!("b"));
    }

    /// 输出预算回归：setting 必须与 shot_fix 同级，不能再落到 3000 的兜底值。
    #[test]
    fn default_max_tokens_gives_setting_enough_budget() {
        assert_eq!(default_max_tokens("setting"), 20000);
        assert!(default_max_tokens("setting") >= default_max_tokens("shot_fix"));
        assert!(default_max_tokens("plan") >= 4000);
        assert!(default_max_tokens("outline") >= 4000);
        assert!(default_max_tokens("topic") >= 4000);
        assert!(default_max_tokens("script") >= 8000);
        // 未知场景也不能再退回 3000 那种会把长输出截断的值
        assert!(default_max_tokens("unknown_scene") >= 4000);
    }

    /// 纠正重试用请求体：降温到 0.2 + system 追加「只输出 JSON」+ 末尾追加一条重发指令。
    #[test]
    fn build_retry_payload_adds_strict_json_constraint() {
        let base = json!({
            "model": "m",
            "messages": [
                {"role": "system", "content": "你是编剧"},
                {"role": "user", "content": "写设定"}
            ],
            "temperature": 0.6,
            "max_tokens": 20000
        });
        let p = build_retry_payload(&base, "setting");
        assert_eq!(p["temperature"], json!(0.2));
        let msgs = p["messages"].as_array().unwrap();
        assert_eq!(msgs.len(), 3);
        assert!(msgs[0]["content"].as_str().unwrap().contains("【最终约束】"));
        assert!(msgs[0]["content"].as_str().unwrap().contains("只允许输出 JSON"));
        assert!(msgs[2]["content"].as_str().unwrap().contains("只输出合法的 JSON"));
        // 原请求体不能被就地改掉（回退 response_format 时还要用）
        assert_eq!(base["temperature"], json!(0.6));
        assert_eq!(base["messages"].as_array().unwrap().len(), 2);
    }

    /// 「能解析但内容全空」也要判失败，从而触发纠正重试。
    #[test]
    fn empty_setting_object_is_treated_as_failure() {
        assert!(!scene_parsed_ok("setting", Some(&json!({}))));
        assert!(!scene_parsed_ok(
            "setting",
            Some(&json!({"world": "", "characters": [], "props": [], "locations": []}))
        ));
        assert!(scene_parsed_ok(
            "setting",
            Some(&json!({"world": "双世界并存", "characters": [{"name": "林渡"}]}))
        ));
        assert!(!scene_parsed_ok("shot", Some(&json!([]))));
    }

    // ---------------- 真实通道 live 测试（默认 ignore，手动 --ignored 运行） ----------------

    fn live_db_path() -> std::path::PathBuf {
        std::env::var("F2_LIVE_DB")
            .map(std::path::PathBuf::from)
            .unwrap_or_else(|_| std::path::PathBuf::from("target/debug/data/project.db"))
    }

    /// 从真实库读出 priority 最小的 text 通道，还原成 TextCfg（与 pick_text_cfg 同口径）。
    fn live_text_cfg() -> TextCfg {
        let conn = rusqlite::Connection::open_with_flags(
            live_db_path(),
            rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
        )
        .expect("打开只读库失败，检查 F2_LIVE_DB 或先跑一次应用生成 project.db");
        let (name, base_url, model, timeout_sec, enc): (String, String, String, i64, String) = conn
            .query_row(
                "SELECT name, base_url, model, COALESCE(timeout_sec,120), COALESCE(api_key_enc,'') \
                 FROM provider_config WHERE kind='text' AND COALESCE(enabled,1)<>0 \
                 ORDER BY COALESCE(priority,10) ASC LIMIT 1",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
            )
            .expect("库里没有可用的 text 通道");
        let api_key = if enc.is_empty() {
            String::new()
        } else {
            dpapi::unprotect(&enc).unwrap_or_default()
        };
        TextCfg {
            name,
            base_url: base_url.trim().to_string(),
            api_key,
            model,
            timeout_sec: (timeout_sec as u64).clamp(30, 600),
        }
    }

    /// 从真实库读一个已有选题的项目，构造与 pipeline.ts baseInputs 一致的 inputs。
    fn live_setting_inputs() -> Value {
        let conn = rusqlite::Connection::open_with_flags(
            live_db_path(),
            rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
        )
        .expect("打开只读库失败");
        let row = conn
            .query_row(
                "SELECT COALESCE(title,''), COALESCE(genre,''), COALESCE(platform,''), \
                 COALESCE(logline,''), COALESCE(topic,''), COALESCE(world,'') \
                 FROM project WHERE length(trim(COALESCE(topic,'')))>0 ORDER BY rowid DESC LIMIT 1",
                [],
                |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, String>(3)?,
                        r.get::<_, String>(4)?,
                        r.get::<_, String>(5)?,
                    ))
                },
            )
            .expect("库里没有带 topic 的项目");
        json!({
            "project_title": row.0,
            "genre": row.1,
            "platform": row.2,
            "brief": row.3,
            "topic": row.4,
            "setting": row.5,
        })
    }

    /// 真实跑一次设定生成：验证解析成功 + 人物/道具/场景能按 pipeline 的字段映射落库。
    /// 落库落在库副本上（F2_LIVE_DB 指向的库先复制一份），不污染用户真实数据；
    /// 想直接写真实库时设 F2_LIVE_WRITE_REAL=1。
    #[tokio::test]
    #[ignore = "真实调用上游文本通道，手动 cargo test --bins -- --ignored 运行"]
    async fn live_setting_generate_and_persist() {
        let cfg = live_text_cfg();
        let inputs = live_setting_inputs();
        eprintln!(
            "[live] channel={} model={} base_url={} topic_len={}",
            cfg.name,
            cfg.model,
            cfg.base_url,
            inputs["topic"].as_str().unwrap_or("").chars().count()
        );
        let emit = |v: Value| {
            if let Some(t) = v.get("type").and_then(|x| x.as_str()) {
                if t == "retry_parse" || t == "retry_no_response_format" || t == "done" {
                    eprintln!("[event] {v}");
                }
            }
        };
        let out = generate_core(&cfg, "setting", &inputs, &emit)
            .await
            .expect("设定生成整体失败（HTTP/网络层）");
        eprintln!(
            "[live] contract_mode={:?} contract_errors={} contract_tool={:?}",
            out["contract_mode"], out["contract_errors"], out["contract_tool"]
        );
        eprintln!(
            "[live] ok={} finish_reason={} from_reasoning={} truncated={} attempts={} len={} usage={}",
            out["ok"],
            out["finish_reason"],
            out["from_reasoning"],
            out["truncated"],
            out["attempts"],
            out["text"].as_str().unwrap_or("").chars().count(),
            out["usage"]
        );
        if !out["parse_error"].is_null() {
            eprintln!("[live] parse_error={}", out["parse_error"]);
            eprintln!("[live] raw_path={}", out["raw_path"]);
        }
        let parsed = out["parsed"].clone();
        assert!(!parsed.is_null(), "setting 阶段没有解析出 parsed：{:?}", out["parse_error"]);
        let chars = parsed["characters"].as_array().cloned().unwrap_or_default();
        let props = parsed["props"].as_array().cloned().unwrap_or_default();
        let locs = parsed["locations"].as_array().cloned().unwrap_or_default();
        eprintln!(
            "[live] world_len={} characters={} props={} locations={}",
            parsed["world"].as_str().unwrap_or("").chars().count(),
            chars.len(),
            props.len(),
            locs.len()
        );
        assert!(!chars.is_empty(), "人物为空");
        assert!(!props.is_empty(), "道具为空");
        assert!(!locs.is_empty(), "场景为空");
        for c in &chars {
            eprintln!(
                "[live] char name={} role={} appearance_len={}",
                c["name"].as_str().unwrap_or(""),
                c["role"].as_str().unwrap_or(""),
                c["appearance"].as_str().unwrap_or("").chars().count()
            );
        }

        // —— 按 pipeline.ts runSetting 的字段映射落库，验证真能写进表 ——
        let real = live_db_path();
        let work_dir = std::env::current_dir().unwrap().join("temp");
        std::fs::create_dir_all(&work_dir).ok();
        let target = if std::env::var("F2_LIVE_WRITE_REAL").ok().as_deref() == Some("1") {
            real.clone()
        } else {
            let copy = work_dir.join("live_project_copy.db");
            std::fs::copy(&real, &copy).expect("复制库副本失败");
            // WAL 里的已提交数据在副本里可能缺失，这里只用于写入验证，可接受
            copy
        };
        eprintln!("[live] persist_db={}", target.display());
        let conn = db::open(&target).expect("打开落库目标库失败");
        let now = "2026-12-06T00:00:00";
        let proj_id = "proj_demo_p1";
        let n_char_before = db::list(&conn, "character", None, None).unwrap().len();
        let n_prop_before = db::list(&conn, "prop", None, None).unwrap().len();
        let n_loc_before = db::list(&conn, "location", None, None).unwrap().len();

        for (i, c) in chars.iter().enumerate() {
            db::upsert(
                &conn,
                "character",
                &json!({
                    "id": format!("live_ch_{}", i),
                    "project_id": proj_id,
                    "name": c["name"],
                    "role": c["role"],
                    "identity": c["identity"],
                    "personality": c["personality"],
                    "appearance": c["appearance"],
                    "goal": c["goal"],
                    "created_at": now,
                    "updated_at": now,
                }),
            )
            .expect("写 character 失败");
        }
        for (i, p) in props.iter().enumerate() {
            db::upsert(
                &conn,
                "prop",
                &json!({
                    "id": format!("live_prop_{}", i),
                    "project_id": proj_id,
                    "name": p["name"],
                    "appearance": p["desc"],
                    "func_desc": p["function"],
                    "created_at": now,
                    "updated_at": now,
                }),
            )
            .expect("写 prop 失败");
        }
        for (i, l) in locs.iter().enumerate() {
            db::upsert(
                &conn,
                "location",
                &json!({
                    "id": format!("live_loc_{}", i),
                    "project_id": proj_id,
                    "name": l["name"],
                    "appearance": l["desc"],
                    "atmosphere": l["atmosphere"],
                    "created_at": now,
                    "updated_at": now,
                }),
            )
            .expect("写 location 失败");
        }
        let n_char_after = db::list(&conn, "character", None, None).unwrap().len();
        let n_prop_after = db::list(&conn, "prop", None, None).unwrap().len();
        let n_loc_after = db::list(&conn, "location", None, None).unwrap().len();
        eprintln!(
            "[live] rows character {}->{} prop {}->{} location {}->{}",
            n_char_before, n_char_after, n_prop_before, n_prop_after, n_loc_before, n_loc_after
        );
        let one = db::list(&conn, "character", None, None).unwrap();
        if let Some(c) = one.first() {
            eprintln!(
                "[live] sample character: name={} role={} appearance_len={}",
                c.get("name").and_then(|v| v.as_str()).unwrap_or(""),
                c.get("role").and_then(|v| v.as_str()).unwrap_or(""),
                c.get("appearance")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .chars()
                    .count()
            );
        }
        db::checkpoint(&conn).ok();
        assert!(n_char_after > n_char_before, "人物没有真正入库");
        assert!(n_prop_after > n_prop_before, "道具没有真正入库");
        assert!(n_loc_after > n_loc_before, "场景没有真正入库");
    }

    /// 故意把 max_tokens 压到 512，逼出「被截断」这条路，验证三件事：
    /// ① 自动纠正重试确实发生（attempts=2 且有 retry_parse 事件）；
    /// ② 失败时 finish_reason / truncated / parse_error 透出；
    /// ③ 原始返回落盘到 temp\llm_raw_setting_<时间戳>.txt。
    #[tokio::test]
    #[ignore = "真实调用上游文本通道，手动 cargo test --bins -- --ignored 运行"]
    async fn live_setting_retry_and_raw_dump() {
        let cfg = live_text_cfg();
        let mut inputs = live_setting_inputs();
        inputs["max_tokens"] = json!(512);
        let events = std::sync::Arc::new(std::sync::Mutex::new(Vec::<String>::new()));
        let sink = events.clone();
        let emit = move |v: Value| {
            if let Some(t) = v.get("type").and_then(|x| x.as_str()) {
                sink.lock().unwrap().push(format!("{t} {v}"));
            }
        };
        let out = generate_core(&cfg, "setting", &inputs, &emit)
            .await
            .expect("这里不该整体失败（HTTP 层）");
        let ev = events.lock().unwrap().clone();
        let retry_ev: Vec<&String> = ev.iter().filter(|x| x.starts_with("retry_parse")).collect();
        eprintln!(
            "[retry-live] finish_reason={} truncated={} attempts={} retried={} from_reasoning={}",
            out["finish_reason"], out["truncated"], out["attempts"], out["retried"], out["from_reasoning"]
        );
        eprintln!("[retry-live] parse_error={}", out["parse_error"]);
        eprintln!("[retry-live] raw_path={}", out["raw_path"]);
        eprintln!("[retry-live] retry_events={:?}", retry_ev);
        if out["parsed"].is_object() {
            // 极小预算下偶尔也能凑出合法 JSON，这时只做提示，不算失败
            eprintln!("[retry-live] 本次未触发解析失败（512 token 也解析成功），跳过断言");
            return;
        }
        assert_eq!(out["attempts"], json!(2), "解析失败后应自动重试一次");
        assert_eq!(out["retried"], json!(true));
        assert!(!retry_ev.is_empty(), "前端应收到 retry_parse 事件");
        assert!(!out["parse_error"].is_null(), "失败原因应透出");
        let raw = out["raw_path"].as_str().expect("原始返回应已落盘");
        let body = std::fs::read_to_string(raw).expect("落盘的原始返回应可读");
        eprintln!("[retry-live] raw_file={} bytes={}", raw, body.len());
        assert!(body.contains("scene: setting"), "落盘文件应带上下文头");
        assert!(
            out["truncated"] == json!(true) || out["from_reasoning"] == json!(true),
            "512 token 下应判为截断或只吐思考，实际 finish_reason={} truncated={}",
            out["finish_reason"],
            out["truncated"]
        );
    }

    /// 真实跑一次「分集规划」，把模型原文落盘，供前端解析器端到端验证。
    #[tokio::test]
    #[ignore = "真实调用上游文本通道，手动 cargo test --bins -- --ignored 运行"]
    async fn live_plan_generate_dumps_raw() {
        let cfg = live_text_cfg();
        let mut inputs = live_setting_inputs();
        inputs["episode_count"] = json!(6);
        let out = generate_core(&cfg, "plan", &inputs, &|_v: Value| {})
            .await
            .expect("plan 生成整体失败（HTTP/网络层）");
        let text = out["text"].as_str().unwrap_or("").to_string();
        eprintln!(
            "[plan-live] finish_reason={} chars={}",
            out["finish_reason"],
            text.chars().count()
        );
        let outcome = StreamOutcome {
            content: text.clone(),
            finish_reason: out["finish_reason"].as_str().unwrap_or("").to_string(),
            ..Default::default()
        };
        let path = save_raw_response("plan", &cfg, &outcome, 1, "live-plan")
            .expect("落盘失败");
        eprintln!("[plan-live] raw_path={}", path);
        assert!(!text.trim().is_empty(), "模型返回为空");
    }

    /// 字段级自纠：把 max_tokens 压得很小并要求 40 镜，逼模型漏字段，
    /// 验证 contract_errors 生效并完成一次字段级重试（而不是整轮重来）。
    #[tokio::test]
    #[ignore = "真实调用上游文本通道，手动 cargo test --bins -- --ignored 运行"]
    async fn live_contract_field_selfcorrection() {
        let cfg = live_text_cfg();
        let mut inputs = live_setting_inputs();
        inputs["script"] = json!("场景一 巷口 · 夜 · 外\n外卖员（喘着气）：您的渡劫套餐到了。");
        inputs["ep_index"] = json!(1);
        inputs["episode_title"] = json!("测试集");
        inputs["shot_count"] = json!(40);
        inputs["max_tokens"] = json!(1200);
        let events = std::sync::Arc::new(std::sync::Mutex::new(Vec::<String>::new()));
        let sink = events.clone();
        let emit = move |v: Value| {
            if let Some(t) = v.get("type").and_then(|x| x.as_str()) {
                if t == "retry_contract" || t == "contract_downgrade" {
                    sink.lock().unwrap().push(format!("{t} {v}"));
                }
            }
        };
        let out = generate_core(&cfg, "shot", &inputs, &emit)
            .await
            .expect("shot 生成整体失败");
        let ev = events.lock().unwrap().clone();
        eprintln!(
            "[contract-live] mode={:?} attempts={} errors_count={}",
            out["contract_mode"],
            out["attempts"],
            out["contract_errors"].as_array().map(|a| a.len()).unwrap_or(0)
        );
        eprintln!("[contract-live] errors(head)={}", out["contract_errors"].as_array().map(|a| a.iter().take(3).cloned().collect::<Vec<_>>()).unwrap_or_default().iter().map(|v| v.to_string()).collect::<Vec<_>>().join(" | "));
        eprintln!("[contract-live] events={:?}", ev);
        // 要么模型第一轮就合规（errors 为空），要么必须走了一次字段级重试并被记录
        let errs = out["contract_errors"].as_array().cloned().unwrap_or_default();
        if !errs.is_empty() {
            assert_eq!(out["attempts"], json!(2), "字段级错误应触发一次重试");
            assert!(
                ev.iter().any(|e| e.starts_with("retry_contract")),
                "应发出 retry_contract 事件"
            );
        }
    }

    /// shot_cast：system 段必须写死「只输出一个 JSON 数组」「只允许从名单里选」等硬约束
    #[test]
    fn shot_cast_scene_system_has_hard_constraints() {
        crate::skills::init(None);
        let sys = scene_system("shot_cast", &[]);
        assert!(!sys.is_empty(), "shot_cast 的 system 段不能为空");
        assert!(sys.contains("只输出一个 JSON 数组"), "必须要求只输出 JSON 数组：{sys}");
        assert!(
            sys.contains("只允许从用户给出的角色名单里选 id"),
            "必须限制只能从名单里选 id：{sys}"
        );
        assert!(sys.contains("不许编造 id"), "必须禁止编造 id：{sys}");
        assert!(sys.contains("判断不出就输出空数组"), "必须允许空数组：{sys}");
        assert!(sys.contains("不要 markdown 代码块"), "必须禁止 markdown：{sys}");
    }

    /// shot_cast 属于 JSON 场景（享受解析失败重试与原文落盘）
    #[test]
    fn shot_cast_is_json_scene() {
        assert!(crate::contract::is_json_scene("shot_cast"));
        // 没有 schema：走 prompt 模式，不会强上 tool calling
        assert!(crate::contract::schema_for("shot_cast").is_none());
    }

    /// 首页灵感：纯文本场景，system/user 段约束成一段中文项目想法，不走 JSON 契约
    #[test]
    fn inspiration_scene_is_plain_text_and_uses_seed_and_angle() {
        crate::skills::init(None);
        assert!(!crate::contract::is_json_scene("inspiration"));
        assert!(crate::contract::schema_for("inspiration").is_none());
        let sys = scene_system("inspiration", &[]);
        assert!(sys.contains("灵感阶段额外要求") && sys.contains("禁止 markdown 代码块"), "{sys}");
        let user = scene_user("inspiration", &json!({
            "seed": "雨夜便利店", "genre": "悬疑", "angle": "悬疑反转", "episode_count": 8
        }));
        assert!(user.contains("雨夜便利店") && user.contains("悬疑反转") && user.contains("悬疑"), "{user}");
        assert_eq!(default_max_tokens("inspiration"), 1500);
    }

    #[test]
    fn character_design_scene_uses_template_segments_and_context() {
        crate::skills::init(None);
        let sys = scene_system("character_design", &[]);
        assert!(sys.contains("【面部特写】") && sys.contains("【三视图】") && sys.contains("【局部细节】"), "{sys}");
        let user = scene_user("character_design", &json!({
            "template_name": "短漫剧-角色设计-特写+三视图+局部细节+文字描述 · 中文",
            "template_short_name": "特写+三视图+局部细节+文字描述",
            "lang": "zh",
            "with_detail": "1",
            "with_bio": "1",
            "character_card": "姓名：林渡\n外貌：短寸黑发，深灰冲锋衣",
            "genre": "悬疑",
            "style": "写实厚涂",
            "world": "双界门",
            "adopted_ref": "front.png",
            "shot_refs": "镜1：雨夜巡查",
            "custom_req": "加左眉旧疤",
            "topic": "选题文本",
            "outline": "大纲文本",
            "script": "剧本文本",
            "storyboard": "分镜文本"
        }));
        for k in [
            "特写+三视图+局部细节+文字描述",
            "姓名：林渡",
            "写实厚涂",
            "双界门",
            "front.png",
            "镜1：雨夜巡查",
            "加左眉旧疤",
            "【文字描述】",
            "选题文本",
            "大纲文本",
            "剧本文本",
            "分镜文本",
        ] {
            assert!(user.contains(k), "character_design 输入缺 {k}");
        }
        assert_eq!(default_max_tokens("character_design"), 12000);
        let parsed = parse_scene(
            "character_design",
            "{\"prompt\":\"特写+三视图\\n【面部特写】x\",\"negative_prompt\":\"水印\",\"detail_cells\":[\"发饰\"]}",
        );
        assert!(scene_parsed_ok("character_design", parsed.as_ref()));
    }

    /// 设置里关掉某阶段技能包：scene_system 只保留 00-common，不出现该阶段方法
    #[test]
    fn scene_system_respects_skill_off() {
        crate::skills::init(None);
        let on = scene_system("script", &[]);
        assert!(on.contains("800-1200"), "默认应注入剧本阶段方法");

        let off = vec!["script".to_string()];
        let cut = scene_system("script", &off);
        assert!(cut.contains("通用铁律"), "禁用阶段方法后通用铁律仍必须注入");
        assert!(!cut.contains("800-1200"), "被禁用的阶段方法不许出现");
        assert!(cut.contains("专属方法已在设置里关闭"), "要明确告知模型本阶段方法已关");

        // 未知 stage 忽略：等于没禁用
        let junk = vec!["no_such_stage".to_string()];
        assert!(scene_system("script", &junk).contains("800-1200"));
    }

    /// 模型粒度切换（纯内存库，不联网）：override 非空覆盖通道行 model；空/空白回落行 model
    #[test]
    fn pick_text_cfg_applies_model_override_and_falls_back_to_row_model() {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        conn.execute_batch(db::SCHEMA).unwrap();
        db::upsert(
            &conn,
            "provider_config",
            &json!({
                "id": "prov_text_a",
                "kind": "text",
                "name": "A通道",
                "base_url": "https://example.invalid/v1",
                "model": "A",
                "models_json": "[\"A\",\"B\"]",
                "enabled": 1,
                "priority": 1
            }),
        )
        .unwrap();
        let store = Db(std::sync::Mutex::new(conn));

        let cfg = pick_text_cfg_in(&store, Some("prov_text_a"), Some("B")).unwrap();
        assert_eq!(cfg.model, "B", "override 非空应覆盖通道行 model");
        let cfg = pick_text_cfg_in(&store, Some("prov_text_a"), None).unwrap();
        assert_eq!(cfg.model, "A", "无 override 应取通道行 model");
        let cfg = pick_text_cfg_in(&store, Some("prov_text_a"), Some("   ")).unwrap();
        assert_eq!(cfg.model, "A", "空白 override 应视为未传");
        let cfg = pick_text_cfg_in(&store, None, Some("B")).unwrap();
        assert_eq!(cfg.model, "B", "自动选通道时 override 同样生效");
    }
}
