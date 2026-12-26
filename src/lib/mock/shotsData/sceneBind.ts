import { mockPhotosOf } from "../assets";
import { saveMock } from "../db";
import type { ShotSceneBindResult } from "../../api";
import type { MockDb } from "../db";

export function mockSceneBind(db: MockDb, shotId: string, locationId: string): ShotSceneBindResult {
  const rows = (db["shot"] ??= []);
  const idx = rows.findIndex((r) => String(r.id ?? "") === String(shotId));
  if (idx < 0) throw new Error("镜头不存在，可能已被删除");
  const lid = String(locationId ?? "").trim();
  const shot = rows[idx];
  if (!lid) {
    shot.scene_id = null;
    shot.updated_at = new Date().toISOString();
    saveMock(db);
    return { ok: true, shot_id: String(shot.id ?? shotId), scene_id: "", unbound: true, location: null, shot_updated_at: String(shot.updated_at) };
  }
  const loc = (db["location"] ?? []).find((r) => String(r.id ?? "") === lid);
  if (!loc) throw new Error("场景不存在，可能已被删除");
  shot.scene_id = lid;
  shot.updated_at = new Date().toISOString();
  saveMock(db);
  const photos = mockPhotosOf(db, "location", lid);
  const path = String(photos.find((p) => Number(p.adopted ?? 0) === 1)?.path ?? photos[0]?.path ?? String(loc.ref_images ?? "").split(/[\n;]/)[0] ?? "");
  return {
    ok: true,
    shot_id: String(shot.id ?? shotId),
    scene_id: lid,
    unbound: false,
    location: {
      id: lid,
      name: String(loc.name ?? ""),
      appearance: String(loc.appearance ?? ""),
      atmosphere: String(loc.atmosphere ?? ""),
      ref_path: path.trim(),
      ref_exists: !!path.trim(),
      fallback: null,
    },
    shot_updated_at: String(shot.updated_at),
  };
}

/** 浏览器预览模式下的单镜返工假结果：只为把前端链路跑通，不追求文采 */
