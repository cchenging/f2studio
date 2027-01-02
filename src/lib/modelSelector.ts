/**
 * 用模型时的选择器状态（2026-12-30 模型配置页改造 · 第 5 项；同日模型粒度切换整改）。
 *
 * 选择按「项目 + 类型」记在 localStorage：f2studio.model.sel.<projectId>.<kind> = providerId::model。
 * - model 为空串 = 用通道行 model 字段（默认模型）；
 * - 旧值兼容：没有 `::` 的旧值按「通道 + 默认模型」解析；
 * - 没选（空）时后端 llm.rs / media.rs / cost.rs 继续按优先级自动挑第一条启用通道。
 *
 * 模型粒度：后端生成命令统一接受 model_override（非空覆盖通道行 model）。
 * 前端保证可用性：记忆的通道已禁用/删除 → 回退自动优先级；记忆的模型不在该通道
 * models_json 里且不是默认 → 回退该通道默认模型。
 *
 * 组件侧用 useSelectionTick() 订阅变化（写入时派发自定义事件），保证流程条选择器与 SubmitForecast 预告同步刷新。
 */
import { useEffect, useState } from "react";
import type { ProviderConfig, ProviderKind } from "./api";

/** 读通道勾选模型列表（与 providerModels.parseModelsJson 同口径；此处内联避免 api 客户端循环依赖） */
function checkedModelsOf(raw?: string | null): string[] {
  try {
    const v = JSON.parse(String(raw ?? ""));
    if (!Array.isArray(v)) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const x of v) {
      if (typeof x !== "string") continue;
      const s = x.trim();
      if (!s) continue;
      const k = s.toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(s);
    }
    return out;
  } catch {
    return [];
  }
}

function sameModel(a?: string | null, b?: string | null): boolean {
  const x = String(a ?? "").trim().toLowerCase();
  return x !== "" && x === String(b ?? "").trim().toLowerCase();
}

/** 行 model 不在勾选里时，应回落到第一个勾选模型（作为 override 保证实际调用也用勾选项） */
function defaultCheckedOverrideOf(p: ProviderConfig): string {
  const checked = checkedModelsOf(p.models_json);
  if (checked.length === 0) return "";
  const def = String(p.model ?? "").trim();
  return checked.some((m) => sameModel(m, def)) ? "" : checked[0];
}

const SEL_PREFIX = "f2studio.model.sel";
const CHANGE_EVENT = "f2-model-sel-change";
const SEP = "::";

export const SEL_KEY = (projectId: string, kind: ProviderKind) =>
  `${SEL_PREFIX}.${projectId || "default"}.${kind}`;

/** 选择项：通道 id + 模型名（空串 = 通道默认模型） */
export interface ModelSelection {
  providerId: string;
  model: string;
}

/** 解析存储原文：新格式 providerId::model；无 :: 的旧值按「通道 + 默认」兼容 */
export function parseSelectionRaw(raw: string | null | undefined): ModelSelection {
  const s = String(raw ?? "");
  if (!s) return { providerId: "", model: "" };
  const i = s.indexOf(SEP);
  if (i < 0) return { providerId: s.trim(), model: "" };
  return { providerId: s.slice(0, i).trim(), model: s.slice(i + SEP.length).trim() };
}

/** 当前打开的项目 id（由 App 同步）；后台/非组件调用点用它解析选择 */
let currentProjectId = "";
export function setCurrentProjectId(id: string | null | undefined): void {
  currentProjectId = String(id ?? "").trim();
}
export function getCurrentProjectId(): string {
  return currentProjectId;
}

/** 最近一次拉到的通道列表快照（用于前端保证模型可用性；未拉到时不校验） */
let channelSnapshot: ProviderConfig[] | null = null;
export function setChannelSnapshot(rows: ProviderConfig[] | null): void {
  channelSnapshot = Array.isArray(rows) ? rows : null;
}

/** 某项目某类型的选择（通道 + 模型）；都为空 = 自动（按优先级） */
export function getSelection(projectId: string, kind: ProviderKind): ModelSelection {
  if (!projectId) return { providerId: "", model: "" };
  try {
    return parseSelectionRaw(localStorage.getItem(SEL_KEY(projectId, kind)));
  } catch {
    return { providerId: "", model: "" };
  }
}

/** 写入/清除选择（providerId 传空 = 恢复自动；model 空串 = 用通道默认模型），并通知订阅组件 */
export function setSelection(
  projectId: string,
  kind: ProviderKind,
  providerId: string,
  model = "",
): void {
  if (!projectId) return;
  const pid = String(providerId ?? "").trim();
  const m = String(model ?? "").trim();
  try {
    if (pid) localStorage.setItem(SEL_KEY(projectId, kind), `${pid}${SEP}${m}`);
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

/** 读取某项目某类型选中的通道 id；空串 = 自动（按优先级） */
export function getSelectedProviderId(projectId: string, kind: ProviderKind): string {
  return getSelection(projectId, kind).providerId;
}

/** 读取某项目某类型选中的模型名；空串 = 通道默认模型 */
export function getSelectedModel(projectId: string, kind: ProviderKind): string {
  return getSelection(projectId, kind).model;
}

/** 写入/清除选择（兼容旧调用：按「通道 + 默认模型」写入），并通知订阅组件 */
export function setSelectedProviderId(projectId: string, kind: ProviderKind, providerId: string): void {
  setSelection(projectId, kind, providerId, "");
}

/** 模型是否属于该通道可选范围：空=默认；必须等于通道行 model 或在 models_json 勾选列表里（大小写不敏感） */
export function modelValidForChannel(p: ProviderConfig, model: string): boolean {
  const m = String(model ?? "").trim();
  if (!m) return true;
  const def = String(p.model ?? "").trim();
  const checked = checkedModelsOf(p.models_json);
  if (checked.length > 0) {
    // 已勾选列表优先：即使行 model 没勾选，也不能路由到它
    return checked.some((x) => sameModel(x, m));
  }
  return sameModel(def, m);
}

/** 记忆模型仍可用才生效，否则回落通道默认（返回空串） */
export function effectiveModelOf(p: ProviderConfig | null | undefined, model: string): string {
  if (!p) return "";
  const m = String(model ?? "").trim();
  if (!m) return "";
  return modelValidForChannel(p, m) ? m : "";
}

/** 当前生效通道 + 模型：选中启用通道 > 优先级第一条；模型仅在被选通道有效时生效 */
export function activeSelectionOf(
  rows: ProviderConfig[] | null | undefined,
  kind: ProviderKind,
  sel: ModelSelection,
): { channel: ProviderConfig | null; model: string } {
  const list = enabledChannels(rows, kind);
  if (list.length === 0) return { channel: null, model: "" };
  const hit = sel.providerId ? list.find((p) => p.id === sel.providerId) : undefined;
  const channel = hit ?? list[0];
  // 只有选中的就是记忆通道时才套用记忆模型；回落通道不套用别的通道的模型
  const model = hit ? effectiveModelOf(hit, sel.model) : "";
  return { channel, model };
}

/**
 * 统一解析（模型粒度）：显式传入 > 项目+类型选择 > 空（后端按优先级自动）。
 * 显式通道与记忆通道不同时不套用记忆模型；记忆通道已禁用/删除或模型失效时按兜底规则回落。
 */
export function resolveSelection(
  projectId: string | null | undefined,
  kind: ProviderKind,
  explicit?: string | null,
): { providerId?: string; model?: string } {
  const e = String(explicit ?? "").trim();
  const pid = String(projectId ?? "").trim() || currentProjectId;
  const sel = pid ? getSelection(pid, kind) : { providerId: "", model: "" };

  if (e) {
    // 显式通道：通道本身原样透传；模型只在「与记忆通道一致且在快照里有效」时才带上
    let model = sel.providerId === e ? sel.model : "";
    if (channelSnapshot) {
      const hit = channelSnapshot.find((p) => p.id === e);
      if (model && (!hit || !modelValidForChannel(hit, model))) model = "";
      // 行 model 未在勾选里（历史脏数据）→ 用第一个勾选项覆盖，禁止路由到未勾选模型
      if (!model && hit && Number(hit.enabled ?? 0) !== 0) model = defaultCheckedOverrideOf(hit);
    }
    const out: { providerId?: string; model?: string } = { providerId: e };
    if (model) out.model = model;
    return out;
  }

  if (!sel.providerId) return {};
  let providerId = sel.providerId;
  let model = sel.model;
  if (channelSnapshot) {
    const hit = channelSnapshot.find((p) => p.id === providerId);
    if (!hit || Number(hit.enabled ?? 0) === 0) {
      // 记忆的通道已删除/禁用 → 回退自动优先级
      return {};
    }
    if (model && !modelValidForChannel(hit, model)) model = "";
    if (!model) model = defaultCheckedOverrideOf(hit);
  }
  const out: { providerId?: string; model?: string } = { providerId };
  if (model) out.model = model;
  return out;
}

/** 兼容旧调用：只取通道 id */
export function resolveProviderId(
  projectId: string | null | undefined,
  kind: ProviderKind,
  explicit?: string | null,
): string | undefined {
  return resolveSelection(projectId, kind, explicit).providerId;
}

/** 生成入口（API 客户端层）用：按当前项目 + 类型解析选中通道与模型覆盖 */
export function resolveForCurrent(
  kind: ProviderKind,
  explicit?: string | null,
): { providerId?: string; model?: string } {
  return resolveSelection(currentProjectId, kind, explicit);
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
