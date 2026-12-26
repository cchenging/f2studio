import { api, assetUrl, isTauri, type Shot } from "../../lib/api";
import { TASK_KIND_LABEL, type TaskRowLite } from "../../lib/tasks";
import { confirmAction, toast, toastSticky } from "../../components/ui";
import { ACTIONS } from "../../lib/actions";
import { errText, gotoWorkspace, hasPath } from "./shared";
import type { ShootData } from "./useShootData";

/** 单镜动作：探音色、出图、生视频、配音 */
export function useShotOneActions(s: ShootData) {
  const { begin, busy, end, err, load, loading, mounted, openZoom, plan, refreshTasks, setAssetCount, setAssetsOpen, setTaskAct, setTaskErr, setTaskOpen, setVoiceHint, shotZoomItems, shots, videoChannel, voiceHint } = s;

  function probeVoice(s: Shot) {
    const sid = String(s.id);
    if (voiceHint[sid]) return;
    void api
      .voiceResolve(sid)
      .then((r) => {
        const label =
          r.source === "character"
            ? `将使用：角色音色 ${r.character_name ?? ""}（${r.voice ?? "通道默认"}）`
            : r.source === "project_default"
              ? `将使用：项目默认音色（${r.voice ?? "通道默认"}）`
              : "将使用：全局参数（通道默认音色）";
        if (mounted.current) setVoiceHint((m) => ({ ...m, [sid]: label }));
      })
      .catch(() => {
        /* 探音色失败不影响提交：后端会自己回落 */
      });
  }

  /** 单镜出图：adopt=true 表示显式单镜 → 覆盖当前画面，旧图留在候选 */
  async function submitImage(s: Shot) {
    const key = `image:${String(s.id)}`;
    if (!begin(key)) return;
    try {
      const r = await api.imageGenerate(String(s.id), undefined, undefined, undefined, true);
      await load();
      const view = r.path
        ? {
            label: "查看",
            onClick: () => openZoom(shotZoomItems(), assetUrl(r.path), `第${Number(s.index_no)}镜`),
          }
        : undefined;
      if (r.draft) {
        toast({
          tone: "warn",
          text: `第${Number(s.index_no)}镜出图完成，但标为「图为草案」（${r.draft}）：没取到参考图，这张图不进合成`,
          action: view,
        });
      } else {
        toast({
          tone: "ok",
          text: hasPath(s.image_path)
            ? `第${Number(s.index_no)}镜出图完成并覆盖当前画面（旧图留在产物候选）`
            : `第${Number(s.index_no)}镜出图完成，已入库`,
          action: view,
        });
      }
    } catch (e) {
      const msg = errText(e);
      toastSticky({
        tone: "err",
        text: `第${Number(s.index_no)}镜出图失败：${msg.slice(0, 140)}`,
        action: { label: "重试", onClick: () => void submitImage(s) },
      });
    } finally {
      end(key);
      void refreshTasks();
    }
  }

  /** 单镜生视频（最慢的一种，按钮会一直转） */
  async function submitVideo(s: Shot) {
    const key = `video:${String(s.id)}`;
    if (!begin(key)) return;
    try {
      await api.videoGenerate(String(s.id));
      await load();
      toast({ tone: "ok", text: `第${Number(s.index_no)}镜视频完成：镜头表已更新` });
    } catch (e) {
      const msg = errText(e);
      toastSticky({
        tone: "err",
        text: `第${Number(s.index_no)}镜视频失败：${msg.slice(0, 140)}`,
        action: { label: "重试", onClick: () => void submitVideo(s) },
      });
    } finally {
      end(key);
      void refreshTasks();
    }
  }

  /** 单镜配音：音色交给后端 voiceResolve 判定（角色 > 项目默认 > 全局），前端只把结果带过去 */
  async function submitVoice(s: Shot) {
    const sid = String(s.id);
    if (!String(s.dialogue ?? "").trim()) {
      toast({
        tone: "warn",
        text: `第${Number(s.index_no)}镜没有台词，先填台词再提交配音任务`,
        action: { label: "去分镜", onClick: () => gotoWorkspace("storyboard") },
      });
      return;
    }
    const key = `tts:${sid}`;
    if (!begin(key)) return;
    try {
      let voice: string | undefined;
      try {
        const v = await api.voiceResolve(sid);
        voice = v.voice ?? undefined;
      } catch {
        voice = undefined;
      }
      const r = await api.ttsGenerate(sid, { voice });
      await load();
      const secs = r.audio_duration ? ` · ${r.audio_duration.toFixed(2)}s` : "";
      toast({ tone: "ok", text: `第${Number(s.index_no)}镜配音完成（音色 ${r.voice}${secs}）` });
    } catch (e) {
      const msg = errText(e);
      toastSticky({
        tone: "err",
        text: `第${Number(s.index_no)}镜配音失败：${msg.slice(0, 140)}`,
        action: { label: "重试", onClick: () => void submitVoice(s) },
      });
    } finally {
      end(key);
      void refreshTasks();
    }
  }

  return { probeVoice, submitImage, submitVideo, submitVoice };
}

export type ShotOneActions = ReturnType<typeof useShotOneActions>;
