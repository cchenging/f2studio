import { api, assetUrl, isTauri, type Shot } from "../../lib/api";
import { TASK_KIND_LABEL, type TaskRowLite } from "../../lib/tasks";
import { confirmAction, toast, toastSticky } from "../../components/ui";
import { ACTIONS } from "../../lib/actions";
import { errText, gotoWorkspace, hasPath } from "./shared";
import type { ShootData } from "./useShootData";
import type { ShotOneActions } from "./shotOneActions";
import { DRAFT_FIX_TAIL } from "../../lib/health/tokens";

/** 批量动作：批量出图 / 批量配音 / 批量生视频（生视频复用单镜提交） */
export function useBatchActions(s: ShootData, one: ShotOneActions) {
  const { begin, busy, end, err, load, loading, mounted, openZoom, plan, refreshTasks, setAssetCount, setAssetsOpen, setTaskAct, setTaskErr, setTaskOpen, setVoiceHint, shotZoomItems, shots, videoChannel, voiceHint } = s;
  const submitImage = (x: Shot) => one.submitImage(x);
  const submitVideo = (x: Shot) => one.submitVideo(x);
  const submitVoice = (x: Shot) => one.submitVoice(x);

  /** 批量出图：只补缺静帧的镜头；角色未采用参考图时按草案口径先讲清代价 */
  async function genAllImages() {
    const missing = shots.filter((s) => !hasPath(s.image_path));
    const regenAll = missing.length === 0;
    const targets = regenAll ? shots : missing;
    if (targets.length === 0) {
      toast({ tone: "info", text: "本集还没有镜头，先到分镜页拆镜" });
      return;
    }
    if (!isTauri()) {
      toast({ tone: "warn", text: "浏览器预览模式无法调用出图通道，请在桌面版操作" });
      return;
    }
    const st = plan?.stats;
    const castWarn = !!st && st.bound > 0 && st.cast_ready < st.bound;
    if (regenAll) {
      const ok = await confirmAction({
        title: `整集重出 ${targets.length} 镜？`,
        desc:
          `一键重出：把本集 ${targets.length} 镜全部重画一遍。\n\n` +
          `· 旧画面不删，会留在该镜候选里，随时可点「采用」换回\n` +
          `· 按当前参考图与提示词出图，人物外观由文字硬约束锁定${
            castWarn ? `\n· 提醒：本集只有 ${st?.cast_ready}/${st?.bound} 个绑定角色的镜头已采用参考图，未采用参考图的会标「图为草案」` : ""
          }`,
        confirmText: "重出",
        danger: true,
      });
      if (!ok) return;
    } else if (castWarn) {
      const ok = await confirmAction({
        title: `本批次有 ${st.bound - st.cast_ready} 个角色还没采用参考图`,
        desc:
          `本批次 ${targets.length} 个镜头，但本集只有 ${st.cast_ready}/${st.bound} 个绑定角色的镜头已采用参考图。\n\n` +
          `未采用参考图的镜头会照常出图，但结果标「图为草案」，不进合成；${DRAFT_FIX_TAIL}。\n` +
          `建议先到「资产 · 角色」出三视图并采用参考图。`,
        confirmText: "强制继续",
        danger: true,
      });
      if (!ok) return;
    }
    targets.forEach((s, i) => window.setTimeout(() => void submitImage(s), i * 250));
    toast({
      tone: "info",
      text: regenAll
        ? `已提交 ${targets.length} 镜整集重出任务（旧图在候选里，进度见「任务面板」）`
        : `已提交 ${targets.length} 个出图任务（进度与失败重试见「任务面板」）`,
      action: { label: ACTIONS.tasks.label, onClick: () => setTaskOpen(true) },
      ttl: 7000,
    });
  }

  /** 批量配音：只补还没配音、且有台词的镜头（不覆盖已花钱合成的音频） */
  function genAllVoices() {
    const targets = shots.filter((s) => !hasPath(s.audio_path) && String(s.dialogue ?? "").trim());
    if (targets.length === 0) {
      const noLine = shots.filter((s) => !String(s.dialogue ?? "").trim()).length;
      toast({
        tone: "info",
        text: noLine > 0 ? `没有可配音的镜头：${noLine} 镜都还没填台词` : "本集所有镜头都已配好音",
      });
      return;
    }
    if (!isTauri()) {
      toast({ tone: "warn", text: "浏览器预览模式无法调用配音通道，请在桌面版操作" });
      return;
    }
    targets.forEach((s, i) => window.setTimeout(() => void submitVoice(s), i * 250));
    toast({
      tone: "info",
      text: `已提交 ${targets.length} 个配音任务（进度与失败重试见「任务面板」）`,
      action: { label: ACTIONS.tasks.label, onClick: () => setTaskOpen(true) },
      ttl: 7000,
    });
  }

  /** 批量生视频：只补没有视频产物的镜头；复用 submitVideo 单镜函数，带 busy 与 toast 汇总 */
  function genAllVideos() {
    const targets = shots.filter((s) => !hasPath(s.video_path));
    if (targets.length === 0) {
      toast({ tone: "info", text: "本集所有镜头都已有视频，无需再生成" });
      return;
    }
    if (!isTauri()) {
      toast({ tone: "warn", text: "浏览器预览模式无法提交视频任务，请在桌面版操作" });
      return;
    }
    if (!videoChannel.ok || videoChannel.count === 0) {
      toast({ tone: "warn", text: videoChannel.ok ? "没有启用的视频通道：请先在「设置」启用 video 通道" : "视频通道配置读取失败：请先在「设置」确认" });
      return;
    }
    targets.forEach((s, i) => window.setTimeout(() => void submitVideo(s), i * 250));
    toast({
      tone: "info",
      text: `已提交 ${targets.length} 个生视频任务（通常最慢；进度与失败重试见「任务面板」）`,
      action: { label: ACTIONS.tasks.label, onClick: () => setTaskOpen(true) },
      ttl: 7000,
    });
  }

  return { genAllImages, genAllVoices, genAllVideos };
}

export type BatchActions = ReturnType<typeof useBatchActions>;
