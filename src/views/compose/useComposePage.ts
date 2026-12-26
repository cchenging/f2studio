/**
 * 合成页装配层：把状态 / 数据 / 派生 / 动作四层拼起来，并处理「音画同步 / 成品预览」的聚焦滚动。
 */
import { useEffect } from "react";
import { useApp } from "../../store";
import { useComposeState } from "./useComposeState";
import { useComposeData } from "./useComposeData";
import { useComposeDerived } from "./useComposeDerived";
import { useComposeActions } from "./useComposeActions";

export function useComposePage(focus?: "audio" | "final") {
  const { episode, reloadEpisodes } = useApp();
  const state = useComposeState();

  const { load } = useComposeData({
    episode,
    shots: state.shots,
    result: state.result,
    setShots: state.setShots,
    setBgmAssets: state.setBgmAssets,
    setHealth: state.setHealth,
    setPlan: state.setPlan,
  });

  const derived = useComposeDerived({
    episode,
    shots: state.shots,
    skip: state.skip,
    opts: state.opts,
    health: state.health,
    plan: state.plan,
    result: state.result,
  });

  const actions = useComposeActions({
    episode,
    shots: state.shots,
    setShots: state.setShots,
    drafts: state.drafts,
    setDrafts: state.setDrafts,
    opts: state.opts,
    busy: state.busy,
    setBusy: state.setBusy,
    setErr: state.setErr,
    setResult: state.setResult,
    active: derived.active,
    load,
    reloadEpisodes,
  });

  /* ── 流程聚焦意图 ─────────────────────────────────────────────────────────
     「音画同步」与「成品预览」共用本页，不另开页面，只靠滚动 + 短时高亮区分：
       final：落成片结果 / 9:16 预览区   audio：落合成参数与合成按钮所在的控制区 */
  useEffect(() => {
    if (!focus || state.shots.length === 0) return;
    const target =
      focus === "final"
        ? state.result
          ? state.resultAnchor.current
          : (state.previewAnchor.current ?? state.resultAnchor.current)
        : state.controlAnchor.current;
    if (!target) return;
    state.setFlash(focus);
    const scrollTimer = window.setTimeout(() => {
      target.scrollIntoView({ block: focus === "final" ? "start" : "center", behavior: "smooth" });
    }, 60);
    const flashTimer = window.setTimeout(() => state.setFlash(null), 1800);
    return () => {
      window.clearTimeout(scrollTimer);
      window.clearTimeout(flashTimer);
    };
  }, [focus, state.shots.length, state.result]);

  return { episode, state, derived, actions, load };
}