/**
 * 编剧部共用小组件：配置 chips、画风卡、预设选择条、下一步提示。
 *
 * 从 src/views/WritingView.tsx 外提（P3 拆分，只搬不改）：纯展示，props 进 props 出。
 */
import { ArrowRight, Check } from "lucide-react";
import { Badge, Button } from "../ui";

import type { StylePreset } from "../../lib/writing/shared";
import { styleThumb } from "../../lib/writing/shared";

/** 配置项 chips：作品类型 / 剧本类型 / 模型策略 / 创作模式 共用一套视觉。 */
export function CfgChips({
  options,
  value,
  onChange,
}: {
  options: readonly string[];
  value?: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((v) => {
        const active = (value ?? "") === v;
        return (
          <button
            key={v}
            type="button"
            onClick={() => onChange(v)}
            className={[
              "f2-focus rounded-md px-2 py-1 text-micro transition-colors",
              active
                ? "bg-ember-500/10 text-ember-200"
                : "bg-ink-950/40 text-ink-400 hover:text-ink-200",
            ].join(" ")}
          >
            {v}
          </button>
        );
      })}
    </div>
  );
}

/** 风格卡：真实缩略图铺满，双色渐变只作图片缺失时的兜底 + 名称浮层。 */
export function StyleCard({ style, active, onPick }: { style: StylePreset; active: boolean; onPick: () => void }) {
  const thumb = styleThumb(style.key);
  return (
    <button
      type="button"
      onClick={onPick}
      title={style.name}
      className={[
        "f2-focus relative aspect-[3/4] w-full overflow-hidden rounded-md text-left transition-colors",
        active ? "opacity-100" : "opacity-60 hover:opacity-85",
      ].join(" ")}
      style={{ background: style.from }}
    >
      {thumb ? (
        <img
          src={thumb}
          alt={style.name}
          loading="lazy"
          className="absolute inset-0 h-full w-full object-cover"
        />
      ) : null}
      <span className="absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-black/70 to-transparent px-1 pb-1 pt-3 text-micro leading-4 text-ink-100">
        {style.name}
      </span>
      {active ? (
        <span className="absolute right-1 top-1 flex h-4 w-4 items-center justify-center rounded-full bg-ember-500 text-ink-950">
          <Check size={10} strokeWidth={3} />
        </span>
      ) : null}
    </button>
  );
}

export function Pick({ label, active, onClick, disabled }: { label: string; active: boolean; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={[
        "f2-focus rounded-full px-2 py-1 text-micro leading-none transition-colors",
        active
          ? "bg-emerald-950/40 text-emerald-300"
          : "bg-ink-950/40 text-ink-400 hover:text-ink-200",
        disabled ? "cursor-not-allowed opacity-50" : "",
      ].join(" ")}
    >
      {label}
    </button>
  );
}

/**
 * 每步底部的「下一步」：本步没完成时按钮灰掉并直接写出原因（不靠 tooltip 猜）。
 * 完成态统一走这里，保证三步的判定与文案只有一处。
 */
export function NextStep({
  done,
  doneText,
  todoText,
  todoHint,
  actionLabel,
  onClick,
  className,
}: {
  done: boolean;
  doneText: string;
  todoText: string;
  todoHint?: string;
  actionLabel: string;
  onClick: () => void;
  className?: string;
}) {
  return (
    <div className={`flex flex-wrap items-center gap-2 rounded-md border border-ink-800 bg-ink-950/40 px-3 py-2 ${className ?? ""}`}>
      <Badge tone={done ? "ok" : "neutral"}>{done ? "本步已完成" : "本步未完成"}</Badge>
      <span className="text-micro leading-5 text-ink-400">{done ? doneText : todoHint ?? todoText}</span>
      <Button
        size="sm"
        variant={done ? "primary" : "outline"}
        className="ml-auto"
        disabled={!done}
        title={done ? actionLabel : todoText}
        onClick={onClick}
      >
        {actionLabel} <ArrowRight size={12} />
      </Button>
    </div>
  );
}

