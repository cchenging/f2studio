import type { Row } from "./base";

export type ProviderKind = "text" | "image" | "video" | "tts";

export interface ProviderConfig extends Row {
  kind: ProviderKind;
  name: string;
  base_url: string;
  api_key_masked?: string;
  model: string;
  concurrency: number;
  price_in?: number;
  price_out?: number;
  timeout_sec: number;
  priority: number;
  enabled: number;
  extra?: string;
  /** 最近一次模型连接的持久化结果（后端 provider_test / provider_probe 写回）。
   *  last_test_ok 是 1 / 0；null / 缺省 = 从未测过。last_test_at 是本机时间串，
   *  可能已经很旧——前端必须按「超过 7 天降级为过期」处理，不能当永久绿灯。 */
  last_test_at?: string;
  last_test_ok?: number;
  last_test_msg?: string;
  /** 参考图能力探测缓存（JSON：image_ref / image_ref_max / model） */
  capabilities?: string;
  /** 勾选的常用模型 id 数组（JSON 字符串）；为空时下拉回落全列表 */
  models_json?: string;
  /** 上次 /models 拉取结果缓存（JSON 字符串，ModelInfo[]） */
  models_cache_json?: string;
  /** 上次 /models 拉取时间（本机时间串），用于「上次获取 x 天前」 */
  models_fetched_at?: string;
  /** 每厂商代理覆盖：auto（默认）/ direct / proxy */
  proxy_mode?: "auto" | "direct" | "proxy";
}

export interface ModelInfo {
  id: string;
  owned_by?: string;
}

export interface ProviderTestResult {
  ok: boolean;
  message: string;
  latency_ms: number;
  url?: string;
  models?: ModelInfo[];
  /** 本次测试的持久化结果（后端在写回库的同时随返回值带出，前端不必二次请求） */
  last_test_at?: string;
  last_test_ok?: number;
  last_test_msg?: string;
}

/** 未保存的通道也能直接探测 / 拉模型列表 */
export interface ProbeInput {
  id?: string;
  base_url?: string;
  api_key?: string;
  timeout_sec?: number;
}

/** 存储位置（数据库 / 导出 / 素材） */
export interface StorageInfo {
  ok: boolean;
  root: string;
  /** 当前真正在用的库文件绝对路径。重启后"数据消失"多半是它跟你以为的不是同一个 */
  db_path: string;
  db_exists?: boolean;
  db_size?: number;
  project_count?: number;
  exports_dir: string;
  assets_dir: string;
  images_dir: string;
  videos_dir: string;
  refs_dir: string;
  default_root: string;
  legacy_root: string;
  cfg_path: string;
  /** 启动日志路径：回退根目录、迁移、退出落盘都会记在这里 */
  log_path?: string;
  /** 非空说明启动时自动换过库（exe 同级不可写 / storage.json 指向不可写目录） */
  fallback_reason?: string;
  /** 非空说明本次启动做过数据迁移 */
  migrate_note?: string;
  is_default: boolean;
  writable: boolean;
  moved?: number;
  message?: string;
}

export type LlmScene =
  | "inspiration"
  /** 角色设计模板：分段角色设计提示词 + 负向提示词 */
  | "character_design"
  | "topic"
  | "setting"
  | "plan"
  | "costume"
  | "outline"
  | "script"
  | "shot"
  | "shot_fix"
  | "asset"
  | "cast"
  /** 剧组窗口的意图解析：一句话 → 动作目录里的一个 id（L2 慢路径） */
  | "crew_intent"
  /** 按镜头描述判断出场角色（只从名单里选 id，输出一个 JSON 数组） */
  | "shot_cast"
  | "review";

/** 项目备份结果（`project_backup` 命令） */
export interface BackupResult {
  ok: boolean;
  /** 备份出来的完整库绝对路径 */
  path: string;
  /** 备份文件所在目录（用于「打开目录」） */
  dir: string;
  bytes: number;
  /** 备份库里读到的项目数，后端已与源库核对过 */
  project_count: number;
  /** 备份时真正在用的源库路径 */
  db_path: string;
  /** 备份前 checkpoint 的结论（WAL 帧数 / 是否清空） */
  wal_note: string;
  message: string;
}
