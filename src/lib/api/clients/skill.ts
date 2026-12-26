import type { SkillList, SkillPreview } from "../types";
import { invoke } from "../core";

export const skill = {
  /** 技能包清单：当前生效目录 + 各阶段加载状态 */
  skillList: () => invoke<SkillList>("skill_list"),

  /** 某阶段实际注入模型的提示词全文（通用铁律 + 阶段方法） */
  skillPreview: (stage: string) => invoke<SkillPreview>("skill_preview", { stage }),
};
