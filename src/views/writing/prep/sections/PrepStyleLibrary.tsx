/**
 * 立项与设定页 · 右栏「我的风格库」（对齐 aid：当前风格 + 精选风格库七列 + 更多）。
 */
import { ArrowRight } from "lucide-react";
import { Modal } from "../../../../components/ui";
import { StyleCard } from "../../../../components/writing/parts";
import { STYLE_CATEGORIES, STYLE_LIBRARY, type ProjectConfig, type StylePreset } from "../../../../lib/writing/shared";

export function PrepStyleLibrary({
  cfg,
  currentStyle,
  listedStyles,
  styleCat,
  styleMoreOpen,
  onStyleCat,
  onStyleMoreOpen,
  onPickStyle,
}: {
  cfg: ProjectConfig;
  currentStyle: StylePreset | null;
  listedStyles: StylePreset[];
  styleCat: string;
  styleMoreOpen: boolean;
  onStyleCat: (c: string) => void;
  onStyleMoreOpen: (open: boolean) => void;
  onPickStyle: (s: StylePreset) => void;
}) {
  return (
    <>
      <section className="f2-panel flex min-h-0 min-w-0 flex-col overflow-hidden">
        <div className="f2-panel-head flex h-10 shrink-0 items-center gap-2 px-3">
          <span className="shrink-0 text-body font-semibold text-ink-100">我的风格库</span>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h4 className="text-micro font-semibold text-ink-300">
                视觉画风{currentStyle ? ` · 当前：${currentStyle.name}` : " · 未选择"}
              </h4>
              <button
                type="button"
                onClick={() => onStyleMoreOpen(true)}
                className="f2-focus flex items-center gap-0.5 rounded px-1 text-micro text-ink-500 transition-colors hover:text-ember-300"
              >
                更多 <ArrowRight size={12} />
              </button>
            </div>
            {/* 视觉画风卡片墙：带预览的大卡平铺，选中高亮 */}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
              {STYLE_LIBRARY.slice(0, 6).map((s) => (
                <StyleCard
                  key={s.key}
                  style={s}
                  active={s.key === (cfg.style_key ?? "")}
                  onPick={() => onPickStyle(s)}
                />
              ))}
            </div>
          </div>
        </div>
      </section>

      <Modal open={styleMoreOpen} title="风格库" size="lg" onClose={() => onStyleMoreOpen(false)}>
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-1">
            {STYLE_CATEGORIES.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => onStyleCat(c)}
                className={[
                  "f2-focus rounded-md px-2 py-1 text-micro transition-colors",
                  styleCat === c ? "bg-ember-500/10 text-ember-200" : "bg-ink-950/40 text-ink-400 hover:text-ink-200",
                ].join(" ")}
              >
                {c}
              </button>
            ))}
            <span className="ml-auto text-micro text-ink-500">共 {listedStyles.length} 种</span>
          </div>
          <div className="grid max-h-[440px] grid-cols-7 gap-2 overflow-y-auto pr-1">
            {listedStyles.map((s) => (
              <StyleCard key={s.key} style={s} active={s.key === (cfg.style_key ?? "")} onPick={() => onPickStyle(s)} />
            ))}
          </div>
        </div>
      </Modal>
    </>
  );
}