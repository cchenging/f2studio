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