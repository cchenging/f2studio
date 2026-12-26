/**
 * 分镜制作页 · 派生层（P3 拆分：只做代码移动）
 *
 * 统计数据、产线计数、筛选后的镜头行，均为 useMemo 派生，不含 JSX。
 */
import { useEffect, useMemo } from "react";
import { isTauri } from "../../lib/api";
import { LINE_KEYS, LineKey, hasDialogue, hasPath, lineDone, linePending } from "./shared";
import type { ShootData } from "./useShootData";
import type { ShootActions } from "./useShootActions";

export function useShootDerived(s: ShootData, a: ShootActions) {
  const { busy, focusId, focusRing, focusUnfiltered, lineTab, onlyPending, plan, setOnlyPending, shots, videoChannel } = s;
  /* -------------------------------------------------------------- 派生 */

  const pendingImages = useMemo(() => shots.filter((s) => !hasPath(s.image_path)).length, [shots]);
  const stats = plan?.stats ?? null;
  const total = stats?.total ?? shots.length;
  const dash = "—";

  /** 三条产线各自「已产出 / 该管多少镜」。用 shots 现算：stats 是后端的计划快照，筛选要跟着镜头走 */
  const lineCount = useMemo(() => {
    const done: Record<LineKey, number> = { image: 0, video: 0, voice: 0 };
    const pend: Record<LineKey, number> = { image: 0, video: 0, voice: 0 };
    for (const s of shots) {
      for (const k of LINE_KEYS) {
        if (lineDone(s, k)) done[k] += 1;
        if (linePending(s, k)) pend[k] += 1;
      }
    }
    // 配音的「总量」只算有台词的镜头：无台词镜头永远不该欠配音
    const voiceTotal = shots.filter(hasDialogue).length;
    return {
      image: { done: done.image, total: shots.length, pend: pend.image },
      video: { done: done.video, total: shots.length, pend: pend.video },
      voice: { done: done.voice, total: voiceTotal, pend: pend.voice },
    } as Record<LineKey, { done: number; total: number; pend: number }>;
  }, [shots]);

  /** 勾了「只看该产线待办」才筛；取消勾选 = 看全部镜头 */
  const visibleShots = useMemo(
    () => (onlyPending ? shots.filter((s) => linePending(s, lineTab)) : shots),
    [shots, onlyPending, lineTab],
  );

  /**
   * 深链兜底：目标镜可能恰好被当前筛选挡住（比如目标是已出图的镜头，而默认只看待出图）。
   * 这时替用户取消一次筛选，保证深链永远能落到行上；只在深链高亮还亮着的那 3 秒内做，
   * 且每条产线只替一次——之后用户再手动勾上筛选就不再干预。
   */
  useEffect(() => {
    if (!onlyPending || !focusId || !focusRing) return;
    if (focusUnfiltered.current.has(lineTab)) return;
    if (shots.length === 0) return;
    const target = shots.find((s) => String(s.id) === focusId);
    if (!target) return;
    if (linePending(target, lineTab)) return; // 本来就在待办里，不用动
    focusUnfiltered.current.add(lineTab);
    setOnlyPending(false);
  }, [onlyPending, focusId, focusRing, lineTab, shots]);


  /* 渲染前必算的三项：镜头数、缺视频数、批量生视频禁用原因（原渲染段局部常量，语义不变） */
  const shotCount = shots.length;
  const pendingVideos = shots.filter((x) => !hasPath(x.video_path)).length;
  /** 有视频任务在跑时，批量按钮显示转圈 + 在跑条数（复用 submitVideo 的 per-shot busy） */
  const busyVideos = Array.from(busy).filter((k) => k.startsWith("video:")).length;
  /** 批量生视频的禁用原因：非空即 disabled；通道未启用写明原因 */
  const videoDisabledReason =
    shotCount === 0
      ? "本集还没有镜头，先到分镜页拆镜"
      : pendingVideos === 0
        ? "本集所有镜头都已有视频，无需再生成"
        : !isTauri()
          ? "浏览器预览模式无法提交视频任务，请在桌面版操作"
          : !videoChannel.ok
            ? "视频通道配置读取失败：请先在「设置」确认后再批量生视频"
            : videoChannel.count === 0
              ? "没有启用的视频通道：请先在「设置」启用 video 通道后再批量生视频"
              : "";

  return {
    busyVideos,
    dash,
    lineCount,
    pendingImages,
    pendingVideos,
    shotCount,
    stats,
    total,
    videoDisabledReason,
    visibleShots,
  };
}

export type ShootDerived = ReturnType<typeof useShootDerived>;
