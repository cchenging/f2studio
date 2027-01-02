import type { Genre } from "./ideas";

/** 热门案例本地示例（真实热榜不可达时兜底，封面用真实项目图） */
export interface HotShow {
  rank: number;
  title: string;
  genre: Genre;
}

export const HOT_SHOWS: HotShow[] = [
  { rank: 1, title: "闪婚后总裁天天宠", genre: "恋爱" },
  { rank: 2, title: "第三次报警", genre: "悬疑" },
  { rank: 3, title: "我在修真界送外卖", genre: "玄幻" },
  { rank: 4, title: "归来仍是替身", genre: "复仇" },
  { rank: 5, title: "凌晨三点的便利店", genre: "都市" },
  { rank: 6, title: "记忆回收站", genre: "科幻" },
  { rank: 7, title: "扫地僧是我爸", genre: "逆袭" },
];
