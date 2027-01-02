/**
 * 技能中心 · 顶部筛选：搜索 + 左对齐分类直列（角色 / 提示词）+ 精简来源/状态筛选。
 */
import { RotateCcw, Search } from "lucide-react";
import { Button, Input, Select } from "../../../components/ui";
import { PROMPT_CATEGORIES, ROLE_OPTIONS } from "../../../lib/skills/skillCenter";
import { cn } from "../../../lib/utils";
import { INITIAL_FILTERS, type SkillFilters } from "../useSkillsState";

function CategoryChip({
  label,
  active,
  onClick,
  dataKey,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
  dataKey: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      data-f2-category={dataKey}
      onClick={onClick}
      className={cn(
        "f2-focus h-6 rounded-tag px-2 text-micro leading-none transition-colors",
        active ? "bg-ink-700 text-ink-100" : "text-ink-300 hover:bg-ink-850 hover:text-ink-100",
      )}
    >
      {label}
    </button>
  );
}

export function SkillFilters({
  filters,
  onChange,
}: {
  filters: SkillFilters;
  onChange: (patch: Partial<SkillFilters>) => void;
}) {
  return (
    <div className="space-y-1.5" data-f2-skill-filters>
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[200px] flex-1">
          <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-500" />
          <Input
            className="h-8 pl-8 text-micro"
            placeholder="搜索技能…"
            value={filters.q}
            onChange={(e) => onChange({ q: e.target.value })}
          />
        </div>
        <Select
          className="h-8 w-auto min-w-[88px] text-micro"
          value={filters.source}
          onChange={(e) => onChange({ source: e.target.value as SkillFilters["source"] })}
          aria-label="按来源筛选"
        >
          <option value="all">全部来源</option>
          <option value="builtin">内置</option>
          <option value="user">用户</option>
        </Select>
        <Select
          className="h-8 w-auto min-w-[84px] text-micro"
          value={filters.status}
          onChange={(e) => onChange({ status: e.target.value as SkillFilters["status"] })}
          aria-label="按启用状态筛选"
        >
          <option value="all">全部状态</option>
          <option value="enabled">启用</option>
          <option value="disabled">禁用</option>
        </Select>
        <Button size="sm" variant="ghost" className="h-8" onClick={() => onChange(INITIAL_FILTERS)} title="重置筛选">
          <RotateCcw size={11} />
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-x-1 gap-y-1">
        <span className="mr-1 text-micro text-ink-300">角色</span>
        <CategoryChip label="全部" active={filters.role === "all"} dataKey="role:all" onClick={() => onChange({ role: "all" })} />
        {ROLE_OPTIONS.map((r) => (
          <CategoryChip
            key={r.key}
            label={r.label}
            active={filters.role === r.key}
            dataKey={`role:${r.key}`}
            onClick={() => onChange({ role: r.key })}
          />
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-x-1 gap-y-1">
        <span className="mr-1 text-micro text-ink-300">提示词</span>
        <CategoryChip
          label="全部"
          active={filters.promptCategory === "all"}
          dataKey="prompt:all"
          onClick={() => onChange({ promptCategory: "all" })}
        />
        {PROMPT_CATEGORIES.map((c) => (
          <CategoryChip
            key={c.key}
            label={c.label}
            active={filters.promptCategory === c.key}
            dataKey={`prompt:${c.key}`}
            onClick={() => onChange({ promptCategory: c.key as SkillFilters["promptCategory"] })}
          />
        ))}
      </div>
    </div>
  );
}
