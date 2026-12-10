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

fn pick_text_cfg(state: &State<'_, Db>, provider_id: Option<&str>) -> Result<TextCfg, String> {
    let conn = state.0.lock().map_err(|e| format!("数据库锁失败: {e}"))?;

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
        model: row.get("model").and_then(|v| v.as_str()).unwrap_or("").to_string(),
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
        format!("请求失败: {e}")
    }
}

fn scene_system(scene: &str) -> String {
    let mut parts: Vec<String> = vec![
        "你是资深竖屏短剧/漫剧编剧，熟悉前三集抓人、单集 1-2 分钟的节奏与钩子设计。\
所有输出都用简体中文，直接给成品，不要寒暄、不要解释创作思路、不要写“以下是”这类引导语。"
            .to_string(),
    ];

    // 阶段技能包：开源产线方法论蒸馏出的方法与硬性约束（见 resources/skills/）。
    // 单镜返工与整集拆镜共用同一套分镜技能包：约束一字不差，只是范围收窄到一镜。
    let skill = crate::skills::stage_text(if scene == "shot_fix" { "shot" } else { scene });
    if !skill.is_empty() {
        parts.push(format!(
            "以下是本阶段必须遵守的专业方法与硬性约束（阶段技能包），优先级高于你平时的写作习惯：\n{skill}"
        ));
    }

    match scene {
        "setting" => parts.push(
            "设定阶段额外要求：只输出一个 JSON 对象，不要 markdown 代码块，不要注释，不要多余文字。"
                .to_string(),
        ),
        "plan" | "outline" | "script" | "topic" => parts.push(
            "严格按用户消息里给出的结构输出，不增删字段、不换分隔符、不额外加标题或说明段。".to_string(),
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
你在做的是「美术设定板」：一组视角必须共用同一副外观，任何视角都不许改服装、改发型、改配色。"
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
        "topic" => format!(
            "项目：{project}\n题材调性：{genre}\n一句话点子：{brief}\n目标平台：{platform}\n预计集数：{ep_count}\n\n\
请给 3 个可拍性强、成本可控的选题方案。每个方案必须以【剧名】这一行开头，严格按照下列四个字段输出，\
三个方案之间空一行，禁止使用其他任何标题、编号或小标题：\n\
【剧名】≤12 字\n【卖点】≤30 字，一句话说清爽点\n【核心冲突】主角要什么、谁在挡、代价是什么\n【前三集钩子】每集一句话，三句写在同一行用「；」分隔\n"
        ),
        "setting" => format!(
            "选题：{topic}\n题材调性：{genre}\n\n请输出严格 JSON（不要代码块包裹），字段如下：\n\
{{\n  \"world\": \"世界观与规则，200-400 字，必须包含主角金手指的限制条件\",\n\
  \"characters\": [{{\"name\":\"\",\"role\":\"主角/反派/配角\",\"identity\":\"\",\"personality\":\"\",\"appearance\":\"\",\"goal\":\"\"}}],\n\
  \"props\": [{{\"name\":\"\",\"desc\":\"\",\"function\":\"\"}}],\n\
  \"locations\": [{{\"name\":\"\",\"desc\":\"\",\"atmosphere\":\"\"}}]\n}}\n\
人物 4-6 个（至少 1 主角 1 反派），道具 2-4 个，场景 3-5 个。所有字符串用中文。\n\
字段硬约束（这些字段会直接喂给出图与生视频模型，写得含糊就锁不住长相）：\n\
1. appearance 40-70 字，按「年龄段 + 体型 + 发型发色 + 服装版型与颜色 + 脸型或一处五官特征（疤、痣、眉眼走向） + 标志性细节」顺序写死，不写情绪、不写光线、不写角度，不许出现「英俊」「气质出众」「五官精致」这类空话；\n\
2. 主要人物之间必须在年龄、体型、发型、服装主色四项里至少两项不同，不许写出一群同龄同款的人；\n\
3. personality 写 2-3 个能演出来的行为倾向（例：遇事先笑，急了下意识摸后颈），禁止「善良勇敢」这类空标签；\n\
4. identity 一句话写清职业与身份处境（例：跑单三年的外卖骑手），goal 写本季最想拿到什么、愿意付出什么代价；\n\
5. props 的 desc 写外观与材质，function 写它在剧情里干什么；locations 的 desc 写空间与陈设，atmosphere 写主色调、光源与氛围。"
        ),
        "plan" => format!(
            "选题：{topic}\n设定摘要：{setting}\n总集数：{ep_count}\n\n\
请输出整季分集规划，一行一集，严格用竖线分隔四个字段，不要表头、不要编号说明以外的文字：\n\
第N集|标题（≤10字）|本集剧情一句话|本集结尾钩子一句话\n\
第 1 集必须在 15 秒内出现强钩子，每 3 集安排一次反转升级。"
        ),
        "outline" => format!(
            "选题：{topic}\n设定：{setting}\n本集：第 {ep_index} 集《{ep_title}》\n\n\
请输出本集分集大纲，8-14 个节拍，每个节拍一行，以“1. ”“2. ”这样的编号开头，一句一节拍。\n\
要求：开场 3 秒内给冲突，中段至少一次反转，最后一拍必须是悬念钩子。只输出大纲，不要标题不要解释。"
        ),
        "script" => format!(
            "选题：{topic}\n设定：{setting}\n本集：第 {ep_index} 集《{ep_title}》\n大纲：\n{outline}\n\n\
请据此写本集剧本正文，800-1200 字。格式规范：\n\
场景一 地点 · 夜 · 外\n（动作与画面描述单独成行，用括号包住）\n\
角色名（情绪）：台词\n\
要求：台词口语化、有梗，画面感强，结尾停在钩子上。只输出剧本正文。"
        ),
        "shot" => format!(
            "项目：{project}\n题材调性：{genre}\n目标平台：{platform}\n画风前缀：{style_clause}\n\
既有角色设定（格式：姓名｜角色｜身份｜外貌｜性格｜外观锚点。外貌与外观锚点必须原样复用，不得改写）：\n{characters}\n\n本集：第 {ep_index} 集《{ep_title}》\n剧本正文：\n{script}\n\n\
请把上述正文拆成可直接投喂出图与生视频模型的分镜表。只输出一个 JSON 数组（不要代码块包裹、不要解释），每镜一个对象，字段与写法如下：\n\
[{{\n\
  \"index_no\": 1,\n\
  \"scene\": \"场景名，与正文一致\",\n\
  \"shot_size\": \"大远景/远景/全景/中景/近景/特写/大特写 之一\",\n\
  \"camera\": \"固定/推/拉/摇/移/跟/升降 之一（运镜：镜头怎么动）\",\n\
  \"camera_position\": \"平视正面/平视侧面/过肩/主观视角/背面/俯拍/仰拍/低角度/高角度 之一（机位：从哪儿拍；与运镜是两回事，同一镜可以既是过肩又是推）\",\n\
  \"duration_sec\": 5,\n\
  \"description\": \"这一镜发生什么，40-80 字，写清人物动作、表情与情绪变化\",\n\
  \"action\": \"本镜一个连续动作，写成「起手姿态 → 终态」，≤40 字，例：右手撑住桌沿 → 整箱货被掀翻在地\",\n\
  \"emotion\": \"情绪走向「起始 → 结束」，≤20 字，例：强撑镇定 → 崩不住\",\n\
  \"lighting\": \"光位与光线质感，≤30 字，写清主光方向、色温或明暗反差，例：左侧窗外冷白侧逆光，暗部压深\",\n\
  \"scene_note\": \"本镜补充陈设，≤40 字，只写这一镜特有的道具/环境细节；没有就留空字符串\",\n\
  \"cast_state\": [{{\"id\": \"角色 id 或姓名\", \"state\": \"本镜造型状态，≤40 字，例：外套湿透贴身、袖口卷起\"}}],\n\
  \"dialogue\": \"本镜台词，格式「角色：台词」，多人用 —— 分隔；无台词留空字符串\",\n\
  \"image_prompt\": \"出图提示词，110-190 字，依次写全：主体人物（姓名+外观锚点原句+本镜表情）、造型状态、动作姿态、环境与背景细节、光线与氛围、景别与机位（用 camera_position 的词，不要写运镜）、画风关键词。每一镜独立成句，不得指代其他镜头\",\n\
  \"video_prompt\": \"生视频提示词，60-120 字，依次写清：镜头如何运动（推/拉/摇/移/跟的方向与速度）、人物动作的起始与结束状态、物理细节（衣角发丝、光影流动、尘土水花）、情绪走向；不要出现文字、字幕、水印、分屏与多机位切换\"\n\
}}]\n\n\
硬性约束：\n\
1. duration_sec 夹在 1.5-8 秒；一个连续动作超过 8 秒必须拆成两镜，不要用一个长镜头糊过去；\n\
2. 必须恰好输出 {shot_count} 镜，index_no 从 1 连续编号到 {shot_count}，不多一个也不少一个；全片时长总和控制在 55-75 秒；\n\
3. 每镜只写一个连续动作，人物名与「既有角色设定」一致；\n\
4. 出场角色的外观锚点原句必须逐字出现在 image_prompt 里（姓名之后紧跟），发型、体型、脸型、服装主色、标志性特征一个字都不许改、不许缩写、不许同义替换；同一角色跨镜的锚点文字必须完全相同；该角色没有锚点时，就按外貌字段原样复用；\n\
5. image_prompt 与 video_prompt 必须能脱离上下文单独使用，两段都要写满，不允许互相引用，也不允许只写一句概括；\n\
6. 台词镜头在 image_prompt 里要写清口型状态与表情，在 video_prompt 里要写清说话动作；\n\
7. camera_position、action、emotion、lighting 每一镜都必须写，不许留空、不许写「无」「同上」；cast_state 只写本镜出场且造型有变化的角色，没有造型变化就输出空数组；\n\
8. camera 只写运镜、camera_position 只写机位，两者不许互相顶替（不许把「推」写进 camera_position，也不许把「过肩」写进 camera）；\n\
9. 输出前自检：JSON 合法（引号、逗号、括号），且数组条数正好等于 {shot_count}，只输出数组本身。"
        ),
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
                "项目画风：{style_clause}\n本镜：第 {idx} 镜｜{size}｜{camera}｜{dur} 秒\n\
画面描述：{desc}\n台词：{line}\n\
前后镜剧情（只帮你理解上下文，不许写进提示词，更不许指代前后镜）：{ctx}\n\
出场角色（格式：姓名｜外观锚点。锚点原句必须逐字写进出图提示词）：\n{characters}\n\
原出图提示词：{old_img}\n原生视频提示词：{old_vid}\n{bad_clause}\n\
请重写这一镜的两段提示词，只输出一个 JSON 对象（不要代码块包裹、不要任何解释）：\n\
{{\n\
  \"image_prompt\": \"出图提示词，110-190 字，依次写全：主体人物（姓名+外观锚点原句+本镜表情）、动作姿态、环境与背景细节、光线与氛围、景别与机位、画风关键词\",\n\
  \"video_prompt\": \"生视频提示词，60-120 字，依次写清：镜头如何运动（推/拉/摇/移/跟的方向与速度）、人物动作的起始与结束状态、物理细节（衣角发丝、光影流动、尘土水花）、情绪走向\",\n\
  \"note\": \"一句话说明这次改了什么\"\n\
}}\n\n\
硬性约束：\n\
1. 镜头内容以「画面描述」为准，不许改人物、不许改景别与机位、不许增删剧情；\n\
2. 出场角色的外观锚点原句必须逐字出现在 image_prompt 里（姓名之后紧跟），发型、体型、脸型、服装主色、标志性特征一个字都不许改、不许缩写、不许同义替换；该角色没有锚点时按外貌字段原样复用；\n\
3. 两段提示词都必须能脱离上下文单独使用，不许出现「同上」「如前」「见上」「保持一致」这类跨镜指代；\n\
4. image_prompt 只写单张单视角，不许出现三视图、多视角拼版、分屏、画中画、九宫格这类多视图词；\n\
5. 简体中文，不许出现英文单词、emoji、参考图路径、规则编号与返工备注；\n\
6. 不许用「精致」「高级感」「氛围感」「质感拉满」这类空泛形容词充数；\n\
7. 有台词的镜头：image_prompt 写清口型状态与表情，video_prompt 写清说话动作；\n\
8. video_prompt 里不要出现文字、字幕、水印、分屏与多机位切换；\n\
9. 字数区间是硬指标，差五个字以内都算不合格；输出前自查 JSON 合法。"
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
            // 角色比道具/场景多一层风险：脸和身材跨视角最容易漂，单独加两条硬约束。
            let (extra, check_no) = if kind.trim() == "character" {
                (
                    "\n11. 角色专属：anchor 里必须写死年龄段（例「二十七八岁」）、体型（例「偏瘦、肩窄」）与一处脸型或五官特征（例「窄长脸、左眉尾旧疤」），后面每个视角都靠它复述同一张脸；\
                     \n12. 角色专属：全部视角同一张脸、同一副身材，禁止换脸；禁止美颜滤镜、磨皮精修、网红脸与过度对称的建模感五官，皮肤要有毛孔、瑕疵与真实纹路，不要把角色画成十八岁。",
                    12,
                )
            } else {
                ("", 10)
            };
            let anchor_hint = if kind.trim() == "character" {
                "；角色必须含年龄段、体型与一处脸型或五官特征"
            } else {
                ""
            };
            format!(
                "资产类型：{kind_label}（{kind}）\n资产名称：{aname}\n既有描述：{adesc}\n项目画风：{style_clause}\n世界观与设定：{world}\n本集引用该资产的镜头：\n{refs}\n\n\
请为这个资产做一张多视角美术设定板，目标是让后续每一次出图都锁死同一副外观。只输出一个 JSON 对象（不要代码块包裹、不要解释）：\n\
{{\n  \"anchor\": \"一致性锚点：把不可变的外观压成一句话，40-70 字，按「主体+发型/材质+服装/结构+主色+标志性特征」顺序写死，不写角度、不写光线、不写情绪{anchor_hint}\",\n  \"views\": [{{\"key\": \"视角键\", \"label\": \"中文视角名\", \"prompt\": \"该视角的出图提示词，160-300 字，七段式\"}}]\n}}\n\n\
视角规划：{plan}\n\n\
每条 prompt 的七段结构（顺序固定，缺段即不合格）：\n\
① 主体：谁/什么东西，一句点明；\n\
② 锁定词：anchor 原句逐字复制；\n\
③ 视角姿态：本视角独有的朝向与身体状态（正面站姿 / 45 度侧身 / 背面 / 面部 / 局部特写）；\n\
④ 取景构图：景别、主体在画幅中的占比、居中、头顶与脚底留白、不裁切；\n\
⑤ 背景光位：设定板纯中性灰背景，或该资产固定场景的可见陈设，加主光方向与冷暖明暗；\n\
⑥ 材质质感：面料、金属、木纹、磨损、反光、缝线的具体质感；\n\
⑦ 画风与排除项：统一画风词收尾（项目画风为「{style_clause}」时按此写），并跟一句无文字、无水印、无品牌标识、单张单视角。\n\n\
硬性约束：\n\
1. views 的条数与 key 必须严格按视角规划，不多不少，顺序也一致；\n\
2. 每个 prompt 必须以 anchor 的原句逐字开头，只在其后追加该视角独有的角度、景别、姿态与取景描述，禁止改写 anchor 里的任何外观细节；\n\
3. 一张图只画一个视角：禁止三视图、多视角拼版、分屏、画中画，禁止同一画面出现同一主体的两个姿态；\n\
4. 同一资产的所有视角共用同一套服装、材质、配色、标志物，禁止在某个视角里换衣服、换发型、换颜色、换体型；\n\
5. 面部与细节视角只放大既有设计，禁止新增纹身、花纹、配饰、补丁等设定外元素；\n\
6. 每个 prompt 都要能脱离上下文单独投喂出图模型，不出现「同上」「同前」「见其他视角」「保持一致」这类指代；\n\
7. 设定板是静帧：不写情绪、不写台词、不写剧情冲突，表情统一中性，不写推拉摇移等镜头运动；\n\
8. 全部用简体中文，除 key 外不要出现英文单词与 emoji（logo、OK 这类缩写也要写成中文），不要形容词堆砌（「精致」「高级感」这类空话一律不许），质感必须落到具体名词；\n\
9. 每条 prompt 控制在 160-300 字：超过 300 字先砍形容词与重复限定，不许削减七段中的任何一段。{extra}\n\
{check_no}. 输出前自检：JSON 合法、views 条数等于规划、每条 prompt 都以 anchor 开头且长度落在 160-300 字，只输出对象本身。"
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
        .map_err(|e| (0u16, format!("请求失败：{e}")))?;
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
        "shot" => extract_json_array(text).map(Value::Array),
        "setting" | "asset" | "shot_fix" => extract_json(text),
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
    inputs: Value,
    on_event: Channel<Value>,
) -> Result<Value, String> {
    let cfg = pick_text_cfg(&state, provider_id.as_deref())?;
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
        "asset" => 12000,
        "script" => 8000,
        // 规划要在推理模型上跑：实测 4000 会在第 3 集前后被 length 截断，
        // 而且模型常先写英文草稿再给正文，预算必须按「草稿 + 正文」一起给。
        "plan" => 10000,
        "outline" | "topic" => 4000,
        "video" => 3500,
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
        .unwrap_or(if scene == "setting" || scene == "shot" || scene == "shot_fix" || scene == "asset" { 0.6 } else { 0.85 });
    let default_max = default_max_tokens(scene);
    let max_tokens = inputs
        .get("max_tokens")
        .and_then(|v| v.as_u64())
        .unwrap_or(default_max)
        .clamp(512, 20000);

    // 需要严格 JSON 的阶段：解析失败会自动纠正重试一次，且失败时把原始返回落盘。
    let json_scene = matches!(scene, "setting" | "shot" | "shot_fix" | "asset");

    let started = Instant::now();
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(900))
        .build()
        .map_err(|e| e.to_string())?;

    // ---- 三级契约链：tool calling → response_format.json_object → 纯 prompt ----
    // 只对 JSON 场景尝试前两级；文本场景（plan/outline/script）直接走 prompt，避免破坏既有解析器。
    let schema = crate::contract::schema_for(scene);
    let base_payload = json!({
        "model": cfg.model.clone(),
        "messages": [
            {"role": "system", "content": scene_system(scene)},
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
                        "description": scene_system(scene),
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
                return Err(format!("上游 HTTP {code}：{body}"));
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
                "function": {"name": format!("emit_{scene}"), "description": scene_system(scene), "parameters": sc}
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

    if scene == "setting" {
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
        let anchor = sheet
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
        out["asset_sheet"] = json!({ "anchor": anchor, "views": Value::Array(views) });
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
    pick_text_cfg(state, None).is_ok()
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
}
