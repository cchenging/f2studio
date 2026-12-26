/**
 * 首页右侧栏的真实数据层（不伪造）。
 *
 * 三块榜单的数据来源：
 * 1) 热榜：红果短剧热榜（zongyimi 镜像页，服务端渲染静态 HTML）
 *    —— 走 Rust 侧 reqwest 带桌面 UA 先取索引页拿最新日期链接，再取当期详情页 HTML，
 *       前端用正则解析条目，只保留 3D漫 / 真人AI 两类作为「AI 剧」，剔除实拍；
 * 2) 创作者榜：本地真实统计（projects + episode 全表），按「成片集数 → 成稿集数 → 更新时间」排序；
 *
 * 热榜请求失败或解析不出条目时，不伪造、也不回退社会新闻，卡片直接显示不可用提示。
 * 创作者榜为空时才回退 mockHome 的演示常量，并显式标注「示例」。
 */
import type { Episode, Project } from "../../lib/api";

/** 榜单索引页（内含历史日期链接） */
export const RANK_INDEX_URL = "https://www.zongyimi.com/drama/rankings/hongguo/";
/** 索引页里日期链接的形态：/drama/rankings/hongguo/2026-12-13/ */
const RANK_DATE_RE = /\/drama\/rankings\/hongguo\/(\d{4}-\d{2}-\d{2})\//g;

/** 只保留这两类标签首词作为 AI 剧（实拍剔除） */
export const AI_GENRES = ["3D漫", "真人AI"] as const;

export type LiveHot = {
  /** 原榜名次（保留原始序号，便于和榜单页对照） */
  rank: number;
  title: string;
  /** 题材标签，已按原顺序去空 */
  tags: string[];
  /** 热度值（已做万/亿缩写） */
  hot: string;
  /** 作品资料页绝对地址，可能为空 */
  url: string;
};

/** 一期完整榜单：日期 + 过滤后的条目 */
export type LiveHotBoard = {
  /** 榜单日期 YYYY-MM-DD */
  date: string;
  rows: LiveHot[];
};

export type LiveCreator = {
  name: string;
  initial: string;
  /** 右侧涨粉位置显示的统计值，如「成片 3 集」 */
  gain: string;
  tag: string;
};

export type LiveGenreHeat = { name: string; count: number };

/** 大数字缩写：77,890,000 → 7789万；128,000,000 → 1.3亿 */
function shortNum(v: string): string {
  const t = String(v ?? "").trim();
  if (!t) return "";
  const n = Number(t.replace(/[^\d.]/g, ""));
  if (!Number.isFinite(n) || n <= 0) return t.replace(/\s+/g, "");
  if (n >= 1_0000_0000) return `${(n / 1_0000_0000).toFixed(1)}亿`;
  if (n >= 10000) return `${Math.round(n / 10000)}万`;
  return String(Math.round(n));
}

/** 去标签 + 还原常见实体，得到纯文本 */
function plain(html: string): string {
  return String(html ?? "")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&amp;/gi, "&")
    .replace(/\s+/g, " ")
    .trim();
}

/** 从索引页 HTML 里取最新榜单日期（YYYY-MM-DD）；取不到返回空串 */
export function parseLatestRankDate(html: string): string {
  const found = new Set<string>();
  RANK_DATE_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = RANK_DATE_RE.exec(String(html ?? ""))) !== null) found.add(m[1]);
  const list = [...found].sort();
  return list.length ? list[list.length - 1] : "";
}

/** 由日期拼当期详情页地址 */
export function rankUrlOf(date: string): string {
  return `${RANK_INDEX_URL}${date}/`;
}

/**
 * 解析榜单详情页 HTML。条目结构：
 * <li class="rank-row">
 *   <div class="rank-position rank-leading">1</div>
 *   <div class="rank-work-title"><h2><a>剧名</a></h2></div>
 *   <p class="rank-work-tags">3D漫,玄幻,系统</p>
 *   <div class="rank-work-facts"><span>400 集</span><span>出品：xxx</span></div>
 *   <div class="rank-metrics"><span>热度值</span><strong>77,890,000</strong></div>
 * </li>
 * 只保留标签首词属于 AI_GENRES 的条目，按原榜名次升序取前 top 条。
 */
export function parseHongguoRank(html: string, top = 10): LiveHot[] {
  const src = String(html ?? "");
  const chunks = src.split('<li class="rank-row">').slice(1);
  const rows: LiveHot[] = [];
  for (const chunk of chunks) {
    const block = chunk.split("</li>")[0] ?? "";
    if (!block) continue;

    const posM = block.match(/class="rank-position[^"]*"\s*>\s*([\d]+)\s*</);
    const rank = posM ? Number(posM[1]) : 0;
    if (!rank) continue;

    const titleM = block.match(/class="rank-work-title"[^>]*>\s*<h2[^>]*>\s*<a[^>]*>([\s\S]*?)<\/a>/);
    const title = plain(titleM?.[1] ?? "");
    if (!title) continue;

    const linkM = block.match(/class="rank-work-title"[^>]*>[\s\S]*?<a[^>]*href="([^"]+)"/);
    const href = (linkM?.[1] ?? "").trim();
    const url = href ? (href.startsWith("http") ? href : `https://www.zongyimi.com${href}`) : "";

    const tagsM = block.match(/class="rank-work-tags"[^>]*>([\s\S]*?)<\/p>/);
    const tags = plain(tagsM?.[1] ?? "")
      .split(/[,，、|\/]/)
      .map((t) => t.trim())
      .filter(Boolean);

    const hotM = block.match(/class="rank-metrics"[\s\S]*?<strong[^>]*>([\s\S]*?)<\/strong>/);
    const hot = shortNum(plain(hotM?.[1] ?? ""));

    const genre = tags[0] ?? "";
    if (!(AI_GENRES as readonly string[]).includes(genre)) continue;

    rows.push({ rank, title, tags, hot, url });
  }
  rows.sort((a, b) => a.rank - b.rank);
  return rows.slice(0, top);
}

/** 两段式拉取：索引页 → 最新日期 → 当期详情页 → 解析；任何一步失败都抛错 */
export async function fetchHotBoard(
  fetchHtml: (url: string) => Promise<string>,
  top = 10,
): Promise<LiveHotBoard> {
  const index = await fetchHtml(RANK_INDEX_URL);
  const date = parseLatestRankDate(index);
  if (!date) throw new Error("榜单索引页未取到日期");

  const page = await fetchHtml(rankUrlOf(date));
  const rows = parseHongguoRank(page, top);
  if (rows.length === 0) throw new Error("榜单暂无可用的 AI 剧条目");
  return { date, rows };
}

/** 本地创作者榜：以项目为统计单元，按产出排序（本地只有单人，用作品维度更有信息量） */
export function localCreators(projects: Project[], episodes: Episode[], limit = 4): LiveCreator[] {
  const rows = projects.map((p) => {
    const eps = episodes.filter((e) => String(e.project_id) === String(p.id));
    const drafts = eps.filter((e) => String(e.script ?? "").trim() !== "").length;
    const composed = eps.filter((e) => String(e.compose_path ?? "").trim() !== "").length;
    const title = String(p.title ?? "").trim() || "未命名短剧";
    return {
      name: title,
      initial: title.slice(0, 1),
      gain: composed > 0 ? `成片 ${composed} 集` : drafts > 0 ? `成稿 ${drafts} 集` : `共 ${eps.length} 集`,
      tag: [String(p.genre ?? "").trim(), String(p.platform ?? "").trim()].filter(Boolean).join(" · ") || "题材未填",
      composed,
      drafts,
      eps: eps.length,
      at: String(p.updated_at ?? ""),
    };
  });
  rows.sort(
    (a, b) => b.composed - a.composed || b.drafts - a.drafts || b.eps - a.eps || b.at.localeCompare(a.at),
  );
  return rows.slice(0, limit).map(({ name, initial, gain, tag }) => ({ name, initial, gain, tag }));
}
