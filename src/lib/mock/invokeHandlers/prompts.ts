import { loadMock, saveMock } from "../db";
import { mockPromptBuild, mockPromptBuildEpisode } from "../prompt";
import { mockCastPanel, mockCastingImpact, mockRefPreview, mockProductionPlan, mockSceneBind } from "../shots";
import type { AssetView, ProviderConfig } from "../../api";

/** mock 分发占位：db/now/a/ensure 与原实现同口径，未命中返回 null 交给下一个 handler */
function ctxOf(args?: Record<string, unknown>) {
  const db = loadMock();
  const now = new Date().toISOString();
  const a = args ?? {};
  const ensure = (t: string) => (db[t] ??= []);
  return { db, now, a, ensure };
}

export function hitPrompts<T>(cmd: string, args?: Record<string, unknown>): Promise<T> | null {
  const { db, now, a, ensure } = ctxOf(args);

  // P7-2 提示词组装器：口径对齐后端 prompt_build.rs（预览版不调模型、不截断）
  if (cmd === "shot_prompt_build") {
    const out = mockPromptBuild(
      db,
      String(a.shot_id ?? ""),
      String(a.target ?? "image"),
      String(a.mode ?? "dry_run"),
      (a.overrides as Record<string, unknown> | null | undefined) ?? null,
    );
    saveMock(db);
    return Promise.resolve(out as unknown as T);
  }

  if (cmd === "shot_prompt_build_episode") {
    const out = mockPromptBuildEpisode(
      db,
      String(a.episode_id ?? ""),
      String(a.target ?? "image"),
      String(a.mode ?? "dry_run"),
      String(a.only ?? "missing"),
    );
    return Promise.resolve(out as unknown as T);
  }

  if (cmd === "shot_cast_panel") {
    return Promise.resolve(mockCastPanel(db, String(a.shot_id ?? "")) as unknown as T);
  }

  if (cmd === "casting_impact") {
    return Promise.resolve(mockCastingImpact(db, String(a.character_id ?? "")) as unknown as T);
  }

  if (cmd === "shot_reference_preview") {
    return Promise.resolve(mockRefPreview(db, String(a.shot_id ?? "")) as unknown as T);
  }

  if (cmd === "episode_production_plan") {
    return Promise.resolve(mockProductionPlan(db, String(a.episode_id ?? "")) as unknown as T);
  }

  if (cmd === "shot_scene_bind") {
    const out = mockSceneBind(db, String(a.shot_id ?? ""), String(a.location_id ?? ""));
    return Promise.resolve(out as unknown as T);
  }

  return null;
}
