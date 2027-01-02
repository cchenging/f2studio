/**
 * 首页 · 热门案例（本地示例 + 真实项目封面）
 *
 * 2027-01-01 老板拍板：移除第三方镜像站「红果热榜」抓取（B10），
 * 只保留本地 HOT_SHOWS 示例剧名 + 真实项目图封面池 coverFor，并明确标注「示例」，不编造播放量。
 * 点卡把剧名回填输入框，作为一句话立项的起点。
 */
import { useMemo } from "react";
import { HOT_SHOWS, coverFor } from "./mockHome";

type CaseCard = {
  key: string;
  title: string;
  /** 缩略图左上角标 */
  badge: string;
  /** 右侧第二行左侧：题材/标签 */
  tag: string;
  /** 右侧第二行右侧：来源，没有真实值就不编 */
  meta: string;
  cover: string;
  quote: string;
};

/** 案例卡：与项目卡同形态（上方 16:10 大封面 + 下方两行文字） */
function CaseGrid({ cards, onPick }: { cards: CaseCard[]; onPick: (c: CaseCard) => void }) {
  return (
    <div className="f2-home-grid">
      {cards.map((c) => (
        <button
          key={c.key}
          type="button"
          onClick={() => onPick(c)}
          title={`用「${c.title}」当一句想法`}
          className="f2-focus group flex w-full flex-col overflow-hidden rounded-card bg-ink-900 text-left transition-colors hover:bg-ink-850"
        >
          <span className="relative block aspect-[16/10] w-full overflow-hidden bg-ink-800">
            <img
              src={c.cover}
              alt=""
              className="absolute inset-0 h-full w-full object-cover object-center "
            />
            <span className="pointer-events-none absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-ink-950/80 via-ink-950/25 to-transparent" />
            <span className="f2-mono absolute left-2 top-2 rounded-tag bg-ink-950/75 px-1 text-note leading-[17px] text-ink-200">
              {c.badge}
            </span>
          </span>
          <span className="flex min-w-0 flex-col gap-2 p-3">
            <span className="line-clamp-2 text-body font-medium leading-[19px] text-ink-100">
              {c.title}
            </span>
            <span className="flex items-center gap-1 text-note text-ink-500">
              <span className="truncate">{c.tag}</span>
              <span className="f2-mono ml-auto shrink-0 text-ink-600">{c.meta}</span>
            </span>
          </span>
        </button>
      ))}
    </div>
  );
}

/** 热门案例：本地示例（剧名来自常量，封面用真实项目图，不编造播放量） */
export function HomeRail({ onQuote }: { onQuote: (text: string) => void }) {
  const cards: CaseCard[] = useMemo(
    () =>
      HOT_SHOWS.map((h) => ({
        key: `demo-${h.rank}`,
        title: h.title,
        badge: `#${String(h.rank).padStart(2, "0")}`,
        tag: `${h.genre} · AI 剧`,
        meta: "示例",
        cover: coverFor(h.title, h.genre),
        quote: h.title,
      })),
    [],
  );

  return (
    <section>
      <div className="f2-sect-head">
        <h2 className="f2-sect-title">热门案例</h2>
        <span className="f2-mono text-note text-ink-600">{cards.length} 条</span>
        <span className="text-note text-ink-600">本地示例</span>
      </div>
      <CaseGrid cards={cards} onPick={(c) => onQuote(c.quote)} />
    </section>
  );
}
