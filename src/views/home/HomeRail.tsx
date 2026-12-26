/**
 * 首页 · 模板条 + 案例广场（aid 版式）
 *
 * 版式口径 = aid-studio（app/(home)/page.tsx + home-ui-v4.css）：
 * - 区块头 .f2-sect-head：左 16/600 标题，右侧工具条（计数 / 刷新 / 榜单日期），
 *   对应 aid .section-header / .section-title / .section-toolbar；
 * - 卡栅格 .f2-home-grid：与项目墙同一套栅格，两个区块卡片竖线严格对齐；
 * - 「题材热度」整块删除：aid 首页没有这个模块，本地 projects 只有几部，算不出有意义的热度。
 *
 * 卡形态（三次改造）：上方 16:10 大封面 + 下方文字区，与项目墙同一形态。
 * 之前是「左 76px 竖缩略图 + 右两行 meta」，11 张卡一屏排开全是一条条横条，
 * 封面小到看不出内容；现在封面占卡内整幅，标题两行、标签与热度在封面下方。
 * 封面池换成 12 张互不重复的写实剧照（coverFor 全局唯一占用），不再两三张图轮着用。
 *
 * 数据：
 * - 模板卡：QUICK_TEMPLATES 常量，点击把 seed 填回输入条；
 * - 热门案例：liveHome.fetchHotBoard 抓真实热榜（红果 AI 剧）。
 *   站点当前不可达时回退本地示例：剧名用常量、封面用真实图 assets/home/proj-*.jpg，
 *   卡片只标「示例」，不编造播放量，区块头同步标注「本地示例」。
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { api } from "../../lib/api";
import { cn } from "../../lib/utils";
import { HOT_SHOWS, QUICK_TEMPLATES, coverFor } from "./mockHome";
import { fetchHotBoard, type LiveHotBoard } from "./liveHome";

type CaseCard = {
  key: string;
  title: string;
  /** 缩略图左上角标 */
  badge: string;
  /** 右侧第二行左侧：题材/标签 */
  tag: string;
  /** 右侧第二行右侧：热度或来源，没有真实值就不编 */
  meta: string;
  cover: string;
  quote: string;
};

/** 模板卡：左文字 + 右竖缩略图，4 等分横排 */
export function TemplateStrip({ onQuote }: { onQuote: (text: string) => void }) {
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
      {QUICK_TEMPLATES.map((t) => (
        <button
          key={t.key}
          type="button"
          onClick={() => onQuote(t.seed)}
          title={`用「${t.title}」当一句想法`}
          className="f2-focus group flex h-[88px] w-full items-stretch gap-3 overflow-hidden rounded-card bg-ink-900 p-2 text-left transition-colors hover:bg-ink-850"
        >
          <span className="flex min-w-0 flex-1 flex-col justify-center">
            <span className="truncate text-body font-medium text-ink-200 transition-colors group-hover:text-ink-100">
              {t.title}
            </span>
            <span className="mt-0.5 truncate text-note text-ink-500">{t.desc}</span>
            <span className="mt-1 f2-mono truncate text-note text-ink-600">
              {t.genre} · {t.platform}
            </span>
          </span>
          <span className="relative block w-[60px] shrink-0 overflow-hidden rounded-ctl bg-ink-800">
            <img
              src={t.cover}
              alt=""
              className="absolute inset-0 h-full w-full object-cover opacity-90 transition-opacity group-hover:opacity-100"
            />
          </span>
        </button>
      ))}
    </div>
  );
}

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

/** 案例广场：真实热榜优先；站点不可达则本地示例（真实封面图），并标注来源 */
export function HomeRail({ onQuote }: { onQuote: (text: string) => void }) {
  const [board, setBoard] = useState<LiveHotBoard | null>(null);
  const [hotErr, setHotErr] = useState("");
  const [loading, setLoading] = useState(false);

  const loadHot = useCallback(async () => {
    setLoading(true);
    setHotErr("");
    try {
      const b = await fetchHotBoard((u) => api.httpGetHtml(u), 10);
      setBoard(b);
    } catch {
      setBoard(null);
      setHotErr("热榜站点暂时取不到，以下为本地示例（封面为真实项目图）");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadHot();
  }, [loadHot]);

  const live: CaseCard[] = useMemo(
    () =>
      (board?.rows ?? []).map((r) => ({
        key: `hot-${r.rank}`,
        title: r.title,
        badge: `#${String(r.rank).padStart(2, "0")}`,
        tag: r.tags.slice(1).join(" · ") || r.tags[0] || "AI 剧",
        meta: r.hot ? `热度 ${r.hot}` : "—",
        cover: coverFor(r.title, r.tags[0] ?? ""),
        quote: r.title,
      })),
    [board],
  );

  /** 本地示例：剧名来自常量，封面用 proj-*.jpg 真实图；不展示编造的播放量 */
  const local: CaseCard[] = useMemo(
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

  const cards = live.length > 0 ? live : local;
  const isDemo = live.length === 0;

  return (
    <section>
      <div className="f2-sect-head">
        <h2 className="f2-sect-title">热门案例</h2>
        <span className="f2-mono text-note text-ink-600">{cards.length} 条</span>
        {isDemo ? <span className="text-note text-ink-600">本地示例</span> : null}
        {board?.date ? (
          <span className="f2-mono text-note text-ink-600">榜单 {board.date}</span>
        ) : null}
        <div className="f2-sect-tools justify-end">
          <button
            type="button"
            onClick={() => void loadHot()}
            disabled={loading}
            title="刷新热榜案例"
            aria-label="刷新热榜案例"
            className={cn(
              "f2-focus grid h-7 w-7 place-items-center rounded-md text-ink-500 transition-colors",
              loading ? "cursor-wait" : "hover:bg-white/[0.06] hover:text-ink-100",
            )}
          >
            {loading ? (
              <Loader2 size={16} strokeWidth={1.5} className="animate-spin" />
            ) : (
              <RefreshCw size={16} strokeWidth={1.5} />
            )}
          </button>
        </div>
      </div>

      <CaseGrid cards={cards} onPick={(c) => onQuote(c.quote)} />

      {loading && cards.length === 0 ? (
        <p className="mt-3 text-note text-ink-600">正在取热榜…</p>
      ) : null}
      {hotErr ? <p className="mt-3 text-note text-ink-600">{hotErr}</p> : null}
    </section>
  );
}