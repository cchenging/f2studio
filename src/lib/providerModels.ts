/**
 * 模型配置页共享纯函数 + 工作台模型选择记忆（2026-12-29）。
 *
 * - provider 表 models_json 存该厂商勾选的模型 id 数组；空数组 = 未勾选 → 回落全列表。
 * - 工作台消费点只显示勾选项，默认选中 provider.model（勾选里标的默认），
 *   并沿用 localStorage 记忆用户上次选择（f2studio.model.pick.<kind>.<providerId>）。
 */
import { useEffect, useMemo, useState } from "react";
import { api, type ModelInfo, type ProviderConfig, type ProviderKind } from "./api";

export const PICK_KEY = (kind: ProviderKind, providerId: string) =>
  `f2studio.model.pick.${kind}.${providerId || "default"}`;

export function parseModelsJson(raw?: string | null): string[] {
  try {
    const v = JSON.parse(String(raw ?? ""));
    if (!Array.isArray(v)) return [];
    return [...new Set(v.filter((x): x is string => typeof x === "string" && x.trim().length > 0).map((x) => x.trim()))];
  } catch {
    return [];
  }
}

export function parseModelsCache(raw?: string | null): ModelInfo[] {
  try {
    const v = JSON.parse(String(raw ?? ""));
    if (!Array.isArray(v)) return [];
    return v
      .filter((x): x is ModelInfo => !!x && typeof x === "object" && typeof x.id === "string")
      .map((x) => ({ id: x.id, owned_by: x.owned_by }));
  } catch {
    return [];
  }
}

/** 该厂商在该能力下的可见模型：勾选优先，未勾选回落全列表 */
export function modelOptionsOf(
  p: Pick<ProviderConfig, "models_json" | "model"> | null | undefined,
  kind: ProviderKind,
  allChoices: string[],
): string[] {
  const checked = parseModelsJson(p?.models_json);
  if (checked.length === 0) return allChoices;
  const set = new Set([...checked, ...(p?.model ? [p.model] : [])]);
  return [...set];
}

/** 默认模型：勾选里标的默认（provider.model），没有则第一项 */
export function defaultModelOf(
  p: Pick<ProviderConfig, "models_json" | "model"> | null | undefined,
  options: string[],
): string {
  const model = String(p?.model ?? "").trim();
  if (model && options.includes(model)) return model;
  if (model) return model; // 手填模型仍可用，不破坏现状
  return options[0] ?? "";
}

/** 记住用户上次选择；返回当前应选中的模型 */
export function pickedModelOf(
  p: ProviderConfig,
  kind: ProviderKind,
  options: string[],
): string {
  const def = defaultModelOf(p, options);
  try {
    const saved = localStorage.getItem(PICK_KEY(kind, p.id)) ?? "";
    if (saved && options.includes(saved)) return saved;
  } catch {
    /* 本地存储不可用直接回落默认 */
  }
  return def;
}

export function rememberPickedModel(kind: ProviderKind, providerId: string, model: string): void {
  try {
    localStorage.setItem(PICK_KEY(kind, providerId), model);
  } catch {
    /* 存不住只影响下次进来停在哪，不影响本次生成 */
  }
}

/** 「上次获取 x 天前」 */
export function fetchedDaysAgo(at?: string | null): number | null {
  const raw = String(at ?? "").trim();
  if (!raw) return null;
  const ms = new Date(raw).getTime();
  if (!Number.isFinite(ms)) return null;
  return Math.max(0, Math.floor((Date.now() - ms) / 86_400_000));
}

export function fetchedAgoText(at?: string | null): string {
  const days = fetchedDaysAgo(at);
  if (days === null) return "还没拉过";
  return days === 0 ? "今天获取" : days === 1 ? "昨天获取" : `上次获取 ${days} 天前`;
}

export type CardState = "active" | "failed" | "unconfigured";

/** 卡片状态三态：绿=启用中 / 黄=配置过但最近测试失败 / 灰=未配置 */
export function cardStateOf(p?: ProviderConfig | null): CardState {
  if (!p) return "unconfigured";
  const configured = !!String(p.api_key_masked ?? "").trim() || !!String(p.model ?? "").trim();
  if (!configured) return "unconfigured";
  if (Number(p.last_test_ok) === 0 && p.last_test_at) return "failed";
  return Number(p.enabled) !== 0 ? "active" : "unconfigured";
}

export function lastFailText(p?: ProviderConfig | null): string {
  if (!p || Number(p.last_test_ok) !== 0) return "";
  const when = String(p.last_test_at ?? "").replace("T", " ").slice(0, 16);
  const msg = String(p.last_test_msg ?? "").trim();
  return `最近一次连接失败${when ? `（${when}）` : ""}${msg ? `：${msg}` : ""}`;
}

/** 厂商首字色块：中文取首字（星/深/阿…），英文取首字母；颜色按厂商固定 */
const VENDOR_COLORS: Record<string, string> = {
  teleai: "#2563eb",
  agnes: "#7c3aed",
  openai: "#10b981",
  deepseek: "#4f46e5",
  dashscope: "#f97316",
  moonshot: "#0ea5e9",
  zhipu: "#e11d48",
  siliconflow: "#8b5cf6",
  openrouter: "#14b8a6",
  ollama: "#64748b",
  custom: "#475569",
};

export function logoColor(key: string): string {
  return VENDOR_COLORS[key] ?? "#475569";
}

export function logoInitial(name: string): string {
  const s = String(name ?? "").trim();
  if (!s) return "?";
  const ch = [...s][0];
  return /^[\x00-\x7f]/.test(ch) ? ch.toUpperCase() : ch;
}

export function logoUrlOf(path?: string | null): string {
  return String(path ?? "").trim();
}

/**
 * 工作台模型下拉消费点：只显示该厂商勾选的模型，默认选中默认项，记住上次选择。
 * 未勾选任何模型（models_json 为空）时回落全列表，不破坏现有行为。
 * 生图 / 生视频 / 配音 / 文本的调用方传对应 kind 即可复用。
 */
export function useModelChoice(kind: ProviderKind, providerId = "") {
  const [rows, setRows] = useState<ProviderConfig[]>([]);
  useEffect(() => {
    let alive = true;
    void api.providers().then((all) => {
      if (alive) setRows(all.filter((p) => p.kind === kind && Number(p.enabled) !== 0));
    }).catch(() => {
      if (alive) setRows([]);
    });
    return () => { alive = false; };
  }, [kind]);

  const active = useMemo(
    () => (providerId ? rows.find((p) => p.id === providerId) ?? rows[0] : rows[0]) ?? null,
    [rows, providerId],
  );
  const allChoices = useMemo(
    () => [...new Set(rows.flatMap((p) => (p.model ? [p.model] : [])))],
    [rows],
  );
  const options = useMemo(() => modelOptionsOf(active, kind, allChoices), [active, kind, allChoices]);
  const value = active ? pickedModelOf(active, kind, options) : "";
  return {
    provider: active,
    options,
    value,
    pick: (model: string) => {
      if (active) rememberPickedModel(kind, active.id, model);
    },
  };
}

/** 从 provider 行反推厂商 key：先按名称，再按 base_url 域名 */
export function matchVendorKey(
  rows: { key: string; name: string; base?: string; base_url?: string }[],
  name: string,
  baseUrl: string,
): string {
  const host = (u: string) => {
    const m = /^https?:\/\/([^/]+)/.exec(String(u ?? "").trim().toLowerCase());
    return m ? m[1] : "";
  };
  const byName = rows.find((v) => v.name === name.trim());
  if (byName) return byName.key;
  const h = host(baseUrl);
  if (h) {
    const byHost = rows.find((v) => (v.base || v.base_url) && host(v.base || v.base_url || "") === h);
    if (byHost) return byHost.key;
  }
  return "custom";
}
