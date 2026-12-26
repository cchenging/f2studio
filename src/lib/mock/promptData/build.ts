import { PROMPT_BAND, mockPromptCastState, mockPromptChars, mockPromptStyle } from "./helpers";
import type { MockDb } from "../db";
import type { PromptBuildResult, PromptPart } from "../../api";

export function mockPromptBuild(
  db: MockDb,
  shotId: string,
  target: string,
  mode: string,
  overrides?: Record<string, unknown> | null,
): PromptBuildResult {
  const rows = (db["shot"] ??= []);
  const idx = rows.findIndex((r) => String(r.id) === String(shotId));
  if (idx < 0) throw new Error("镜头不存在，可能已被删除");
  const shot = rows[idx];
  const t: "image" | "video" = String(target ?? "").toLowerCase() === "video" ? "video" : "image";
  const m: "dry_run" | "write" = String(mode ?? "").toLowerCase() === "write" ? "write" : "dry_run";
  const band = PROMPT_BAND[t];
  const pick = (field: string) => {
    if (overrides && field in overrides) return String(overrides[field] ?? "").trim();
    return String(shot[field] ?? "").trim();
  };

  const chars = mockPromptChars(db, shot);
  const anchors = chars.filter((c) => !!c.anchor);
  const missingAnchor = chars.filter((c) => !c.anchor && !!c.name).map((c) => c.name);
  const style = mockPromptStyle(db, shot);
  const locId = pick("location_id") || String(shot.scene_id ?? "").trim();
  const loc = (db["location"] ?? []).find((r) => String(r.id) === locId) ?? {};
  const description = pick("description");

  const parts: PromptPart[] = [];
  const push = (key: string, label: string, text: string, sources: string[], fallback = false) => {
    const body = text.trim();
    parts.push({ key, label, text: body, len: body.length, sources, fallback });
  };
  const subjectOf = () =>
    anchors.length
      ? anchors.map((c) => (c.name ? `${c.name}，${c.anchor}` : c.anchor)).join("；")
      : description;

  if (t === "image") {
    push("subject", "主体", subjectOf(), ["character.name", "character.sheet_prompt|appearance"], !anchors.length);
    push("cast", "造型状态", mockPromptCastState(shot), ["shot.cast_state"]);
    const action = [pick("action"), pick("emotion")].filter(Boolean).join("，");
    push("action", "动作表情", action || description, ["shot.action", "shot.emotion"], !action);
    push(
      "scene",
      "场景陈设",
      [String(loc.name ?? ""), String(loc.appearance ?? ""), String(loc.atmosphere ?? ""), pick("scene_note")]
        .map((s) => s.trim())
        .filter(Boolean)
        .join("，"),
      ["location.name", "location.appearance", "location.atmosphere", "shot.scene_note"],
    );
    push("framing", "景别构图", [pick("shot_size"), pick("camera_position")].filter(Boolean).join("，"), [
      "shot.shot_size",
      "shot.camera_position",
    ]);
    push("light", "光位", pick("lighting"), ["shot.lighting"]);
    push("style", "画风画质", style, ["project.style_prompt"]);
  } else {
    push("subject", "主体", subjectOf(), ["character.name", "character.sheet_prompt|appearance"], !anchors.length);
    push("action", "动作", pick("action") || description, ["shot.action"], !pick("action"));
    push("emotion", "情绪", pick("emotion"), ["shot.emotion"]);
    const camera = [pick("camera"), pick("camera_position")].filter(Boolean).join("");
    push("camera", "机位运动", camera, ["shot.camera", "shot.camera_position"]);
    const dur = Number(shot.duration_sec ?? 0);
    if (dur > 0) push("duration", "时长", `时长约${dur}秒`, ["shot.duration_sec"]);
    push("exclude", "排除项", "画面不要分屏，也不要字幕", ["固定排除项"]);
  }

  const prompt = parts
    .map((p) => p.text.trim())
    .filter(Boolean)
    .join("，");
  const len = prompt.length;
  const issues: string[] = [];
  const warnings: string[] = [];
  if (len > band.max) issues.push(`超上限 ${len - band.max} 字`);
  if (len < band.min) warnings.push(`偏短 ${band.min - len} 字`);
  for (const c of anchors) if (!prompt.includes(c.anchor)) issues.push(`缺提示词·${c.name}`);
  if (!style) warnings.push("项目未设画风提示词");
  if (t === "image" && !pick("lighting")) warnings.push("缺光位");
  const ok = issues.length === 0;

  const lens = `mock|${[description, pick("action"), pick("emotion"), pick("lighting"), pick("scene_note"), anchors.map((c) => c.anchor).join("/"), style].join("|")}`;
  let storedLens = "";
  try {
    storedLens = String((JSON.parse(String(shot.prompt_meta ?? "{}")) ?? {})[t]?.lens ?? "");
  } catch {
    storedLens = "";
  }
  const meta: Record<string, unknown> = {
    target: t,
    version: 1,
    lens,
    len,
    band,
    parts,
    anchors,
    missing_anchor: missingAnchor,
    style_applied: !!style,
    trimmed: [],
  };

  const autoKey = t === "video" ? "video_prompt_auto" : "prompt_auto";
  const textKey = t === "video" ? "video_prompt" : "prompt";
  const curAuto = shot[autoKey] == null || shot[autoKey] === "" ? 1 : Number(shot[autoKey]);
  const curText = String(shot[textKey] ?? "").trim();
  let written = false;
  let skipped: string | undefined;
  if (m === "write") {
    if (curAuto === 0 && !!curText) {
      skipped = "手改保留（prompt_auto=0，组装器不覆盖）";
    } else {
      let root: Record<string, unknown> = {};
      try {
        const parsed = JSON.parse(String(shot.prompt_meta ?? "{}"));
        root = parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
      } catch {
        root = {};
      }
      root[t] = { ...meta, built_at: new Date().toISOString(), prompt_len: len };
      shot[textKey] = prompt;
      shot[autoKey] = 1;
      shot.prompt_meta = JSON.stringify(root);
      shot.updated_at = new Date().toISOString();
      rows[idx] = shot;
      written = true;
    }
  }

  return {
    ok,
    shot_id: String(shot.id ?? shotId),
    index_no: (shot.index_no as number | null | undefined) ?? null,
    target: t,
    mode: m,
    prompt,
    len,
    parts,
    band,
    checks: {
      len,
      min: t === "image" ? 100 : 50,
      max: t === "image" ? 210 : 140,
      issues,
      warnings,
      ok,
    },
    trimmed: [],
    anchors,
    missing_anchor: missingAnchor,
    style_applied: !!style,
    stale: written ? false : !storedLens || storedLens !== lens,
    written,
    prompt_auto: written ? 1 : curAuto,
    prompt_empty: !curText,
    ...(skipped ? { skipped } : {}),
    meta,
  };
}
