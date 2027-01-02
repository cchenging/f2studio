import { disabledStages, SYSTEM_STAGES } from "../crew/skillPrefs";
import { mockInvoke } from "../mock/invoke";

/** 技能包禁用串（skill_off）：与技能中心卡片开关、旧「岗位技能」偏好共用同一口径 */
export function skillOffArg(explicit?: string): string | null {
  const off = String(explicit ?? disabledStages().join(","))
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s && !SYSTEM_STAGES.includes(s as never))
    .join(",");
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
