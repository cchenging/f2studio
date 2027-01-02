/**
 * 首页输入条 · 控制行：左下 chips（类型 / 数量 / 快捷预设），右下高级选项 + 主按钮。
 */
import { Loader2, Settings2, Sparkles } from "lucide-react";
import { Select } from "../../../../components/ui";
import { cn } from "../../../../lib/utils";
import { GENRES, type Genre } from "../../mockHome";
import { EP_COUNTS, QUICK_TAGS } from "../shared";

/** 输入条右侧的图标按钮：透明底，悬停只提亮，不加底板与边框 */
function IconBtn({
  label,
  onClick,
  disabled,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={label}
      aria-label={label}
      className="f2-focus inline-flex h-8 w-8 items-center justify-center rounded-ctl text-ink-400 transition-colors hover:bg-white/[0.06] hover:text-ink-100 disabled:cursor-not-allowed disabled:opacity-50"
    >
      {children}
    </button>
  );
}

export function ComposerControls({
  draft,
  genre,
  epCount,
  busy,
  onGenre,
  onEpCount,
  onQuickTag,
  onInspire,
  inspiring,
  onAdvOpen,
  onSubmit,
}: {
  draft: string;
  genre: Genre | "";
  epCount: number;
  busy: boolean;
  onGenre: (g: Genre | "") => void;
  onEpCount: (n: number) => void;
  onQuickTag: (draft: string, epCount: number) => void;
  onInspire: () => void;
  inspiring: boolean;
  onAdvOpen: () => void;
  onSubmit: () => void;
}) {
  return (
    <div className="mt-3 flex items-center gap-2">
      <div className="f2-rail flex min-w-0 flex-1 items-center gap-1.5">
        {/* 类型 chip */}
        <div className="f2-chip relative h-8 w-[104px] shrink-0">
          <Select
            value={genre}
            onChange={(e) => onGenre((e.target.value || "") as Genre | "")}
            title="类型：项目题材，写进剧本方向"
            className="h-8 w-full rounded-ctl border-0 bg-transparent pl-2.5 pr-1 text-note text-ink-300"
          >
            <option value="">类型 · 不限</option>
            {GENRES.map((g) => (
              <option key={g} value={g}>
                {g}
              </option>
            ))}
          </Select>
        </div>

        {/* 数量 chip */}
        <div className="f2-chip h-8 w-[92px] shrink-0">
          <Select
            value={String(epCount)}
            onChange={(e) => onEpCount(Number(e.target.value))}
            title="数量：建项目时同时建出的集数"
            className="h-8 w-full rounded-ctl border-0 bg-transparent pl-2.5 pr-1 text-note text-ink-300"
          >
            {EP_COUNTS.map((n) => (
              <option key={n} value={n}>
                {n} 集
              </option>
            ))}
          </Select>
        </div>

        {/* 快捷预设 */}
        {QUICK_TAGS.map((t) => {
          const on = draft === t.draft;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => onQuickTag(t.draft, t.epCount)}
              className={cn(
                "f2-focus inline-flex h-8 shrink-0 items-center rounded-ctl px-2.5 text-note transition-colors",
                on ? "bg-white/[0.09] text-ink-100" : "text-ink-400 hover:bg-white/[0.06] hover:text-ink-100",
              )}
            >
              {t.label}
            </button>
          );
        })}
      </div>

      {/* 右侧：动作 */}
      <div className="flex shrink-0 items-center gap-1">
        {/* 唯一灵感入口：真实调用当前文本模型；生成后直接替换输入框，可继续点击换一个 */}
        <button
          type="button"
          onClick={onInspire}
          disabled={inspiring || busy}
          title="用当前文本模型生成项目灵感并填入输入框；不喜欢可继续点「换一个」"
          className="f2-focus inline-flex h-8 shrink-0 items-center gap-1 rounded-ctl px-2.5 text-note text-ink-300 transition-colors hover:bg-white/[0.06] hover:text-ink-100 disabled:cursor-wait disabled:opacity-60"
        >
          {inspiring ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
          {inspiring ? "生成中" : draft.trim() ? "换一个" : "灵感"}
        </button>
        <IconBtn label="高级选项（项目名称）" onClick={onAdvOpen}>
          <Settings2 size={16} strokeWidth={1.5} />
        </IconBtn>
        <button
          type="button"
          onClick={onSubmit}
          disabled={busy}
          title="创建项目（Ctrl / ⌘ + Enter）"
          className="f2-focus ml-0.5 inline-flex h-8 items-center gap-1.5 rounded-ctl bg-ember-500 px-3 text-note font-medium text-ink-950 transition-colors hover:bg-ember-400 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busy ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : null}
          立即开机
        </button>
      </div>
    </div>
  );
}
