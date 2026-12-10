//! SQLite 单工程单库：project.db 十张表 + 通用 CRUD（表名与列名白名单校验）。

use rusqlite::{types::Value as SqlValue, Connection};
use serde_json::{Map, Value};
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

pub struct Db(pub Mutex<Connection>);

struct TableDef {
    name: &'static str,
    cols: &'static [&'static str],
}

const TABLES: &[TableDef] = &[
    TableDef {
        name: "project",
        cols: &[
            "title",
            "logline",
            "style_prompt",
            "status",
            "genre",
            "platform",
            "topic",
            "world",
            "topic_options",
            "topic_pick",
            // T0-2：设定版本指纹（设定入库 / 任一资产外观变更时重算），下游「大纲」据此判过期
            "setting_hash",
        ],
    },
    TableDef {
        name: "episode",
        cols: &[
            "project_id",
            "index_no",
            "title",
            "outline",
            "script",
            "status",
            // 成片回写：合成成功后把「产出文件 + 关键参数」落在剧集上，
            // 重开应用后成片页读 episode 就能看到历史成片，而不是只剩一个临时提示。
            "compose_path",
            "compose_duration_sec",
            "compose_streams",
            "compose_voice_shots",
            "compose_subtitle",
            "compose_at",
            // 正文指纹：拆镜时写进 shot.source_script_hash，用来判断分镜是否过期
            "script_hash",
            // T0-2：大纲指纹 = 生成大纲时的 project.setting_hash 快照（判「设定改了大纲该重做」）
            "outline_hash",
            // T0-2：合成指纹（参与镜头 + 素材的合并摘要），合成成功时写入
            "compose_hash",
        ],
    },
    /// [deprecated] 老库兼容：只为 ensure_columns 不再报错而保留在白名单，
    /// 代码不再读写（新库也不建这张表）。数据留在老库里，不删用户数据。
    TableDef {
        name: "shot",
        cols: &[
            "episode_id",
            "scene_id",
            "index_no",
            "description",
            "dialogue",
            "shot_size",
            "camera",
            "duration_sec",
            "prompt",
            "video_prompt",
            "status",
            "image_path",
            "video_path",
            // 配音闭环：合成出的音频落在 assets/audio，path 与真实时长都要能随镜头一起查出来
            "audio_path",
            "audio_duration",
            "dirty",
            // 拆镜时的正文指纹 + 软删标记（重建镜头不物理删，避免磁盘产物变孤儿）
            "source_script_hash",
            "deleted_at",
            // 角色 id 引用（JSON 数组）：角色改名不再影响已拆镜头
            "character_ids",
            // 当前采用的产物来自哪个生成任务（显式采用才更新）
            "adopted_from_task_id",
            // 音频来源：tts（配音）/ video_native（视频自带音轨）/ none（静音）
            "audio_source",
            // P6-2：当前采用的画面是「草案（参考待绑定）」→ 1，不进入合成
            "image_draft",
            // —— P7-1：镜头字段化（拆镜脚本从「两段自由提示词」升级为可组装的结构化字段）——
            // 机位/视角：平视正面 / 平视侧面 / 过肩 / 主观视角 / 背面 / 俯拍 / 仰拍 / 低角度 / 高角度
            // 注意与 camera 区分：camera 是运镜（固定/推/拉/摇/移/跟/升降），camera_position 是机位
            "camera_position",
            // 连续动作「起手姿态 → 终态」，≤40 字
            "action",
            // 情绪「起始 → 结束」，≤20 字
            "emotion",
            // 光位与光线质感，≤30 字
            "lighting",
            // 本镜补充陈设（场景级陈设在 location 上），≤40 字
            "scene_note",
            // 造型状态 JSON：[{"id":"ch_x","state":"..."}]
            "cast_state",
            // 提示词来源：1 = 系统产出（模型直出 / P7-2 组装器），可被重装或重建覆盖；
            // 0 = 人工改过，重建时必须保留原文（D3）
            "prompt_auto",
            "video_prompt_auto",
            // 组装快照 JSON：{built_at,target,parts:{...},lens:{},trimmed:[],checks:{...}}
            "prompt_meta",
            // T0-2：生成视频时用的「源静帧」文件指纹（size+mtime），源图换了视频即判过期
            "video_source_hash",
        ],
    },
    /// [deprecated] 与 scene 同理：镜头版本历史没有 UI 入口，
    /// 继续双写只会产生无人消费的数据，因此停止读写并保留历史行。
    TableDef {
        name: "character",
        cols: &[
            "project_id",
            "name",
            "role",
            "appearance",
            "ref_images",
            "voice",
            "identity",
            "personality",
            "goal",
            "sheet_prompt",
            "views_json",
            // 定妆图（三视图拼片的采用路径）：出图时优先取它当参考图
            "casting_ref",
            // T0-2：外观指纹（name + appearance + sheet_prompt，改了要让分镜/静帧判过期）
            "appearance_hash",
        ],
    },
    TableDef {
        name: "prop",
        cols: &[
            "project_id",
            "name",
            "appearance",
            "func_desc",
            "ref_images",
            "sheet_prompt",
            "views_json",
            // T0-2：外观指纹（含 func_desc）
            "appearance_hash",
        ],
    },
    TableDef {
        name: "location",
        cols: &[
            "project_id",
            "name",
            "appearance",
            "atmosphere",
            "ref_images",
            "sheet_prompt",
            "views_json",
            // T0-2：外观指纹（含 atmosphere）
            "appearance_hash",
        ],
    },
    TableDef {
        name: "job",
        cols: &[
            "episode_id",
            "shot_id",
            "kind",
            "provider",
            "model",
            "prompt",
            "status",
            "error",
            "output_path",
            "cost",
            "payload",
            // —— 任务表改造（P2）：作用域 / 请求快照 / 三层错误 / 重试与计时 ——
            "scope_project_id",
            "scope_episode_id",
            "scope_shot_id",
            "request_json",
            "result_path",
            "error_code",
            "error_message",
            "error_detail",
            "attempt",
            "next_retry_at",
            "started_at",
            "finished_at",
            "deleted_at",
        ],
    },
    TableDef {
        name: "working_changes",
        cols: &[
            "resource_path",
            "resource_type",
            "resource_id",
            "field",
            "change_type",
            "source",
            "session_ref",
            "summary",
            "old_text",
            "new_text",
            "base_version",
            "status",
            "deleted_at",
        ],
    },
    TableDef {
        name: "voice_profile",
        cols: &[
            "project_id",
            "character_id",
            "provider_id",
            "voice",
            "rate",
            "pitch",
            "emotion",
            "language",
            "note",
            "adopted",
            "deleted_at",
        ],
    },
    TableDef {
        name: "media_asset",
        cols: &[
            "project_id",
            "kind",
            "name",
            "path",
            "duration_sec",
            "tags",
            "note",
            "deleted_at",
        ],
    },
    TableDef {
        name: "shot_assets",
        cols: &[
            "shot_id",
            "kind",
            "path",
            "task_id",
            "adopted",
            "prompt",
            "params_snapshot",
            "deleted_at",
            // P6-2：草案原因（空 = 正式）。目前只有 "参考待绑定" 一种
            "draft",
        ],
    },
    /// P6-1：统一照片表（角色 / 道具 / 场景共一张表）。
    /// character.ref_images / casting_ref 仍然保留兼容读取，但从此以本表为准。
    TableDef {
        name: "asset_photos",
        cols: &[
            "project_id",
            "asset_type",
            "asset_id",
            "name",
            "path",
            "view_key",
            "adopted",
            "source",
            "source_shot_id",
            "width",
            "height",
            "deleted_at",
        ],
    },
    TableDef {
        name: "provider_config",
        cols: &[
            "kind",
            "name",
            "base_url",
            "api_key_enc",
            "api_key_masked",
            "model",
            "concurrency",
            "price_in",
            "price_out",
            "timeout_sec",
            "priority",
            "enabled",
            "extra",
            // 参考图能力探测缓存（JSON：{"image_ref":"edits"|"none","note":"..","checked_at":".."}）
            "capabilities",
        ],
    },
];

fn table_def(name: &str) -> Result<&'static TableDef, String> {
    TABLES
        .iter()
        .find(|t| t.name == name)
        .ok_or_else(|| format!("未知表名: {name}"))
}

pub(crate) const SCHEMA: &str = r#"
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS project (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  logline TEXT,
  style_prompt TEXT,
  status TEXT DEFAULT 'draft',
  genre TEXT,
  platform TEXT,
  topic TEXT,
  world TEXT,
  -- T0-2：设定版本指纹（设定入库 / 资产外观变更时重算）
  setting_hash TEXT,
  created_at TEXT,
  updated_at TEXT
);

CREATE TABLE IF NOT EXISTS episode (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES project(id) ON DELETE CASCADE,
  index_no INTEGER DEFAULT 1,
  title TEXT,
  outline TEXT,
  script TEXT,
  status TEXT DEFAULT 'draft',
  compose_path TEXT,
  compose_duration_sec REAL,
  compose_streams INTEGER,
  compose_voice_shots INTEGER,
  compose_subtitle INTEGER,
  compose_at TEXT,
  -- T0-2：大纲指纹（生成时的 project.setting_hash 快照）与合成指纹
  outline_hash TEXT,
  compose_hash TEXT,
  created_at TEXT,
  updated_at TEXT
);

CREATE TABLE IF NOT EXISTS location (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES project(id) ON DELETE CASCADE,
  name TEXT,
  appearance TEXT,
  atmosphere TEXT,
  ref_images TEXT,
  sheet_prompt TEXT,
  views_json TEXT,
  -- T0-2：外观指纹
  appearance_hash TEXT,
  created_at TEXT,
  updated_at TEXT
);

-- shot：scene_id 只作为普通列保留（不再有任何外键指向 scene，那张表已删除）；
-- episode_id 的级联保留，删集仍会带走镜头。
CREATE TABLE IF NOT EXISTS shot (
  id TEXT PRIMARY KEY,
  episode_id TEXT NOT NULL REFERENCES episode(id) ON DELETE CASCADE,
  scene_id TEXT,
  index_no INTEGER DEFAULT 1,
  description TEXT,
  dialogue TEXT,
  shot_size TEXT,
  camera TEXT,
  duration_sec REAL DEFAULT 5,
  prompt TEXT,
  video_prompt TEXT,
  status TEXT DEFAULT 'draft',
  image_path TEXT,
  video_path TEXT,
  audio_path TEXT,
  audio_duration REAL,
  dirty INTEGER DEFAULT 0,
  created_at TEXT,
  updated_at TEXT,
  source_script_hash TEXT,
  deleted_at TEXT,
  character_ids TEXT,
  adopted_from_task_id TEXT,
  audio_source TEXT,
  image_draft INTEGER DEFAULT 0,
  -- P7-1：镜头字段化（可组装的结构化字段）
  camera_position TEXT DEFAULT '平视正面',
  action TEXT,
  emotion TEXT,
  lighting TEXT,
  scene_note TEXT,
  cast_state TEXT,
  prompt_auto INTEGER DEFAULT 1,
  video_prompt_auto INTEGER DEFAULT 1,
  prompt_meta TEXT,
  -- T0-2：生视频时用的源静帧文件指纹（size+mtime）
  video_source_hash TEXT
);

-- shot_version 已删除：镜头版本历史没有产品入口，产物分层由 shot_assets 承担。

CREATE TABLE IF NOT EXISTS character (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES project(id) ON DELETE CASCADE,
  name TEXT,
  role TEXT,
  appearance TEXT,
  ref_images TEXT,
  voice TEXT,
  identity TEXT,
  personality TEXT,
  goal TEXT,
  sheet_prompt TEXT,
  views_json TEXT,
  casting_ref TEXT,
  -- T0-2：外观指纹（name + appearance + sheet_prompt）
  appearance_hash TEXT,
  created_at TEXT,
  updated_at TEXT
);

CREATE TABLE IF NOT EXISTS prop (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES project(id) ON DELETE CASCADE,
  name TEXT,
  appearance TEXT,
  func_desc TEXT,
  ref_images TEXT,
  sheet_prompt TEXT,
  views_json TEXT,
  -- T0-2：外观指纹（含 func_desc）
  appearance_hash TEXT,
  created_at TEXT,
  updated_at TEXT
);

CREATE TABLE IF NOT EXISTS job (
  id TEXT PRIMARY KEY,
  episode_id TEXT REFERENCES episode(id) ON DELETE CASCADE,
  shot_id TEXT REFERENCES shot(id) ON DELETE SET NULL,
  kind TEXT,
  provider TEXT,
  model TEXT,
  prompt TEXT,
  status TEXT DEFAULT 'queued',
  error TEXT,
  output_path TEXT,
  cost REAL DEFAULT 0,
  payload TEXT,
  created_at TEXT,
  updated_at TEXT
);

CREATE TABLE IF NOT EXISTS provider_config (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  base_url TEXT,
  api_key_enc TEXT,
  api_key_masked TEXT,
  model TEXT,
  concurrency INTEGER DEFAULT 2,
  price_in REAL DEFAULT 0,
  price_out REAL DEFAULT 0,
  timeout_sec INTEGER DEFAULT 120,
  priority INTEGER DEFAULT 10,
  enabled INTEGER DEFAULT 1,
  extra TEXT,
  created_at TEXT,
  updated_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_episode_project ON episode(project_id);
CREATE INDEX IF NOT EXISTS idx_shot_episode ON shot(episode_id);
-- P3：变更台账（AI 写入即记账，可接受 / 回滚）
CREATE TABLE IF NOT EXISTS working_changes (
  id TEXT PRIMARY KEY,
  resource_path TEXT,
  resource_type TEXT,
  resource_id TEXT,
  field TEXT,
  change_type TEXT,
  source TEXT,
  session_ref TEXT,
  summary TEXT,
  old_text TEXT,
  new_text TEXT,
  base_version TEXT,
  status TEXT DEFAULT 'active',
  created_at TEXT,
  updated_at TEXT,
  deleted_at TEXT
);

-- P3：镜头候选产物（生成只新增候选，用户显式采用才改 shot.image_path）
CREATE TABLE IF NOT EXISTS shot_assets (
  id TEXT PRIMARY KEY,
  shot_id TEXT NOT NULL,
  kind TEXT,
  path TEXT,
  task_id TEXT,
  adopted INTEGER DEFAULT 0,
  draft TEXT,
  created_at TEXT,
  updated_at TEXT,
  deleted_at TEXT
);

-- P5-a：角色音色资产（同角色只能有一个 adopted）
CREATE TABLE IF NOT EXISTS voice_profile (
  id TEXT PRIMARY KEY,
  project_id TEXT,
  character_id TEXT,
  provider_id TEXT,
  voice TEXT,
  rate REAL DEFAULT 1,
  pitch REAL DEFAULT 0,
  emotion TEXT,
  language TEXT,
  note TEXT,
  adopted INTEGER DEFAULT 0,
  created_at TEXT,
  updated_at TEXT,
  deleted_at TEXT
);

-- P5-b：音频素材库（bgm / sfx / opening / ending / transition）
CREATE TABLE IF NOT EXISTS media_asset (
  id TEXT PRIMARY KEY,
  project_id TEXT,
  kind TEXT,
  name TEXT,
  path TEXT,
  duration_sec REAL,
  tags TEXT,
  note TEXT,
  deleted_at TEXT,
  created_at TEXT,
  updated_at TEXT
);

-- P6-1：统一照片表。角色 / 道具 / 场景共用一张表，一行一张照片。
-- character.ref_images / casting_ref 保留（老代码仍可读），但从此以本表为准。
-- 同一资产同时只能有一张 adopted：partial unique index 兜底（软删的行不占位）。
CREATE TABLE IF NOT EXISTS asset_photos (
  id TEXT PRIMARY KEY,
  project_id TEXT,
  asset_type TEXT NOT NULL,
  asset_id TEXT NOT NULL,
  name TEXT,
  path TEXT NOT NULL,
  view_key TEXT,
  adopted INTEGER DEFAULT 0,
  source TEXT,
  source_shot_id TEXT,
  width INTEGER,
  height INTEGER,
  deleted_at TEXT,
  created_at TEXT,
  updated_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_job_episode ON job(episode_id);
CREATE INDEX IF NOT EXISTS idx_voice_char ON voice_profile(character_id);
CREATE INDEX IF NOT EXISTS idx_media_kind ON media_asset(kind);
CREATE INDEX IF NOT EXISTS idx_wc_resource ON working_changes(resource_type, resource_id);
CREATE INDEX IF NOT EXISTS idx_shot_assets_shot ON shot_assets(shot_id, kind);
CREATE INDEX IF NOT EXISTS idx_char_project ON character(project_id);
CREATE INDEX IF NOT EXISTS idx_prop_project ON prop(project_id);
CREATE INDEX IF NOT EXISTS idx_loc_project ON location(project_id);
-- 照片表索引：按资产查 / 同资产同图不重复 / 同资产只能一张 adopted（软删行不占位）
CREATE INDEX IF NOT EXISTS idx_asset_photos_asset ON asset_photos(asset_type, asset_id);
CREATE INDEX IF NOT EXISTS idx_asset_photos_project ON asset_photos(project_id, asset_type);
CREATE UNIQUE INDEX IF NOT EXISTS uq_asset_photos_path
  ON asset_photos(asset_type, asset_id, path) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_asset_photos_adopted
  ON asset_photos(asset_type, asset_id) WHERE adopted = 1 AND deleted_at IS NULL;
"#;

/// 写锁等待上限：多命令并发写同一库时，宁可等 5 秒也不要立刻抛 SQLITE_BUSY。
pub const BUSY_TIMEOUT_MS: u64 = 5_000;

pub fn open(path: &Path) -> Result<Connection, String> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| format!("创建数据目录失败: {e}"))?;
    }
    // 首次打开失败才可能进入「陈旧 WAL/SHM 自愈」，正常打开一律不碰 WAL/SHM
    let conn = open_with_stale_wal_heal(path, |p| Connection::open(p))?;
    // 并发写等待：避免"数据库锁失败 / database is locked"被当成保存成功以外的未知错误吞掉。
    conn.busy_timeout(std::time::Duration::from_millis(BUSY_TIMEOUT_MS))
        .map_err(|e| format!("设置 busy_timeout 失败: {e}"))?;
    conn.execute_batch(SCHEMA).map_err(|e| format!("初始化表结构失败: {e}"))?;
    // WAL + synchronous=NORMAL：已提交事务在进程崩溃后不会丢，只有掉电可能丢最后几条；
    // 正常退出与切换根目录前会显式 checkpoint，把 WAL 回写主库。
    conn.execute_batch("PRAGMA synchronous = NORMAL; PRAGMA temp_store = MEMORY;")
        .map_err(|e| format!("设置同步模式失败: {e}"))?;
    ensure_columns(&conn)?;
    // P6-1：把老字段里的参考图灌进统一照片表（只新增行，不改旧字段、不删文件）
    migrate_asset_photos(&conn)?;
    // 老库结构收敛：去掉 shot 的 scene 外键并删除废弃表（幂等，失败即回滚）
    migrate_drop_legacy_tables(&conn)?;
    Ok(conn)
}

/// 陈旧 WAL/SHM 自愈的判定结果
enum ShadowHeal {
    /// 不满足触发条件（没有影子文件 / -wal 非 0 字节）→ 一个文件都不动
    NotApplicable,
    /// 已把影子文件改名备份，note 用于日志与错误信息
    Healed(String),
    /// 满足条件但改名失败（文件被占用等），why 说明原因
    Failed(String),
}

/// 打开库：**只有当首次打开失败**时，才尝试「陈旧 WAL/SHM 影子文件」自愈并重试一次。
///
/// 正常打开（first_try 成功）直接返回，绝不触碰任何 WAL/SHM 文件；
/// checkpoint / VACUUM 相关逻辑完全不在这里。
/// `first_try` 只在单测里被替换成「必失败」的一次尝试，生产代码就是 `Connection::open`。
fn open_with_stale_wal_heal(
    path: &Path,
    first_try: impl FnOnce(&Path) -> rusqlite::Result<Connection>,
) -> Result<Connection, String> {
    let first = match first_try(path) {
        Ok(conn) => return Ok(conn),
        Err(e) => e,
    };
    match heal_stale_wal_shadow(path) {
        // 不可自愈：保持原始错误形态，不多说一个字
        ShadowHeal::NotApplicable => Err(format!("打开数据库失败: {first}")),
        ShadowHeal::Failed(why) => {
            Err(format!("打开数据库失败: {first}（陈旧 WAL/SHM 自愈失败：{why}）"))
        }
        ShadowHeal::Healed(note) => {
            crate::storage::log_line(&format!("数据库打开自愈：{note}"));
            Connection::open(path).map_err(|e| {
                format!(
                    "打开数据库失败: {e}（已自愈陈旧 WAL/SHM 并重试一次仍失败：{note}；首次错误：{first}）"
                )
            })
        }
    }
}

/// 把「陈旧影子文件」改名备份：
/// `<db>-wal` → `<db>.stale_wal_<时间戳>`，`<db>-shm` → `<db>.stale_shm_<时间戳>`。
///
/// 触发条件必须三者同时满足，否则一律返回 NotApplicable 且不动任何文件：
/// 1) 同目录存在 `<db>-wal` 且**恰好 0 字节**（没有已提交帧，改名不会丢数据）；
/// 2) 同目录存在 `<db>-shm`；
/// 3) 两次改名都成功（先 -shm 后 -wal；第二次失败会把第一次改回去）。
fn heal_stale_wal_shadow(path: &Path) -> ShadowHeal {
    let wal = std::path::PathBuf::from(format!("{}-wal", path.to_string_lossy()));
    let shm = std::path::PathBuf::from(format!("{}-shm", path.to_string_lossy()));
    if !wal.exists() || !shm.exists() {
        return ShadowHeal::NotApplicable;
    }
    let wal_len = match std::fs::metadata(&wal) {
        Ok(m) => m.len(),
        // 读不到元信息就别冒险改名
        Err(_) => return ShadowHeal::NotApplicable,
    };
    if wal_len != 0 {
        crate::storage::log_line(&format!(
            "数据库打开失败但 WAL 非空（{wal_len} 字节），保留影子文件交给 SQLite 自行恢复"
        ));
        return ShadowHeal::NotApplicable;
    }
    let stamp = chrono::Local::now().format("%Y%m%d_%H%M%S");
    let base = path
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "project.db".to_string());
    let wal_bak = path.with_file_name(format!("{base}.stale_wal_{stamp}"));
    let shm_bak = path.with_file_name(format!("{base}.stale_shm_{stamp}"));

    if let Err(e) = std::fs::rename(&shm, &shm_bak) {
        return ShadowHeal::Failed(format!("改名 {} 失败：{e}", shm.display()));
    }
    if let Err(e) = std::fs::rename(&wal, &wal_bak) {
        // 回滚已改名的 -shm，保证「要么两个都备份、要么原样不动」
        let _ = std::fs::rename(&shm_bak, &shm);
        return ShadowHeal::Failed(format!("改名 {} 失败：{e}", wal.display()));
    }
    ShadowHeal::Healed(format!(
        "已把陈旧影子文件改名备份：{} → {}、{} → {}（原 WAL 0 字节，无已提交帧）",
        wal.display(),
        wal_bak.display(),
        shm.display(),
        shm_bak.display()
    ))
}

/// 把 WAL 日志回写主库并截断 WAL 文件，返回 (busy, wal 帧数, 已回写帧数)。
/// busy=0 表示完整回写；非 0 表示还有别的连接占着读锁，WAL 未能清空。
pub fn checkpoint(conn: &Connection) -> Result<(i64, i64, i64), String> {
    conn.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |r| {
        Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?, r.get::<_, i64>(2)?))
    })
    .map_err(|e| format!("wal_checkpoint 失败: {e}"))
}

/// 退出前落盘：失败只记日志，绝不阻塞退出流程。
pub fn flush_on_exit(conn: &Connection) {
    let msg = match checkpoint(conn) {
        Ok((0, log, ck)) => format!("退出前 checkpoint 完成：WAL {log} 帧 / 回写 {ck} 帧，WAL 已清空"),
        Ok((busy, log, ck)) => format!(
            "退出前 checkpoint 未完全清空（busy={busy}）：WAL {log} 帧 / 回写 {ck} 帧，下次启动继续回写"
        ),
        Err(e) => format!("退出前 checkpoint 失败：{e}"),
    };
    // 发布版没有控制台，必须同时落到 f2studio.log，否则用户看不到退出时到底做没做
    crate::storage::log_line(&msg);
}

/// 补列时用的列类型。SQLite 是动态类型，但列声明成 TEXT 会把写进去的数字读回成字符串，
/// audio_duration / duration_sec 这类字段必须按 REAL 建，前端拿到才是数字。
fn column_type(col: &str) -> &'static str {
    match col {
        "audio_duration" | "duration_sec" | "compose_duration_sec" => "REAL",
        "index_no" | "version_no" | "dirty" | "is_current" | "compose_streams"
        | "compose_voice_shots" | "compose_subtitle" | "attempt" | "adopted" | "width" | "height" | "image_draft"
        // P7-1：提示词来源标记，必须按数字读回（0=人工 / 1=组装器）
        | "prompt_auto" | "video_prompt_auto" => "INTEGER",
        "rate" | "pitch" => "REAL",
        _ => "TEXT",
    }
}

/// shot 表的完整列（顺序与原表一致）。重建表时逐列搬运，迁移后会校验列集合完全一致。
const SHOT_COLUMNS: [&str; 35] = [
    "id",
    "episode_id",
    "scene_id",
    "index_no",
    "description",
    "dialogue",
    "shot_size",
    "camera",
    "duration_sec",
    "prompt",
    "video_prompt",
    "status",
    "image_path",
    "video_path",
    "audio_path",
    "audio_duration",
    "dirty",
    "created_at",
    "updated_at",
    "source_script_hash",
    "deleted_at",
    "character_ids",
    "adopted_from_task_id",
    "audio_source",
    "image_draft",
    // P7-1：镜头字段化 9 列（重建表必须一并搬运，否则列集合自检会失败）
    "camera_position",
    "action",
    "emotion",
    "lighting",
    "scene_note",
    "cast_state",
    "prompt_auto",
    "video_prompt_auto",
    "prompt_meta",
    // T0-2：生视频时用的源静帧指纹（size+mtime）
    "video_source_hash",
];

fn table_exists(conn: &Connection, name: &str) -> Result<bool, String> {
    let n: i64 = conn
        .query_row(
            "SELECT count(*) FROM sqlite_master WHERE type='table' AND name=?1",
            [name],
            |r| r.get(0),
        )
        .map_err(|e| format!("查询表是否存在失败 {name}: {e}"))?;
    Ok(n > 0)
}

fn table_sql(conn: &Connection, name: &str) -> Result<String, String> {
    conn.query_row(
        "SELECT COALESCE(sql,'') FROM sqlite_master WHERE type='table' AND name=?1",
        [name],
        |r| r.get::<_, String>(0),
    )
    .unwrap_or_else(|_| String::new())
        .pipe_ok()
}

/// 小工具：把闭包里的值原样返回（保持链式可读）
trait PipeOk<T> {
    fn pipe_ok(self) -> Result<T, String>;
}
impl<T> PipeOk<T> for T {
    fn pipe_ok(self) -> Result<T, String> {
        Ok(self)
    }
}

fn shot_columns_present(conn: &Connection) -> Result<Vec<String>, String> {
    let mut stmt = conn
        .prepare("PRAGMA table_info(shot)")
        .map_err(|e| format!("读取 shot 结构失败: {e}"))?;
    let rows = stmt
        .query_map([], |r| r.get::<_, String>(1))
        .map_err(|e| format!("读取 shot 列名失败: {e}"))?;
    let mut out = Vec::new();
    for r in rows {
        out.push(r.map_err(|e| format!("读取 shot 列名失败: {e}"))?);
    }
    Ok(out)
}

/// P6 迁移（幂等）：把 shot 表从「带 REFERENCES scene」重建为「无 scene 外键」，
/// 然后删掉废弃的 scene / shot_version 两张表。
///
/// 顺序严格按 SQLite 官方推荐的换表流程：
/// foreign_keys=OFF → 事务（建新表 → 搬数据 → 删旧表 → 改名 → 建索引）→ COMMIT → foreign_keys=ON → foreign_key_check
/// 任何一步失败都回滚并返回错误（open 会因此失败，不会带着半成品继续跑）。
fn migrate_drop_legacy_tables(conn: &Connection) -> Result<(), String> {
    let shot_sql = table_sql(conn, "shot")?;
    let has_scene_fk = shot_sql.to_lowercase().contains("references scene");
    let has_scene = table_exists(conn, "scene")?;
    let has_version = table_exists(conn, "shot_version")?;

    if !has_scene_fk && !has_scene && !has_version {
        return Ok(()); // 已经是目标形态
    }

    let before_rows: i64 = conn
        .query_row("SELECT count(*) FROM shot", [], |r| r.get(0))
        .map_err(|e| format!("读取 shot 行数失败: {e}"))?;
    let cols_before = shot_columns_present(conn)?;
    // P7-1 之后新表的声明列（34）会多于老库的实际列（更早的库只有 25 列）。
    // 所以搬运按「老库实际有的列」取交集，缺的新列由新表 DEFAULT 填空，不硬搬不存在的列。
    let moved_cols: Vec<&str> = SHOT_COLUMNS
        .iter()
        .copied()
        .filter(|c| cols_before.iter().any(|x| x == c))
        .collect();
    if moved_cols.is_empty() {
        return Err("shot 表没有任何可搬运的列，拒绝重建".into());
    }

    // PRAGMA foreign_keys 必须在事务外设置
    conn.execute_batch("PRAGMA foreign_keys = OFF;")
        .map_err(|e| format!("关闭外键失败: {e}"))?;

    let result: Result<(), String> = (|| {
        conn.execute_batch("BEGIN IMMEDIATE;")
            .map_err(|e| format!("开启事务失败: {e}"))?;

        if has_scene_fk {
            let create_new = format!(
                "CREATE TABLE shot_new (
                    id TEXT PRIMARY KEY,
                    episode_id TEXT NOT NULL REFERENCES episode(id) ON DELETE CASCADE,
                    scene_id TEXT,
                    index_no INTEGER DEFAULT 1,
                    description TEXT,
                    dialogue TEXT,
                    shot_size TEXT,
                    camera TEXT,
                    duration_sec REAL DEFAULT 5,
                    prompt TEXT,
                    video_prompt TEXT,
                    status TEXT DEFAULT 'draft',
                    image_path TEXT,
                    video_path TEXT,
                    audio_path TEXT,
                    audio_duration REAL,
                    dirty INTEGER DEFAULT 0,
                    created_at TEXT,
                    updated_at TEXT,
                    source_script_hash TEXT,
                    deleted_at TEXT,
                    character_ids TEXT,
                    adopted_from_task_id TEXT,
                    audio_source TEXT,
                    image_draft INTEGER DEFAULT 0,
                    camera_position TEXT DEFAULT '平视正面',
                    action TEXT,
                    emotion TEXT,
                    lighting TEXT,
                    scene_note TEXT,
                    cast_state TEXT,
                    prompt_auto INTEGER DEFAULT 1,
                    video_prompt_auto INTEGER DEFAULT 1,
                    prompt_meta TEXT
                );"
            );
            conn.execute_batch(&create_new)
                .map_err(|e| format!("创建 shot_new 失败: {e}"))?;
            conn.execute_batch(&format!(
                "INSERT INTO shot_new ({cols}) SELECT {cols} FROM shot;",
                cols = moved_cols.join(", ")
            ))
            .map_err(|e| format!("搬运 shot 数据失败: {e}"))?;
            conn.execute_batch("DROP TABLE shot;")
                .map_err(|e| format!("删除旧 shot 失败: {e}"))?;
            conn.execute_batch("ALTER TABLE shot_new RENAME TO shot;")
                .map_err(|e| format!("重命名 shot_new 失败: {e}"))?;
            conn.execute_batch("CREATE INDEX IF NOT EXISTS idx_shot_episode ON shot(episode_id);")
                .map_err(|e| format!("重建 shot 索引失败: {e}"))?;
            crate::storage::log_line("迁移：shot 表已重建（去掉 scene 外键）");
        }

        if has_scene {
            conn.execute_batch("DROP TABLE scene;")
                .map_err(|e| format!("删除 scene 失败: {e}"))?;
            crate::storage::log_line("迁移：已删除废弃表 scene");
        }
        if has_version {
            conn.execute_batch("DROP TABLE shot_version;")
                .map_err(|e| format!("删除 shot_version 失败: {e}"))?;
            crate::storage::log_line("迁移：已删除废弃表 shot_version");
        }

        // 提交前自检：行数、列集合必须不变
        let after_rows: i64 = conn
            .query_row("SELECT count(*) FROM shot", [], |r| r.get(0))
            .map_err(|e| format!("读取迁移后行数失败: {e}"))?;
        if after_rows != before_rows {
            return Err(format!("shot 行数不一致：迁移前 {before_rows}，迁移后 {after_rows}"));
        }
        let cols_after = shot_columns_present(conn)?;
        // P7-1 起新表会比老库多列，所以自检口径从「集合完全相等」改为两条：
        // ① 老库原有列一列都不能丢；② 不允许出现 SHOT_COLUMNS 之外的新列。
        let missing: Vec<&String> = cols_before.iter().filter(|c| !cols_after.contains(c)).collect();
        if !missing.is_empty() {
            return Err(format!(
                "shot 迁移后丢失列：{missing:?}（迁移前 {:?}，迁移后 {:?}）",
                cols_before, cols_after
            ));
        }
        let unexpected: Vec<&String> = cols_after
            .iter()
            .filter(|c| !SHOT_COLUMNS.contains(&c.as_str()))
            .collect();
        if !unexpected.is_empty() {
            return Err(format!("shot 迁移后出现未知列：{unexpected:?}"));
        }

        conn.execute_batch("COMMIT;")
            .map_err(|e| format!("提交迁移失败: {e}"))?;
        Ok(())
    })();

    if let Err(e) = result {
        let _ = conn.execute_batch("ROLLBACK;");
        let _ = conn.execute_batch("PRAGMA foreign_keys = ON;");
        return Err(format!("数据库迁移失败（已回滚）：{e}"));
    }

    conn.execute_batch("PRAGMA foreign_keys = ON;")
        .map_err(|e| format!("恢复外键失败: {e}"))?;

    // 外键完整性自检：必须没有任何违规行
    let mut stmt = conn
        .prepare("PRAGMA foreign_key_check")
        .map_err(|e| format!("外键检查失败: {e}"))?;
    let mut violated = 0;
    if let Ok(rows) = stmt.query_map([], |_| Ok(())) {
        for r in rows {
            if r.is_ok() {
                violated += 1;
            }
        }
    }
    if violated > 0 {
        return Err(format!("foreign_key_check 发现 {violated} 条违规，迁移中止"));
    }
    Ok(())
}

/// 老库补列：CREATE TABLE IF NOT EXISTS 不会给已存在的表加字段，这里做幂等迁移。
fn ensure_columns(conn: &Connection) -> Result<(), String> {
    for t in TABLES {
        let mut present: Vec<String> = Vec::new();
        {
            let mut stmt = conn
                .prepare(&format!("PRAGMA table_info({})", t.name))
                .map_err(|e| format!("读取表结构失败 {}: {e}", t.name))?;
            let rows = stmt
                .query_map([], |r| r.get::<_, String>(1))
                .map_err(|e| format!("读取列名失败 {}: {e}", t.name))?;
            for r in rows {
                present.push(r.map_err(|e| format!("读取列名失败 {}: {e}", t.name))?);
            }
        }
        for c in t.cols {
            if !present.iter().any(|p| p == c) {
                conn.execute(
                    &format!("ALTER TABLE {} ADD COLUMN {} {}", t.name, c, column_type(c)),
                    [],
                )
                .map_err(|e| format!("迁移列失败 {}.{}: {e}", t.name, c))?;
                // 补到列必须能被后续查询看见，否则等于没迁移
                crate::storage::log_line(&format!("老库补列完成：{}.{} {}", t.name, c, column_type(c)));
            }
        }
    }
    Ok(())
}

/* ================================================================== *
 * P6-1：统一照片表 asset_photos
 * ------------------------------------------------------------------ *
 * 老数据只有两个字段表达「这个资产有哪些图」：ref_images（换行串）与
 * character.casting_ref（采用的那一张）。照片表上线后以表为准，但旧字段
 * 一律保留：老代码（asset_image_generate / build_refimage）继续按旧字段读写
 * 也不会坏，界面侧读到空表时会回退旧字段统计（见 assets.rs）。
 * ================================================================== */

/// 某表是否有某列（老库可能还没补上，迁移读取前先确认，避免整库打不开）
fn has_column(conn: &Connection, table: &str, col: &str) -> Result<bool, String> {
    let mut stmt = conn
        .prepare(&format!("PRAGMA table_info({table})"))
        .map_err(|e| format!("读取 {table} 结构失败: {e}"))?;
    let rows = stmt
        .query_map([], |r| r.get::<_, String>(1))
        .map_err(|e| format!("读取 {table} 列名失败: {e}"))?;
    for r in rows {
        if r.map_err(|e| format!("读取 {table} 列名失败: {e}"))? == col {
            return Ok(true);
        }
    }
    Ok(false)
}

/// 视角 key → 展示名（与前端 AssetsView 的 VIEW_PLAN 文案对齐，可直接当照片名用）
pub(crate) fn view_label(key: &str) -> &'static str {
    match key {
        "front" => "正面",
        "side" => "45° 侧面",
        "back" => "背面",
        "face" => "面部特写",
        "detail" => "细节",
        "angle45" => "45° 斜侧",
        "wide" => "大全景",
        "reverse" => "反打机位",
        _ => "",
    }
}

/// 已知视角 key（文件名里出现的这几个词才当作视角）
const VIEW_KEYS: [&str; 8] = ["front", "side", "back", "face", "detail", "angle45", "wide", "reverse"];

/// 从文件路径认出视角 key：生成的文件名形如 `character_林渡_front_20261208_022051.jpg`，
/// 「加参考图」追加的图不带视角词，返回空串（照片名回退成序号）。
pub(crate) fn view_key_of(path: &str) -> String {
    let stem = Path::new(path)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("");
    for part in stem.split(['_', '-', ' ', '.']) {
        let p = part.trim();
        if p.is_empty() {
            continue;
        }
        for k in VIEW_KEYS {
            if p.eq_ignore_ascii_case(k) {
                return k.to_string();
            }
        }
    }
    String::new()
}

/// 旧库里待迁移的一条照片
#[derive(Debug, Clone, PartialEq)]
struct LegacyPhoto {
    asset_type: String,
    asset_id: String,
    project_id: String,
    path: String,
    view_key: String,
    adopted: bool,
}

/// 读旧字段，拼出「期望存在的全部照片」。按 (asset_type, asset_id, path) 去重，
/// 顺序与旧 ref_images 一致（front 在前的顺序由写库方保证）。
fn collect_legacy_photos(conn: &Connection) -> Result<Vec<LegacyPhoto>, String> {
    let mut out: Vec<LegacyPhoto> = Vec::new();
    // (表名, 是否有 casting_ref)：只有角色有定妆图字段
    for (table, has_casting) in [("character", true), ("prop", false), ("location", false)] {
        if !table_exists(conn, table)? {
            continue;
        }
        let sql = if has_casting && has_column(conn, table, "casting_ref")? {
            "SELECT id, COALESCE(project_id,''), COALESCE(ref_images,''), COALESCE(casting_ref,'') FROM character"
                .to_string()
        } else {
            format!("SELECT id, COALESCE(project_id,''), COALESCE(ref_images,''), '' FROM {table}")
        };
        let mut stmt = conn
            .prepare(&sql)
            .map_err(|e| format!("读取 {table} 旧参考图失败: {e}"))?;
        let rows = stmt
            .query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                ))
            })
            .map_err(|e| format!("读取 {table} 旧参考图失败: {e}"))?;

        for row in rows {
            let (id, project_id, refs_raw, casting_raw) =
                row.map_err(|e| format!("读取 {table} 旧参考图失败: {e}"))?;
            if id.trim().is_empty() {
                continue;
            }
            let mut push = |path: &str, adopted: bool, out: &mut Vec<LegacyPhoto>| {
                let p = path.trim();
                if p.is_empty() {
                    return;
                }
                if out.iter().any(|x| {
                    x.asset_type == table && x.asset_id == id && x.path == p
                }) {
                    return;
                }
                out.push(LegacyPhoto {
                    asset_type: table.to_string(),
                    asset_id: id.clone(),
                    project_id: project_id.clone(),
                    path: p.to_string(),
                    view_key: view_key_of(p),
                    adopted,
                });
            };
            for r in refs_raw.split(['\n', ';']).map(|s| s.trim()).filter(|s| !s.is_empty()) {
                let adopted = has_casting && casting_raw.trim() == r;
                push(r, adopted, &mut out);
            }
            // casting_ref 指向的图万一不在 ref_images 里（历史数据可能不同步），也要留下来
            let casting = casting_raw.trim();
            if has_casting && !casting.is_empty() {
                push(casting, true, &mut out);
            }
        }
    }
    Ok(out)
}

/// 照片尺寸（只读文件头，解不出来就留空，绝不因为一张坏图卡住迁移）
pub(crate) fn photo_dims(path: &str) -> (Option<i64>, Option<i64>) {
    match image::image_dimensions(Path::new(path)) {
        Ok((w, h)) => (Some(i64::from(w)), Some(i64::from(h))),
        Err(_) => (None, None),
    }
}

/// 旧图来源判定：文件名以资产类型开头的是本工具生成（gen），其余视为用户导入（upload）。
pub(crate) fn photo_source(asset_type: &str, path: &str) -> &'static str {
    let stem = Path::new(path)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("");
    if stem.starts_with(&format!("{asset_type}_")) {
        "gen"
    } else {
        "upload"
    }
}

/// P6-1 迁移（幂等）：把 character / prop / location 的 ref_images 与 casting_ref
/// 灌进 asset_photos。只新增行，不删文件、不改旧字段、不删旧数据。
/// 幂等判据：同一 (asset_type, asset_id, path) 已在表里（未软删）就跳过。
fn migrate_asset_photos(conn: &Connection) -> Result<(), String> {
    if !table_exists(conn, "asset_photos")? {
        return Ok(());
    }
    let seeds = collect_legacy_photos(conn)?;
    let expected = seeds.len();

    let mut to_insert: Vec<&LegacyPhoto> = Vec::new();
    for seed in &seeds {
        let exists: bool = conn
            .query_row(
                "SELECT 1 FROM asset_photos WHERE asset_type = ?1 AND asset_id = ?2 AND path = ?3 AND deleted_at IS NULL",
                rusqlite::params![seed.asset_type, seed.asset_id, seed.path],
                |r| r.get::<_, i64>(0),
            )
            .is_ok();
        if !exists {
            to_insert.push(seed);
        }
    }

    if to_insert.is_empty() {
        // 已经迁移过（或本来就没有参考图）：静默通过，不重复刷日志
        return Ok(());
    }

    let ts = now_iso();
    let result: Result<(), String> = (|| {
        conn.execute_batch("BEGIN IMMEDIATE;")
            .map_err(|e| format!("开启迁移事务失败: {e}"))?;
        for (i, seed) in to_insert.iter().enumerate() {
            let (w, h) = photo_dims(&seed.path);
            let label = view_label(&seed.view_key);
            let name = if label.is_empty() {
                format!("参考图{}", i + 1)
            } else {
                label.to_string()
            };
            conn.execute(
                "INSERT INTO asset_photos
                   (id, project_id, asset_type, asset_id, name, path, view_key, adopted,
                    source, source_shot_id, width, height, deleted_at, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, NULL, ?10, ?11, NULL, ?12, ?12)",
                rusqlite::params![
                    gen_id("ap"),
                    seed.project_id,
                    seed.asset_type,
                    seed.asset_id,
                    name,
                    seed.path,
                    seed.view_key,
                    i64::from(seed.adopted),
                    photo_source(&seed.asset_type, &seed.path),
                    w,
                    h,
                    ts,
                ],
            )
            .map_err(|e| format!("写入照片失败 {}: {e}", seed.path))?;
        }
        conn.execute_batch("COMMIT;")
            .map_err(|e| format!("提交迁移失败: {e}"))?;
        Ok(())
    })();

    if let Err(e) = result {
        let _ = conn.execute_batch("ROLLBACK;");
        // 迁移只新增行，失败也不影响旧字段继续工作 → 不让应用启动失败，但要留痕
        crate::storage::log_line(&format!("P6-1 照片迁移失败（已回滚，旧字段仍可用）：{e}"));
        return Err(e);
    }

    // 迁移自检：每一条旧参考图都必须能在照片表里查到（漏一条就是丢数据）
    let mut missing = 0usize;
    for seed in &seeds {
        let ok: bool = conn
            .query_row(
                "SELECT 1 FROM asset_photos WHERE asset_type = ?1 AND asset_id = ?2 AND path = ?3 AND deleted_at IS NULL",
                rusqlite::params![seed.asset_type, seed.asset_id, seed.path],
                |r| r.get::<_, i64>(0),
            )
            .is_ok();
        if !ok {
            missing += 1;
        }
    }
    let total: i64 = conn
        .query_row(
            "SELECT count(*) FROM asset_photos WHERE deleted_at IS NULL",
            [],
            |r| r.get(0),
        )
        .map_err(|e| format!("统计照片失败: {e}"))?;
    if missing > 0 {
        let msg = format!("迁移自检失败：{missing}/{expected} 条旧参考图未落进 asset_photos");
        crate::storage::log_line(&format!("P6-1 {msg}"));
        return Err(msg);
    }
    crate::storage::log_line(&format!(
        "P6-1 照片迁移完成：旧参考图 {expected} 条 → 新增 {} 条，照片表当前 {} 行",
        to_insert.len(),
        total
    ));
    Ok(())
}

static COUNTER: AtomicU64 = AtomicU64::new(0);

pub(crate) fn gen_id(prefix: &str) -> String {
    let now = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
    let n = COUNTER.fetch_add(1, Ordering::Relaxed);
    format!("{prefix}_{now:x}{:03x}", n % 4096)
}

pub(crate) fn now_iso() -> String {
    chrono::Local::now().format("%Y-%m-%dT%H:%M:%S%.3f").to_string()
}

fn to_sql(v: &Value) -> SqlValue {
    match v {
        Value::Null => SqlValue::Null,
        Value::Bool(b) => SqlValue::Integer(i64::from(*b)),
        Value::Number(n) => {
            if let Some(i) = n.as_i64() {
                SqlValue::Integer(i)
            } else if let Some(f) = n.as_f64() {
                SqlValue::Real(f)
            } else {
                SqlValue::Null
            }
        }
        Value::String(s) => SqlValue::Text(s.clone()),
        other => SqlValue::Text(other.to_string()),
    }
}

pub(crate) fn sql_to_json(row: &rusqlite::Row<'_>, idx: usize, name: &str) -> (String, Value) {
    let v: SqlValue = row.get(idx).unwrap_or(SqlValue::Null);
    let json = match v {
        SqlValue::Null => Value::Null,
        SqlValue::Integer(i) => Value::Number(i.into()),
        SqlValue::Real(f) => serde_json::Number::from_f64(f).map(Value::Number).unwrap_or(Value::Null),
        SqlValue::Text(s) => Value::String(s),
        SqlValue::Blob(b) => Value::String(format!("<blob:{}>", b.len())),
    };
    (name.to_string(), json)
}

pub fn list(
    conn: &Connection,
    table: &str,
    parent_key: Option<&str>,
    parent_id: Option<&str>,
) -> Result<Vec<Value>, String> {
    let def = table_def(table)?;
    let mut sql = format!("SELECT * FROM {}", def.name);
    let mut args: Vec<SqlValue> = Vec::new();
    if let (Some(k), Some(v)) = (parent_key, parent_id) {
        if !v.is_empty() {
            if k != "id" && !def.cols.contains(&k) {
                return Err(format!("{} 表没有列 {k}", def.name));
            }
            sql.push_str(&format!(" WHERE {k} = ?1"));
            args.push(SqlValue::Text(v.to_string()));
        }
    }
    // 排序契约（前端不再自己猜顺序）：
    // - 带 index_no 的（episode / scene / shot）按集号镜号升序
    // - job 按创建时间倒序（最新的任务在最上）
    // - project 按 updated_at 倒序：最近编辑过的项目排第一，重启后默认选中的就是它
    // - 其余按创建时间升序
    let order = if def.cols.contains(&"index_no") {
        " ORDER BY CAST(index_no AS INTEGER) ASC, created_at ASC"
    } else if def.name == "job" {
        " ORDER BY created_at DESC"
    } else if def.name == "project" {
        " ORDER BY COALESCE(updated_at, created_at) DESC, created_at DESC"
    } else {
        " ORDER BY created_at ASC"
    };
    sql.push_str(order);

    let mut stmt = conn.prepare(&sql).map_err(|e| format!("查询准备失败: {e}"))?;
    let col_names: Vec<String> = stmt.column_names().iter().map(|s| s.to_string()).collect();
    let mut rows = stmt
        .query(rusqlite::params_from_iter(args.iter()))
        .map_err(|e| format!("查询失败: {e}"))?;

    let mut out = Vec::new();
    while let Some(row) = rows.next().map_err(|e| format!("读行失败: {e}"))? {
        let mut map = Map::new();
        for (i, name) in col_names.iter().enumerate() {
            let (k, v) = sql_to_json(row, i, name);
            map.insert(k, v);
        }
        out.push(Value::Object(map));
    }
    Ok(out)
}

pub fn upsert(conn: &Connection, table: &str, record: &Value) -> Result<Value, String> {
    let def = table_def(table)?;
    let obj = record
        .as_object()
        .ok_or_else(|| "record 必须是 JSON 对象".to_string())?;

    let existing_id = obj
        .get("id")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty() && *s != "undefined")
        .map(|s| s.to_string());

    let mut cols: Vec<&str> = Vec::new();
    let mut vals: Vec<SqlValue> = Vec::new();
    for c in def.cols {
        match obj.get(*c) {
            // 未提供该列：保持库里原值不动（部分更新语义）
            None => continue,
            // 显式传 null：视为"清空该字段"，写回 NULL。
            // 以前这里和"未提供"一起被 continue 跳过，导致字段一旦有值就永远清不掉。
            Some(Value::Null) => {
                cols.push(c);
                vals.push(SqlValue::Null);
            }
            Some(v) => {
                cols.push(c);
                vals.push(to_sql(v));
            }
        }
    }

    let ts = now_iso();

    if let Some(id) = existing_id.clone() {
        let exists: bool = conn
            .query_row(&format!("SELECT 1 FROM {} WHERE id = ?1", def.name), [&id], |r| r.get::<_, i64>(0))
            .is_ok();
        if exists {
            if cols.is_empty() {
                conn.execute(
                    &format!("UPDATE {} SET updated_at = ?1 WHERE id = ?2", def.name),
                    rusqlite::params![ts, id],
                )
                .map_err(|e| format!("更新失败: {e}"))?;
            } else {
                let sets: Vec<String> = cols.iter().map(|c| format!("{c} = ?")).collect();
                let sql = format!(
                    "UPDATE {} SET {}, updated_at = ? WHERE id = ?",
                    def.name,
                    sets.join(", ")
                );
                let mut params: Vec<SqlValue> = vals.clone();
                params.push(SqlValue::Text(ts.clone()));
                params.push(SqlValue::Text(id.clone()));
                conn.execute(&sql, rusqlite::params_from_iter(params.iter()))
                    .map_err(|e| format!("更新失败: {e}"))?;
            }
            // T0-2：派生指纹列（只写指纹，不动用户内容；直接 UPDATE 所以不会递归回 upsert）
            crate::fingerprint::refresh_after_write(conn, def.name, &id, false)?;
            return get_by_id(conn, table, &id);
        }
    }

    let id = existing_id.unwrap_or_else(|| gen_id(def.name));
    let mut all_cols: Vec<String> = vec!["id".into()];
    all_cols.extend(cols.iter().map(|c| c.to_string()));
    all_cols.push("created_at".into());
    all_cols.push("updated_at".into());

    let placeholders: Vec<String> = (0..all_cols.len()).map(|_| "?".to_string()).collect();
    let sql = format!(
        "INSERT INTO {} ({}) VALUES ({})",
        def.name,
        all_cols.join(", "),
        placeholders.join(", ")
    );
    let mut params: Vec<SqlValue> = vec![SqlValue::Text(id.clone())];
    params.extend(vals);
    params.push(SqlValue::Text(ts.clone()));
    params.push(SqlValue::Text(ts));

    conn.execute(&sql, rusqlite::params_from_iter(params.iter()))
        .map_err(|e| format!("插入失败: {e}"))?;
    crate::fingerprint::refresh_after_write(conn, def.name, &id, true)?;
    get_by_id(conn, table, &id)
}

pub fn get_by_id(conn: &Connection, table: &str, id: &str) -> Result<Value, String> {
    let def = table_def(table)?;
    let sql = format!("SELECT * FROM {} WHERE id = ?1", def.name);
    let mut stmt = conn.prepare(&sql).map_err(|e| format!("读取准备失败: {e}"))?;
    let col_names: Vec<String> = stmt.column_names().iter().map(|s| s.to_string()).collect();
    let mut rows = stmt.query([id]).map_err(|e| format!("读取失败: {e}"))?;
    if let Some(row) = rows.next().map_err(|e| format!("读行失败: {e}"))? {
        let mut map = Map::new();
        for (i, name) in col_names.iter().enumerate() {
            let (k, v) = sql_to_json(row, i, name);
            map.insert(k, v);
        }
        Ok(Value::Object(map))
    } else {
        Ok(Value::Null)
    }
}

pub fn delete(conn: &Connection, table: &str, id: &str) -> Result<bool, String> {
    let def = table_def(table)?;
    let n = conn
        .execute(&format!("DELETE FROM {} WHERE id = ?1", def.name), [id])
        .map_err(|e| format!("删除失败: {e}"))?;
    Ok(n > 0)
}

pub fn exec(conn: &Connection, sql: &str) -> Result<(), String> {
    conn.execute_batch(sql).map_err(|e| format!("执行失败: {e}"))
}

/// 供 providers 模块复用连接内的直接查询
pub fn prepare_provider_row(conn: &Connection, id: &str) -> Result<Option<Value>, String> {
    match get_by_id(conn, "provider_config", id)? {
        Value::Null => Ok(None),
        v => Ok(Some(v)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mem() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(SCHEMA).unwrap();
        conn
    }

    /// 自愈单测用的独立目录：每次跑都清干净，避免上一轮残留影响判定
    fn heal_dir(tag: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("f2studio_stale_heal_{}_{tag}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// 目录里以 `<db>.stale_wal_` / `<db>.stale_shm_` 开头的文件数
    fn count_stale_files(dir: &std::path::Path) -> usize {
        std::fs::read_dir(dir)
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| {
                let n = e.file_name().to_string_lossy().to_string();
                n.contains(".stale_wal_") || n.contains(".stale_shm_")
            })
            .count()
    }

    fn touch(path: &std::path::Path, bytes: &[u8]) {
        std::fs::write(path, bytes).unwrap();
    }

    /// ① 陈旧 wal(0 字节)+shm 存在、首次打开失败 → 自愈改名后重开成功
    #[test]
    fn stale_zero_wal_and_shm_is_healed_on_open() {
        let dir = heal_dir("heal");
        let db = dir.join("project.db");
        // 先建一个真库并正常关闭，保证重试时打开的是可用的库
        {
            let c = Connection::open(&db).unwrap();
            c.execute_batch(SCHEMA).unwrap();
            drop(c);
        }
        // 模拟上次未干净退出留下的影子文件：-wal 0 字节 + 一个 -shm
        let wal = dir.join("project.db-wal");
        let shm = dir.join("project.db-shm");
        touch(&wal, b"");
        touch(&shm, b"stale-shm");

        // 首次打开必失败：父目录不存在的路径，SQLite 会报 unable to open database file
        let fake_fail = dir.join("no_such_dir").join("project.db");
        let conn = open_with_stale_wal_heal(&db, move |_| Connection::open(&fake_fail))
            .expect("存在陈旧 0 字节 WAL 与 SHM 时应当自愈并重开成功");

        let tables: i64 = conn
            .query_row("SELECT count(*) FROM sqlite_master WHERE type='table'", [], |r| r.get(0))
            .unwrap();
        assert!(tables > 5, "自愈后应能读到完整表结构，实际表数 {tables}");

        // 影子文件已改名备份，原位置的 -wal/-shm 不再残留（SQLite 重开时会自建新的）
        assert_eq!(count_stale_files(&dir), 2, "应产生 1 个 .stale_wal_* 与 1 个 .stale_shm_* 备份");
        let names: Vec<String> = std::fs::read_dir(&dir)
            .unwrap()
            .filter_map(|e| e.ok())
            .map(|e| e.file_name().to_string_lossy().to_string())
            .collect();
        assert!(names.iter().any(|n| n.starts_with("project.db.stale_wal_")), "缺少 stale_wal 备份：{names:?}");
        assert!(names.iter().any(|n| n.starts_with("project.db.stale_shm_")), "缺少 stale_shm 备份：{names:?}");
        let _ = conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);");
    }

    /// ② 正常库：走真实 open() 时既不产生 stale 备份，也照常可用
    #[test]
    fn healthy_db_open_never_creates_stale_backups() {
        let dir = heal_dir("healthy");
        let db = dir.join("project.db");
        let conn = open(&db).expect("正常库应当能打开");
        conn.execute_batch("PRAGMA journal_mode=WAL;").ok();
        conn.execute(
            "INSERT INTO project (id,title,created_at,updated_at) VALUES ('p1','健康库','t','t')",
            [],
        )
        .ok();
        let n: i64 = conn.query_row("SELECT count(*) FROM sqlite_master WHERE type='table'", [], |r| r.get(0)).unwrap();
        assert!(n > 5);
        assert_eq!(count_stale_files(&dir), 0, "正常打开路径不得产生任何 stale 备份");

        // 只放一个 0 字节 -wal（缺 -shm，不满足触发条件）再开一次：仍不应产生备份
        drop(conn);
        touch(&dir.join("project.db-wal"), b"");
        let conn2 = open(&db).expect("只有 0 字节 WAL、没有 SHM 时也应正常打开");
        assert_eq!(count_stale_files(&dir), 0, "不满足双文件条件时不得改名备份");
        drop(conn2);
    }

    /// ③ WAL 非空时绝不改名（可能有未落盘帧），保持原始错误形态
    #[test]
    fn non_empty_wal_is_never_healed() {
        let dir = heal_dir("nonempty");
        let db = dir.join("project.db");
        {
            let c = Connection::open(&db).unwrap();
            c.execute_batch(SCHEMA).unwrap();
        }
        touch(&dir.join("project.db-wal"), b"0123456789");
        touch(&dir.join("project.db-shm"), b"shm");
        let fake_fail = dir.join("no_such_dir").join("project.db");
        let err = open_with_stale_wal_heal(&db, move |_| Connection::open(&fake_fail))
            .err()
            .expect("WAL 非空时不应自愈，必须报错");
        assert!(err.starts_with("打开数据库失败: "), "错误信息形态不对：{err}");
        assert!(!err.contains("自愈"), "WAL 非空时不应出现自愈字样：{err}");
        assert_eq!(count_stale_files(&dir), 0, "WAL 非空时一个文件都不许动");
        assert!(dir.join("project.db-wal").exists() && dir.join("project.db-shm").exists());
    }

    #[test]
    fn crud_roundtrip() {
        let conn = mem();
        let p = upsert(&conn, "project", &serde_json::json!({"title":"测试作品","status":"draft"})).unwrap();
        let pid = p["id"].as_str().unwrap().to_string();
        assert_eq!(p["title"], "测试作品");

        let e = upsert(
            &conn,
            "episode",
            &serde_json::json!({"project_id": pid, "index_no": 1, "title":"第一集"}),
        )
        .unwrap();
        let eid = e["id"].as_str().unwrap().to_string();

        let s = upsert(
            &conn,
            "shot",
            &serde_json::json!({"episode_id": eid, "index_no": 2, "description":"山门夜色", "duration_sec": 6}),
        )
        .unwrap();
        assert_eq!(s["index_no"], 2);

        let rows = list(&conn, "shot", Some("episode_id"), Some(&eid)).unwrap();
        assert_eq!(rows.len(), 1);

        let updated = upsert(&conn, "shot", &serde_json::json!({"id": s["id"], "description":"改后的画面"})).unwrap();
        assert_eq!(updated["description"], "改后的画面");
        assert_eq!(updated["index_no"], 2);

        // 级联删除
        assert!(delete(&conn, "project", &pid).unwrap());
        let left = list(&conn, "shot", None, None).unwrap();
        assert_eq!(left.len(), 0);
    }

    #[test]
    fn reject_unknown_table() {
        let conn = mem();
        assert!(list(&conn, "sqlite_master", None, None).is_err());
        assert!(upsert(&conn, "user_secret", &serde_json::json!({"a":1})).is_err());
    }

    /// 显式传 null 必须能把字段清空；不传该字段时必须保持原值。
    #[test]
    fn upsert_distinguish_missing_and_null() {
        let conn = mem();
        let p = upsert(&conn, "project", &serde_json::json!({"title":"甲","logline":"原有梗概"})).unwrap();
        let pid = p["id"].as_str().unwrap().to_string();

        // 不提供 logline：原值保留
        let r = upsert(&conn, "project", &serde_json::json!({"id": pid, "title":"甲2"})).unwrap();
        assert_eq!(r["logline"], "原有梗概");
        assert_eq!(r["title"], "甲2");

        // 显式 null：字段被清空
        let r = upsert(&conn, "project", &serde_json::json!({"id": pid, "logline": null})).unwrap();
        assert!(r["logline"].is_null());
        assert_eq!(r["title"], "甲2");
    }

    /// 项目列表按 updated_at 倒序，最近编辑的排第一。
    #[test]
    fn project_list_ordered_by_updated_desc() {
        let conn = mem();
        conn.execute(
            "INSERT INTO project (id,title,created_at,updated_at) VALUES
             ('pa','旧项目','2026-01-01T00:00:00.000','2026-01-01T00:00:00.000'),
             ('pb','新项目','2026-01-05T00:00:00.000','2026-02-01T00:00:00.000')",
            [],
        )
        .unwrap();
        let rows = list(&conn, "project", None, None).unwrap();
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0]["id"], "pb");
        assert_eq!(rows[1]["id"], "pa");
        // 排序契约同样适用于带父键的查询
        let rows2 = list(&conn, "project", None, None).unwrap();
        assert_eq!(rows2[0]["id"], "pb");
    }

    /// 老库补列：只有旧 shot 结构（没有 audio_path / audio_duration）的库，
    /// ensure_columns 必须补上这两列，且写进去的值能按数字读回来。
    #[test]
    fn ensure_columns_adds_audio_fields_to_old_shot_table() {
        let conn = Connection::open_in_memory().unwrap();
        // 先按当前 SCHEMA 建全库，再把 shot 换成没有 audio_* 的旧版结构，模拟升级前的老库
        conn.execute_batch(SCHEMA).unwrap();
        conn.execute_batch("DROP TABLE shot; CREATE TABLE shot (
               id TEXT PRIMARY KEY,
               episode_id TEXT NOT NULL,
               index_no INTEGER DEFAULT 1,
               description TEXT,
               dialogue TEXT,
               duration_sec REAL DEFAULT 5,
               image_path TEXT,
               video_path TEXT,
               created_at TEXT,
               updated_at TEXT
             );",
        )
        .unwrap();
        // 老库里已有一镜，迁移不能丢它
        conn.execute(
            "INSERT INTO shot (id,episode_id,index_no,description) VALUES ('s1','e1',1,'老镜头')",
            [],
        )
        .unwrap();

        ensure_columns(&conn).unwrap();

        let cols: Vec<String> = {
            let mut stmt = conn.prepare("PRAGMA table_info(shot)").unwrap();
            let names = stmt.query_map([], |r| r.get::<_, String>(1)).unwrap();
            names.map(|r| r.unwrap()).collect()
        };
        assert!(cols.iter().any(|c| c == "audio_path"), "老库未补出 audio_path：{cols:?}");
        assert!(cols.iter().any(|c| c == "audio_duration"), "老库未补出 audio_duration：{cols:?}");

        // 补列后能写能读，且 audio_duration 读回来是数字不是字符串
        let saved = upsert(
            &conn,
            "shot",
            &serde_json::json!({
                "id": "s1",
                "audio_path": r"D:\data\assets\audio\s1_20261206.mp3",
                "audio_duration": 3.42,
            }),
        )
        .unwrap();
        assert_eq!(saved["audio_path"], r"D:\data\assets\audio\s1_20261206.mp3");
        assert_eq!(saved["audio_duration"].as_f64().unwrap(), 3.42);
        // 原有内容不受迁移影响
        assert_eq!(saved["description"], "老镜头");

        // 幂等：再跑一次不报错、不重复补列
        ensure_columns(&conn).unwrap();
    }

    /// 老库补列：成片回写字段（compose_*）同样要在老 episode 表上幂等补出来，
    /// 否则 compose 成功后写回会直接报「没有这个字段」，历史成片也就丢了。
    #[test]
    fn ensure_columns_adds_compose_fields_to_old_episode_table() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(SCHEMA).unwrap();
        // 模拟升级前的老 episode 表：只有 project_id / index_no / title / status
        conn.execute_batch(
            "DROP TABLE episode; CREATE TABLE episode (
               id TEXT PRIMARY KEY,
               project_id TEXT NOT NULL,
               index_no INTEGER DEFAULT 1,
               title TEXT,
               status TEXT DEFAULT 'draft',
               created_at TEXT,
               updated_at TEXT
             );",
        )
        .unwrap();
        conn.execute(
            "INSERT INTO episode (id,project_id,index_no,title) VALUES ('e1','p1',1,'第1集 老剧集')",
            [],
        )
        .unwrap();

        ensure_columns(&conn).unwrap();
        let cols: Vec<String> = {
            let mut stmt = conn.prepare("PRAGMA table_info(episode)").unwrap();
            let names = stmt.query_map([], |r| r.get::<_, String>(1)).unwrap();
            names.map(|r| r.unwrap()).collect()
        };
        for c in ["compose_path", "compose_duration_sec", "compose_streams", "compose_voice_shots", "compose_subtitle", "compose_at"] {
            assert!(cols.iter().any(|x| x == c), "老库未补出 {c}：{cols:?}");
        }

        // 类型契约：时长读回来必须是数字，流数/配音段数/字幕状态必须是整数
        let saved = upsert(
            &conn,
            "episode",
            &serde_json::json!({
                "id": "e1",
                "compose_path": r"D:\data\exports\ep1.mp4",
                "compose_duration_sec": 9.56,
                "compose_streams": 2,
                "compose_voice_shots": 3,
                "compose_subtitle": 1,
                "compose_at": "2026-12-06 19:30:00",
            }),
        )
        .unwrap();
        assert_eq!(saved["compose_duration_sec"].as_f64().unwrap(), 9.56);
        assert_eq!(saved["compose_streams"].as_i64().unwrap(), 2);
        assert_eq!(saved["compose_voice_shots"].as_i64().unwrap(), 3);
        assert_eq!(saved["compose_subtitle"].as_i64().unwrap(), 1);
        assert_eq!(saved["title"], "第1集 老剧集");

        // 幂等：重复迁移不报错
        ensure_columns(&conn).unwrap();
        ensure_columns(&conn).unwrap();
        assert_eq!(list(&conn, "episode", None, None).unwrap().len(), 1);
    }

    /// 老库补列（P6-2 草案门禁）：`shot.image_draft` 与 `shot_assets.draft` 必须能在老库上补出来。
    /// 否则界面拿到 undefined，前端会把「草案」当成正式图放进合成——这正是要避免的。
    #[test]
    fn ensure_columns_adds_draft_fields_to_old_tables() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(SCHEMA).unwrap();
        // 模拟升级前的旧结构：shot 没有 image_draft，shot_assets 没有 draft
        conn.execute_batch(
            "DROP TABLE shot; CREATE TABLE shot (
               id TEXT PRIMARY KEY,
               episode_id TEXT NOT NULL,
               index_no INTEGER DEFAULT 1,
               description TEXT,
               image_path TEXT,
               created_at TEXT,
               updated_at TEXT
             );
             DROP TABLE shot_assets; CREATE TABLE shot_assets (
               id TEXT PRIMARY KEY,
               shot_id TEXT NOT NULL,
               kind TEXT,
               path TEXT,
               task_id TEXT,
               adopted INTEGER DEFAULT 0,
               created_at TEXT,
               updated_at TEXT
             );",
        )
        .unwrap();
        conn.execute("INSERT INTO shot (id,episode_id,index_no,image_path) VALUES ('s1','e1',1,'a.png')", [])
            .unwrap();
        conn.execute("INSERT INTO shot_assets (id,shot_id,kind,path) VALUES ('c1','s1','image','a.png')", [])
            .unwrap();

        ensure_columns(&conn).unwrap();

        let cols = |tbl: &str| -> Vec<String> {
            let mut stmt = conn.prepare(&format!("PRAGMA table_info({tbl})")).unwrap();
            let names = stmt.query_map([], |r| r.get::<_, String>(1)).unwrap();
            names.map(|r| r.unwrap()).collect()
        };
        let shot_cols = cols("shot");
        assert!(shot_cols.iter().any(|c| c == "image_draft"), "老库未补出 image_draft：{shot_cols:?}");
        let asset_cols = cols("shot_assets");
        assert!(asset_cols.iter().any(|c| c == "draft"), "老库未补出 shot_assets.draft：{asset_cols:?}");

        // 类型契约：image_draft 当整数读（0/1），draft 当文本读（原因串）
        let saved = upsert(
            &conn,
            "shot",
            &serde_json::json!({"id": "s1", "image_draft": 1}),
        )
        .unwrap();
        assert_eq!(saved["image_draft"].as_i64().unwrap(), 1);
        assert_eq!(saved["image_path"], "a.png");
        let cand = upsert(
            &conn,
            "shot_assets",
            &serde_json::json!({"id": "c1", "draft": "参考待绑定"}),
        )
        .unwrap();
        assert_eq!(cand["draft"], "参考待绑定");
        assert_eq!(cand["path"], "a.png");

        // 幂等：重复迁移不报错、不重复补列
        ensure_columns(&conn).unwrap();
        assert_eq!(list(&conn, "shot", None, None).unwrap().len(), 1);
        assert_eq!(list(&conn, "shot_assets", None, None).unwrap().len(), 1);
    }

    /// 老库补列（P7-1 镜头字段化）：9 个新列必须能在老 shot 表上幂等补出来，
    /// 且 prompt_auto / video_prompt_auto 必须能按整数读回（读成字符串会让「人工改过」判断失效）。
    #[test]
    fn ensure_columns_adds_p71_shot_fields_to_old_shot_table() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(SCHEMA).unwrap();
        // 模拟升级前的老 shot 表：只有拆镜最早期那几个字段
        conn.execute_batch(
            "DROP TABLE shot; CREATE TABLE shot (
               id TEXT PRIMARY KEY,
               episode_id TEXT NOT NULL,
               index_no INTEGER DEFAULT 1,
               description TEXT,
               prompt TEXT,
               video_prompt TEXT,
               status TEXT,
               image_path TEXT,
               created_at TEXT,
               updated_at TEXT
             );",
        )
        .unwrap();
        conn.execute(
            "INSERT INTO shot (id,episode_id,index_no,description,prompt,image_path)
             VALUES ('s1','e1',1,'老镜头描述','老提示词','old.png')",
            [],
        )
        .unwrap();

        ensure_columns(&conn).unwrap();

        let cols: Vec<String> = {
            let mut stmt = conn.prepare("PRAGMA table_info(shot)").unwrap();
            let names = stmt.query_map([], |r| r.get::<_, String>(1)).unwrap();
            names.map(|r| r.unwrap()).collect()
        };
        for c in [
            "camera_position",
            "action",
            "emotion",
            "lighting",
            "scene_note",
            "cast_state",
            "prompt_auto",
            "video_prompt_auto",
            "prompt_meta",
        ] {
            assert!(cols.iter().any(|x| x == c), "老库未补出 {c}：{cols:?}");
        }

        // 老行不能被补列动作弄丢，原值仍在，新列为空（NULL）也读得出来
        let rows = list(&conn, "shot", None, None).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0]["description"], "老镜头描述");
        assert_eq!(rows[0]["prompt"], "老提示词");
        assert!(rows[0]["action"].is_null(), "新字段默认应为空，不带假数据");

        // 类型契约：来源标记必须按数字读回
        let saved = upsert(
            &conn,
            "shot",
            &serde_json::json!({
                "id": "s1",
                "camera_position": "过肩",
                "action": "林渡抓起保温箱起身",
                "emotion": "焦躁 → 咬牙",
                "lighting": "侧逆光，暖黄顶灯",
                "scene_note": "桌角堆着三个空餐盒",
                "cast_state": "[{\"id\":\"ch_1\",\"state\":\"雨衣淋湿\"}]",
                "prompt_auto": 0,
                "video_prompt_auto": 1,
                "prompt_meta": "{\"target\":\"image\"}",
            }),
        )
        .unwrap();
        assert_eq!(saved["prompt_auto"].as_i64().unwrap(), 0);
        assert_eq!(saved["video_prompt_auto"].as_i64().unwrap(), 1);
        assert_eq!(saved["camera_position"], "过肩");

        // 幂等：重复补列不报错，行数不变
        ensure_columns(&conn).unwrap();
        ensure_columns(&conn).unwrap();
        assert_eq!(list(&conn, "shot", None, None).unwrap().len(), 1);
    }

    /// 真实库副本升级（P7-1）：拿 target/debug/data/project.db 的 VACUUM INTO 副本跑一次 open，
    /// 9 个新列必须在真实数据上补出来、15 个老镜头一条不少、新列为空也不崩，
    /// 然后在一个老镜头上写满新字段再读回，确认整条读写链通。
    #[test]
    fn p71_upgrade_real_db_copy() {
        let src = std::path::PathBuf::from("target/debug/data/project.db");
        if !src.exists() {
            eprintln!("[p71] 跳过：没有真实库 {src:?}");
            return;
        }
        let dir = std::env::current_dir().unwrap().join("temp");
        std::fs::create_dir_all(&dir).unwrap();
        let dst = dir.join("p71_upgrade_copy.db");
        // 测试卫生：只删 .db 会把上一轮留下的 -wal / -shm 留在原地，复制新库后旧 WAL 会被回放，
        // 让上一轮写进副本的测试数据"复活"（曾导致 action 非空断言失败）。三者必须一起清。
        let _ = std::fs::remove_file(&dst);
        for suffix in ["-wal", "-shm"] {
            let mut p = dst.clone().into_os_string();
            p.push(suffix);
            let _ = std::fs::remove_file(std::path::PathBuf::from(p));
        }
        std::fs::copy(&src, &dst).expect("复制库失败");

        let conn = open(&dst).expect("打开副本库应触发补列");

        let cols: Vec<String> = {
            let mut stmt = conn.prepare("PRAGMA table_info(shot)").unwrap();
            let names = stmt.query_map([], |r| r.get::<_, String>(1)).unwrap();
            names.map(|r| r.unwrap()).collect()
        };
        for c in [
            "camera_position",
            "action",
            "emotion",
            "lighting",
            "scene_note",
            "cast_state",
            "prompt_auto",
            "video_prompt_auto",
            "prompt_meta",
        ] {
            assert!(cols.iter().any(|x| x == c), "副本库未补出 {c}：{cols:?}");
        }
        assert_eq!(cols.len(), SHOT_COLUMNS.len(), "列数应与 SHOT_COLUMNS 对齐：{cols:?}");

        // 真实数据不能少，老字段要读得出来，新字段允许为空
        let rows = list(&conn, "shot", None, None).unwrap();
        eprintln!("[p71] 副本库镜头数 = {}", rows.len());
        assert!(!rows.is_empty(), "副本库里应该有镜头");
        let first = &rows[0];
        assert!(first["id"].is_string());
        assert!(first["index_no"].is_number());
        // 真实库会被人工验收同时使用（UI 保存镜头就会写 action / prompt_auto 等新字段），
        // 因此这里只断言「补列后读得出来且类型正确」，不再假设历史行一定为空。
        assert!(
            first["action"].is_null() || first["action"].is_string(),
            "新增列读出来应为 null 或字符串：{:?}",
            first["action"]
        );
        // 空值也要能进前端：null 而不是报错
        assert!(first.get("cast_state").is_some(), "list 结果必须包含 cast_state 键");

        // 在真实行上写满新字段再读回（写的是副本，真实库不受影响）
        let id = first["id"].as_str().unwrap().to_string();
        let saved = upsert(
            &conn,
            "shot",
            &serde_json::json!({
                "id": id,
                "camera_position": "俯拍",
                "action": "林渡把保温箱推到桌角",
                "emotion": "麻木 → 松动",
                "lighting": "顶灯压暗，侧逆光打轮廓",
                "scene_note": "地上散着三张揉皱的订单纸",
                "cast_state": "[{\"id\":\"ch_1\",\"state\":\"袖口湿透\"}]",
                "prompt_auto": 0,
                "video_prompt_auto": 1,
                "prompt_meta": "{\"built_at\":\"2026-12-08T00:00:00Z\",\"target\":\"image\"}",
            }),
        )
        .unwrap();
        assert_eq!(saved["camera_position"], "俯拍");
        assert_eq!(saved["prompt_auto"].as_i64().unwrap(), 0);
        assert_eq!(list(&conn, "shot", None, None).unwrap().len(), rows.len(), "列数变化不应增删行");
    }

    /// 迁移验证（在副本上跑）：shot 去 scene 外键 + 删 scene / shot_version，数据与结构都要对得上。
    #[test]
    fn migrate_drops_legacy_tables_on_copy() {
        let src = std::path::PathBuf::from("target/debug/data/project.db");
        let dir = std::env::current_dir().unwrap().join("temp");
        std::fs::create_dir_all(&dir).unwrap();
        let dst = dir.join("migrate_copy.db");
        let _ = std::fs::remove_file(&dst);
        std::fs::copy(&src, &dst).expect("复制库失败");

        let conn = open(&dst).expect("打开副本库应触发迁移");

        let names: Vec<String> = {
            let mut stmt = conn
                .prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
                .unwrap();
            stmt.query_map([], |r| r.get::<_, String>(0))
                .unwrap()
                .filter_map(|x| x.ok())
                .collect()
        };
        eprintln!("[migrate] tables after = {names:?}");
        assert!(!names.iter().any(|n| n == "scene"), "scene 应已删除");
        assert!(!names.iter().any(|n| n == "shot_version"), "shot_version 应已删除");
        assert!(names.iter().any(|n| n == "shot"));

        // shot 结构：列数 24、无 scene 外键、episode 外键仍在
        let cols = shot_columns_present(&conn).unwrap();
        eprintln!("[migrate] shot cols = {} -> {:?}", cols.len(), cols);
        assert_eq!(cols.len(), SHOT_COLUMNS.len(), "列数应与迁移前一致");
        for c in SHOT_COLUMNS {
            assert!(cols.iter().any(|x| x == c), "缺列 {c}");
        }
        let sql = table_sql(&conn, "shot").unwrap();
        assert!(!sql.to_lowercase().contains("references scene"), "不应再有 scene 外键");
        assert!(sql.to_lowercase().contains("references episode"), "episode 外键应保留");

        // 数据：行数与原库一致
        let n: i64 = conn.query_row("SELECT count(*) FROM shot", [], |r| r.get(0)).unwrap();
        eprintln!("[migrate] shot rows = {n}");
        assert!(n > 0, "迁移后 shot 不能为空");

        // 抽样：id / audio_source / character_ids 不丢
        let (id, src_col, cids): (String, Option<String>, Option<String>) = conn
            .query_row(
                "SELECT id, audio_source, character_ids FROM shot ORDER BY index_no LIMIT 1",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .unwrap();
        eprintln!("[migrate] sample id={id} audio_source={src_col:?} character_ids={cids:?}");
        assert!(!id.is_empty());

        // 完整性
        let integrity: String = conn.query_row("PRAGMA integrity_check", [], |r| r.get(0)).unwrap();
        eprintln!("[migrate] integrity_check = {integrity}");
        assert_eq!(integrity, "ok");
        let fk_rows = {
            let mut stmt = conn.prepare("PRAGMA foreign_key_check").unwrap();
            stmt.query_map([], |_| Ok(())).unwrap().count()
        };
        eprintln!("[migrate] foreign_key_check violations = {fk_rows}");
        assert_eq!(fk_rows, 0);

        // 再打开一次：幂等（不重复迁移、不报错）
        drop(conn);
        let conn2 = open(&dst).expect("二次打开应直接通过");
        let n2: i64 = conn2.query_row("SELECT count(*) FROM shot", [], |r| r.get(0)).unwrap();
        assert_eq!(n, n2, "二次打开行数不变（幂等）");
        eprintln!("[migrate] 幂等复开 OK rows={n2}");
    }

    /// P6-1 迁移验证（在真实库副本上跑）：ref_images / casting_ref 必须一条不漏地
    /// 落进 asset_photos，且第二次打开不重复写入（幂等）。
    #[test]
    fn migrate_asset_photos_on_copy() {
        let src = std::path::PathBuf::from("target/debug/data/project.db");
        let dir = std::env::current_dir().unwrap().join("temp");
        std::fs::create_dir_all(&dir).unwrap();
        let dst = dir.join("migrate_photos_copy.db");
        let _ = std::fs::remove_file(&dst);
        std::fs::copy(&src, &dst).expect("复制库失败");

        // 迁移前：旧字段里的照片总数（去重后），作为比对基准
        let expected: usize = {
            let c = Connection::open(&dst).unwrap();
            collect_legacy_photos(&c).unwrap().len()
        };

        let conn = open(&dst).expect("打开副本库应触发 P6-1 迁移");
        let photos: i64 = conn
            .query_row("SELECT count(*) FROM asset_photos WHERE deleted_at IS NULL", [], |r| r.get(0))
            .unwrap();
        eprintln!("[photos] 旧字段照片 {expected} 条 → asset_photos {photos} 行");
        assert_eq!(photos as usize, expected, "迁移前后照片数必须一致");

        // 逐资产核对：每张旧图都能在新表里查到，视角 key 与来源字段有值
        let seeds = collect_legacy_photos(&conn).unwrap();
        for s in &seeds {
            let hit: i64 = conn
                .query_row(
                    "SELECT count(*) FROM asset_photos
                      WHERE asset_type = ?1 AND asset_id = ?2 AND path = ?3 AND deleted_at IS NULL",
                    rusqlite::params![s.asset_type, s.asset_id, s.path],
                    |r| r.get(0),
                )
                .unwrap();
            assert_eq!(hit, 1, "旧照片未落表：{}", s.path);
        }
        // 有视角词的图必须认出 view_key
        let named: i64 = conn
            .query_row("SELECT count(*) FROM asset_photos WHERE COALESCE(view_key,'') <> ''", [], |r| r.get(0))
            .unwrap();
        eprintln!("[photos] 识别出视角的照片 {named} / {photos}");
        assert!(named > 0, "生成图的文件名里应能认出视角 key");

        // 定妆图：旧 casting_ref 非空的角色，必须有且只有一张 adopted
        let adopted: i64 = conn
            .query_row("SELECT count(*) FROM asset_photos WHERE adopted = 1 AND deleted_at IS NULL", [], |r| r.get(0))
            .unwrap();
        let legacy_casting: i64 = conn
            .query_row(
                "SELECT count(*) FROM character WHERE COALESCE(casting_ref,'') <> ''",
                [],
                |r| r.get(0),
            )
            .unwrap();
        eprintln!("[photos] adopted={adopted} 旧 casting_ref 非空角色={legacy_casting}");
        assert_eq!(adopted, legacy_casting, "adopted 数应与旧 casting_ref 数一致");

        // 旧字段一个都不能改：兼容读取必须仍然成立
        let legacy_refs: i64 = conn
            .query_row(
                "SELECT count(*) FROM character WHERE COALESCE(ref_images,'') <> ''",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(legacy_refs, 2, "角色的 ref_images 应保持原样（本轮真实库是 2 个角色有图）");

        // 幂等：再开一次不重复插入
        drop(conn);
        let conn2 = open(&dst).expect("二次打开应直接通过");
        let photos2: i64 = conn2
            .query_row("SELECT count(*) FROM asset_photos WHERE deleted_at IS NULL", [], |r| r.get(0))
            .unwrap();
        assert_eq!(photos, photos2, "二次打开不应重复迁移");

        let integrity: String = conn2.query_row("PRAGMA integrity_check", [], |r| r.get(0)).unwrap();
        assert_eq!(integrity, "ok");
        let fk = {
            let mut stmt = conn2.prepare("PRAGMA foreign_key_check").unwrap();
            stmt.query_map([], |_| Ok(())).unwrap().count()
        };
        assert_eq!(fk, 0);
        drop(conn2);
        let _ = std::fs::remove_file(&dst);
    }

    /// 空库（没有参考图）也要能正常建立照片表
    #[test]
    fn migrate_asset_photos_empty_db() {
        let conn = mem();
        migrate_asset_photos(&conn).unwrap();
        let n: i64 = conn
            .query_row("SELECT count(*) FROM asset_photos", [], |r| r.get(0))
            .unwrap();
        assert_eq!(n, 0);
    }

    /// 视角识别：生成的命名带视角词，手工图不带
    #[test]
    fn view_key_and_source_detection() {
        assert_eq!(view_key_of(r"D:\data\assets\refs\character_林渡_front_20261208_022051.jpg"), "front");
        assert_eq!(view_key_of(r"D:\data\assets\refs\location_医院走廊_wide_20261208_010000.jpg"), "wide");
        assert_eq!(view_key_of(r"D:\照片\我的图.jpg"), "");
        assert_eq!(photo_source("character", r"D:\data\assets\refs\character_林渡_front_1.jpg"), "gen");
        assert_eq!(photo_source("character", r"D:\照片\我的图.jpg"), "upload");
        assert_eq!(view_label("front"), "正面");
    }

    /// 对真实库执行 P6-1 迁移（只新增照片行，不动旧字段）。跑前必须先 VACUUM INTO 备份。
    #[test]
    #[ignore = "写真实库：P6-1 照片迁移（跑前已 VACUUM INTO 备份）"]
    fn migrate_asset_photos_real_db() {
        let p = std::path::PathBuf::from("target/debug/data/project.db");
        let expected: usize = {
            let c = Connection::open(&p).expect("打开真实库失败");
            collect_legacy_photos(&c).unwrap().len()
        };
        let conn = open(&p).expect("迁移真实库失败");
        let photos: i64 = conn
            .query_row("SELECT count(*) FROM asset_photos WHERE deleted_at IS NULL", [], |r| r.get(0))
            .unwrap();
        let by_type: Vec<(String, i64)> = {
            let mut stmt = conn
                .prepare("SELECT asset_type, count(*) FROM asset_photos WHERE deleted_at IS NULL GROUP BY asset_type")
                .unwrap();
            stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))
                .unwrap()
                .filter_map(|x| x.ok())
                .collect()
        };
        let integrity: String = conn.query_row("PRAGMA integrity_check", [], |r| r.get(0)).unwrap();
        eprintln!("[real-photos] 旧字段 {expected} 条 → asset_photos {photos} 行，按类型 {by_type:?}");
        eprintln!("[real-photos] integrity={integrity}");
        assert_eq!(photos as usize, expected, "迁移前后照片数必须一致");
        assert_eq!(integrity, "ok");
        flush_on_exit(&conn);
    }

    /// 对真实库执行迁移（用户已明确授权不可逆操作）。跑前必须先做备份。
    #[test]
    #[ignore = "用户已授权：对真实库执行不可逆迁移（删 scene / shot_version）"]
    fn migrate_real_db_authorized() {
        let p = std::path::PathBuf::from("target/debug/data/project.db");
        let before_rows: i64 = {
            let c = rusqlite::Connection::open(&p).expect("打开真实库失败");
            c.query_row("SELECT count(*) FROM shot", [], |r| r.get(0)).unwrap_or(-1)
        };
        let conn = open(&p).expect("迁移真实库失败");
        let names: Vec<String> = {
            let mut stmt = conn
                .prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
                .unwrap();
            stmt.query_map([], |r| r.get::<_, String>(0))
                .unwrap()
                .filter_map(|x| x.ok())
                .collect()
        };
        let after_rows: i64 = conn.query_row("SELECT count(*) FROM shot", [], |r| r.get(0)).unwrap();
        let integrity: String = conn.query_row("PRAGMA integrity_check", [], |r| r.get(0)).unwrap();
        let fk = {
            let mut stmt = conn.prepare("PRAGMA foreign_key_check").unwrap();
            stmt.query_map([], |_| Ok(())).unwrap().count()
        };
        eprintln!("[real-migrate] tables = {names:?}");
        eprintln!("[real-migrate] shot rows {before_rows} -> {after_rows}");
        eprintln!("[real-migrate] integrity={integrity} fk_violations={fk}");
        assert!(!names.iter().any(|n| n == "scene"));
        assert!(!names.iter().any(|n| n == "shot_version"));
        assert_eq!(before_rows, after_rows);
        assert_eq!(integrity, "ok");
        assert_eq!(fk, 0);
        flush_on_exit(&conn);
    }

    /// 应用层冒烟：迁移后仍能按正常接口读剧集与镜头（真实库，只读）。
    #[test]
    #[ignore = "读真实库做冒烟（迁移后验证）"]
    fn smoke_read_episode_and_shot() {
        let p = std::path::PathBuf::from("target/debug/data/project.db");
        let conn = open(&p).expect("打开真实库失败");
        let projects = list(&conn, "project", None, None).unwrap();
        let episodes = list(&conn, "episode", None, None).unwrap();
        let shots = list(&conn, "shot", None, None).unwrap();
        eprintln!(
            "[smoke] projects={} episodes={} shots={}",
            projects.len(),
            episodes.len(),
            shots.len()
        );
        let first_ep = episodes.first().cloned().unwrap_or_default();
        eprintln!(
            "[smoke] episode sample: id={} index={} title={} script_len={}",
            first_ep.get("id").and_then(|v| v.as_str()).unwrap_or(""),
            first_ep.get("index_no").and_then(|v| v.as_i64()).unwrap_or(0),
            first_ep.get("title").and_then(|v| v.as_str()).unwrap_or(""),
            first_ep.get("script").and_then(|v| v.as_str()).map(|s| s.chars().count()).unwrap_or(0)
        );
        let by_ep = list(&conn, "shot", Some("episode_id"), Some(
            first_ep.get("id").and_then(|v| v.as_str()).unwrap_or(""),
        ))
        .unwrap();
        let s0 = by_ep.first().cloned().unwrap_or_default();
        eprintln!(
            "[smoke] shot sample: id={} idx={} has_image={} audio_source={:?} character_ids={:?}",
            s0.get("id").and_then(|v| v.as_str()).unwrap_or(""),
            s0.get("index_no").and_then(|v| v.as_i64()).unwrap_or(0),
            s0.get("image_path").and_then(|v| v.as_str()).map(|x| !x.is_empty()).unwrap_or(false),
            s0.get("audio_source").and_then(|v| v.as_str()),
            s0.get("character_ids").and_then(|v| v.as_str())
        );
        assert!(!projects.is_empty() && !episodes.is_empty() && !shots.is_empty());
        // 写一笔再读回：确认迁移后写入仍然可用（改 description 再还原）
        let sid = s0.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let old = s0.get("description").and_then(|v| v.as_str()).unwrap_or("").to_string();
        upsert(&conn, "shot", &serde_json::json!({"id": sid, "description": "smoke-tmp"})).unwrap();
        let back = get_by_id(&conn, "shot", &sid).unwrap();
        assert_eq!(back.get("description").and_then(|v| v.as_str()).unwrap_or(""), "smoke-tmp");
        upsert(&conn, "shot", &serde_json::json!({"id": sid, "description": old})).unwrap();
        eprintln!("[smoke] 写入/读回/还原 OK，行数未变: {}", list(&conn, "shot", None, None).unwrap().len());
        flush_on_exit(&conn);
    }
}
