import { mockPhotosOf, mockReadiness } from "../assets";
import { mockCastPanel } from "./castPanel";
import type { ShotRefPreview, ShotRefPreviewCharacter } from "../../api";
import type { MockDb } from "../db";

export function mockRefPreview(db: MockDb, shotId: string): ShotRefPreview {
  const panel = mockCastPanel(db, shotId);
  const characters: ShotRefPreviewCharacter[] = panel.characters.map((c) => {
    const photos = mockPhotosOf(db, "character", c.id);
    const adopted = photos.find((p) => Number(p.adopted ?? 0) === 1)?.path;
    const used = c.exists === false ? "none" : adopted ? "adopted" : photos.length > 0 ? "first" : c.ref_paths.length > 0 ? "legacy" : "none";
    const path = String(adopted ?? photos[0]?.path ?? c.ref_paths[0] ?? "");
    return {
      id: c.id,
      name: c.name,
      role: c.role,
      ready: c.ready,
      used,
      path,
      photos: photos.length,
      note: used === "first" ? "还没有 adopted 参考图，回退第一张照片" : used === "legacy" ? "照片表里还没有照片，回退旧字段 ref_images" : null,
      in_set: false,
    };
  });
  // 与后端一致：主角优先，取前 2 个有图的角色
  const ranked = [...characters].filter((c) => c.path).sort((a, b) => (a.role === "主角" ? 0 : 1) - (b.role === "主角" ? 0 : 1));
  const paths: string[] = [];
  const labels: string[] = [];
  ranked.slice(0, 2).forEach((c) => {
    c.in_set = true;
    paths.push(c.path);
    labels.push(`角色:${c.name}`);
  });
  const dropped: string[] = [];
  characters.forEach((c) => {
    if (!c.path) dropped.push(`角色「${c.name || c.id}」还没有参考图`);
  });
  if (ranked.length > 2) dropped.push(`超出 2 个角色的参考图被裁掉：${ranked.slice(2).map((c) => c.name).join("、")}`);

  if (paths.length < 3) {
    if (panel.scene.ref_path) {
      paths.push(panel.scene.ref_path);
      labels.push(`场景:${panel.scene.name}`);
    } else if (panel.scene.matched_by !== "none") {
      dropped.push(`场景「${panel.scene.name}」还没有参考图`);
    } else if (panel.scene.note) {
      dropped.push(`没有匹配到场景参考图（${panel.scene.note}）`);
    }
  }

  const canGo = paths.length > 0;
  return {
    ok: true,
    shot_id: panel.shot_id,
    index_no: panel.index_no,
    episode_id: panel.episode_id,
    project_id: panel.project_id,
    mode: "preview",
    can_go: canGo,
    block_reason: canGo
      ? null
      : characters.length === 0
        ? "参考集为空（该镜没有关联角色，也没有命中场景）"
        : "参考集为空（关联角色还没有参考图）",
    draft_reason: characters.length > 0 && !canGo ? "参考待绑定" : null,
    characters,
    location: {
      id: panel.scene.id,
      name: panel.scene.name,
      matched: panel.scene.matched_by,
      path: panel.scene.ref_path,
      note: panel.scene.note || null,
    },
    paths,
    labels,
    sheets: [],
    dropped,
    fallback: characters.map((c) => c.note).filter((x): x is string => !!x),
    sheet: { path: "", width: 0, height: 0, bytes: 0, error: "浏览器预览模式不生成拼图（桌面版会返回真实拼图路径）" },
  };
}
