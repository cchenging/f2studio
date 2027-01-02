import type { ReactNode } from "react";
import { Loader2, Search, Sparkles, Wand2 } from "lucide-react";
import { Button, Input, Select } from "./ui";

/**
 * 角色与场景工作区的统一工具条（角色 / 场景 / 道具 / 参考视频库四子页共用）。
 *
 * 元素顺序固定，四页集合一致：
 *   搜索 → 筛选下拉 →（画风只读）→ 自动分析 → 出图 N → 主操作 →（下一步）
 *
 * 之所以做成一个组件而不是各页各写一套：之前角色页与三子页是两套工具条，
 * 同一个动作在两个位置长得不一样，用户每换一个子页就得重新找按钮。
 */
export interface FilterOption {
  key: string;
  label: string;
}

export interface ToolbarAction {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  busy?: boolean;
  /** 忙时的替代文案（进度之类） */
  busyLabel?: string;
  title?: string;
}

export interface AssetToolbarProps {
  keyword: string;
  onKeyword: (v: string) => void;
  keywordPlaceholder?: string;
  /** 筛选下拉；至少给一项 */
  filters: FilterOption[];
  filter: string;
  onFilter: (key: string) => void;
  filterTitle?: string;
  /** 筛选下拉右侧的补充控件（角色页的卡墙/列表切换） */
  extra?: ReactNode;
  /** 画风只读指示（点击去项目设置改） */
  styleNote?: { text: string; onClick: () => void } | null;
  analyze?: ToolbarAction | null;
  /** 「出图 N」：N 只统计真正缺图的条目 */
  gen?: (ToolbarAction & { count: number; tone?: "primary" | "outline" }) | null;
  /** 主操作：新建 / 导入视频 */
  primary?: ToolbarAction | null;
  /** 右侧唯一 ember 主按钮：下一步：分镜制作 */
  next?: ToolbarAction | null;
}

export function AssetToolbar({
  keyword,
  onKeyword,
  keywordPlaceholder = "搜索名称",
  filters,
  filter,
  onFilter,
  filterTitle = "筛选",
  extra,
  styleNote,
  analyze,
  gen,
  primary,
  next,
}: AssetToolbarProps) {
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2 px-3 pt-3">
      {/* 搜索：无底色，聚焦时底部亮一条 ember 线 */}
      <div className="group relative w-[240px] shrink-0">
        <Search size={14} className="pointer-events-none absolute left-0 top-1/2 -translate-y-1/2 text-ink-600" />
        <span
          aria-hidden
          className="pointer-events-none absolute inset-x-0 bottom-0 h-px bg-transparent transition-colors group-focus-within:bg-ember-500"
        />
        <Input
          className="h-8 w-[240px] border-0 bg-transparent pl-5 text-body hover:bg-ink-900 focus:bg-ink-900"
          placeholder={keywordPlaceholder}
          value={keyword}
          onChange={(e) => onKeyword(e.target.value)}
        />
      </div>

      <Select
        title={filterTitle}
        className="h-8 w-[116px] shrink-0 bg-transparent text-micro text-ink-400 hover:bg-ink-900"
        value={filter}
        onChange={(e) => onFilter(e.target.value)}
      >
        {filters.map((f) => (
          <option key={f.key} value={f.key}>
            {f.label}
          </option>
        ))}
      </Select>

      {extra}
      <span className="min-w-2 flex-1" />

      {styleNote ? (
        <button
          type="button"
          title="画风在项目设置里改"
          onClick={styleNote.onClick}
          className="f2-focus max-w-[180px] shrink-0 truncate text-micro text-ink-500 transition-colors hover:text-ink-200"
        >
          画风 · {styleNote.text}
        </button>
      ) : null}

      {analyze ? (
        <Button
          variant="ghost"
          size="sm"
          className="h-8 shrink-0 px-2.5 text-body"
          disabled={analyze.disabled || analyze.busy}
          title={analyze.title}
          onClick={analyze.onClick}
        >
          {analyze.busy ? <Loader2 size={14} /> : <Wand2 size={14} />}
          {analyze.busy ? (analyze.busyLabel ?? analyze.label) : analyze.label}
        </Button>
      ) : null}

      {gen ? (
        <Button
          variant={(gen.tone ?? "primary") === "primary" ? "primary" : "outline"}
          size="sm"
          className="h-8 shrink-0 px-3 text-body tabular-nums"
          disabled={gen.disabled || gen.busy}
          title={gen.title}
          onClick={gen.onClick}
        >
          {gen.busy ? <Loader2 size={14} /> : <Sparkles size={14} />}
          {gen.busy ? (gen.busyLabel ?? gen.label) : `${gen.label}（${gen.count}）`}
        </Button>
      ) : null}

      {primary ? (
        <Button
          variant="outline"
          size="sm"
          className="h-8 shrink-0 px-3 text-body"
          disabled={primary.disabled || primary.busy}
          title={primary.title}
          onClick={primary.onClick}
        >
          {primary.busy ? <Loader2 size={14} /> : null}
          {primary.busy ? (primary.busyLabel ?? primary.label) : primary.label}
        </Button>
      ) : null}

      {next ? (
        <Button
          variant="primary"
          size="sm"
          className="h-8 shrink-0 px-3 text-body"
          disabled={next.disabled}
          title={next.title}
          onClick={next.onClick}
        >
          {next.label}
        </Button>
      ) : null}
    </div>
  );
}
