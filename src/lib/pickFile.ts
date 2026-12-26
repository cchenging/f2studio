/**
 * 系统文件选择框（tauri-plugin-dialog）。
 *
 * 浏览器预览模式下没有插件，统一返回空串，调用方保留「手填路径」兜底。
 */
export const AUDIO_EXTS = ["mp3", "wav", "m4a", "aac", "flac", "ogg", "opus"];

export async function pickAudioFile(title = "选择音频文件"): Promise<string> {
  try {
    const mod = await import("@tauri-apps/plugin-dialog");
    const r = await mod.open({
      multiple: false,
      directory: false,
      title,
      filters: [{ name: "音频", extensions: AUDIO_EXTS }],
    });
    if (typeof r === "string") return r;
    const arr = r as unknown as string[] | null;
    if (Array.isArray(arr) && arr.length > 0) return String(arr[0]);
    return "";
  } catch {
    return "";
  }
}

/** 参考视频库只收这几类：与 ffmpeg 侧解码能力对齐 */
export const VIDEO_EXTS = ["mp4", "mov", "m4v", "webm", "mkv"];

export const IMAGE_EXTS = ["png", "jpg", "jpeg", "webp"];

/** 本地视频（参考视频库导入） */
export async function pickVideoFile(title = "选择视频文件"): Promise<string> {
  return pickWithFilters(title, "视频", VIDEO_EXTS);
}

/** 本地图片（上传实拍图当参考图基准） */
export async function pickImageFile(title = "选择图片"): Promise<string> {
  return pickWithFilters(title, "图片", IMAGE_EXTS);
}

async function pickWithFilters(title: string, name: string, extensions: string[]): Promise<string> {
  try {
    const mod = await import("@tauri-apps/plugin-dialog");
    const r = await mod.open({ multiple: false, directory: false, title, filters: [{ name, extensions }] });
    if (typeof r === "string") return r;
    const arr = r as unknown as string[] | null;
    if (Array.isArray(arr) && arr.length > 0) return String(arr[0]);
    return "";
  } catch {
    return "";
  }
}

export async function pickAnyFile(title = "选择文件"): Promise<string> {
  try {
    const mod = await import("@tauri-apps/plugin-dialog");
    const r = await mod.open({ multiple: false, directory: false, title });
    if (typeof r === "string") return r;
    const arr = r as unknown as string[] | null;
    if (Array.isArray(arr) && arr.length > 0) return String(arr[0]);
    return "";
  } catch {
    return "";
  }
}

/** 选目录（打开工程包用：选中导出的 portable-xxx 文件夹即可） */
export async function pickDirectory(title = "选择文件夹"): Promise<string> {
  try {
    const mod = await import("@tauri-apps/plugin-dialog");
    const r = await mod.open({ multiple: false, directory: true, title });
    if (typeof r === "string") return r;
    const arr = r as unknown as string[] | null;
    if (Array.isArray(arr) && arr.length > 0) return String(arr[0]);
    return "";
  } catch {
    return "";
  }
}