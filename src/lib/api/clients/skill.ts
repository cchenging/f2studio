import type { SkillList, SkillPreview, UserSkillList, UserSkillResult } from "../types";
import { invoke } from "../core";

export interface UserSkillInstallArgs {
  name: string;
  intro: string;
  roles: string[];
  prompt_category: string;
  author?: string;
  origin?: string;
  icon?: string;
  content: string;
  file?: string;
}

export interface UserSkillUpdateArgs {
  id: string;
  name?: string;
  intro?: string;
  roles?: string[];
  prompt_category?: string;
  author?: string;
  origin?: string;
  icon?: string;
  enabled?: boolean;
  content?: string;
}

export const skill = {
  /** 技能包清单：当前生效目录 + 各阶段加载状态 */
  skillList: () => invoke<SkillList>("skill_list"),

  /** 某阶段实际注入模型的提示词全文（通用铁律 + 阶段方法 + 用户技能） */
  skillPreview: (stage: string) => invoke<SkillPreview>("skill_preview", { stage }),

  /** 用户安装技能清单（含内容，用户数据目录） */
  skillUserList: () => invoke<UserSkillList>("skill_user_list"),

  skillUserInstall: (args: UserSkillInstallArgs) => invoke<UserSkillResult>("skill_user_install", { ...args }),

  skillUserUpdate: (args: UserSkillUpdateArgs) => invoke<UserSkillResult>("skill_user_update", { ...args }),

  skillUserUninstall: (id: string) => invoke<UserSkillResult>("skill_user_uninstall", { id }),
};
