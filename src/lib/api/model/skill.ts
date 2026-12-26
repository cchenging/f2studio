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

/** 某阶段实际注入模型的提示词全文（通用铁律 + 阶段方法） */
export interface SkillPreview {
  stage: string;
  chars: number;
  text: string;
}
