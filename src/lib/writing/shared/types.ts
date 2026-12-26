import type { Row } from "../../api";

export type Step = "plan";

/** project.config_json 的结构：全部字段可选，缺省即"没选过"。 */
export interface ProjectConfig {
  work_type?: string;
  aspect_ratio?: string;
  script_type?: string;
  model_strategy?: string;
  creation_mode?: string;
  style_key?: string;
}

export interface StylePreset {
  key: string;
  name: string;
  category: string;
  /** 选中后写入 project.style_prompt，全流程画风提示都用它 */
  prompt: string;
  from: string;
  to: string;
}

/** 执行范围（**不是作用域**）：只跑本集 / 跑完全季。作用域见 lib/scope.ts 的 Scope */
export type PipeRange = "episode" | "all";

/**
 * 剧本 → 场次卡片解析（PRD 页面 3：主工作区按场次自动分组，动作描述与台词分开）。
 *
 * 只做纯文本解析，不改剧本内容本身：空行分场；首个形如「第 X 场 / 场景 X /【…】/ 1.」的行当标题；
 * 行内「角色：内容」当台词（气泡），其余行当动作描述。解析不出来就整块当动作，绝不丢字。
 */
export interface SceneBeat {
  kind: "action" | "line";
  who?: string;
  text: string;
}

export interface SceneBlock {
  title: string;
  beats: SceneBeat[];
}

export type EpMgrTab = "episodes" | "characters" | "props" | "scenes";

/** 资产 tab 的只读行（asset_list 附带就绪字段，只挑展示用得到的） */
export interface MgrAssetRow extends Row {
  name?: string;
  adopted_path?: string;
  ready?: boolean;
  photo_count?: number;
}
