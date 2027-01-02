/**
 * 技能中心 · 卡片（4 列窄卡）：图标 / 名称 / 简介 / 作者 / 出处 / 来源小标 / 绿色开关 / 精简操作。
 * 不展示正文、分类标签、状态文字或技术说明。
 */
import { Info, Pencil, Trash2 } from "lucide-react";
import { Button, Card } from "../../../components/ui";
import type { SkillMeta } from "../../../lib/skills/skillCenter";
import { SkillAvatar } from "./SkillIcon";
import { SkillToggle } from "./SkillToggle";

export function SkillCard({
  skill,
  onToggle,
  onDetail,
  onEdit,
  onUninstall,
}: {
  skill: SkillMeta;
  onToggle: (enabled: boolean) => void;
  onDetail: () => void;
  onEdit: () => void;
  onUninstall: () => void;
}) {
  const systemProtected = skill.stage === "crew_intent";

  return (
    <Card
      className="flex h-[176px] w-full flex-col rounded-card border border-ink-700/70 bg-ink-900 p-3.5 transition-colors hover:border-ink-600"
      data-f2-skill-card={skill.id}
    >
      <div className="flex items-center gap-2">
        <SkillAvatar icon={skill.icon} />
        <h3 className="min-w-0 flex-1 truncate text-body font-medium text-ink-100" title={skill.name}>
          {skill.name}
        </h3>
        <span className="shrink-0 text-micro text-ink-300">
          {skill.source === "builtin" ? "内置" : "用户"}
        </span>
        <SkillToggle
          enabled={skill.enabled}
          name={skill.name}
          disabled={systemProtected}
          title={systemProtected ? "系统必需阶段，不可禁用" : undefined}
          onToggle={onToggle}
        />
      </div>

      <p className="mt-2.5 line-clamp-2 flex-1 text-micro leading-5 text-ink-200" title={skill.intro}>
        {skill.intro}
      </p>

      <div className="space-y-0.5 text-micro leading-4 text-ink-300">
        <div className="truncate" title={skill.author}>作者：{skill.author}</div>
        <div className="truncate" title={skill.origin}>出处：{skill.origin}</div>
      </div>

      <div className="mt-1.5 flex items-center justify-end gap-0.5 border-t border-ink-800 pt-1.5">
        <Button size="sm" variant="ghost" className="h-6 px-1.5 text-ink-300 hover:text-ink-100" onClick={onDetail} title="详情" data-f2-skill-detail={skill.id}>
          <Info size={13} />
        </Button>
        <Button size="sm" variant="ghost" className="h-6 px-1.5 text-ink-300 hover:text-ink-100" onClick={onEdit} title="编辑">
          <Pencil size={13} />
        </Button>
        {skill.source === "user" ? (
          <Button size="sm" variant="ghost" className="h-6 px-1.5 text-ink-300 hover:text-signal-err" onClick={onUninstall} title="卸载">
            <Trash2 size={13} />
          </Button>
        ) : null}
      </div>
    </Card>
  );
}
