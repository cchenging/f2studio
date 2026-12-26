import cover01 from "../../../assets/home/cover-01.jpg";
import cover02 from "../../../assets/home/cover-02.jpg";
import cover03 from "../../../assets/home/cover-03.jpg";
import cover04 from "../../../assets/home/cover-04.jpg";
import cover05 from "../../../assets/home/cover-05.jpg";
import cover06 from "../../../assets/home/cover-06.jpg";
import cover07 from "../../../assets/home/cover-07.jpg";
import cover08 from "../../../assets/home/cover-08.jpg";
import cover09 from "../../../assets/home/cover-09.jpg";
import cover10 from "../../../assets/home/cover-10.jpg";
import cover11 from "../../../assets/home/cover-11.jpg";
import cover12 from "../../../assets/home/cover-12.jpg";

/** 9:16 竖版封面池：12 张互不相同的写实剧照 */
export const COVER_POOL = [
  cover01,
  cover02,
  cover03,
  cover04,
  cover05,
  cover06,
  cover07,
  cover08,
  cover09,
  cover10,
  cover11,
  cover12,
];

/** 题材 → 封面偏好（池内下标；不命中时按 hashCode 散列兜底） */
const GENRE_COVER: Record<string, number> = {
  都市: 0,
  悬疑: 1,
  古装: 2,
  校园: 3,
  科幻: 4,
  复仇: 5,
  恋爱: 6,
  玄幻: 7,
  逆袭: 8,
};

/** 已分配的 seed → 封面，保证同一 seed 每次渲染拿到同一张 */
const claimed = new Map<string, string>();

/** 已经被占用的封面，保证一屏之内不重复 */
const used = new Set<string>();

function hashCode(s: string) {
  let h = 0;
  for (let i = 0; i < s.length; i += 1) h = (h * 31 + s.charCodeAt(i)) % 9973;
  return h;
}

/**
 * 取封面：题材优先，其次标题散列；一旦取走就不再给别的卡片用。
 * 渲染顺序稳定时结果稳定；同一 seed 重复渲染返回同一张。
 */
export function coverFor(seed: string, genre?: string | null): string {
  const key = `${String(seed ?? "")}__${String(genre ?? "")}`;
  const hit = claimed.get(key);
  if (hit) return hit;

  const g = String(genre ?? "").trim();
  const pref = g in GENRE_COVER ? GENRE_COVER[g] : undefined;
  const start = typeof pref === "number" ? pref : hashCode(key) % COVER_POOL.length;

  let picked = "";
  for (let i = 0; i < COVER_POOL.length; i += 1) {
    const idx = (start + i) % COVER_POOL.length;
    if (!used.has(COVER_POOL[idx])) {
      picked = COVER_POOL[idx];
      break;
    }
  }
  // 池子用尽：卡片数量已经超过 12 张。清空占用记录重新开一轮，
  // 保证任意连续 12 张卡内不出现同一张图，而不是让后面所有卡都撞同一张。
  if (!picked) {
    used.clear();
    picked = COVER_POOL[start];
  }

  used.add(picked);
  claimed.set(key, picked);
  return picked;
}
