/**
 * 剧组角色 ↔ 技能包（角色搭配技能包）。
 *
 * 两个「不许编」：
 *   ① stage 名必须与后端 `src-tauri/src/skills.rs` 的 `STAGES` 一一对应（12 个），
 *      这里用 SKILL_STAGES 收口，前端任何地方只准引用这些值；
 *   ② 动作 → 角色的映射也只有这一处（STATION_OF），actions / runner / dispatch 都从这里取，
 *      避免「同一个动作在两个文件里算成两个岗位」。
 *
 * 本文件不 import 任何 crew 模块，保持依赖方向单向：actions / dispatch / 组件 → roles。
 */

/** 后端 STAGES 的全部 stage 键（顺序与 skills.rs 保持一致） */
export const SKILL_STAGES = [
  "topic",
  "setting",
  "costume",
  "plan",
  "outline",
  "script",
  "shot",
  "image",
  "video",
  "review",
  "asset",
  "crew_intent",
] as const;

export type SkillStage = (typeof SKILL_STAGES)[number];

/** stage → 中文名：气泡、工单条、技能页共用一套叫法 */
export const SKILL_NAME: Record<SkillStage, string> = {
  topic: "选题",
  setting: "设定",
  costume: "造型",
  plan: "分集规划",
  outline: "单集大纲",
  script: "剧本",
  shot: "分镜",
  image: "出图",
  video: "生视频",
  review: "审查",
  asset: "资产",
  crew_intent: "意图解析",
};

/** 岗位 id 与后端消息里的 station / role 值一致（producer / writer / …） */
export type CrewStation = "producer" | "writer" | "art" | "storyboard" | "review" | "av" | "editor";

export interface CrewRole {
  station: CrewStation;
  /** 岗位名（气泡上显示的那个词） */
  name: string;
  /** 一句职责：这个角色到底负责什么 */
  duty: string;
  /** 搭档的技能包（SKILL_STAGES 的子集；空数组 = 只用通用铁律） */
  skills: SkillStage[];
}

/**
 * 剧组编制：顺序沿用派单 DAG（writer → art → storyboard → review → av → editor），
 * 制片人排在首位（它是编排者，不占 DAG 位）。
 */
export const ROLES: CrewRole[] = [
  {
    station: "producer",
    name: "制片",
    duty: "唯一编排者：解析老板的话、拆工单派活、在确认点请示并逐单回报",
    skills: ["crew_intent", "plan"],
  },
  {
    station: "writer",
    name: "编剧",
    duty: "选题、设定、分集规划、单集大纲与剧本正文",
    skills: ["topic", "setting", "plan", "outline", "script"],
  },
  {
    station: "art",
    name: "美术",
    duty: "定提示词（造型）、出参考图与资产设定板",
    skills: ["costume", "asset"],
  },
  {
    station: "storyboard",
    name: "分镜",
    duty: "过定妆门禁、拆镜头表，为出图/生视频准备字段",
    skills: ["shot"],
  },
  {
    station: "review",
    name: "审查",
    duty: "花钱前连戏审查：只报阻断项 / 软提醒 / 已通过，不改正文",
    skills: ["review"],
  },
  {
    station: "av",
    name: "视听",
    duty: "逐镜出图、逐镜生视频与配音",
    skills: ["image", "video"],
  },
  {
    station: "editor",
    name: "剪辑",
    duty: "合成成片（无专属技能包，只用通用铁律）",
    skills: [],
  },
];

/**
 * 动作归属哪个岗位：只有偏离默认（producer = 编排者）的才列出来。
 * 与 actions.ts 的动作目录同源更新，新增动作时记得在这里挂角色。
 */
const STATION_OF: Record<string, CrewStation> = {
  "shot.regenerate": "av",
  "shot.revideo": "av",
  "shot.tts": "av",
  "shot.prompt": "writer",
  "shot.cast": "storyboard",
  "asset.image": "art",
  "asset.sheet": "art",
  "asset.adopt": "art",
  "asset.frameFit": "art",
  "script.save": "writer",
  "script.restore": "writer",
  "episode.compose": "editor",
};

/** 动作 → 岗位 id（找不到就是制片人：它是默认的编排者） */
export const stationOf = (actionId: string): CrewStation => STATION_OF[actionId] ?? "producer";

/** 岗位 id → 角色（含职责与技能包）；未登记的岗位返回 undefined */
export const roleOf = (station: string): CrewRole | undefined =>
  ROLES.find((r) => r.station === station);

/** 动作 id → 它所属角色的技能包（空数组 = 该角色没有专属技能包） */
export const skillsOf = (actionId: string): SkillStage[] => roleOf(stationOf(actionId))?.skills ?? [];

/** stage 列表 → 中文名列表（显示用） */
export const skillNames = (skills: readonly string[]): string[] =>
  skills.map((s) => SKILL_NAME[s as SkillStage] ?? s);

/** 技能包的一句话串，例如「设定 / 分集规划」 */
export const skillLine = (skills: readonly string[]): string => {
  const names = skillNames(skills);
  return names.length ? names.join(" / ") : "通用铁律";
};