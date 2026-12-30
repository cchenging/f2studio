/**
 * 通道摘要（阶段 4 · P0-2「通道与调用预告」的数据底座）。
 *
 * 目的是在提交按钮旁写清三件事，让用户在花钱/排队之前知道会打到哪：
 *   ① 这次会提交几条任务；② 用哪个通道的哪个模型；③ 这个通道是本地的还是按量计费的。
 *
 * 纪律：
 * - **不承诺金额**。`price_in/price_out` 在全库都是 0，算出来的金额是假的，所以只报「本地 / 按量」。
 * - providers 结果按模块缓存（30s），几个页面同时挂载也只打一次 IPC；失败的缓存更短，让用户改完配置能尽快恢复。
 * - 任何异常都降级成「通道未知」，绝不阻塞提交——预告只是提示，不是门禁。
 */
import { useEffect, useState } from "react";
import { api, type ProviderConfig, type ProviderKind } from "./api";
import { activeChannelOf, effectiveModelOf, enabledChannels, setChannelSnapshot } from "./modelSelector";

const TTL_OK = 30_000;
const TTL_FAIL = 4_000;

let cache: { at: number; rows: ProviderConfig[] | null } = { at: 0, rows: null };
let inflight: Promise<ProviderConfig[]> | null = null;

/** 本地判定：回环地址或内网地址 = 本地（自建/转发），其余算按量 */
function isLocal(p: ProviderConfig): boolean {
  const url = String(p.base_url ?? "").toLowerCase();
  if (!url) return false;
  return (
    url.includes("127.0.0.1") ||
    url.includes("localhost") ||
    url.includes("[::1]") ||
    url.includes("0.0.0.0") ||
    /https?:\/\/(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(url)
  );
}

/** 拿启用中的通道；缓存过期或首次调用才走 IPC，失败返回 null 而不是抛错 */
export function fetchChannels(force = false): Promise<ProviderConfig[] | null> {
  const fresh = Date.now() - cache.at < (cache.rows ? TTL_OK : TTL_FAIL);
  if (!force && fresh) return Promise.resolve(cache.rows);
  if (inflight) return inflight.then((r) => r).catch(() => null);
  inflight = api.providers();
  return inflight
    .then((rows) => {
      cache = { at: Date.now(), rows: Array.isArray(rows) ? rows : null };
      // 同步给模型选择器做「模型可用性兜底」校验（已删除/禁用通道、失效模型）
      setChannelSnapshot(cache.rows);
      return cache.rows;
    })
    .catch(() => {
      cache = { at: Date.now(), rows: null };
      return null;
    })
    .finally(() => {
      inflight = null;
    });
}

/** 手动作废缓存：用户在设置页改完通道后回来，能立刻看到新结果 */
export function invalidateChannels() {
  cache = { at: 0, rows: null };
  if (typeof window !== "undefined") {
    try {
      window.dispatchEvent(new CustomEvent("f2-channels-changed"));
    } catch {
      /* 事件不可用忽略 */
    }
  }
}

export interface ChannelBrief {
  /** 例如「电信 Xing4.1-Preview · xing-4.1」 */
  label: string;
  /** 本地 / 按量 */
  billing: "本地" | "按量" | "";
  /** 启用中的通道条数 */
  count: number;
  /** 通道读取成功与否；false 时 label 为空，UI 显示「通道未知」 */
  ok: boolean;
}

function brief(
  rows: ProviderConfig[] | null,
  kind: ProviderKind,
  selectedId = "",
  selectedModel = "",
): ChannelBrief {
  if (!rows) return { label: "", billing: "", count: 0, ok: false };
  const hit = enabledChannels(rows, kind);
  // 选中的通道（模型选择器记忆）优先，未选/已失效则按优先级第一条（与后端 pick_provider 同口径）
  const first = activeChannelOf(rows, kind, selectedId);
  if (!first) return { label: "", billing: "", count: 0, ok: true };
  const name = String(first.name ?? "").trim();
  // 模型粒度：记忆模型仍在该通道可选范围才生效，否则回落通道默认
  const override = selectedId && first.id === selectedId ? effectiveModelOf(first, selectedModel) : "";
  const model = override || String(first.model ?? "").trim();
  return {
    label: model ? `${name} · ${model}` : name,
    billing: isLocal(first) ? "本地" : "按量",
    count: hit.length,
    ok: true,
  };
}

/** 组件里用：按需拉取并返回指定类型的通道摘要（失败不抛错）；selectedId/selectedModel 传当前项目选中的通道与模型 */
export function useChannelBrief(kind: ProviderKind, selectedId = "", selectedModel = ""): ChannelBrief {
  const [rows, setRows] = useState<ProviderConfig[] | null>(() => cache.rows);
  useEffect(() => {
    let alive = true;
    const load = () => {
      void fetchChannels().then((r) => {
        if (alive) setRows(r);
      });
    };
    load();
    window.addEventListener("f2-channels-changed", load);
    return () => {
      alive = false;
      window.removeEventListener("f2-channels-changed", load);
    };
  }, []);
  return brief(rows, kind, selectedId, selectedModel);
}

/** 一次拿四类通道（用于设置页或需要跨类型预告的地方） */
export function useAllChannels(): {
  rows: ProviderConfig[] | null;
  brief: (k: ProviderKind, selectedId?: string, selectedModel?: string) => ChannelBrief;
} {
  const [rows, setRows] = useState<ProviderConfig[] | null>(() => cache.rows);
  useEffect(() => {
    let alive = true;
    void fetchChannels().then((r) => {
      if (alive) setRows(r);
    });
    return () => {
      alive = false;
    };
  }, []);
  return { rows, brief: (k, selectedId = "", selectedModel = "") => brief(rows, k, selectedId, selectedModel) };
}
