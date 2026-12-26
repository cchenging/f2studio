/**
 * G-15 环境体检：浏览器预览态的占位实现。
 * 不伪造检查结论：明确回传 unsupported，前端卡片显示「浏览器预览模式不做环境体检」，
 * 不弹异常提醒。
 */
export function hitEnv<T>(cmd: string): Promise<T> | null {
  if (cmd !== "env_check") return null;
  return Promise.resolve({
    unsupported: true,
    ffmpeg: null,
    ffprobe: null,
    disk: null,
    db: null,
  } as unknown as T);
}
