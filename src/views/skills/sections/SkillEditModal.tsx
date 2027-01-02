/**
 * 技能中心 · 编辑弹层：名称 / 介绍 / 作者 / 出处 / 图标 / 角色 / 提示词分类 / 启用开关。
 */
import { useEffect, useState } from "react";
import { Button, Checkbox, Field, Input, Modal, Select, Textarea } from "../../../components/ui";
import {
  ALL_ROLE_KEYS,
  DEFAULT_PROMPT_CATEGORY,
  PROMPT_CATEGORIES,
  ROLE_OPTIONS,
  type PromptCategory,
  type SkillMeta,
} from "../../../lib/skills/skillCenter";
import { SkillIconPicker } from "./SkillIconPicker";
import { SkillToggle } from "./SkillToggle";

export function SkillEditModal({
  skill,
  onSave,
  onClose,
}: {
  skill: SkillMeta | null;
  onSave: (patch: Partial<Pick<SkillMeta, "name" | "intro" | "roles" | "promptCategory" | "author" | "origin" | "icon" | "enabled">>) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState("");
  const [intro, setIntro] = useState("");
  const [author, setAuthor] = useState("");
  const [origin, setOrigin] = useState("");
  const [icon, setIcon] = useState("");
  const [roles, setRoles] = useState<string[]>(ALL_ROLE_KEYS.slice());
  const [promptCategory, setPromptCategory] = useState<PromptCategory>(DEFAULT_PROMPT_CATEGORY);
  const [enabled, setEnabled] = useState(true);

  useEffect(() => {
    if (!skill) return;
    setName(skill.name);
    setIntro(skill.intro);
    setAuthor(skill.author);
    setOrigin(skill.origin);
    setIcon(skill.icon);
    setRoles(skill.roles);
    setPromptCategory(skill.promptCategory);
    setEnabled(skill.enabled);
  }, [skill]);

  if (!skill) return null;

  const toggleRole = (key: string, on: boolean) => {
    setRoles((cur) => {
      const next = on ? [...cur, key] : cur.filter((x) => x !== key);
      // 至少保留一个具体角色，避免技能从筛选中消失
      return next.length ? next : cur;
    });
  };

  return (
    <Modal
      open
      title={skill.name}
      onClose={onClose}
      size="md"
      footer={
        <>
          <Button size="sm" variant="ghost" onClick={onClose}>取消</Button>
          <Button
            size="sm"
            variant="primary"
            onClick={() => onSave({ name: name.trim(), intro: intro.trim(), author: author.trim(), origin: origin.trim(), icon, roles, promptCategory, enabled })}
          >
            保存
          </Button>
        </>
      }
    >
      <div className="flex items-center justify-between">
        <span className="text-micro text-ink-300">{skill.source === "builtin" ? "内置" : "用户"}</span>
        <div className="flex items-center gap-2">
          <span className="text-micro text-ink-400">启用</span>
          <SkillToggle
            enabled={enabled}
            name={skill.name}
            disabled={skill.stage === "crew_intent"}
            title={skill.stage === "crew_intent" ? "系统必需阶段，不可禁用" : undefined}
            onToggle={setEnabled}
          />
        </div>
      </div>

      <Field label="图标">
        <SkillIconPicker value={icon} onChange={setIcon} />
      </Field>

      <Field label="名称">
        <Input value={name} onChange={(e) => setName(e.target.value)} disabled={skill.source === "builtin"} />
      </Field>

      <Field label="介绍">
        <Textarea
          rows={3}
          className="text-micro"
          value={intro}
          onChange={(e) => setIntro(e.target.value)}
          placeholder="简短介绍"
        />
      </Field>

      <div className="grid grid-cols-2 gap-2">
        <Field label="作者">
          <Input value={author} onChange={(e) => setAuthor(e.target.value)} placeholder="作者" />
        </Field>
        <Field label="出处">
          <Input value={origin} onChange={(e) => setOrigin(e.target.value)} placeholder="出处" />
        </Field>
      </div>

      <Field label="角色">
        <div className="grid grid-cols-2 gap-2 rounded-md bg-ink-850/60 px-2.5 py-2">
          {ROLE_OPTIONS.map((r) => (
            <Checkbox
              key={r.key}
              label={r.label}
              checked={roles.includes(r.key)}
              onChange={(e) => toggleRole(r.key, e.target.checked)}
            />
          ))}
        </div>
      </Field>

      <Field label="提示词分类">
        <Select value={promptCategory} onChange={(e) => setPromptCategory(e.target.value as PromptCategory)}>
          {PROMPT_CATEGORIES.map((c) => (
            <option key={c.key} value={c.key}>{c.label}</option>
          ))}
        </Select>
      </Field>
    </Modal>
  );
}
