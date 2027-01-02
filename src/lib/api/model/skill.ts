/** 阶段技能包清单项（对应 Rust skills.rs 的 list()） */
export interface SkillItem {
  stage: string;
  file: string;
  title: string;
  loaded: boolean;
}

export interface SkillList {
  /** 运行期真实生效的技能包目录，空串表示未找到 */
  dir: string;
  count: number;
  items: SkillItem[];
}

/** 某阶段实际注入模型的提示词全文（通用铁律 + 阶段方法 + 已启用的用户技能） */
export interface SkillPreview {
  stage: string;
  chars: number;
  text: string;
}

/** 用户安装技能（对应 Rust skills.rs::skill_user_list，存于用户数据目录） */
export interface UserSkill {
  id: string;
  name: string;
  intro: string;
  roles: string[];
  prompt_category: string;
  author?: string;
  origin?: string;
  icon?: string;
  enabled: boolean;
  source: "user";
  file?: string;
  created_at?: string;
  content: string;
  chars: number;
}

export interface UserSkillList {
  dir: string;
  items: UserSkill[];
}

export interface UserSkillResult {
  ok: boolean;
  error?: string;
  updated?: boolean;
  skill?: UserSkill;
  items?: UserSkill[];
}
