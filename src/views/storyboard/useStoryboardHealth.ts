/**
 * 分镜页 · 体检条数据（P3 拆分：只做代码移动）
 *
 * 依赖任务行数，必须排在任务 hook 之后调用；取不到就保持 null，不冒充正常。
 */
import { useEffect } from "react";
import { api } from "../../lib/api";
import type { StoryboardState } from "./useStoryboardState";

export function useStoryboardHealth({
  episode,
  shots,
  gateNonce,
  taskRows,
  setHealth,
  setHealthBusy,
}: Pick<StoryboardState, "episode" | "shots" | "gateNonce" | "setHealth" | "setHealthBusy"> & {
  taskRows: readonly unknown[];
}) {
  // T2-1：体检条数据（逐节点 fresh/stale/unknown）；镜头数、门禁重算、任务完成后都刷新
  useEffect(() => {
    let alive = true;
    if (!episode?.id) {
      setHealth(null);
      return;
    }
    setHealthBusy(true);
    api
      .episodeStalenessReport(String(episode.id))
      .then((r) => {
        if (alive) setHealth(r);
      })
      .catch(() => {
        // 取不到就保持 null：体检条会显示 unknown「未知 · 需确认」，绝不冒充正常
        if (alive) setHealth(null);
      })
      .finally(() => {
        if (alive) setHealthBusy(false);
      });
    return () => {
      alive = false;
    };
  }, [episode?.id, shots.length, gateNonce, taskRows.length]);
}
