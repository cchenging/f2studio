import { ProjectConfig } from "./types";

/** 历史版本一页多少条（抽屉「加载更多」翻页步长） */
export const HIST_PAGE = 20;

/** 版本快照时间：库里存 ISO（2026-12-15T21:16:08.753），抽屉里只显示到秒 */
export function fmtVersionTime(iso: string): string {
  const s = String(iso ?? "");
  return s.length >= 19 ? `${s.slice(5, 10)} ${s.slice(11, 19)}` : s || "—";
}

/** 版本来源 → 抽屉里的中文标签（后端落的是 source 字面量，展示层翻译） */
export const VERSION_SOURCE_LABEL: Record<string, string> = {
  manual_save: "手动保存",
  autosave: "自动保存",
  lock: "已定稿",
  ai_generate: "AI 生成",
  import: "导入",
  restore_backup: "恢复前备份",
};

export function parseProjectConfig(raw?: string): ProjectConfig {
  if (!raw) return {};
  try {
    const v = JSON.parse(raw);
    return v && typeof v === "object" ? (v as ProjectConfig) : {};
  } catch {
    return {};
  }
}

/** 比例示意方块：长边固定 20px，短边按比例缩放，六张卡里的图形视觉大小一致。 */
export function ratioBox(value: string): { width: number; height: number } {
  const [w, h] = value.split(":").map((n) => Number(n) || 1);
  const long = 20;
  return w >= h
    ? { width: long, height: Math.max(7, Math.round((long * h) / w)) }
    : { width: Math.max(7, Math.round((long * w) / h)), height: long };
}
