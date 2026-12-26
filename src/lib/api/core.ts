import { disabledStages } from "../crew/skillPrefs";
import { mockInvoke } from "../mock/invoke";

/** 技能包禁用串（skill_off）：显式传入优先，否则读设置里的角色技能分配；空则不传 */
export function skillOffArg(explicit?: string): string | null {
  const off = String(explicit ?? disabledStages().join(",")).trim();
  return off ? off : null;
}

export const TAURI = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (TAURI) {
    const mod = await import("@tauri-apps/api/core");
    return mod.invoke<T>(cmd, args);
  }
  return mockInvoke<T>(cmd, args);
}

export const isTauri = () => TAURI;

/** 把本地绝对路径转成 webview 可加载的 asset 协议地址（仅桌面版有效） */
export function assetUrl(p?: string | null): string {
  const path = String(p ?? "").trim();
  if (!path) return "";
  // 浏览器预览模式下出图通路返回的是 data URL，直接交给 <img>。
  if (/^(?:data|blob|mock):/i.test(path)) return path;
  if (!TAURI) return "";
  return `http://asset.localhost/${encodeURIComponent(path)}`;
}
