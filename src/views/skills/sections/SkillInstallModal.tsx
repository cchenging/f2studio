/**
 * 技能中心 · 安装技能弹层：只展示/收集元数据（名称 / 介绍 / 作者 / 出处 / 图标 / 给谁用 / 提示词分类），
 * 从本地 .md / .txt 读取内容但不展示正文，同名则更新并保留启禁状态。
 */
import { useState } from "react";
import { Upload } from "lucide-react";
import { Button, Checkbox, Field, Input, Modal, Select, Textarea } from "../../../components/ui";
import {
  ALL_ROLE_KEYS,
  DEFAULT_PROMPT_CATEGORY,
  parseSkillFile,
  PROMPT_CATEGORIES,
  ROLE_OPTIONS,
  USER_AUTHOR,
  USER_ORIGIN,
  type InstallInput,
  type PromptCategory,
} from "../../../lib/skills/skillCenter";
import { SkillIconPicker } from "./SkillIconPicker";

export function SkillInstallModal({
  onInstall,
  onClose,
}: {
  onInstall: (input: InstallInput) => Promise<{ ok: boolean; warn?: string; updated?: boolean }>;
  onClose: () => void;
}) {
  const [name, setName] = useState("");
  const [intro, setIntro] = useState("");
  const [author, setAuthor] = useState(USER_AUTHOR);
  const [origin, setOrigin] = useState(USER_ORIGIN);
  const [icon, setIcon] = useState("");
  const [roles, setRoles] = useState<string[]>(ALL_ROLE_KEYS.slice());
  const [promptCategory, setPromptCategory] = useState<PromptCategory>(DEFAULT_PROMPT_CATEGORY);
  const [content, setContent] = useState("");
  const [file, setFile] = useState("");
  const [warn, setWarn] = useState("");

  async function pickFile(f: File | undefined) {
    if (!f) return;
    setWarn("");
    try {
      const text = await f.text();
      const parsed = parseSkillFile(text, f.name);
      setName(parsed.name);
      setIntro(parsed.intro);
      setAuthor(parsed.author);
      setOrigin(parsed.origin);
      setIcon(parsed.icon);
      setRoles(parsed.roles);
      setPromptCategory(parsed.promptCategory);
      setContent(parsed.content);
      setFile(f.name);
    } catch (e) {
      setWarn(`读取文件失败：${String((e as Error)?.message ?? e)}`);
    }
  }

  const toggleRole = (key: string, on: boolean) => {
    setRoles((cur) => {
      const next = on ? [...cur, key] : cur.filter((x) => x !== key);
      return next.length ? next : cur;
    });
  };

  const submit = async () => {
    const r = await onInstall({ name, intro, author, origin, icon, roles, promptCategory, content, file });
    if (r.ok) onClose();
    else setWarn(r.warn ?? "安装失败");
  };

  return (
    <Modal
      open
      title="安装技能"
      onClose={onClose}
      size="md"
      footer={
        <>
          <Button size="sm" variant="ghost" onClick={onClose}>取消</Button>
          <Button size="sm" variant="primary" onClick={() => void submit()} disabled={!name.trim() || !content.trim()}>
            确认安装
          </Button>
        </>
      }
    >
      <div className="flex flex-wrap items-center gap-2">
        <label className="f2-focus inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md bg-ink-850 px-2.5 text-micro text-ink-200 hover:bg-ink-800">
          <Upload size={12} />
          选择文件
          <input
            type="file"
            accept=".md,.markdown,.txt,text/markdown,text/plain"
            className="hidden"
            onChange={(e) => void pickFile(e.target.files?.[0])}
          />
        </label>
        <span className="text-micro text-ink-500">{file || "未选择"}</span>
      </div>

      <Field label="图标">
        <SkillIconPicker value={icon} onChange={setIcon} />
      </Field>

      <Field label="名称">
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="技能名称" />
      </Field>

      <Field label="介绍">
        <Textarea
          rows={2}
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
        <div className="grid grid-cols-2 gap-2 rounded-md bg-ink-850/60 px-2.5 py-2 sm:grid-cols-3">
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

      {warn ? (
        <div className="rounded-md bg-red-950/40 px-2.5 py-1.5 text-micro text-red-300">{warn}</div>
      ) : null}
    </Modal>
  );
}
