/**
 * 网络代理偏好（设置页「模型通道」分组）。
 *
 * 默认直连：后端不再读环境变量 / 系统注册表，只有这里显式开启并填了地址时才走代理。
 * 存 localStorage["f2studio.net.proxy"] = {"enabled":bool,"url":string}，
 * 每次改动与启动时各推一次给后端（`net_proxy_set`），下一次请求即生效。
 */
import { api } from "./api";

export const NET_PROXY_KEY = "f2studio.net.proxy";

export interface ProxyPref {
  enabled: boolean;
  url: string;
}

export function loadProxyPref(): ProxyPref {
  try {
    const raw = localStorage.getItem(NET_PROXY_KEY);
    if (!raw) return { enabled: false, url: "" };
    const v = JSON.parse(raw) as Partial<ProxyPref>;
    return { enabled: v.enabled === true, url: String(v.url ?? "") };
  } catch {
    return { enabled: false, url: "" };
  }
}

export function saveProxyPref(pref: ProxyPref): { ok: boolean; warn?: string } {
  try {
    localStorage.setItem(NET_PROXY_KEY, JSON.stringify(pref));
    return { ok: true };
  } catch {
    return { ok: false, warn: "本地存储不可用，代理偏好没保存" };
  }
}

/** 把当前偏好推给后端（浏览器预览模式没有后端，忽略失败） */
export async function applyProxyPref(pref = loadProxyPref()): Promise<boolean> {
  try {
    const r = await api.netProxySet(pref.enabled && !!pref.url.trim(), pref.url.trim());
    return !!r?.enabled;
  } catch {
    return false;
  }
}
