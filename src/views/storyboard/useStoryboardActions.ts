/**
 * 分镜页 · 动作层（P3 拆分：只做代码移动）
 *
 * 生产向导、场景绑定、单镜 / 批量配音与出图任务提交；不含 JSX。
 */
import { useState } from "react";
import { api, type Shot } from "../../lib/api";
import { confirmAction, toast } from "../../components/ui";
import { ACTIONS } from "../../lib/actions";
import type { StoryboardState } from "./useStoryboardState";
import type { StoryboardDerived } from "./useStoryboardDerived";
import { DRAFT_FIX_TAIL } from "../../lib/health/tokens";
import { parseVoiceTracks, voiceDoneText } from "../../lib/voiceExpression";
import { gotoVoiceMain } from "../../lib/entryConverge";

type Inputs = Pick<
  StoryboardState,
  | "episode"
  | "shots"
  | "plan"
  | "chars"
  | "locations"
  | "sceneBusy"
  | "setSceneBusy"
  | "setPlan"
  | "setPlanBusy"
  | "setPlanErr"
  | "setPlanOpen"
  | "setGateOpen"
  | "setView"
  | "setGateNonce"
  | "setTtsNote"
  | "setImgErr"
  | "setGateNonce"
> &
  Pick<StoryboardDerived, "gateBlocked" | "unreadyDetail" | "shotsNoCasting" | "voiceFor"> & {
    setTaskOpen: (open: boolean) => void;
    openRebind: () => void;
    load: () => Promise<void>;
    openCastForCharacter: (id: string) => void;
    batchGenVideos: () => void;
    isSubmitted: (kind: string, shotId: string) => boolean;
    markSubmitted: (key: string) => void;
    clearSubmitted: (key: string) => void;
    refreshTasks: () => void;
    submitImageTask: (s: Shot) => void;
  };

export function useStoryboardActions(p: Inputs) {
  const {
    episode,
    shots,
    plan,
    chars,
    locations,
    sceneBusy,
    setSceneBusy,
    setPlan,
    setPlanBusy,
    setPlanErr,
    setPlanOpen,
    setGateOpen,
    setView,
    setGateNonce,
    setTtsNote,
    setImgErr,
    load,
    openCastForCharacter,
    batchGenVideos,
    isSubmitted,
    markSubmitted,
    clearSubmitted,
    refreshTasks,
    submitImageTask,
    gateBlocked,
    unreadyDetail,
    shotsNoCasting,
    voiceFor,
    setTaskOpen,
    openRebind,
  } = p;

  /** 只补缺的提示词：已含提示词原句的提示词一个字都不动。 */
  async function loadPlan() {
    if (!episode) return;
    setPlanBusy(true);
    setPlanErr("");
    try {
      setPlan(await api.episodeProductionPlan(episode.id));
    } catch (e) {
      setPlan(null);
      setPlanErr(`读取生产计划失败：${String(e)}`);
    } finally {
      setPlanBusy(false);
    }
  }

  function openPlan() {
    setPlanOpen(true);
    void loadPlan();
  }

  /** 向导里每个 step 的「去做」：跳到本页已有的操作，不新造一键跑完 */
  function runStep(kind: string) {
    if (!episode) return;
    switch (kind) {
      case "rebind":
        setPlanOpen(false);
        openRebind();
        return;
      case "anchor":
        setPlanOpen(false);
        setGateOpen(true);
        toast({ text: "已展开门禁清单：逐个点「补提示词」即可", tone: "info", ttl: 6000 });
        return;
      case "casting": {
        const names = plan?.steps.find((s) => s.kind === "casting")?.items ?? [];
        const charId = String(names[0] ?? "");
        const hit = chars.find((c) => String(c.name ?? "") === charId);
        setPlanOpen(false);
        if (hit) openCastForCharacter(String(hit.id));
        else toast({ text: "打开门禁清单里的「定妆」逐人处理", tone: "info", ttl: 6000 });
        return;
      }
      case "image":
        setPlanOpen(false);
        void genAllImages();
        return;
      case "audio":
        setPlanOpen(false);
        void genAllVoices();
        return;
      case "video":
        setPlanOpen(false);
        setView("table");
        void batchGenVideos();
        return;
      default:
        setPlanOpen(false);
    }
  }

  /** P7-6 场景绑定：改下拉即落 shot.scene_id（空串 = 解绑，回落文案匹配） */
  async function bindScene(s: Shot, locationId: string) {
    const sid = String(s.id);
    setSceneBusy((m) => ({ ...m, [sid]: true }));
    try {
      await api.shotSceneBind(sid, locationId);
      await load();
      setGateNonce((n) => n + 1);
      toast({
        text: locationId
          ? `第${Number(s.index_no)}镜已绑定场景「${locations.find((l) => l.id === locationId)?.name ?? locationId}」：出图时按 scene_id 取场景参考图`
          : `第${Number(s.index_no)}镜已解绑场景：出图时回落到按画面描述猜场景`,
        tone: "ok",
      });
    } catch (e) {
      toast({ text: `绑定场景失败：${String(e)}`, tone: "err", ttl: 8000 });
    } finally {
      setSceneBusy((m) => {
        const c = { ...m };
        delete c[sid];
        return c;
      });
    }
  }
  /** 这一镜配音会用什么音色（按钮 tooltip 用，避免配完才知道） */
  const [voiceHint, setVoiceHint] = useState<Record<string, string>>({});
  async function probeVoice(s: Shot) {
    if (voiceHint[String(s.id)]) return;
    try {
      const r = await api.voiceResolve(String(s.id));
      const label =
        r.source === "character"
          ? `将使用：角色音色 ${r.character_name ?? ""}（${r.voice ?? "通道默认"}）`
          : r.source === "project_default"
            ? `将使用：项目默认音色（${r.voice ?? "通道默认"}）`
            : "将使用：全局参数（通道默认音色）";
      setVoiceHint((m) => ({ ...m, [String(s.id)]: label }));
      return label;
    } catch {
      return "";
    }
  }

  /** 提交单镜配音任务（提交即返回） */
  function submitVoiceTask(s: Shot) {
    const key = `tts:${s.id}`;
    if (isSubmitted("tts", s.id)) return;
    if (!String(s.dialogue ?? "").trim()) {
      setTtsNote(`第 ${String(Number(s.index_no)).padStart(2, "0")} 镜没有台词，先填台词再提交配音任务`);
      return;
    }
    setTtsNote("");
    markSubmitted(key);
    void api
      .ttsGenerate(s.id, { voice: voiceFor(s) || undefined })
      .then(async (r) => {
        await load();
        const secs = r.audio_duration ? ` · ${r.audio_duration.toFixed(2)}s` : "";
        const done = voiceDoneText(parseVoiceTracks(r.audio_tracks ?? null));
        toast({ tone: "ok", text: `第${Number(s.index_no)}镜配音任务完成（音色 ${r.voice}${secs}）${done}` });
      })
      .catch((e) => {
        const msg = e instanceof Error ? e.message : String(e);
        setTtsNote(`第 ${String(s.index_no).padStart(2, "0")} 镜配音任务失败：${msg}`);
        toast({
          tone: "err",
          text: `第${Number(s.index_no)}镜配音任务失败：${msg.slice(0, 120)}`,
          action: { label: "重试", onClick: () => submitVoiceTask(s) },
          ttl: 9000,
        });
      })
      .finally(() => {
        clearSubmitted(key);
        void refreshTasks();
      });
    toast({
      text: `已提交第 ${Number(s.index_no)} 镜配音任务`,
      tone: "info",
      action: { label: ACTIONS.tasks.label, onClick: () => setTaskOpen(true) },
    });
    void refreshTasks();
  }

  /**
   * 单镜配音（PRD 7.5 入口收敛）：分镜页不再直接调 ttsGenerate。
   * 配音主入口是生视频页（shoot）的「配音产线」，这里改成跳转兜底：
   * 点分镜页的单镜配音 → f2-goto(shoot)，由生视频页承接真正的单镜配音。
   * 批量配音（genAllVoices）本轮保留（待定项：保留批量功能，只收敛单镜重复入口）。
   */
  function genVoice(_s: Shot) {
    gotoVoiceMain();
  }

  /**
   * 批量提交配音任务：只补还没配音、且有台词的镜头（避免覆盖已花钱合成的音频）。
   * 交互改成「提交即返回」：一次性提交、按 250ms 错峰发车，不等结果；
   * 进度、失败与重试全部在「任务」面板里看。
   */
  function genAllVoices() {
    const targets = shots.filter((s) => !s.audio_path && String(s.dialogue ?? "").trim());
    if (targets.length === 0) {
      const noLine = shots.filter((s) => !String(s.dialogue ?? "").trim()).length;
      setTtsNote(noLine > 0 ? `没有可配音的镜头：${noLine} 镜都还没填台词` : "所有镜头都已配好音");
      return;
    }
    setTtsNote("");
    targets.forEach((s, i) => window.setTimeout(() => submitVoiceTask(s), i * 250));
    toast({
      text: `已提交 ${targets.length} 个配音任务（不阻塞；进度与失败重试见「任务」面板）`,
      tone: "info",
      action: { label: ACTIONS.tasks.label, onClick: () => setTaskOpen(true) },
      ttl: 7000,
    });
  }

  /**
   * 批量提交出图任务：给缺静帧的镜头一次性提交，**不等待**（进度看任务面板）。
   * 门禁提示保留：角色未就绪时出的图是草案，用户可以选择强制继续。
   */
  async function genAllImages() {
    const targets = shots.filter((s) => !s.image_path);
    if (targets.length === 0) {
      setImgErr("所有镜头都已有静帧");
      return;
    }
    // P6-1 门禁：角色未就绪先讲清代价，用户可手动强制（强制出的图是草案，不进合成）
    if (gateBlocked) {
      const who = unreadyDetail.length
        ? unreadyDetail.slice(0, 8).join("、") + (unreadyDetail.length > 8 ? ` 等 ${unreadyDetail.length} 个` : "")
        : "（本地估算，未能读取后端就绪状态）";
      const ok = await confirmAction({
        title: `本批次有 ${shotsNoCasting} 个镜头的角色还没就绪`,
        desc:
          `本批次 ${targets.length} 个镜头里，有 ${shotsNoCasting} 个镜头的角色还没就绪。\n\n` +
          `未就绪：${who}\n` +
          `未就绪 = 缺外观提示词或缺「已采用的参考图」。这种情况下只能靠文字提示词，同一角色跨镜会漂。\n\n` +
          `仍要提交任务的话：这些镜头会照常出图，但结果标「图为草案」，不进合成；${DRAFT_FIX_TAIL}。\n` +
          `建议先到「资产 · 角色」出三视图并采用参考图。`,
        confirmText: "强制继续",
        danger: true,
      });
      if (!ok) return;
    }
    setImgErr("");
    targets.forEach((s, i) => window.setTimeout(() => submitImageTask(s), i * 250));
    toast({
      text: `已提交 ${targets.length} 个出图任务（不阻塞；进度与失败重试见「任务」面板）`,
      tone: "info",
      action: { label: ACTIONS.tasks.label, onClick: () => setTaskOpen(true) },
      ttl: 7000,
    });
  }
  return {
    loadPlan,
    openPlan,
    runStep,
    bindScene,
    probeVoice,
    submitVoiceTask,
    genVoice,
    genAllVoices,
    genAllImages,
  };
}

export type StoryboardActions = ReturnType<typeof useStoryboardActions>;
