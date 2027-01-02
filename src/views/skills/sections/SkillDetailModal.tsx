/**
 * 技能中心 · 详情弹层：只展示元信息（图标 / 名称 / 来源 / 简介 / 作者 / 出处 / 角色 / 提示词）+ 绿色开关。
 */
import { Button, Modal } from "../../../components/ui";
import { PROMPT_CATEGORIES, ROLE_OPTIONS, type SkillMeta } from "../../../lib/skills/skillCenter";
import { SkillAvatar } from "./SkillIcon";
import { SkillToggle } from "./SkillToggle";

export function SkillDetailModal({
  skill,
  onToggle,
  onClose,
}: {
  skill: SkillMeta | null;
  onToggle: (enabled: boolean) => void;
  onClose: () => void;
}) {
  if (!skill) return null;
  const roleLabel = (k: string) => ROLE_OPTIONS.find((r) => r.key === k)?.label ?? k;
  const promptLabel = PROMPT_CATEGORIES.find((c) => c.key === skill.promptCategory)?.label ?? skill.promptCategory;

  return (
    <Modal
      open
      title={skill.name}
      onClose={onClose}
      size="md"
      footer={<Button size="sm" variant="primary" onClick={onClose}>关闭</Button>}
    >
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <SkillAvatar icon={skill.icon} />
          <span className="text-micro text-ink-300">{skill.source === "builtin" ? "内置" : "用户"}</span>
        </div>
        <SkillToggle
          enabled={skill.enabled}
          name={skill.name}
          disabled={skill.stage === "crew_intent"}
          title={skill.stage === "crew_intent" ? "系统必需阶段，不可禁用" : undefined}
          onToggle={onToggle}
        />
      </div>

      <p className="text-body leading-6 text-ink-200">{skill.intro}</p>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-ink-800 pt-3 text-micro text-ink-300">
        <span>作者：{skill.author}</span>
        <span>出处：{skill.origin}</span>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-micro text-ink-300">
        <span>角色：{skill.roles.map(roleLabel).join(" / ")}</span>
        <span>提示词：{promptLabel}</span>
      </div>
    </Modal>
  );
}
