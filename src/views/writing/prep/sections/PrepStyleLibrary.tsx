/**
 * 立项与设定页 · 右栏「我的风格库」（对齐 aid：当前风格 + 精选风格库七列 + 更多）。
 */
import { ArrowRight } from "lucide-react";
import { Modal } from "../../../../components/ui";
import { StyleCard } from "../../../../components/writing/parts";
import { STYLE_CATEGORIES, STYLE_LIBRARY, styleThumb, type ProjectConfig, type StylePreset } from "../../../../lib/writing/shared";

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
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3">
          <div className="space-y-2">
            <h4 className="text-micro font-semibold text-ink-300">我的风格库</h4>
            <div className="grid grid-cols-7 gap-2">
              {currentStyle ? (
                <div
                  className="relative aspect-[3/4] w-full overflow-hidden rounded-md bg-ember-500/15 ring-0"
                  style={{ background: currentStyle.from }}
                  title={currentStyle.name}
                >
                  {styleThumb(currentStyle.key) ? (
                    <img
                      src={styleThumb(currentStyle.key)}
                      alt={currentStyle.name}
                      className="absolute inset-0 h-full w-full object-cover"
                    />
                  ) : null}
                  <span className="absolute left-1 top-1 rounded bg-ember-500 px-1 text-micro leading-4 text-ink-950">
                    当前风格
                  </span>
                  <span className="absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-black/70 to-transparent px-1 pb-1 pt-3 text-micro leading-4 text-ink-100">
                    {currentStyle.name}
                  </span>
                </div>
              ) : (
                <div className="flex aspect-[3/4] w-full items-center justify-center rounded-md text-center text-micro leading-4 text-ink-500 bg-ink-850">
                  未选择
                </div>
              )}
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h4 className="text-micro font-semibold text-ink-300">视觉画风（选一张定全局画风）</h4>
              <button
                type="button"
                onClick={() => onStyleMoreOpen(true)}
                className="f2-focus flex items-center gap-0.5 rounded px-1 text-micro text-ink-500 transition-colors hover:text-ember-300"
              >
                更多 <ArrowRight size={12} />
              </button>
            </div>
            {/* PRD 页面 2「中部视觉画风大图卡片墙」：6 张带预览的大卡平铺，选中高亮 */}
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