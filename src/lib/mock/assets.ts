import { loadMock, mockImagePath, mockParseViews, mockSleep, saveMock } from "./db";
import type { MockDb } from "./db";
import type { AssetImageResult, AssetSheetResult, AssetView, ImageResult } from "../api";

export async function mockAssetSheet(table: string, id: string, incoming?: AssetView[] | null): Promise<AssetSheetResult> {
  const db = loadMock();
  const rows = (db[table] ??= []);
  const idx = rows.findIndex((r) => String(r.id) === String(id));
  if (idx < 0) throw new Error("找不到记录：" + table + "/" + id);
  const rec = rows[idx] as Record<string, unknown>;
  const stored = mockParseViews(rec.views_json);
  const plan = incoming && incoming.length > 0 ? incoming : stored;
  const merged: AssetView[] = stored.map((v) => ({ ...v }));
  const name = String(rec.name ?? id);
  let done = 0;
  for (const v of plan) {
    if (!String(v.prompt ?? "").trim()) continue;
    await mockSleep(520 + Math.round(Math.random() * 420));
    const one: AssetView = { key: v.key, label: v.label, prompt: v.prompt, prompt_used: v.prompt, image: mockImagePath(name, v.key), error: null };
    const at = merged.findIndex((m) => m.key === v.key);
    if (at >= 0) merged[at] = one;
    else merged.push(one);
    done += 1;
  }
  rec.views_json = JSON.stringify(merged);
  const ordered = merged.slice().sort((a, b) => (a.key === "front" ? -1 : b.key === "front" ? 1 : 0));
  rec.ref_images = ordered.filter((v) => !!v.image).map((v) => String(v.image)).join("\n");
  rec.updated_at = new Date().toISOString();
  rows[idx] = rec;
  saveMock(db);
  return {
    ok: true,
    table,
    id,
    total: plan.length,
    done,
    failed: 0,
    views: merged,
    ref_images: String(rec.ref_images ?? ""),
    error: "",
    provider: "browser-preview",
    size: "1024x1024",
    record: rec,
  };
}
export async function mockAssetImage(table: string, id: string): Promise<AssetImageResult> {
  const db = loadMock();
  const rows = (db[table] ??= []);
  const idx = rows.findIndex((r) => String(r.id) === String(id));
  if (idx < 0) throw new Error("找不到记录：" + table + "/" + id);
  const rec = rows[idx] as Record<string, unknown>;
  await mockSleep(700);
  const path = mockImagePath(String(rec.name ?? id), "ref" + Date.now().toString(36));
  const lines = String(rec.ref_images ?? "").split(/[;\n]/).map((x) => x.trim()).filter(Boolean);
  lines.push(path);
  rec.ref_images = lines.join("\n");
  rows[idx] = rec;
  saveMock(db);
  return { ok: true, table, id, path, prompt: String(rec.appearance ?? ""), provider: "browser-preview", bytes: 0 };
}
export async function mockShotImage(shotId: string): Promise<ImageResult> {
  const db = loadMock();
  const rows = (db["shot"] ??= []);
  const idx = rows.findIndex((r) => String(r.id) === String(shotId));
  if (idx < 0) throw new Error("找不到镜头：" + shotId);
  const rec = rows[idx] as Record<string, unknown>;
  await mockSleep(720);
  const path = mockImagePath("shot" + String(rec.index_no ?? shotId), "first");
  rec.image_path = path;
  rows[idx] = rec;
  saveMock(db);
  return { ok: true, path, version_no: 1, provider: "browser-preview", model: "mock", prompt: String(rec.prompt ?? ""), bytes: 0, latency_ms: 720 };
}
/* ------------------------------------------------------------------ *
 * P7-3 / P7-5 / P7-6 浏览器预览模式兜底
 * 结构与后端 shot_panel.rs 一一对应；差异：不读文件系统（有路径就算有图），
 * 参考集预览不生成拼图（sheet.error 说明原因）。
 * ------------------------------------------------------------------ */

export const mockShotIds = (shot: Record<string, unknown>): string[] => {
  try {
    const v = JSON.parse(String(shot.character_ids ?? "[]"));
    return Array.isArray(v) ? v.map((x) => String(x).trim()).filter(Boolean) : [];
  } catch {
    return [];
  }
};

export const mockPhotosOf = (db: MockDb, assetType: string, assetId: string): Record<string, unknown>[] =>
  (db["asset_photos"] ?? []).filter(
    (p) =>
      String(p.asset_type ?? "") === assetType &&
      String(p.asset_id ?? "") === assetId &&
      !String(p.deleted_at ?? "").trim(),
  );

/** 与 assets::readiness 同口径 */
export function mockReadiness(db: MockDb, assetType: string, row: Record<string, unknown>) {
  const photos = mockPhotosOf(db, assetType, String(row.id ?? ""));
  const refs = String(row.ref_images ?? "")
    .split(/[\n;]/)
    .map((s) => s.trim())
    .filter(Boolean);
  let photoCount = photos.length;
  let adoptedPath = String(photos.find((p) => Number(p.adopted ?? 0) === 1)?.path ?? "");
  let adopted = !!adoptedPath;
  if (photoCount === 0) {
    photoCount = refs.length;
    adoptedPath = String(row.casting_ref ?? "");
    adopted = !!adoptedPath;
  }
  const promptReady =
    !!String(row.sheet_prompt ?? "").trim() || !!String(row.appearance ?? "").trim();
  const missing: string[] = [];
  if (!promptReady) missing.push("prompt");
  if (!adopted) missing.push("casting");
  return {
    prompt_ready: promptReady,
    casting_adopted: adopted,
    photo_count: photoCount,
    ready: promptReady && adopted,
    adopted_path: adoptedPath,
    missing,
  };
}
