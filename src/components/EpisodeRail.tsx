import { cn } from "../lib/utils";
import { useApp } from "../store";
import type { Episode } from "../lib/api";
import { isLocked } from "../lib/episodeLock";

/**
 * 次左侧剧集目录（PRD §2.1-3；2026-12-28 UX 瘦身）。
 *
 * 显示规则：只在**连续剧**（本项目按「集数 > 1」判断）且处于第 2~5 步（剧本创作之后）时出现；
 * 第 1 步「项目设定」不显示 —— 那里本身就有全剧分集大纲，再列一遍等于同一批集数写两处。
 * 单击秒切剧集，右侧剧本 / 分镜 / 合成跟着联动（走 store 的 setEpisodeId）。
 *
 * 2026-12-28 用户拍板瘦身：宽度 185px → 64px；只留「集数 + 状态点」；
 * 删掉每行右侧「正文已写」文字（状态用颜色点表达，悬停提示）；选中集左白竖条 + 底色高亮。
 *
 * 状态灯口径只认真实字段，不猜：
 *   已成片 = episode.compose_path 有值
 *   已定稿 = 正文已锁定
 *   正文已写 = 有正文（script），但还没定稿
 *   仅大纲 = 只有 outline
 *   待开始 = 三样都没有
 */
function stateOf(e: Episode) {
  if (String(e.compose_path ?? "").trim()) return { label: "已成片", dot: "bg-emerald-400" };
  if (isLocked(e)) return { label: "已定稿", dot: "bg-emerald-400" };
  if (String(e.script ?? "").trim()) return { label: "正文已写", dot: "bg-ember-400" };
  if (String(e.outline ?? "").trim()) return { label: "有分集大纲", dot: "bg-ink-500" };
  return { label: "待开始", dot: "bg-ink-700" };
}

export function EpisodeRail({ active }: { active: boolean }) {
  const { episodes, episode, setEpisodeId } = useApp();
  if (!active || episodes.length === 0) return null;

  return (
    <aside className="mt-2 hidden w-16 shrink-0 flex-col overflow-hidden rounded-card bg-ink-900/50 md:flex">
      <div className="flex shrink-0 items-center justify-center px-1 py-1.5">
        <span className="text-micro text-ink-500">{episodes.length}</span>
      </div>
      <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-1 pb-2">
        {episodes.map((e) => {
          const on = String(e.id) === String(episode?.id ?? "");
          const st = stateOf(e);
          return (
            <button
              key={e.id}
              type="button"
              onClick={() => setEpisodeId(String(e.id))}
              title={`第 ${Number(e.index_no)} 集 · ${st.label}`}
              className={cn(
                "f2-focus relative flex w-full items-center justify-center rounded-md py-1.5 text-micro tabular-nums transition-colors",
                on ? "bg-white/10 font-medium text-ink-100" : "text-ink-400 hover:bg-white/5 hover:text-ink-200",
              )}
            >
              {on ? (
                <span className="absolute left-0 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-r bg-ink-100" />
              ) : null}
              {Number(e.index_no)}
              <span
                className={cn("absolute right-1 top-1 h-1.5 w-1.5 rounded-full", st.dot)}
                title={st.label}
              />
            </button>
          );
        })}
      </div>
    </aside>
  );
}
