/**
 * 左栏「图片生成设置」的纯参数映射：比例、质量、通道能力降级与参考图上限。
 * 前端与单测共用同一份口径，保证 UI 显示与实际送进后端的值一致。
 */
export const IMAGE_RATIOS = [
  { value: "9:16", label: "9:16 竖版" },
  { value: "16:9", label: "16:9 横版" },
  { value: "1:1", label: "1:1 方形" },
  { value: "4:3", label: "4:3 复古" },
  { value: "3:4", label: "3:4 竖屏" },
  { value: "21:9", label: "21:9 宽银幕" },
] as const;

export const IMAGE_QUALITIES = [
  { value: "1k", label: "1K 标清" },
  { value: "2k", label: "2K 高清" },
  { value: "4k", label: "4K 超清" },
] as const;

export type ImageRatio = (typeof IMAGE_RATIOS)[number]["value"];
export type ImageQuality = (typeof IMAGE_QUALITIES)[number]["value"];

export const DEFAULT_IMAGE_RATIO: ImageRatio = "9:16";
export const DEFAULT_IMAGE_QUALITY: ImageQuality = "1k";
export const MAX_REFERENCE_IMAGES = 16;

const SIZE_TABLE: Record<ImageRatio, Record<ImageQuality, string>> = {
  "9:16": { "1k": "720x1280", "2k": "1440x2560", "4k": "2160x3840" },
  "16:9": { "1k": "1280x720", "2k": "2560x1440", "4k": "3840x2160" },
  "1:1": { "1k": "1024x1024", "2k": "2048x2048", "4k": "3072x3072" },
  "4:3": { "1k": "1152x864", "2k": "2304x1728", "4k": "3456x2592" },
  "3:4": { "1k": "864x1152", "2k": "1728x2304", "4k": "2592x3456" },
  "21:9": { "1k": "1344x576", "2k": "2688x1152", "4k": "4032x1728" },
};

export function sanitizeRatio(raw: unknown): ImageRatio {
  const s = String(raw ?? "").trim();
  return IMAGE_RATIOS.some((r) => r.value === s) ? (s as ImageRatio) : DEFAULT_IMAGE_RATIO;
}

export function sanitizeQuality(raw: unknown): ImageQuality {
  const s = String(raw ?? "").trim().toLowerCase();
  return IMAGE_QUALITIES.some((q) => q.value === s) ? (s as ImageQuality) : DEFAULT_IMAGE_QUALITY;
}

/** 比例 + 质量 → 真实 size 参数，不再写死 1024x1536 */
export function imageSizeOf(ratio: unknown, quality: unknown): string {
  return SIZE_TABLE[sanitizeRatio(ratio)][sanitizeQuality(quality)];
}

/** 质量 → 通道 quality 参数（电信 Xing-Image 用 highres/standard，OpenAI 风格用 high/medium） */
export function qualityParamOf(quality: unknown, teleai: boolean): string {
  const q = sanitizeQuality(quality);
  if (teleai) return q === "1k" ? "standard" : "highres";
  return q === "1k" ? "medium" : "high";
}

/** 通道能力不足时的参考图可用上限；unknown 按 16，不支持参考图为 0 */
export function refLimitOf(cap: { image_ref?: string; image_ref_max?: number } | null | undefined): number {
  if (!cap) return MAX_REFERENCE_IMAGES;
  if (cap.image_ref === "none") return 0;
  const n = Number(cap.image_ref_max);
  if (!Number.isFinite(n) || n <= 0) return MAX_REFERENCE_IMAGES;
  return Math.min(MAX_REFERENCE_IMAGES, Math.max(0, Math.floor(n)));
}

export interface CharacterGenSettings {
  providerId: string;
  model: string;
  ratio: ImageRatio;
  quality: ImageQuality;
  negativePrompt: string;
  templateId: string;
  refPaths: string[];
}

const STORAGE_PREFIX = "f2studio.castGenSettings.";

export function genSettingsKey(characterId: string): string {
  return `${STORAGE_PREFIX}${String(characterId ?? "").trim()}`;
}

export function defaultGenSettings(): CharacterGenSettings {
  return {
    providerId: "",
    model: "",
    ratio: DEFAULT_IMAGE_RATIO,
    quality: DEFAULT_IMAGE_QUALITY,
    negativePrompt: "",
    templateId: "design_detail_zh",
    refPaths: [],
  };
}

export function readGenSettings(characterId: string): CharacterGenSettings {
  const base = defaultGenSettings();
  try {
    const raw = localStorage.getItem(genSettingsKey(characterId));
    if (!raw) return base;
    const v = JSON.parse(raw) as Partial<CharacterGenSettings>;
    return {
      providerId: String(v.providerId ?? "").trim(),
      model: String(v.model ?? "").trim(),
      ratio: sanitizeRatio(v.ratio),
      quality: sanitizeQuality(v.quality),
      negativePrompt: String(v.negativePrompt ?? ""),
      templateId: String(v.templateId ?? base.templateId),
      refPaths: Array.isArray(v.refPaths)
        ? v.refPaths.map((x) => String(x ?? "").trim()).filter(Boolean).slice(0, MAX_REFERENCE_IMAGES)
        : [],
    };
  } catch {
    return base;
  }
}

export function writeGenSettings(characterId: string, next: CharacterGenSettings) {
  try {
    localStorage.setItem(
      genSettingsKey(characterId),
      JSON.stringify({ ...next, refPaths: next.refPaths.slice(0, MAX_REFERENCE_IMAGES) }),
    );
  } catch {
    /* 隐私模式写不进去不影响本次出图 */
  }
}
