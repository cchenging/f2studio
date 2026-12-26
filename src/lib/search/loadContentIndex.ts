/**
 * 内容检索索引的加载（G-12）：全部走已有 db_list，不新增 Rust 命令。
 *
 * 打开命令面板时拉一次当前项目的数据：各集分镜 + 角色 / 场景 / 道具名称。
 * 每张表单独 catch：某张表读失败只少一类结果，不影响其它类别与原有命令跳转。
 */
import { api, type Character, type Episode, type Shot } from "../api";
import type { ContentIndex, SearchNameRow } from "./content";

interface NameOnlyRow {
  id: string;
  name?: string | null;
  deleted_at?: string | null;
}

const alive = (r: { deleted_at?: string | null }) => !String(r.deleted_at ?? "").trim();

export async function loadContentIndex(projectId: string, episodes: Episode[]): Promise<ContentIndex> {
  const [characters, locations, props, shotsByEp] = await Promise.all([
    api.list<Character>("character", "project_id", projectId).catch(() => [] as Character[]),
    api.list<NameOnlyRow>("location", "project_id", projectId).catch(() => [] as NameOnlyRow[]),
    api.list<NameOnlyRow>("prop", "project_id", projectId).catch(() => [] as NameOnlyRow[]),
    Promise.all(episodes.map((ep) => api.list<Shot>("shot", "episode_id", ep.id).catch(() => [] as Shot[]))),
  ]);

  const names = (rows: (NameOnlyRow | Character)[]): SearchNameRow[] =>
    rows
      .filter((r) => alive(r as NameOnlyRow))
      .map((r) => ({ id: String(r.id ?? ""), name: String(r.name ?? "").trim() }))
      .filter((r) => r.id && r.name);

  const shots = shotsByEp
    .flat()
    .filter((s) => alive(s))
    .map((s) => ({
      id: String(s.id ?? ""),
      episode_id: String(s.episode_id ?? ""),
      index_no: Number(s.index_no) || 0,
      description: s.description ?? "",
      dialogue: s.dialogue ?? "",
      action: s.action ?? "",
    }))
    .filter((s) => s.id && s.episode_id && s.index_no > 0);

  return {
    episodes: episodes.map((e) => ({ id: String(e.id), index_no: Number(e.index_no) || 0, title: e.title })),
    shots,
    characters: names(characters),
    locations: names(locations),
    props: names(props),
  };
}
