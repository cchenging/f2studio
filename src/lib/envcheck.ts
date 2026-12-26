/**
 * G-15 环境体检（纯模型 · 零 React · 零 window）。
 *
 * 后端 `env_check` 只回传事实（工具是否能跑、磁盘剩余字节、`PRAGMA integrity_check` 结果），
 * 本文件把事实翻译成**唯一口径**的中文结论与修复动作（与 G-14 同一原则：
 * 每项异常一句结论 + 一个修复动作，设置页、顶部提醒、日志都引用这一份，不各写各的）。
 *
 * 判定与阈值：
 * - ffmpeg 不可用 → 失败（合成/转码无法进行）；
 * - ffprobe 不可用 → 告警（合成仍可跑，但真实音频时长只能走兜底估算）；
 * - 数据目录所在磁盘剩余空间 < 512MB 失败、< 2GB 告警；
 * - project.db 完整性检查返回 `ok` 才是正常；被其他连接占用标「待确认」，不误判为损坏。
 */

export type EnvLevel = "ok" | "warn" | "fail" | "unknown";
export type EnvKey = "ffmpeg" | "ffprobe" | "disk" | "db";

export interface EnvToolFact {
  ok?: boolean;
  version?: string;
  path?: string;
  error?: string;
}

export interface EnvDiskFact {
  ok?: boolean;
  drive?: string;
  free_bytes?: number;
  total_bytes?: number;
  error?: string;
}

export interface EnvDbFact {
  ok?: boolean;
  bytes?: number;
  integrity?: string;
  error?: string;
  busy?: boolean;
}

/** 后端 `env_check` 的回传结构（与 src-tauri/src/envcheck.rs 的 JSON 字段一一对应） */
export interface EnvFacts {
  ffmpeg?: EnvToolFact | null;
  ffprobe?: EnvToolFact | null;
  disk?: EnvDiskFact | null;
  db?: EnvDbFact | null;
  checked_at?: string;
  /** 浏览器预览态：不读本机环境，也不产出结论 */
  unsupported?: boolean;
}

export interface EnvItem {
  key: EnvKey;
  title: string;
  level: EnvLevel;
  /** 中文结论：一句话说清现状与后果 */
  verdict: string;
  /** 事实细节（版本 / 容量 / 校验结果），不含绝对路径 */
  detail: string;
  /** 修复动作；正常或待确认时为空串 */
  fix: string;
}

export interface EnvReport {
  items: EnvItem[];
  /** 整体级别：fail > warn > unknown > ok */
  level: EnvLevel;
  /** 需要处理的项数（失败 + 告警） */
  needsFix: number;
  /** 无法确认的项数（例如数据库被占用） */
  unknown: number;
  ok: boolean;
  /** 短摘要：「2 项需处理 · 1 项待确认」/「4 项全部正常」 */
  short: string;
  /** 完整摘要：「环境体检：2 项需处理 · 1 项待确认」 */
  summary: string;
}

/** 磁盘告警阈值（低于即告警） */
export const DISK_FAIL_BYTES = 512 * 1024 * 1024;
/** 磁盘失败阈值（低于即失败） */
export const DISK_WARN_BYTES = 2 * 1024 * 1024 * 1024;

/** 检查项固定顺序与标题（全站唯一） */
export const ENV_ITEM_TITLES: Record<EnvKey, string> = {
  ffmpeg: "合成组件 ffmpeg",
  ffprobe: "时长探测 ffprobe",
  disk: "磁盘空间",
  db: "工程数据库",
};

/** 修复动作（全站唯一，任何界面要告诉用户怎么修都引用这里） */
export const ENV_FIX = {
  ffmpeg: "安装 FFmpeg 并加入 PATH，或把 ffmpeg.exe 放到软件目录 bin 下，重启应用",
  ffprobe: "把 ffprobe.exe 与 ffmpeg.exe 放在同一目录（或加入 PATH），重启应用",
  disk: "清理数据目录所在磁盘，或到「设置 → 存储与工程」把数据目录换到剩余空间更大的盘",
  db: "先停止继续写入，到「设置 → 存储与工程」备份工程，再从备份恢复或导出诊断包排查",
  dbBusy: "关闭同时占用该工程的其他窗口，稍后点「重新体检」",
} as const;

/** 环境体检字节格式化（0.9 MB / 12.3 GB） */
export function fmtEnvBytes(bytes?: number | null): string {
  const b = Math.max(0, Number(bytes ?? 0));
  if (b < 1024) return `${Math.round(b)} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  if (b < 1024 * 1024 * 1024) return `${(b / 1024 / 1024).toFixed(1)} MB`;
  return `${(b / 1024 / 1024 / 1024).toFixed(1)} GB`;
}

/** 取版本行前 3 段（`ffmpeg version 7.1-full_build-www.gyan.dev ...` → 截到版本号） */
export function shortToolVersion(line?: string | null): string {
  const s = String(line ?? "").trim();
  if (!s) return "";
  return s.split(/\s+/).slice(0, 3).join(" ");
}

function diskName(drive?: string): string {
  const d = String(drive ?? "").trim();
  if (!d) return "数据目录所在磁盘";
  return d.endsWith(":") ? `${d} 盘` : d;
}

function toolItem(
  key: "ffmpeg" | "ffprobe",
  fact: EnvToolFact | null | undefined,
): EnvItem {
  const title = ENV_ITEM_TITLES[key];
  if (!fact) {
    return { key, title, level: "unknown", verdict: "未能确认组件状态", detail: "后端没有返回检查结果", fix: "" };
  }
  if (fact.ok) {
    const ver = shortToolVersion(fact.version);
    return {
      key,
      title,
      level: "ok",
      verdict: key === "ffmpeg" ? "合成组件可用" : "时长读取可用",
      detail: ver || "已找到可执行文件并能运行",
      fix: "",
    };
  }
  const why = String(fact.error ?? "").trim();
  if (key === "ffmpeg") {
    return {
      key,
      title,
      level: "fail",
      verdict: "无法合成成片",
      detail: why ? `未能运行 ffmpeg：${why}` : "未找到可运行的 ffmpeg",
      fix: ENV_FIX.ffmpeg,
    };
  }
  return {
    key,
    title,
    level: "warn",
    verdict: "音频真实时长可能读不到",
    detail: why
      ? `未能运行 ffprobe：${why}（合成仍可进行，音频时长会按兜底估算）`
      : "未找到可运行的 ffprobe（合成仍可进行，音频时长会按兜底估算）",
    fix: ENV_FIX.ffprobe,
  };
}

function diskItem(fact: EnvDiskFact | null | undefined): EnvItem {
  const title = ENV_ITEM_TITLES.disk;
  if (!fact) {
    return { key: "disk", title, level: "unknown", verdict: "未能读取磁盘空间", detail: "后端没有返回检查结果", fix: "" };
  }
  if (!fact.ok) {
    const why = String(fact.error ?? "").trim();
    return {
      key: "disk",
      title,
      level: "unknown",
      verdict: "未能读取磁盘剩余空间",
      detail: why || "系统没有返回磁盘容量",
      fix: "",
    };
  }
  const free = Number(fact.free_bytes ?? 0);
  const total = Number(fact.total_bytes ?? 0);
  const capacity = `${diskName(fact.drive)}可用 ${fmtEnvBytes(free)} / 共 ${fmtEnvBytes(total)}`;
  if (free < DISK_FAIL_BYTES) {
    return { key: "disk", title, level: "fail", verdict: "磁盘空间不足，出图与合成会写盘失败", detail: capacity, fix: ENV_FIX.disk };
  }
  if (free < DISK_WARN_BYTES) {
    return { key: "disk", title, level: "warn", verdict: "磁盘空间偏紧，出图与合成可能写满磁盘", detail: capacity, fix: ENV_FIX.disk };
  }
  return { key: "disk", title, level: "ok", verdict: "磁盘空间充足", detail: capacity, fix: "" };
}

function dbItem(fact: EnvDbFact | null | undefined): EnvItem {
  const title = ENV_ITEM_TITLES.db;
  if (!fact) {
    return { key: "db", title, level: "unknown", verdict: "未能确认数据库完整性", detail: "后端没有返回检查结果", fix: "" };
  }
  if (fact.ok) {
    return {
      key: "db",
      title,
      level: "ok",
      verdict: "工程数据库完整",
      detail: `完整性检查通过 · ${fmtEnvBytes(fact.bytes)}`,
      fix: "",
    };
  }
  if (fact.busy) {
    return {
      key: "db",
      title,
      level: "unknown",
      verdict: "数据库正被占用，暂未完成校验",
      detail: String(fact.error ?? "").trim() || "有其他连接正在读写该工程",
      fix: ENV_FIX.dbBusy,
    };
  }
  const integrity = String(fact.integrity ?? "").trim();
  const error = String(fact.error ?? "").trim();
  return {
    key: "db",
    title,
    level: "fail",
    verdict: "工程数据库校验未通过",
    detail: error
      ? `无法完成完整性检查：${error}`
      : `完整性检查返回：${integrity || "未知结果"}（继续写入可能扩大损坏）`,
    fix: ENV_FIX.db,
  };
}

/** 事实 → 报告（纯函数；同一份事实任何时候得到逐字相同的结果） */
export function buildEnvReport(facts?: EnvFacts | null): EnvReport {
  if (!facts || facts.unsupported) {
    return {
      items: [],
      level: "ok",
      needsFix: 0,
      unknown: 0,
      ok: true,
      short: "浏览器预览模式不做环境体检",
      summary: "浏览器预览模式不做环境体检",
    };
  }
  const items: EnvItem[] = [
    toolItem("ffmpeg", facts.ffmpeg),
    toolItem("ffprobe", facts.ffprobe),
    diskItem(facts.disk),
    dbItem(facts.db),
  ];
  const fail = items.filter((i) => i.level === "fail").length;
  const warn = items.filter((i) => i.level === "warn").length;
  const unknown = items.filter((i) => i.level === "unknown").length;
  const needsFix = fail + warn;
  const passed = items.length - needsFix - unknown;
  const level: EnvLevel = fail > 0 ? "fail" : warn > 0 ? "warn" : unknown > 0 ? "unknown" : "ok";
  const parts: string[] = [];
  if (needsFix === 0 && unknown === 0) {
    parts.push(`${items.length} 项全部正常`);
  } else {
    if (needsFix > 0) parts.push(`${needsFix} 项需处理`);
    if (unknown > 0) parts.push(`${unknown} 项待确认`);
    if (passed > 0) parts.push(`${passed} 项通过`);
  }
  const short = parts.join(" · ");
  return {
    items,
    level,
    needsFix,
    unknown,
    ok: needsFix === 0 && unknown === 0,
    short,
    summary: `环境体检：${short}`,
  };
}

/** 首个需要关注（非 ok）的检查项，供顶部提醒取一句结论 */
export function firstEnvProblem(report?: EnvReport | null): EnvItem | null {
  if (!report) return null;
  return report.items.find((i) => i.level !== "ok") ?? null;
}

/** 级别 → 徽章词（全站唯一） */
export function envLevelWord(level: EnvLevel): string {
  if (level === "ok") return "正常";
  if (level === "warn") return "告警";
  if (level === "fail") return "失败";
  return "待确认";
}
