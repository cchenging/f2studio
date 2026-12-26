import { mockPhotosOf, mockReadiness, mockShotIds } from "../assets";
import type { ShotCastCharacter, ShotCastPanel, ShotCastPhoto, ShotSceneInfo } from "../../api";
import type { MockDb } from "../db";

export function mockResolveScene(db: MockDb, shot: Record<string, unknown>): { row?: Record<string, unknown>; matched: string; note: string } {
  const sid = String(shot.scene_id ?? "").trim();
  const locations = db["location"] ?? [];
  if (sid) {
    const loc = locations.find((l) => String(l.id ?? "") === sid);
    return loc ? { row: loc, matched: "scene_id", note: "" } : { note: `scene_id 指向的场景 ${sid} 已不存在`, matched: "none" };
  }
  const desc = String(shot.description ?? "");
  if (!desc) return { matched: "none", note: "镜头没有画面描述，无法按文案匹配场景" };
  for (const l of locations) {
    const name = String(l.name ?? "").trim();
    if (!name) continue;
    if (desc.includes(name)) return { row: l, matched: "name", note: "" };
    const atmosHit = String(l.atmosphere ?? "")
      .split(/[，,。、\s]/)
      .map((w) => w.trim())
      .some((w) => w.length >= 2 && desc.includes(w));
    if (atmosHit) return { row: l, matched: "atmosphere", note: "" };
  }
  return { matched: "none", note: "描述里既没有场景名，也没有场景氛围关键词" };
}

export function mockCastPanel(db: MockDb, shotId: string): ShotCastPanel {
  const shot = (db["shot"] ?? []).find((r) => String(r.id ?? "") === String(shotId));
  if (!shot) throw new Error("镜头不存在，可能已被删除");
  const ep = (db["episode"] ?? []).find((r) => String(r.id ?? "") === String(shot.episode_id ?? ""));
  const projectId = String(ep?.project_id ?? "");
  const ids = mockShotIds(shot);
  const characters: ShotCastCharacter[] = [];
  const notReady: string[] = [];
  const missingAnchor: string[] = [];
  ids.forEach((id, i) => {
    const ch = (db["character"] ?? []).find((r) => String(r.id ?? "") === id);
    if (!ch) {
      characters.push({
        order: i + 1,
        id,
        name: "",
        role: "",
        exists: false,
        ready: false,
        prompt_ready: false,
        casting_adopted: false,
        photo_count: 0,
        adopted_path: "",
        missing: ["deleted"],
        anchor: "",
        anchor_len: 0,
        photos: [],
        ref_paths: [],
      });
      return;
    }
    const name = String(ch.name ?? "").trim();
    const anchor = String(ch.sheet_prompt ?? "").trim() || String(ch.appearance ?? "").trim();
    const st = mockReadiness(db, "character", ch);
    if (!anchor) missingAnchor.push(name);
    if (!st.ready) notReady.push(name || id);
    const photos: ShotCastPhoto[] = mockPhotosOf(db, "character", id).map((p) => ({
      id: String(p.id ?? ""),
      path: String(p.path ?? ""),
      name: String(p.name ?? ""),
      view_key: String(p.view_key ?? ""),
      adopted: Number(p.adopted ?? 0) === 1,
      source: String(p.source ?? ""),
      source_shot_id: String(p.source_shot_id ?? ""),
    }));
    characters.push({
      order: i + 1,
      id,
      name,
      role: String(ch.role ?? "").trim(),
      exists: true,
      ready: st.ready,
      prompt_ready: st.prompt_ready,
      casting_adopted: st.casting_adopted,
      photo_count: st.photo_count,
      adopted_path: st.adopted_path,
      missing: st.missing,
      anchor,
      anchor_len: anchor.length,
      photos,
      ref_paths: photos.map((p) => p.path).filter(Boolean),
    });
  });

  const hit = mockResolveScene(db, shot);
  let scene: ShotSceneInfo = {
    bound: !!String(shot.scene_id ?? "").trim(),
    scene_id: String(shot.scene_id ?? "").trim(),
    id: "",
    name: "",
    appearance: "",
    atmosphere: "",
    matched_by: "none",
    note: hit.note,
    ref_path: "",
    ref_exists: false,
    photo_count: 0,
    fallback: null,
  };
  if (hit.row) {
    const loc = hit.row;
    const lid = String(loc.id ?? "");
    const photos = mockPhotosOf(db, "location", lid);
    const adopted = photos.find((p) => Number(p.adopted ?? 0) === 1)?.path;
    const first = photos[0]?.path;
    const legacy = String(loc.ref_images ?? "").split(/[\n;]/).map((s) => s.trim()).filter(Boolean)[0];
    const refPath = String(adopted ?? first ?? legacy ?? "");
    scene = {
      bound: !!String(shot.scene_id ?? "").trim(),
      scene_id: String(shot.scene_id ?? "").trim(),
      id: lid,
      name: String(loc.name ?? ""),
      appearance: String(loc.appearance ?? ""),
      atmosphere: String(loc.atmosphere ?? ""),
      matched_by: hit.matched,
      note: "",
      ref_path: refPath,
      ref_exists: !!refPath,
      photo_count: photos.length,
      fallback: adopted || photos.length === 0 ? (photos.length === 0 && legacy ? "照片表里还没有照片，回退旧字段 ref_images" : null) : "还没有 adopted 参考图，回退第一张照片",
    };
  }

  return {
    ok: true,
    shot_id: String(shot.id ?? shotId),
    index_no: Number(shot.index_no ?? 0),
    episode_id: String(shot.episode_id ?? ""),
    project_id: projectId,
    characters,
    character_count: characters.length,
    unbound: ids.length === 0,
    not_ready: notReady,
    missing_anchor: missingAnchor,
    all_ready: characters.length > 0 && notReady.length === 0,
    scene,
  };
}
