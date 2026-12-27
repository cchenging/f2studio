import { cn } from "../lib/utils";
import { useApp } from "../store";
import type { Episode } from "../lib/api";
import { isLocked } from "../lib/episodeLock";

/**
 * 次左侧剧集目录（PRD §2.1-3）。
 *
 * 显示规则：只在**连续剧**（本项目按「集数 > 1」判断）且处于第 2~5 步（剧本创作之后）时出现；
 * 第 1 步「项目设定」不显示 —— 那里本身就有全剧分集大纲，再列一遍等于同一批集数写两处。
 * 单击秒切剧集，右侧剧本 / 分镜 / 合成跟着联动（走 store 的 setEpisodeId）。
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
    <aside className="mt-2 hidden w-[185px] shrink-0 flex-col overflow-hidden rounded-card bg-ink-900/50 md:flex">
      <div className="flex shrink-0 items-center gap-2 px-2.5 py-2">
        <span className="text-micro font-medium text-ink-200">剧集</span>
        <span className="text-micro text-ink-500">{episodes.length} 集</span>
      </div>
      <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-1.5 pb-2">
        {episodes.map((e) => {
          const on = String(e.id) === String(episode?.id ?? "");
          const st = stateOf(e);
          return (
            <button
              key={e.id}
              type="button"
              onClick={() => setEpisodeId(String(e.id))}
              title={String(e.title ?? "")}
              className={cn(
                "f2-focus flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-micro transition-colors",
                on ? "bg-white/8 text-ink-100" : "text-ink-400 hover:bg-white/4 hover:text-ink-200",
              )}
            >
              <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", st.dot)} />
              <span className="min-w-0 flex-1 truncate">第 {Number(e.index_no)} 集</span>
              <span className={cn("shrink-0 text-micro", on ? "text-ink-400" : "text-ink-600")}>{st.label}</span>
            </button>
          );
        })}
      </div>
    </aside>
  );
}
