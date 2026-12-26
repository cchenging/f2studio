import type { Genre } from "./ideas";
import tpl1 from "../../../assets/home/tpl-1.jpg";
import tpl2 from "../../../assets/home/tpl-2.jpg";
import tpl3 from "../../../assets/home/tpl-3.jpg";
import tpl4 from "../../../assets/home/tpl-4.jpg";

/** 首页 · 快速模板行（4 张横向小卡） */
export interface QuickTemplate {
  key: string;
  title: string;
  desc: string;
  genre: Genre;
  platform: string;
  /** 建项目时拼进一句话梗概的种子文案 */
  seed: string;
  /** 模板小卡的强调色（只用于顶部细条） */
  accent: string;
  /** 16:9 模板封面图 */
  cover: string;
}

export const QUICK_TEMPLATES: QuickTemplate[] = [
  {
    key: "ad",
    title: "一键广告视频",
    desc: "15 秒卖点直给，钩子在前 3 秒",
    genre: "都市",
    platform: "抖音",
    seed: "15 秒广告片：开场痛点 → 产品亮相 → 限时优惠，全程快剪配字幕",
    accent: "from-violet-400/70 to-fuchsia-400/40",
    cover: tpl3,
  },
  {
    key: "viral",
    title: "一键爆款短片",
    desc: "反转结尾，完播率优先",
    genre: "悬疑",
    platform: "抖音",
    seed: "反转短剧：30 秒内两层反转，最后一句台词翻盘",
    accent: "from-cyan-300/70 to-sky-400/40",
    cover: tpl1,
  },
  {
    key: "novel",
    title: "小说推文转漫剧",
    desc: "原文改分镜，漫剧风成片",
    genre: "恋爱",
    platform: "快手",
    seed: "小说推文漫剧：保留原文金句，画面走国漫厚涂，配音加情绪起伏",
    accent: "from-orange-300/70 to-amber-400/40",
    cover: tpl4,
  },
  {
    key: "talk",
    title: "口播带货",
    desc: "主播口播 + 商品近景交替",
    genre: "都市",
    platform: "视频号",
    seed: "口播带货：真人出镜讲痛点，商品特写穿插，结尾喊单",
    accent: "from-pink-400/70 to-rose-400/40",
    cover: tpl2,
  },
];

/** 左下角用户登录卡片 */
export const MOCK_USER = {
  name: "陈小满",
  handle: "@xiaoman · 创作者",
  status: "在线",
  initial: "陈",
};

/** 左下角 Balance 漫点卡 */
export const MOCK_BALANCE = {
  points: 1280,
  todayOutput: 3,
  streakDays: 7,
};

/** 高级选项 · 画幅候选（当前数据库无该字段，仅本次建项目时随梗概备注） */
export const ASPECTS = ["9:16 竖版", "16:9 横版", "1:1 方形"] as const;
