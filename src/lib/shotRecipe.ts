// NF-09 出图生视频参数配方 · 前端纯函数（与 src-tauri/src/shot_recipe.rs 同口径）。
// 纯本地：配方落本地 JSON 清单，不调外部模型、不新增依赖。

export interface ShotRecipe {
  key: string;
  kind: string; // image | video
  provider_id: string;
  model: string;
  size: string;
  duration_sec: number;
  prompt: string;
  source_job_id: string;
  source_shot_id: string;
  completed_at: string;
  saved_at: string;
}

export interface ShotRecipeList {
  ok: boolean;
  recipes: ShotRecipe[];
  total: number;
  updated_at: string;
  path: string;
}

export interface ShotRecipeCaptureResult {
  ok: boolean;
  scanned: number;
  total: number;
  path?: string;
  message?: string;
  manifest?: {
    format: string;
    version: number;
    updated_at: string;
    recipes: ShotRecipe[];
    total: number;
    note: string;
  };
}

export interface ShotRecipeApplyResult {
  ok: boolean;
  key: string;
  kind: string;
  provider_id: string;
  model: string;
  size: string;
  duration_sec: number;
  prompt: string;
  applied_at: string;
}

export interface ShotRecipeDeleteResult {
  ok: boolean;
  deleted: string;
  removed: number;
  total: number;
  path: string;
}

/** 配方类型可读名。 */
export const RECIPE_KIND_LABEL: Record<string, string> = {
  image: "出图配方",
  video: "生视频配方",
};

export function recipeKindLabel(kind: string | undefined | null): string {
  const k = String(kind ?? "").trim();
  return RECIPE_KIND_LABEL[k] ?? (k || "配方");
}

/** 参数一行摘要：「通道 prov-a · 模型 m-1 · 1024x1024」/ 生视频带时长。 */
export function recipeParamsLine(r: ShotRecipe | null | undefined): string {
  if (!r) return "";
  const parts: string[] = [];
  const prov = String(r.provider_id ?? "").trim();
  const model = String(r.model ?? "").trim();
  const size = String(r.size ?? "").trim();
  const dur = Number(r.duration_sec) || 0;
  parts.push(`通道 ${prov || "（自动）"}`);
  if (model) parts.push(`模型 ${model}`);
  if (size) parts.push(size);
  if (dur > 0) parts.push(`${dur} 秒`);
  return parts.join(" · ");
}

/** 提示词预览（压一行、超长截断）。 */
export function recipePromptPreview(r: ShotRecipe | null | undefined, max = 60): string {
  if (!r) return "";
  const one = String(r.prompt ?? "").replace(/\s+/g, " ").trim();
  if (!one) return "（无提示词）";
  const m = Math.max(4, Number(max) || 60);
  return one.length > m ? `${one.slice(0, m)}…` : one;
}

/** 清单摘要：「3 条配方 · 最近更新 …」。 */
export function recipeSummary(total: number, updatedAt: string | undefined | null): string {
  const n = Math.max(0, Number(total) || 0);
  const at = String(updatedAt ?? "").trim();
  if (n === 0) return "暂无配方";
  return at ? `${n} 条配方 · 最近更新 ${at}` : `${n} 条配方`;
}

/** 抽取动作回执文案。 */
export function captureMessage(r: ShotRecipeCaptureResult | null | undefined): string {
  if (!r) return "";
  if (!r.ok) return "抽取失败";
  if (r.message) return r.message;
  const scanned = Math.max(0, Number(r.scanned) || 0);
  const total = Math.max(0, Number(r.total) || 0);
  if (scanned === 0) return "没有可抽取的成功任务";
  return `已从 ${scanned} 条成功任务抽取配方（清单共 ${total} 条）`;
}

/** 套用回执文案：「已套用配方：出图 · 通道 prov-a …」。 */
export function applyMessage(r: ShotRecipeApplyResult | null | undefined): string {
  if (!r) return "";
  if (!r.ok) return "套用失败";
  const kind = recipeKindLabel(r.kind);
  const prov = String(r.provider_id ?? "").trim() || "自动通道";
  const size = String(r.size ?? "").trim();
  const dur = Number(r.duration_sec) || 0;
  const extra = [size, dur > 0 ? `${dur} 秒` : ""].filter((x) => !!x).join(" · ");
  return extra ? `已套用${kind}：${prov} · ${extra}` : `已套用${kind}：${prov}`;
}

/** 一条配方是否有可套用的内容（至少要有提示词或参数之一）。 */
export function canApplyRecipe(r: ShotRecipe | null | undefined): boolean {
  if (!r) return false;
  const hasPrompt = !!String(r.prompt ?? "").trim();
  const hasParams = !!(String(r.provider_id ?? "").trim() || String(r.size ?? "").trim() || (Number(r.duration_sec) || 0) > 0);
  return hasPrompt || hasParams;
}

/** 脱敏自检：配方里是否残留明文密钥形态（正常应为 false）。 */
export function containsSecretShape(text: string | undefined | null): boolean {
  const t = String(text ?? "");
  if (!t) return false;
  return /sk-[A-Za-z0-9_-]{8,}/.test(t) || /Bearer\s+[A-Za-z0-9._-]{8,}/i.test(t);
}
