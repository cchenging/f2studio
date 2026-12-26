import type { Genre } from "./ideas";

/** 右侧 · AI 剧热榜 Top7 */
export interface HotShow {
  rank: number;
  title: string;
  /** 播放量（展示用文案） */
  plays: string;
  /** 涨跌百分比：正数涨、负数跌 */
  delta: number;
  /** 题材：只用于挑一张气质对得上的封面，不参与展示 */
  genre: Genre;
}

export const HOT_SHOWS: HotShow[] = [
  { rank: 1, title: "闪婚后总裁天天宠", plays: "1.28 亿", delta: 12.4, genre: "恋爱" },
  { rank: 2, title: "第三次报警", plays: "9642 万", delta: 8.1, genre: "悬疑" },
  { rank: 3, title: "我在修真界送外卖", plays: "8317 万", delta: 5.6, genre: "玄幻" },
  { rank: 4, title: "归来仍是替身", plays: "7208 万", delta: -2.3, genre: "复仇" },
  { rank: 5, title: "凌晨三点的便利店", plays: "6541 万", delta: 3.9, genre: "都市" },
  { rank: 6, title: "记忆回收站", plays: "5733 万", delta: -1.1, genre: "科幻" },
  { rank: 7, title: "扫地僧是我爸", plays: "5109 万", delta: 6.8, genre: "逆袭" },
];

/** 右侧 · 创作者榜 */
export interface Creator {
  name: string;
  /** 头像用首字 */
  initial: string;
  /** 近 7 日涨粉（展示用文案） */
  gain: string;
  tag: string;
}

export const CREATORS: Creator[] = [
  { name: "陈小满", initial: "陈", gain: "+1.2 万", tag: "短剧" },
  { name: "林见白", initial: "林", gain: "+9863", tag: "悬疑" },
  { name: "苏晚", initial: "苏", gain: "+7240", tag: "恋爱" },
  { name: "周不疑", initial: "周", gain: "+6118", tag: "玄幻" },
  { name: "阿岚", initial: "阿", gain: "+5302", tag: "校园" },
];

/** 右侧 · 赚漫点任务 */
export interface PointTask {
  key: string;
  title: string;
  desc: string;
  points: number;
}

export const POINT_TASKS: PointTask[] = [
  { key: "publish", title: "发布 1 条作品", desc: "任意一集成片发布到平台", points: 80 },
  { key: "course", title: "看完《AI 短剧起飞课》", desc: "共 12 讲，约 26 分钟", points: 60 },
  { key: "invite", title: "邀请 1 位好友", desc: "对方完成首个项目即到账", points: 200 },
];

/** 右侧 · 本周挑战赛 */
export const WEEKLY_CHALLENGE = {
  title: "本周挑战赛 · 反转 30 秒",
  desc: "用 30 秒讲完一个反转，点赞前 10 名瓜分 5000 漫点，周日 24:00 截止。",
  cta: "去参赛",
  prize: "5000 漫点",
  joined: 1286,
};
