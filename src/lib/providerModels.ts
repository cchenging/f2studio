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

/** 模型名比较：大小写不敏感（厂商 /models 与内置目录可能大小写不同） */
export function sameModelName(a?: string | null, b?: string | null): boolean {
  const x = String(a ?? "").trim().toLowerCase();
  return x !== "" && x === String(b ?? "").trim().toLowerCase();
}

/** 大小写不敏感去重，保留首次出现的写法（规范名） */
export function dedupeModelNames(names: Array<string | null | undefined>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of names) {
    const s = String(raw ?? "").trim();
    if (!s) continue;
    const k = s.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(s);
  }
  return out;
}

/** 在内置目录里找同名的规范写法；找不到返回去除首尾空白后的原名 */
export function canonicalModelName(name?: string | null, catalog: string[] = []): string {
  const s = String(name ?? "").trim();
  if (!s) return "";
  return catalog.find((c) => sameModelName(c, s)) ?? s;
}

/**
 * 合并内置目录 + 厂商 /models + 已勾选/当前模型：内置目录在前，作为规范名来源；
 * 后续同名的（仅大小写不同）只保留内置目录的写法（如 Xing4.1-Preview 吃掉 xing4.1-preview）。
 * 厂商 /models 不返回 Reference 时，内置目录里的 Xing-Video2.0-Reference 仍会补进候选。
 */
export function mergeModelChoices(...groups: Array<Array<string | null | undefined> | string | null | undefined>): string[] {
  const flat: Array<string | null | undefined> = [];
  for (const g of groups) {
    if (Array.isArray(g)) flat.push(...g);
    else flat.push(g);
  }
  return dedupeModelNames(flat);
}

export function parseModelsJson(raw?: string | null): string[] {
  try {
    const v = JSON.parse(String(raw ?? ""));
    if (!Array.isArray(v)) return [];
    return dedupeModelNames(v.filter((x): x is string => typeof x === "string"));
  } catch {
    return [];
  }
}

export function parseModelsCache(raw?: string | null): ModelInfo[] {
  try {
    const v = JSON.parse(String(raw ?? ""));
    if (!Array.isArray(v)) return [];
    const seen = new Set<string>();
    const out: ModelInfo[] = [];
    for (const x of v) {
      if (!x || typeof x !== "object" || typeof (x as ModelInfo).id !== "string") continue;
      const id = (x as ModelInfo).id.trim();
      if (!id) continue;
      const k = id.toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k);
      out.push({ id, owned_by: (x as ModelInfo).owned_by });
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * 某通道真正勾选的模型：models_json 非空以它为准；为空（老配置）把行 model 当作唯一勾选项，
 * 保证「当前模型」永远有真实勾选来源，不凭空造模型。
 */
export function checkedModelsOf(
  p: Pick<ProviderConfig, "models_json" | "model"> | null | undefined,
): string[] {
  const checked = parseModelsJson(p?.models_json);
  if (checked.length > 0) return checked;
  const m = String(p?.model ?? "").trim();
  return m ? [m] : [];
}

/** 通道当前生效模型：必须是已勾选模型；行 model 不在勾选里时回退到第一个勾选项 */
export function currentModelOf(
  p: Pick<ProviderConfig, "models_json" | "model"> | null | undefined,
): string {
  const checked = checkedModelsOf(p);
  const m = String(p?.model ?? "").trim();
  const hit = checked.find((x) => sameModelName(x, m));
  return hit ?? checked[0] ?? "";
}

/** 该厂商在该能力下的可见模型：勾选优先；未勾选（老配置/空列表）才回落全列表 */
export function modelOptionsOf(
  p: Pick<ProviderConfig, "models_json" | "model"> | null | undefined,
  _kind: ProviderKind,
  allChoices: string[],
): string[] {
  const checked = parseModelsJson(p?.models_json);
  if (checked.length === 0) return dedupeModelNames(allChoices);
  return checked;
}

/** 默认模型：勾选里标的默认（provider.model，必须在可选里），否则第一项 */
export function defaultModelOf(
  p: Pick<ProviderConfig, "models_json" | "model"> | null | undefined,
  options: string[],
): string {
  const model = String(p?.model ?? "").trim();
  const hit = options.find((x) => sameModelName(x, model));
  if (hit) return hit;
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
