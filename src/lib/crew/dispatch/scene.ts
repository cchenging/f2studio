import { api, type Character, type Episode, type Project } from "../../api";
import type { CrewCtx } from "../actions";

export async function loadScene(ctx: CrewCtx) {
  const [projects, episodes, chars] = await Promise.all([
    api.list<Project>("project").catch(() => [] as Project[]),
    api.list<Episode>("episode", "project_id", ctx.projectId).catch(() => [] as Episode[]),
    api.list<Character>("character", "project_id", ctx.projectId).catch(() => [] as Character[]),
  ]);
  const project = projects.find((p) => String(p.id) === String(ctx.projectId)) ?? null;
  const list = episodes.slice().sort((a, b) => Number(a.index_no) - Number(b.index_no));
  const episode =
    list.find((e) => String(e.id) === String(ctx.episodeId)) ??
    list.find((e) => Number(e.index_no) === Number(ctx.episodeNo)) ??
    null;
  return { project, episodes: list, chars, episode };
}

/** 一条工单消息落库（JobStrip 只认 kind=job） */
