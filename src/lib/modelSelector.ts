/**
 * 用模型时的选择器状态（2026-12-30 模型配置页改造 · 第 5 项）。
 *
 * 选择按「项目 + 类型」记在 localStorage：f2studio.model.sel.<projectId>.<kind> = providerId。
 * 没选（空）时返回 undefined，后端 llm.rs / media.rs / cost.rs 继续按优先级自动挑第一条启用通道。
 * 后端 provider_id 参数已支持，纯前端接线：API 客户端在调用方没显式传 providerId 时自动补上这里的选中通道。
 *
 * 组件侧用 useSelectionTick() 订阅变化（写入时派发自定义事件），保证流程条选择器与 SubmitForecast 预告同步刷新。
 */
import { useEffect, useState } from "react";
import type { ProviderConfig, ProviderKind } from "./api";

const SEL_PREFIX = "f2studio.model.sel";
const CHANGE_EVENT = "f2-model-sel-change";

export const SEL_KEY = (projectId: string, kind: ProviderKind) =>
  `${SEL_PREFIX}.${projectId || "default"}.${kind}`;

/** 当前打开的项目 id（由 App 同步）；后台/非组件调用点用它解析选择 */
let currentProjectId = "";
export function setCurrentProjectId(id: string | null | undefined): void {
  currentProjectId = String(id ?? "").trim();
}
export function getCurrentProjectId(): string {
  return currentProjectId;
}

/** 读取某项目某类型选中的通道 id；空串 = 自动（按优先级） */
export function getSelectedProviderId(projectId: string, kind: ProviderKind): string {
  if (!projectId) return "";
  try {
    return localStorage.getItem(SEL_KEY(projectId, kind)) ?? "";
  } catch {
    return "";
  }
}

/** 写入/清除选择（providerId 传空 = 恢复自动），并通知订阅组件 */
export function setSelectedProviderId(projectId: string, kind: ProviderKind, providerId: string): void {
  if (!projectId) return;
  try {
    if (providerId) localStorage.setItem(SEL_KEY(projectId, kind), providerId);
    else localStorage.removeItem(SEL_KEY(projectId, kind));
  } catch {
    /* 存不住只影响下次进来停在哪，不影响本次生成 */
  }
  if (typeof window !== "undefined") {
    try {
      window.dispatchEvent(new CustomEvent(CHANGE_EVENT));
    } catch {
      /* 环境不支持事件时忽略 */
    }
  }
}

/** 统一解析：显式传入 > 项目+类型选择 > undefined（后端按优先级自动） */
export function resolveProviderId(
  projectId: string | null | undefined,
  kind: ProviderKind,
  explicit?: string | null,
): string | undefined {
  const e = String(explicit ?? "").trim();
  if (e) return e;
  const pid = String(projectId ?? "").trim() || currentProjectId;
  if (!pid) return undefined;
  const id = getSelectedProviderId(pid, kind);
  return id || undefined;
}

/** 生成入口（API 客户端层）用：按当前项目 + 类型解析选中通道 */
export function resolveForCurrent(kind: ProviderKind, explicit?: string | null): string | undefined {
  return resolveProviderId(currentProjectId, kind, explicit);
}

/** 订阅选择变化：返回自增计数，组件把它放进渲染依赖即可随选择刷新 */
export function useSelectionTick(): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const on = () => setTick((x) => x + 1);
    window.addEventListener(CHANGE_EVENT, on);
    window.addEventListener("storage", on);
    return () => {
      window.removeEventListener(CHANGE_EVENT, on);
      window.removeEventListener("storage", on);
    };
  }, []);
  return tick;
}

/** 某类型的启用通道，按优先级升序（与后端 pick_provider 同口径） */
export function enabledChannels(rows: ProviderConfig[] | null | undefined, kind: ProviderKind): ProviderConfig[] {
  return (rows ?? [])
    .filter((p) => String(p.kind ?? "") === kind && Number(p.enabled ?? 0) !== 0)
    .sort((a, b) => Number(a.priority ?? 0) - Number(b.priority ?? 0));
}

/** 当前生效通道：选中的启用通道（仍存在且启用）> 优先级第一条；没有启用通道返回 null */
export function activeChannelOf(
  rows: ProviderConfig[] | null | undefined,
  kind: ProviderKind,
  selectedId: string,
): ProviderConfig | null {
  const list = enabledChannels(rows, kind);
  if (list.length === 0) return null;
  if (selectedId) {
    const hit = list.find((p) => p.id === selectedId);
    if (hit) return hit;
  }
  return list[0];
}

/** 当前页面对应的主类型：写剧本/项目设定=文本，角色与场景/分镜=图像，分镜摄制/合成=视频 */
export function pageKindOf(ws: string): ProviderKind {
  switch (ws) {
    case "writing":
      return "text";
    case "casting":
      return "image";
    case "storyboard":
      return "image";
    case "shoot":
      return "video";
    case "compose":
      return "video";
    default:
      return "text";
  }
}

/** 模型选择器面板里的四类切换（与设置页 KINDS 同口径，文案更紧凑） */
export const MODEL_KINDS: { key: ProviderKind; label: string }[] = [
  { key: "text", label: "文" },
  { key: "image", label: "图" },
  { key: "video", label: "视频" },
  { key: "tts", label: "语音" },
];
