import { isTauri, type Shot } from "../../lib/api";
import { toast } from "../../components/ui";
import { ACTIONS } from "../../lib/actions";
import { hasPath } from "./shared";
import type { ShootData } from "./useShootData";
import type { ShotOneActions } from "./shotOneActions";

/** 批量动作：批量配音 / 批量生视频（生视频复用单镜提交）；出图主入口在分镜页 */
export function useBatchActions(s: ShootData, one: ShotOneActions) {
  const { setTaskOpen, shots, videoChannel } = s;
  const submitVideo = (x: Shot) => one.submitVideo(x);
  const submitVoice = (x: Shot) => one.submitVoice(x);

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

  return { genAllVoices, genAllVideos };
}

export type BatchActions = ReturnType<typeof useBatchActions>;
