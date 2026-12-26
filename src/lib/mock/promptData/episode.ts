import { PROMPT_BAND } from "./helpers";
import { mockPromptBuild } from "./build";
import { saveMock } from "../db";
import type { MockDb } from "../db";
import type { PromptBuildEpisodeResult, PromptBuildEpisodeRow, PromptBuildResult } from "../../api";

export function mockPromptBuildEpisode(
  db: MockDb,
  episodeId: string,
  target: string,
  mode: string,
  only: string,
): PromptBuildEpisodeResult {
  const t: "image" | "video" = String(target ?? "").toLowerCase() === "video" ? "video" : "image";
  const m: "dry_run" | "write" = String(mode ?? "").toLowerCase() === "write" ? "write" : "dry_run";
  const scope = (["missing", "all", "stale"].includes(String(only ?? "").toLowerCase())
    ? String(only).toLowerCase()
    : "missing") as "missing" | "all" | "stale";
  const epId = String(episodeId ?? "").trim();
  if (!(db["episode"] ?? []).some((r) => String(r.id) === epId)) throw new Error("分集不存在，可能已被删除");

  const band = PROMPT_BAND[t];
  const shots = (db["shot"] ??= []).filter((r) => String(r.episode_id ?? "") === epId);
  const rows: PromptBuildEpisodeRow[] = [];
  let total = 0;
  let deleted = 0;
  let skipped = 0;
  let skippedManual = 0;
  let failed = 0;
  let written = 0;
  let okCount = 0;
  let inRange = 0;
  let lenSum = 0;
  let lenMax = 0;
  let lenMin = Number.MAX_SAFE_INTEGER;
  const autoKey = t === "video" ? "video_prompt_auto" : "prompt_auto";
  const textKey = t === "video" ? "video_prompt" : "prompt";

  for (const shot of shots) {
    if (String(shot.deleted_at ?? "").trim()) {
      deleted += 1;
      continue;
    }
    total += 1;
    const sid = String(shot.id ?? "");
    let probe: PromptBuildResult;
    try {
      probe = mockPromptBuild(db, sid, t, "dry_run", null);
    } catch (e) {
      failed += 1;
      rows.push({ shot_id: sid, index_no: (shot.index_no as number) ?? 0, ok: false, len: 0, issues: [String(e)], written: false });
      continue;
    }
    const curAuto = shot[autoKey] == null || shot[autoKey] === "" ? 1 : Number(shot[autoKey]);
    const curText = String(shot[textKey] ?? "").trim();
    if (curAuto === 0 && !!curText) {
      skipped += 1;
      skippedManual += 1;
      continue;
    }
    const hit = scope === "all" ? true : scope === "stale" ? probe.stale : !curText;
    if (!hit) {
      skipped += 1;
      continue;
    }
    let row = probe;
    let rowWritten = false;
    let rowSkipped: string | undefined;
    if (m === "write") {
      try {
        row = mockPromptBuild(db, sid, t, "write", null);
        rowWritten = row.written;
        rowSkipped = row.skipped ?? (row.written ? undefined : "未写入");
      } catch (e) {
        failed += 1;
        rows.push({ shot_id: sid, index_no: (shot.index_no as number) ?? 0, ok: false, len: 0, issues: [String(e)], written: false });
        continue;
      }
    }
    if (rowWritten) written += 1;
    if (row.ok) okCount += 1;
    if (row.len >= band.min && row.len <= band.max) inRange += 1;
    lenSum += row.len;
    lenMax = Math.max(lenMax, row.len);
    lenMin = Math.min(lenMin, row.len);
    rows.push({
      shot_id: sid,
      index_no: row.index_no ?? null,
      ok: row.ok,
      len: row.len,
      issues: row.checks.issues,
      warnings: row.checks.warnings,
      stale: probe.stale,
      written: rowWritten,
      skipped: rowSkipped ?? null,
      prompt: row.prompt,
    });
  }

  const processed = rows.length;
  if (processed === 0) lenMin = 0;
  saveMock(db);
  return {
    ok: failed === 0,
    episode_id: epId,
    target: t,
    mode: m,
    only: scope,
    rows,
    stats: {
      total,
      processed,
      ok: okCount,
      failed,
      written,
      skipped,
      skipped_manual: skippedManual,
      skipped_deleted: deleted,
      in_range: inRange,
      in_range_ratio: processed === 0 ? 0 : Math.round((inRange / processed) * 100) / 100,
      len_min: lenMin,
      len_max: lenMax,
      len_avg: processed === 0 ? 0 : Math.floor(lenSum / processed),
      band,
    },
  };
}
