import { mockReadiness, mockShotIds } from "../assets";
import type { EpisodeProductionPlan, ProductionPlanDims, ProductionPlanShot, ProductionPlanStep } from "../../api";
import type { MockDb } from "../db";

export function mockProductionPlan(db: MockDb, episodeId: string): EpisodeProductionPlan {
  const ep = (db["episode"] ?? []).find((r) => String(r.id ?? "") === String(episodeId));
  if (!ep) throw new Error("剧集不存在");
  const epHash = String(ep.script_hash ?? "");
  const shots = (db["shot"] ?? [])
    .filter((r) => String(r.episode_id ?? "") === String(episodeId) && !String(r.deleted_at ?? "").trim())
    .sort((a, b) => Number(a.index_no ?? 0) - Number(b.index_no ?? 0));

  const rows: ProductionPlanShot[] = [];
  const stats = {
    total: 0,
    scripted: 0,
    bound: 0,
    cast_ready: 0,
    image_ok: 0,
    image_draft: 0,
    no_image: 0,
    audio_ok: 0,
    video_ok: 0,
    can_compose: 0,
    unbound: 0,
  };
  const needRebind: number[] = [];
  const needAnchor: string[] = [];
  const needCasting: string[] = [];
  const needImage: number[] = [];
  const needAudio: number[] = [];
  const needVideo: number[] = [];
  let allCompose = true;

  for (const s of shots) {
    const idx = Number(s.index_no ?? 0);
    const ids = mockShotIds(s);
    const bound = ids.length > 0;
    const dialogue = String(s.dialogue ?? "").trim();
    const prompt = String(s.prompt ?? "").trim();
    const dur = Number(s.duration_sec ?? 0);
    let lensOk = false;
    try {
      lensOk = !!String((JSON.parse(String(s.prompt_meta ?? "{}")) ?? {})?.image?.lens ?? "");
    } catch {
      lensOk = false;
    }
    const srcHash = String(s.source_script_hash ?? "").trim();
    const stale = !!srcHash && !!epHash && srcHash !== epHash;

    let castReady: boolean | null = null;
    if (bound) {
      castReady = true;
      for (const id of ids) {
        const ch = (db["character"] ?? []).find((r) => String(r.id ?? "") === id);
        if (!ch) {
          castReady = false;
          continue;
        }
        const st = mockReadiness(db, "character", ch);
        const name = String(ch.name ?? "").trim();
        const anchorOk = !!String(ch.sheet_prompt ?? "").trim() || !!String(ch.appearance ?? "").trim();
        if (!anchorOk && name && !needAnchor.includes(name)) needAnchor.push(name);
        if (!st.casting_adopted && name && !needCasting.includes(name)) needCasting.push(name);
        if (!st.ready) castReady = false;
      }
    } else {
      needRebind.push(idx);
    }

    const imageOk = !!String(s.image_path ?? "").trim();
    const videoOk = !!String(s.video_path ?? "").trim();
    const audioOk = !!String(s.audio_path ?? "").trim();
    const isDraft = Number(s.image_draft ?? 0) === 1;

    const requiredOk =
      !!String(s.description ?? "").trim() && !!String(s.shot_size ?? "").trim() && !!String(s.camera_position ?? "").trim() && !!String(s.action ?? "").trim() && !!prompt && dur > 0 && lensOk;
    const anyField = !!String(s.description ?? "").trim() || !!String(s.shot_size ?? "").trim() || !!String(s.action ?? "").trim() || !!prompt || !!dialogue;
    const content = stale ? "stale" : requiredOk ? "scripted" : anyField ? "partial" : "empty";
    const dims: ProductionPlanDims = {
      content,
      binding: bound ? "bound" : "unbound",
      casting: castReady === null ? "n/a" : castReady ? "cast_ready" : "cast_missing",
      image: !imageOk && !isDraft ? "no_image" : isDraft ? "image_draft" : "image_ok",
      adopt: String(s.adopted_from_task_id ?? "").trim() ? "manual" : "auto",
      audio: !dialogue ? "n/a" : audioOk ? "audio_ok" : "no_audio",
      video: videoOk ? "video_ok" : "no_video",
    };
    const canCompose = videoOk || (imageOk && !isDraft);
    if (!canCompose) allCompose = false;

    const gaps: string[] = [];
    if (!prompt) gaps.push("缺出图提示词");
    if (!String(s.shot_size ?? "").trim()) gaps.push("缺景别");
    if (!String(s.camera_position ?? "").trim()) gaps.push("缺机位");
    if (!String(s.action ?? "").trim()) gaps.push("缺动作");
    if (dur <= 0) gaps.push("缺时长");
    if (!bound) gaps.push("未绑定角色");
    else if (castReady === false) gaps.push("角色未采用参考图");
    if (!imageOk && !videoOk) gaps.push("无静帧/无视频");
    else if (imageOk && isDraft && !videoOk) gaps.push("图为草案");
    if (dialogue && !audioOk && !videoOk) gaps.push("缺音色");
    if (!videoOk) gaps.push("无视频");
    if (stale) gaps.push("分镜已过期（正文改过）");

    if (!imageOk || (isDraft && !videoOk)) needImage.push(idx);
    if (dialogue && !audioOk && !videoOk) needAudio.push(idx);
    if (!videoOk) needVideo.push(idx);

    stats.total += 1;
    if (content === "scripted") stats.scripted += 1;
    if (bound) stats.bound += 1;
    else stats.unbound += 1;
    if (castReady === true) stats.cast_ready += 1;
    if (imageOk && !isDraft) stats.image_ok += 1;
    else if (imageOk && isDraft) stats.image_draft += 1;
    else stats.no_image += 1;
    if (audioOk) stats.audio_ok += 1;
    if (videoOk) stats.video_ok += 1;
    if (canCompose) stats.can_compose += 1;

    rows.push({
      shot_id: String(s.id ?? ""),
      index_no: idx,
      duration_sec: dur,
      dims,
      gaps,
      can_compose: canCompose,
      draft_reason: imageOk && isDraft && !videoOk ? "参考待绑定" : null,
      characters: ids,
      scene_id: String(s.scene_id ?? ""),
    });
  }

  const steps: ProductionPlanStep[] = [
    { kind: "rebind", label: "补齐镜头角色关联", count: needRebind.length, blocked: false, items: needRebind },
    { kind: "anchor", label: "补齐角色提示词", count: needAnchor.length, blocked: false, items: needAnchor },
    { kind: "casting", label: "生成并采用参考图", count: needCasting.length, blocked: false, items: needCasting },
    {
      kind: "image",
      label: "按镜出图",
      count: needImage.length,
      blocked: needCasting.length > 0,
      reason: needCasting.length > 0 ? `有 ${needCasting.length} 个角色未采用参考图，现在出的图会标「图为草案」` : null,
      items: needImage,
    },
    { kind: "audio", label: "按镜配音", count: needAudio.length, blocked: false, items: needAudio },
    { kind: "video", label: "按镜生视频", count: needVideo.length, blocked: false, items: needVideo },
  ];

  return {
    ok: true,
    episode_id: String(episodeId),
    project_id: String(ep.project_id ?? ""),
    script_hash: epHash,
    shots: rows,
    stats,
    steps,
    blocked: needRebind.length > 0 || needAnchor.length > 0 || needCasting.length > 0,
    can_compose: rows.length > 0 && allCompose,
  };
}
