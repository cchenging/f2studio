// G-31 跨项目资产沉淀 · 前端纯函数（与 src-tauri/src/cross_assets.rs 同口径）。
// 只处理本地 JSON 清单，不调外部模型、不新增依赖。

export const CROSS_ASSET_KINDS = [
  { key: "prompt_template", label: "提示词模板" },
  { key: "shot_pattern", label: "镜头套路" },
  { key: "palette_preset", label: "配色预设" },
  { key: "font_preset", label: "字体预设" },
] as const;

export type CrossAssetKind = (typeof CROSS_ASSET_KINDS)[number]["key"];

export interface CrossAssetItem {
  id: string;
  kind: CrossAssetKind;
  name: string;
  source_project: string;
  source_file?: string;
  tags?: string[];
  body: string;
}

export interface CrossAssetListResult {
  format: string;
  version: number;
  updated_at: string;
  sources: string[];
  counts: Record<string, number>;
  total: number;
  matched: number;
  items: CrossAssetItem[];
}

const KIND_KEYS: readonly string[] = CROSS_ASSET_KINDS.map((x) => x.key);
export const MAX_BODY_CHARS = 4000;
export const MAX_ITEM_COUNT = 200;

export function isCrossAssetKind(k: string): k is CrossAssetKind {
  return KIND_KEYS.includes(k);
}

export function kindLabel(k: string): string {
  return CROSS_ASSET_KINDS.find((x) => x.key === k)?.label ?? k;
}

export function assetCounts(items: CrossAssetItem[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const k of KIND_KEYS) out[k] = 0;
  for (const it of items) {
    if (isCrossAssetKind(it.kind)) out[it.kind] = (out[it.kind] ?? 0) + 1;
  }
  return out;
}

/** 与 Rust filter_manifest 同口径：按类型 + 关键字筛选，计数始终按全量给出。 */
export function filterCrossAssets(items: CrossAssetItem[], kind: string, query: string): CrossAssetItem[] {
  const q = query.trim().toLowerCase();
  return items.filter((it) => {
    if (kind && kind !== "all" && it.kind !== kind) return false;
    if (!q) return true;
    const hay = [it.name, it.body, it.source_project, (it.tags ?? []).join(" ")].join(" ").toLowerCase();
    return hay.includes(q);
  });
}

export function clampText(raw: string, limit: number): string {
  return Array.from(raw.trim()).slice(0, limit).join("");
}

/** 前端表单校验与归一化：返回中文错误或规范化条目。 */
export function validateCrossAsset(raw: Record<string, unknown>): { ok: true; item: CrossAssetItem } | { ok: false; error: string } {
  const kind = typeof raw.kind === "string" ? raw.kind.trim() : "";
  if (!isCrossAssetKind(kind)) return { ok: false, error: "请选择资产分类" };
  const name = clampText(typeof raw.name === "string" ? raw.name : "", 80);
  if (!name) return { ok: false, error: "资产名称不能为空" };
  const body = clampText(typeof raw.body === "string" ? raw.body : "", MAX_BODY_CHARS);
  if (!body) return { ok: false, error: "资产内容不能为空" };
  const srcRaw = typeof raw.source_project === "string" ? raw.source_project.trim() : "";
  const source_project = srcRaw && Array.from(srcRaw).length <= 120 && !/^\/|\/\/$|\/\/|\.\.|\\|:/.test(srcRaw)
    ? srcRaw
    : "个人沉淀";
  const tags: string[] = [];
  if (Array.isArray(raw.tags)) {
    for (const t of raw.tags) {
      if (typeof t !== "string") continue;
      const s = clampText(t, 24);
      if (s && !tags.includes(s)) tags.push(s);
      if (tags.length >= 8) break;
    }
  }
  return {
    ok: true,
    item: {
      id: clampText(typeof raw.id === "string" ? raw.id : "", 80),
      kind,
      name,
      source_project,
      source_file: clampText(typeof raw.source_file === "string" ? raw.source_file : "", 200),
      tags,
      body,
    },
  };
}

/** 界面汇总：总条目 + 四类计数（纯文本，无图表库）。 */
export function crossAssetSummary(counts?: Record<string, number>): string {
  const c = counts ?? {};
  return `共 ${KIND_KEYS.reduce((a, k) => a + (c[k] ?? 0), 0)} 项：` +
    CROSS_ASSET_KINDS.map((x) => `${x.label} ${c[x.key] ?? 0}`).join(" / ");
}

/** 正文单行摘要（卡片内展示，避免长提示词撑破布局）。 */
export function crossAssetExcerpt(body: string, max = 60): string {
  const clean = body.replace(/\s+/g, " ").trim();
  return clean.length > max ? clean.slice(0, max) + "…" : clean;
}
