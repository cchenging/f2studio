import { EpMgrTab } from "./types";

export const EP_MGR_TABS: { key: EpMgrTab; label: string }[] = [
  { key: "episodes", label: "剧集管理" },
  { key: "characters", label: "角色" },
  { key: "props", label: "道具" },
  { key: "scenes", label: "场景" },
];

/** 资产 tab → 库表 / 落位页（角色回角色与场景，场景道具回美术） */
export const EP_MGR_ASSET: Record<Exclude<EpMgrTab, "episodes">, { table: string; goto: string; noun: string }> = {
  characters: { table: "character", goto: "casting", noun: "角色" },
  props: { table: "prop", goto: "art", noun: "道具" },
  scenes: { table: "location", goto: "art", noun: "场景" },
};
