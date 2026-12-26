// CastingView 共享层：类型、常量、派生纯函数、视角口径。无 React 运行时依赖。
// P3 拆分自 views/CastingView.tsx，只移动不改逻辑。
import { assetUrl, type AssetReadiness, type AssetView, type Character } from "../../lib/api";

export type CastRow = Character & AssetReadiness;
export type ChipKey = "all" | "ready" | "unready" | "onstage" | "nocast";

/** 深链聚焦键：分镜等页跳转前写入的角色 id；本页只读并用后清除。 */
export const FOCUS_KEY = "f2studio.assetFocus";

/** 三视图出图尺寸：竖构图，与资产页 SIZES[0] 同源。 */
export const SIZE = "1024x1536";

/** 视角骨架：模型没跑或还没生成提示词时，先在界面上把位置摆出来。 */
export const VIEW_PLAN: AssetView[] = [
  { key: "front", label: "正面全身" },
  { key: "side", label: "45° 侧面" },
  { key: "back", label: "背面全身" },
  { key: "face", label: "面部特写" },
  { key: "detail", label: "服饰细节" },
];

/** 三槽：正面 / 3⁄4 侧 / 背面（补齐的面部特写、服饰细节进「补视角」弹窗）。 */
export const SLOT_KEYS = ["front", "side", "back"] as const;
export const SLOT_LABELS: Record<string, string> = { front: "正面", side: "3⁄4 侧", back: "背面" };

/** 全身构图锁：三槽共用，缺了它模型会按竖版默认习惯出半身/中景（实测正面裁到膝上、侧面只到胸） */
export const FULL_BODY_LOCK =
  "单人全身完整入画，从头顶到鞋底全部可见，人物总高约占画面高度八成，头顶留白约一成，脚下留少量地面，镜头位于腰部高度平视拍摄，禁止裁切脚部与膝盖，不是半身像、不是胸像、不是特写，纯色背景，无文字无水印，服装完整可见：上装、下装、鞋、配饰全部入画，禁止裸腿、禁止只有上半身衣物、禁止缺件";

export const CAST_SLOTS: AssetView[] = [
  {
    key: "front",
    label: "正面全身",
    prompt: `正面站姿，正对镜头，双臂自然下垂，${FULL_BODY_LOCK}`,
  },
  {
    key: "side",
    label: "3/4 侧",
    prompt: `身体向右转 45 度的 3/4 侧面站姿，可见侧脸轮廓与服装侧面结构，${FULL_BODY_LOCK}`,
  },
  {
    key: "back",
    label: "全身背面",
    prompt: `背对镜头的站姿，展示发型背面与服装背部结构，${FULL_BODY_LOCK}`,
  },
];

export function errText(e: unknown) {
  return e instanceof Error ? e.message : String(e);
}

export function fmtTime(s?: string | null) {
  const t = String(s ?? "").trim();
  if (!t) return "";
  const d = new Date(t);
  if (Number.isNaN(d.getTime())) return t;
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function parseViews(raw: string | undefined | null): AssetView[] {
  const text = String(raw ?? "").trim();
  let list: AssetView[] = [];
  if (text) {
    try {
      const v: unknown = JSON.parse(text);
      if (Array.isArray(v)) list = v as AssetView[];
      else if (v && typeof v === "object" && Array.isArray((v as { views?: unknown }).views)) {
        list = (v as { views: AssetView[] }).views;
      }
    } catch {
      list = [];
    }
  }
  for (const base of VIEW_PLAN) {
    if (!list.some((x) => x.key === base.key)) list.push({ ...base });
  }
  return list;
}

export function refList(r?: CastRow | null): string[] {
  return String(r?.ref_images ?? "")
    .split(/[;\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * 当前参考图路径：以照片表为准（adopted_path），表里还没有时后端回退旧 casting_ref。
 * 只认这两个字段；ref_images 非空 ≠ 已采用参考图。
 */
export function adoptedOf(r?: CastRow | null): string {
  if (!r) return "";
  return String(r.adopted_path ?? "").trim() || String(r.casting_ref ?? "").trim();
}

/** 还缺什么：后端 missing 是唯一真源（prompt / casting），拿不到时按同一口径本地兜底。 */
export function missingOf(r: CastRow): string[] {
  if (Array.isArray(r.missing)) return r.missing.map(String);
  const out: string[] = [];
  if (!String(r.sheet_prompt ?? "").trim() && !String(r.appearance ?? "").trim()) out.push("prompt");
  if (!adoptedOf(r)) out.push("casting");
  return out;
}

/** 「就绪」= 外观提示词非空 && 已采用参考图（与后端 ready 字段同源）。 */
export function isReady(r: CastRow): boolean {
  if (typeof r.ready === "boolean") return r.ready;
  return missingOf(r).length === 0;
}

/** 判一张图是不是「三视图拼片」：宽高比 ≥1.4 且宽度 ≥1200（与资产页同源）。 */
export function looksLikeRefSheet(path: string): Promise<boolean> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const ratio = img.naturalWidth / Math.max(1, img.naturalHeight);
      resolve(ratio >= 1.4 && img.naturalWidth >= 1200);
    };
    img.onerror = () => resolve(false);
    img.src = assetUrl(path);
  });
}

/* ---- 手动勾选覆盖名单：仅前端记忆，localStorage 按 项目+集 ---- */

export function overrideKey(projectId: string, episodeId: string) {
  return `f2studio.castOverride.${projectId}.${episodeId}`;
}

export function readOverride(projectId: string, episodeId: string): string[] | null {
  try {
    const raw = localStorage.getItem(overrideKey(projectId, episodeId));
    if (!raw) return null;
    const v: unknown = JSON.parse(raw);
    if (!Array.isArray(v)) return null;
    return v.map(String).filter(Boolean);
  } catch {
    return null;
  }
}

export function writeOverride(projectId: string, episodeId: string, ids: string[]) {
  try {
    localStorage.setItem(overrideKey(projectId, episodeId), JSON.stringify(ids));
  } catch {
    /* 隐私模式等写不进去就算了：覆盖只影响本次会话 */
  }
}

export function clearOverride(projectId: string, episodeId: string) {
  try {
    localStorage.removeItem(overrideKey(projectId, episodeId));
  } catch {
    /* 同上 */
  }
}

/** 卡片/抽屉共用的就绪徽章文案：就绪 / 缺参考图 / 缺提示词（两者都缺时并列说；状态词取 lib/health/tokens.ts）。 */
export function readyBadge(r: CastRow): { tone: "ok" | "miss"; text: string } {
  const miss = missingOf(r);
  if (miss.length === 0) return { tone: "ok", text: "就绪" };
  const noPrompt = miss.includes("prompt");
  const noCast = miss.includes("casting");
  return { tone: "miss", text: noPrompt && noCast ? "缺提示词+缺参考图" : noPrompt ? "缺提示词" : "缺参考图" };
}

/** 卡片上的「出图 n/m 视角」：优先 views_json 里有图的数量，退照片数 */
export function viewProgress(r: CastRow): { n: number; m: number } {
    const vs = parseViews(r.views_json);
    const withImg = vs.filter((v) => !!String(v.image ?? "").trim()).length;
    if (withImg === 0 && Number(r.photo_count ?? 0) > 0) return { n: Number(r.photo_count ?? 0), m: Math.max(vs.length, 3) };
    return { n: withImg, m: Math.max(vs.length, 3) };
  }
