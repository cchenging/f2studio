/** shotView：分镜视图模型（纯函数，无副作用）—— 质检徽章 badgesOf / 顶部统计 statsOf / 生视频驱动方式推导 driveOf / 连戏可用性 chainReady / 空值统一渲染 dash */
import type { Episode, Shot } from "../../lib/api";
import { healthWord, healthWordText, type HealthCode } from "../../lib/health/tokens";
import { buildShotHealthItems, type HealthItem } from "../../lib/health/report";

/** 非空判定：null / undefined / 纯空白都算空 */
const has = (v: unknown) => String(v ?? "").trim() !== "";

/** 节点健康度：只进徽章 tooltip 与「更多工具 → 节点详情」，不再占横幅 */
export type HealthState = "fresh" | "stale" | "unknown";

const HEALTH_TEXT: Record<HealthState, string> = {
  fresh: "节点状态：新鲜",
  stale: "节点状态：过期",
  unknown: "节点状态：未知 · 需确认",
};

export type BadgeKind = "noImage" | "draftImage" | "noVideo" | "stalePrompt" | "ok";
export type BadgeTone = "neutral" | "warn" | "ok";

export type Badge = {
  kind: BadgeKind;
  /** 徽章文案：缺图 / 图为草案 / 缺视频 / 图已过期 / 合格（状态词取 lib/health/tokens.ts，禁自造同义词） */
  text: string;
  tone: BadgeTone;
  /** hover 说明（词表解释句，点开是同一个不可用原因面板） */
  title: string;
  /** 词表状态码：有 code 的徽章可点开统一解释面板；缺图/合格不是六词表状态，不带 code */
  code?: HealthCode;
  /** 该词在本镜上的条目（面板里展示对象与成因） */
  items?: HealthItem[];
};

/**
 * 质检徽章（设计 §5.3，前端派生不新增命令）。
 * 五档：缺图 muted / 图为草案 amber / 缺视频 muted / 图已过期 amber / 合格 emerald。
 * 合格只在没有任何问题徽章时出，且最多一个。
 * 状态词与解释全部来自 lib/health/tokens.ts；逐镜判定与成因来自 buildShotHealthItems（与体检清单同源）。
 */
export function badgesOf(s: Shot, episode: Episode | null, health?: HealthState): Badge[] {
  const out: Badge[] = [];
  const img = has(s.image_path);
  const vid = has(s.video_path);
  const epHash = String(episode?.script_hash ?? "").trim();
  const shotItems = buildShotHealthItems(s, epHash);
  const itemsOf = (code: HealthCode) => shotItems.filter((it) => it.code === code);
  const reason = (code: HealthCode): Pick<Badge, "text" | "title" | "code" | "items"> => ({
    text: healthWordText(code),
    title: healthWord(code).explain,
    code,
    items: itemsOf(code),
  });

  if (!img) {
    out.push({ kind: "noImage", text: "缺图", tone: "neutral", title: "还没有画面：点「出图」出一张" });
  }
  if (Number(s.image_draft ?? 0) === 1) {
    out.push({ kind: "draftImage", tone: "warn", ...reason("draft_image") });
  }
  if (img && !vid) {
    out.push({ kind: "noVideo", tone: "neutral", ...reason("no_video") });
  }

  const srcHash = String(s.source_script_hash ?? "").trim();
  if (img && srcHash && epHash && srcHash !== epHash) {
    out.push({ kind: "stalePrompt", tone: "warn", ...reason("stale_image") });
  }

  if (out.length === 0) {
    out.push({
      kind: "ok",
      text: "合格",
      tone: "ok",
      title: health ? `有图 + 有提示词 + 正文未变 · ${HEALTH_TEXT[health]}` : "有图 + 有提示词 + 正文未变",
    });
  }
  return out;
}

/** 顶部统计：镜数 / 总时长（秒）/ 已出图 / 已配音 */
export function statsOf(shots: Shot[]): { count: number; totalSec: number; withImg: number; voiced: number } {
  let totalSec = 0;
  let withImg = 0;
  let voiced = 0;
  for (const s of shots) {
    totalSec += Number(s.duration_sec ?? 0);
    if (has(s.image_path)) withImg += 1;
    if (has(s.audio_path)) voiced += 1;
  }
  return { count: shots.length, totalSec, withImg, voiced };
}

/** asset_ref = 按资产参考图生视频（2026-12-27 起的默认，与后端 videoframe::norm_drive 同源） */
export type DriveKind = "asset_ref" | "first_frame" | "first_last" | "ref_video" | "multi_asset";

export const DRIVE_LABEL: Record<DriveKind, string> = {
  asset_ref: "按资产参考（推荐）",
  first_frame: "首帧图（连戏用）",
  first_last: "首尾帧（连戏用）",
  ref_video: "参考视频",
  multi_asset: "多元素参考",
};

/**
 * 生视频驱动方式（设计 §5.1 / §5.2）。
 * 2026-12-27 用户拍板顺序：资产参考图 → 生视频 → 视频出来后才谈首/尾帧。
 * 口径：video_drive 有合法值取之；否则 reference_video 非空 → ref_video；否则 asset_ref（默认，不送帧）。
 * NULL 不回写库，避免迁移期脏写。
 */
export function driveOf(s: Shot): DriveKind {
  const d = String(s.video_drive ?? "").trim();
  if (
    d === "asset_ref" ||
    d === "first_frame" ||
    d === "first_last" ||
    d === "ref_video" ||
    d === "multi_asset"
  ) {
    return d;
  }
  return has(s.reference_video) ? "ref_video" : "asset_ref";
}

/** 连戏可用性：上一镜必须有 video_path（取它的尾帧当本镜首帧） */
export function chainReady(shots: Shot[], i: number): boolean {
  if (i <= 0 || i >= shots.length) return false;
  return has(shots[i - 1]?.video_path);
}

/** 空值统一渲染：null / undefined / 空串 → "—"，数字 0 保留 */
export function dash(v: unknown): string {
  if (v === null || v === undefined) return "—";
  if (typeof v === "string") return v.trim() === "" ? "—" : v;
  return String(v);
}
