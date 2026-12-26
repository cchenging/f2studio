/**
 * 浏览器预览（mock）过程产物导出：不落盘，只按 mock 库统计并返回清晰提示。
 * 口径与 Rust exportdoc::export_process_docs 一致（三类产物 + 条数）。
 */
import { loadMock } from "../db";

export function hitExportDoc<T>(cmd: string, args?: Record<string, unknown>): Promise<T> | null {
  if (cmd !== "export_process_docs") return null;
  const a = args ?? {};
  const db = loadMock();
  const pid = String(a.project_id ?? "");
  const eid = a.episode_id ? String(a.episode_id) : "";
  const alive = (rows: Record<string, unknown>[]) => rows.filter((r) => !String(r.deleted_at ?? "").trim());
  const episodes = alive((db.episode ?? []) as Record<string, unknown>[]).filter(
    (e) => String(e.project_id ?? "") === pid && (!eid || String(e.id) === eid),
  );
  const epIds = new Set(episodes.map((e) => String(e.id)));
  const shots = alive((db.shot ?? []) as Record<string, unknown>[]).filter((s) => epIds.has(String(s.episode_id)));
  const assets = (["character", "location", "prop"] as const).flatMap((t) =>
    alive((db[t] ?? []) as Record<string, unknown>[]).filter((r) => String(r.project_id ?? "") === pid),
  );
  return Promise.resolve({
    ok: true,
    dir: "浏览器预览模式（不落盘，桌面版可导出到 exports/）",
    script: "剧本.md",
    storyboard: "分镜表.csv",
    assets: "资产清单.csv",
    episodes: episodes.length,
    shots: shots.length,
    assets_count: assets.length,
  } as unknown as T);
}
