/**
 * 批量生视频的取材口径（单一事实源）。
 *
 * 为什么单独抽出来：视频参考来自「角色与场景」的产物（角色定妆 / 场景图 / 道具图，见
 * src-tauri/src/media.rs collect_video_refs），本镜静帧不参与取材。所以一镜能不能批量
 * 生视频，只取决于它还没有视频，与它是否已出静帧无关。
 *
 * 2026-12-23 之前的口径是 `!!image_path && !video_path`：没出静帧的镜永远进不了批量队列，
 * 与 shotTaskSubmit 的提交口径（只筛 !video_path）自相矛盾。这里统一成后者。
 */

type WithVideo = { video_path?: unknown };

function blank(v: unknown): boolean {
  return String(v ?? "").trim() === "";
}

/** 需要生视频的镜：还没有 video_path 的镜，保持入参顺序。 */
export function videoPendingShots<T extends WithVideo>(shots: readonly T[]): T[] {
  return shots.filter((s) => blank(s.video_path));
}

/** 同上，只要数量（按钮角标 / 置灰判定用）。 */
export function videoPendingCount(shots: readonly WithVideo[]): number {
  return videoPendingShots(shots).length;
}
