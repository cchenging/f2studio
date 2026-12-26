/** ShotControls 共享常量与 cast/角色 id 解析：控件族共用，不依赖 React */

export const DURATIONS = [2, 3, 4, 5, 6, 8];

/** 音频路由三项：文案与 PRD 页面 5 逐字一致 */
export const AUDIO_ROUTES: { v: string; label: string }[] = [
  { v: "native", label: "纯模型原声" },
  { v: "tts_native", label: "专属配音 + 原生音效" },
  { v: "tts_ai_sfx", label: "专属配音 + AI自动补音效" },
];

export const baseName = (p: string) => String(p ?? "").split(/[\\/]/).pop() ?? "";

export type CastEntry = { id: string; state: string; axis?: string };

/** cast_state JSON 解析：只认数组，坏数据当空 */
export function readCast(raw: unknown): CastEntry[] {
  try {
    const v = JSON.parse(String(raw ?? "[]"));
    if (!Array.isArray(v)) return [];
    return v
      .map((x) => {
        const r = (x ?? {}) as Record<string, unknown>;
        const id = String(r.id ?? "").trim();
        if (!id) return null;
        const e: CastEntry = { id, state: String(r.state ?? "").trim() };
        if (String(r.axis ?? "").trim()) e.axis = String(r.axis);
        return e;
      })
      .filter((x): x is CastEntry => !!x);
  } catch {
    return [];
  }
}

export function writeCast(list: CastEntry[]): string {
  return JSON.stringify(list.filter((e) => e.id || e.state));
}

/** 角色 id 列表解析：兼容 JSON 数组与逗号分隔 */
export function readCharIds(raw: unknown): string[] {
  const t = String(raw ?? "").trim();
  if (!t) return [];
  if (t.startsWith("[")) {
    try {
      const v = JSON.parse(t);
      if (Array.isArray(v)) return v.map((x) => String(x ?? "").trim()).filter(Boolean);
    } catch {
      return [];
    }
  }
  return t.split(/[,，\s]+/).map((x) => x.trim()).filter(Boolean);
}

export const SEL = "h-8 min-w-0 rounded-md border border-ink-800 bg-ink-950/60 px-1.5 text-note text-ink-200";
