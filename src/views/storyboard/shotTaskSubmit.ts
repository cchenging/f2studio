import { useCallback, useEffect, useRef, useState } from "react";
import { api, assetUrl, isTauri, Shot } from "../../lib/api";
import { toast } from "../../components/ui";
import { TASK_ACTIVE, TASK_KIND_LABEL } from "../../components/storyboard/taskMeta";
import { ACTIONS, actionLabel } from "../../lib/actions";
import { videoPendingShots } from "../../lib/videoGate";
import type { TaskRowLite, UseShotTasksDeps } from "./useShotTasksTypes";
import type { ShotTaskQueue } from "./shotTaskQueue";

/** 任务提交：单镜出图/生视频提交、批量出图与批量生视频 */
export function useShotTaskSubmit(deps: UseShotTasksDeps, queue: ShotTaskQueue) {
  const { shots, load, setImgErr, setZoom } = deps;
  const { setTaskOpen, refreshTasks, markSubmitted, clearSubmitted, isSubmitted } = queue;

  const [batchVideoBusy, setBatchVideoBusy] = useState(false);
  const [batchVideoNote, setBatchVideoNote] = useState("");
  const batchStopRef = useRef(false);

function submitImageTask(s: Shot) {
  const key = `image:${s.id}`;
  if (isSubmitted("image", s.id)) return;
  setImgErr("");
  markSubmitted(key);
  const hadOld = !!String(s.image_path ?? "").trim();
  // 关键：这里**不 await** —— 提交完就返回，UI 不被阻塞；结果由轮询与任务面板回填
  void api
    .imageGenerate(s.id, undefined, undefined, undefined, true)
    .then(async (r) => {
      await load();
      const view = r?.path
        ? { label: "查看", onClick: () => setZoom({ items: [{ src: assetUrl(r.path), caption: `第${Number(s.index_no)}镜` }], index: 0 }) }
        : undefined;
      if (r?.draft) {
        toast({
          tone: "warn",
          text: `第${Number(s.index_no)}镜出图任务完成，但标为「图为草案」（${r.draft}）：没取到参考图，这张图不进合成`,
          action: view,
        });
      } else {
        toast({
          tone: "ok",
          text: hadOld
            ? `第${Number(s.index_no)}镜出图任务完成并覆盖当前画面（旧图留在产物候选）`
            : `第${Number(s.index_no)}镜出图任务完成，已入库`,
          action: view,
        });
      }
    })
    .catch((e) => {
      const msg = e instanceof Error ? e.message : String(e);
      setImgErr(`第${String(s.index_no).padStart(2, "0")} 镜出图任务失败：${msg}`);
      toast({
        tone: "err",
        text: `第${Number(s.index_no)}镜出图任务失败：${msg.slice(0, 120)}`,
        action: { label: "重试", onClick: () => submitImageTask(s) },
        ttl: 9000,
      });
    })
    .finally(() => {
      clearSubmitted(key);
      void refreshTasks();
    });
  toast({
    text: `已提交第 ${Number(s.index_no)} 镜出图任务（不阻塞界面，进度看「任务」面板）`,
    tone: "info",
    action: { label: ACTIONS.tasks.label, onClick: () => setTaskOpen(true) },
  });
  void refreshTasks();
}

/** 提交单镜生视频任务（最慢的一种，必须提交即返回） */
function submitVideoTask(s: Shot) {
  const key = `video:${s.id}`;
  if (isSubmitted("video", s.id)) return;
  setImgErr("");
  markSubmitted(key);
  // 提交即失败提示（2026-12-28）：批量/单镜的通道级报错原来只进任务面板，
  // 用户看不到「为什么失败」。这里 3 秒内快速失败就地 toast 原文，慢任务照常提交即返回。
  const t0 = Date.now();
  void api
    .videoGenerate(s.id)
    .then(async (r) => {
      await load();
      // 一致性口径来自后端：reference_images > 0 说明真把参考图/首尾帧喂进通道了
      const rv = r as { reference_images?: number; reference_note?: string; duration_note?: string } | null;
      const refN = Number(rv?.reference_images ?? 0);
      const refNote = String(rv?.reference_note ?? "").trim();
      const durNote = String(rv?.duration_note ?? "").trim();
      toast({
        tone: "ok",
        text: `第${Number(s.index_no)}镜视频任务完成：卡片已出封面，点播放可预览${
          refN > 0 ? `（参考/首尾帧 ${refN} 张已送入）` : `（纯文生视频，未用参考图${refNote ? `：${refNote}` : ""}）`
        }${durNote ? ` · ${durNote}` : ""}`,
      });
    })
    .catch((e) => {
      const msg = e instanceof Error ? e.message : String(e);
      const quick = Date.now() - t0 < 3000;
      setImgErr(`第${String(s.index_no).padStart(2, "0")} 镜视频任务失败：${msg}`);
      toast({
        tone: "err",
        // 快速失败 = 通道级拒绝（帧送达方式/参数/内容审核），必须把原因原样给到用户
        text: quick
          ? `第${Number(s.index_no)}镜生视频被通道拒绝：${msg.slice(0, 160)}`
          : `第${Number(s.index_no)}镜视频任务失败：${msg.slice(0, 120)}`,
        action: { label: "重试", onClick: () => submitVideoTask(s) },
        ttl: quick ? 15000 : 9000,
      });
    })
    .finally(() => {
      clearSubmitted(key);
      void refreshTasks();
    });
  // 提交后按「实际 sent」核一次参考完整性（不阻断，产物仍会带缺参考标记）：
  // refs_sent / refs.sent 才是真送进通道的图；当前通道未实送参考时展示后端 note，
  // 不再拿「已配参考」冒充「已送参考」去报「只有角色图、缺场景/道具」。
  void api
    .shotVideoRefs(String(s.id))
    .then((r) => {
      const sent = (r.refs ?? []).filter((x) => x.sent ?? x.used);
      const refsSent = Number(r.refs_sent ?? sent.length);
      const used = Number(r.used ?? 0);
      if (refsSent <= 0 && used <= 0) {
        const note = String(r.note ?? "").trim();
        toast({
          tone: "warn",
          text: `第${Number(s.index_no)}镜本次未送参考图（纯文字生成，一致性无保障）：${
            note || "当前通道不支持参考图，请换支持参考的通道或补齐参考后重出"
          }`,
          action: { label: "看参考", onClick: () => setTaskOpen(true) },
          ttl: 9000,
        });
        return;
      }
      const kinds = new Set(sent.map((x) => x.kind));
      const missing: string[] = [];
      if (!kinds.has("scene")) missing.push("场景");
      if (!kinds.has("prop")) missing.push("道具");
      if (missing.length > 0) {
        const kindLabel: Record<string, string> = { cast: "角色", scene: "场景", prop: "道具" };
        const hasSent = [...kinds].map((k) => kindLabel[k] ?? k).join("、");
        toast({
          tone: "warn",
          text: `第${Number(s.index_no)}镜本次实送参考${hasSent ? `只有${hasSent}` : "不含资产参考"}，缺${missing.join("、")}：这次生成的一致性会打折，补齐后重出更稳`,
          action: { label: "看参考", onClick: () => setTaskOpen(true) },
          ttl: 9000,
        });
      }
    })
    .catch(() => undefined);

  toast({
    text: `已提交第 ${Number(s.index_no)} 镜视频任务（较慢，可先做别的；进度看「任务」面板）`,
    tone: "info",
    action: { label: ACTIONS.tasks.label, onClick: () => setTaskOpen(true) },
  });
  void refreshTasks();
}

/**
 * 批量生视频：串行队列，一镜跑完再提交下一镜（视频通道最慢，并发会互相挤占）。
 * 只处理「还没有视频」的镜（口径见 lib/videoGate：参考图来自角色与场景，本镜静帧不参与）；
 * 失败不重试，最后一次性汇报。运行中再点是「停止」，只停后续提交，不杀已在跑的任务。
 */
async function batchGenVideos() {
  if (batchVideoBusy) {
    batchStopRef.current = true;
    setBatchVideoNote("停止中…（不再提交新镜）");
    return;
  }
  // 不要求先把静帧出了：视频参考来自角色与场景（角色/场景/道具），本镜帧图不参与
  const targets = videoPendingShots(shots).sort((a, b) => Number(a.index_no) - Number(b.index_no));
  if (targets.length === 0) {
    toast({ text: "没有可批量生视频的镜：所有镜头都已有视频", tone: "info" });
    return;
  }
  if (!isTauri()) {
    toast({ text: "浏览器预览模式无法调用生视频通道，请在桌面版操作", tone: "warn" });
    return;
  }
  batchStopRef.current = false;
  setBatchVideoBusy(true);
  const failed: string[] = [];
  let done = 0;
  for (const s of targets) {
    if (batchStopRef.current) break;
    const no = String(Number(s.index_no)).padStart(2, "0");
    setBatchVideoNote(`第 ${no} 镜 · 已完成 ${done}/${targets.length}`);
    try {
      await api.videoGenerate(String(s.id));
      done += 1;
    } catch {
      failed.push(no);
    }
    if (batchStopRef.current) break;
    await new Promise((r) => setTimeout(r, 800));
  }
  const stopped = done + failed.length < targets.length;
  batchStopRef.current = false;
  setBatchVideoBusy(false);
  setBatchVideoNote("");
  await load();
  void refreshTasks();
  toast({
    text: `批量生视频结束：成功 ${done} 镜${failed.length ? ` · 失败 ${failed.length} 镜（${failed.join("、")}）` : ""}${stopped ? " · 已中途停止" : ""}`,
    tone: failed.length ? "warn" : "ok",
    ttl: 9000,
  });
}


/** 兼容旧调用点：语义已改成「提交任务」 */
function genImage(s: Shot) {
  submitImageTask(s);
}
function genVideo(s: Shot) {
  submitVideoTask(s);
}

  return {
    batchVideoBusy, setBatchVideoBusy, batchVideoNote, setBatchVideoNote, batchStopRef,
    submitImageTask, submitVideoTask, batchGenVideos, genImage, genVideo,
  };
}

export type ShotTaskSubmit = ReturnType<typeof useShotTaskSubmit>;
