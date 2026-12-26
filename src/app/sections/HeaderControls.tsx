/**
 * 内容区右上角的紧凑控件（剧集选择 / 作用域 / 刷新）。
 * 「项目名 + 页面名」那一整行已取消：项目身份在流程条与内容区标题里已经表达清楚，
 * 每页再顶一行只是重复。控件并进流程条同一行右侧；无流程条时只有剧集级页才留一条细行。
 */
import { RefreshCw } from "lucide-react";
import { Select } from "../../components/ui";
import { cn } from "../../lib/utils";
import type { AppShell } from "../useAppShell";

type Props = Pick<
  AppShell,
  "showSelectors" | "episodeScoped" | "episodeId" | "setEpisodeId" | "episodes" | "refreshing" | "onRefresh"
>;

export function HeaderControls({
  showSelectors,
  episodeScoped,
  episodeId,
  setEpisodeId,
  episodes,
  refreshing,
  onRefresh,
}: Props) {
  return (
    <>
      {showSelectors ? (
        episodeScoped ? (
          <div className="w-[172px] md:hidden">
            <Select
              value={episodeId}
              onChange={(e) => setEpisodeId(e.target.value)}
              disabled={episodes.length === 0}
              title={episodes.length === 0 ? "当前项目还没有剧集" : "当前剧集（本页操作只作用于这一集）"}
            >
              {episodes.length === 0 ? (
                <option value="">暂无剧集</option>
              ) : (
                episodes.map((e) => (
                  <option key={e.id} value={e.id}>
                    第{Number(e.index_no)}集 · {String(e.title)}
                  </option>
                ))
              )}
            </Select>
          </div>
        ) : null
      ) : null}

      <button
        type="button"
        onClick={() => void onRefresh()}
        disabled={refreshing}
        title="从磁盘重新读取项目与剧集"
        className={cn(
          "f2-focus flex shrink-0 items-center gap-1 rounded-md bg-ink-900/50 px-2 py-1 text-micro text-ink-400",
          refreshing ? "cursor-wait text-ink-300" : "hover:bg-ink-850/60 hover:text-ink-200",
        )}
      >
        <RefreshCw size={13} className={refreshing ? "animate-spin" : ""} />
      </button>
    </>
  );
}