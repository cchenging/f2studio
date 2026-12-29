/**
 * 网络代理偏好（设置页「模型配置 → 高级设置」）。
 *
 * 默认直连：后端不再读环境变量 / 系统注册表，只有这里显式开启并填了地址时才走代理。
 * 存 localStorage["f2studio.net.proxy"] = {"enabled":bool,"url":string,"smart":bool}，
 * 每次改动与启动时各推一次给后端（smart_proxy_set），下一次请求即生效。
 * 地址只存在本机，日志里只写「是否用了代理」，不写地址。
 */
import { api } from "./api";

export const NET_PROXY_KEY = "f2studio.net.proxy";

export interface ProxyPref {
  enabled: boolean;
  url: string;
  /** 智能直连：先直连，网络层失败自动转代理（填了地址默认开） */
  smart: boolean;
}

export function loadProxyPref(): ProxyPref {
  try {
    const raw = localStorage.getItem(NET_PROXY_KEY);
    if (!raw) return { enabled: false, url: "", smart: true };
    const v = JSON.parse(raw) as Partial<ProxyPref>;
    const url = String(v.url ?? "");
    return {
      enabled: v.enabled === true,
      url,
      smart: v.smart === undefined ? true : v.smart === true,
    };
  } catch {
    return { enabled: false, url: "", smart: true };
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
    const enabled = pref.enabled && !!pref.url.trim();
    const r = await api.smartProxySet(enabled, pref.url.trim() || null, pref.smart);
    // 关闭代理时 enabled=false 是正常结果，不能用它判断后端是否确认（应看 ok）
    return r?.ok === true;
  } catch {
    return false;
  }
}
