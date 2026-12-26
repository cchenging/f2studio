/**
 * 剧组工作群外壳（spec §6 / 计划 P5）：活儿在 lib/crew，这里只取现场、挂组件。
 */
import React, { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { useApp } from "../store";
import type { CrewCtx } from "../lib/crew/actions";
import {
  attachCrewEvents,
  bootstrap,
  detachCrewEvents,
  getState,
  loadMore,
  subscribe,
  syncNow,
} from "../lib/crew/store";
import { dispatchAuto as crewDispatchAuto } from "../lib/crew/dispatch";
import { CHIPS, act, confirmMsg, handle, retryMsg, skipMsg, undoMsg } from "../lib/crew/runner";
import { AutoSwitch, useAutoRun } from "./crew/AutoSwitch";
import { ChatStream } from "./crew/ChatStream";
import { Composer } from "./crew/Composer";
import { CrewShell } from "./crew/ChatPanel";
import { JobStrip } from "./crew/JobStrip";

export function CrewPanel({ visible }: { visible: boolean }) {
  const app = useApp();
  const { auto, toggle } = useAutoRun();
  const shotRef = useRef("");
  const state = useSyncExternalStore(subscribe, getState);
  const tasks = state.tasks;

  // 分镜页选中镜：跟着 f2-focus 走，不额外存状态
  useEffect(() => {
    const onFocus = (e: Event) => {
      const d = (e as CustomEvent).detail as Record<string, unknown> | undefined;
      shotRef.current = String(d?.shotId ?? d?.shot_id ?? "");
    };
    window.addEventListener("f2-focus", onFocus as EventListener);
    return () => window.removeEventListener("f2-focus", onFocus as EventListener);
  }, []);

  // P7：任务/run 都由店供给，这里只挂 crew_event 订阅，不再定时轮询
  useEffect(() => {
    if (!visible || !app.projectId) return;
    void attachCrewEvents();
    return () => detachCrewEvents();
  }, [visible, app.projectId]);

  useEffect(() => {
    if (visible && app.projectId) void bootstrap(app.projectId, app.episodeId);
  }, [visible, app.projectId, app.episodeId]);
  const deps = useMemo(
    () => ({
      projectId: app.projectId,
      episodeId: app.episodeId,
      ctx: (): CrewCtx | null => {
        if (!app.projectId) return null;
        const c: CrewCtx = {
          projectId: app.projectId,
          episodeId: app.episodeId,
          shotId: shotRef.current,
          episodeNo: Number(app.episode?.index_no ?? 0),
          tasks,
          switchEpisode: (no: number) => {
            const ep = app.episodes.find((x) => Number(x.index_no) === no);
            if (ep) app.setEpisodeId(ep.id);
          },
          autoRun: auto,
        };
        // 开关是真开关：全自动关着就不注入派单器，run.auto 直接被 runner 拦下
        if (auto) c.dispatchAuto = () => crewDispatchAuto(c);
        return c;
      },
    }),
    [app.projectId, app.episodeId, app.episode, app.episodes, tasks, auto],
  );

  const after = (p: unknown) => void Promise.resolve(p).then(() => syncNow());

  if (!visible) return null;
  return (
    <CrewShell
      header={
        <>
          <div className="flex items-baseline gap-2">
            <span className="text-title leading-6 text-[var(--f2-t1)]">剧组</span>
            <span className="text-micro text-[var(--f2-t3)]">
              第 {app.episode?.index_no ?? "-"} 集
            </span>
          </div>
          <AutoSwitch auto={auto} onToggle={toggle} />
        </>
      }
    >
      <JobStrip />
      <ChatStream
        msgs={state.msgs}
        hasMore={state.hasMore}
        loading={state.loading}
        onConfirm={(id, ok) => after(confirmMsg(deps, id, ok))}
        onPick={(id) => after(act(deps, id))}
        onUndo={(id) => after(undoMsg(deps, id))}
        onRetry={(id) => after(retryMsg(deps, id))}
        onSkip={(id) => after(skipMsg(deps, id))}
        onLoadMore={() => void loadMore(deps.projectId, deps.episodeId)}
      />
      <Composer
        disabled={!app.projectId}
        onSend={(t) => after(handle(deps, t))}
        chips={CHIPS}
        onPick={(id) => after(act(deps, id))}
      />
    </CrewShell>
  );
}