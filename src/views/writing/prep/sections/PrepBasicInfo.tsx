/**
 * 立项与设定页 · 左栏「基本信息」（对齐 aid 项目配置页：324px 窄栏 + 40px 标题条）。
 */
import { Input } from "../../../../components/ui";
import { CfgChips } from "../../../../components/writing/parts";
import {
  ASPECT_RATIOS,
  CREATION_MODES,
  MODEL_STRATEGIES,
  SCRIPT_TYPES,
  WORK_TYPES,
  ratioBox,
  type ProjectConfig,
} from "../../../../lib/writing/shared";

export function PrepBasicInfo({
  cfg,
  nameDraft,
  noProvider,
  onNameChange,
  onSaveName,
  onSaveCfg,
}: {
  cfg: ProjectConfig;
  nameDraft: string;
  noProvider: boolean;
  onNameChange: (v: string) => void;
  onSaveName: () => void;
  onSaveCfg: (patch: Partial<ProjectConfig>) => void;
}) {
  return (
    <aside className="f2-panel sticky top-0 flex max-h-[calc(100vh-210px)] min-h-0 min-w-0 flex-col overflow-hidden">
      <div className="f2-panel-head flex h-10 shrink-0 items-center gap-2 px-3">
        <span className="truncate text-body font-semibold text-ink-100">基本信息</span>
      </div>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-3 py-3">
        <section className="space-y-2">
          <h3 className="text-micro font-medium text-ink-400">选择作品类型</h3>
          <div className="flex gap-2">
            {WORK_TYPES.map((v) => {
              const active = (cfg.work_type ?? "连续剧") === v;
              return (
                <button
                  key={v}
                  type="button"
                  onClick={() => onSaveCfg({ work_type: v })}
                  className={[
                    "f2-focus flex-1 rounded-md px-2 py-1 text-micro transition-colors",
                    active ? "bg-ember-500/10 text-ember-200" : "bg-ink-950/40 text-ink-400 hover:text-ink-200",
                  ].join(" ")}
                >
                  {v}
                </button>
              );
            })}
          </div>
        </section>

        <section className="space-y-2">
          <h3 className="text-micro font-medium text-ink-400">作品名称</h3>
          <div className="relative">
            <Input
              className="h-8 pr-12 text-micro"
              maxLength={25}
              value={nameDraft}
              onChange={(e) => onNameChange(e.target.value)}
              onBlur={() => onSaveName()}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  onSaveName();
                }
              }}
              placeholder="给作品起个名字"
            />
            <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-micro text-ink-500">
              {nameDraft.length}/25
            </span>
          </div>
        </section>

        <section className="space-y-2">
          <h3 className="text-micro font-medium text-ink-400">选择视频比例</h3>
          <div className="grid grid-cols-3 gap-2">
            {ASPECT_RATIOS.map((r) => {
              const active = (cfg.aspect_ratio ?? "9:16") === r.value;
              const box = ratioBox(r.value);
              return (
                <button
                  key={r.value}
                  type="button"
                  onClick={() => onSaveCfg({ aspect_ratio: r.value })}
                  className={[
                    "f2-focus flex flex-col items-center gap-1 rounded-md px-1 py-2 text-micro transition-colors",
                    active ? "bg-ember-500/10 text-ember-200" : "bg-ink-950/40 text-ink-400 hover:text-ink-200",
                  ].join(" ")}
                >
                  <span className="flex h-5 items-center justify-center">
                    <span
                      className={["block rounded-tag", active ? "bg-ember-400" : "bg-ink-600"].join(" ")}
                      style={{ width: box.width, height: box.height }}
                    />
                  </span>
                  <span className="truncate">{r.label}</span>
                </button>
              );
            })}
          </div>
          <p className="text-micro leading-4 text-ink-500">生视频时按此比例提交，默认 9:16。</p>
        </section>

        <section className="space-y-2">
          <h3 className="text-micro font-medium text-ink-400">选择剧本类型</h3>
          <CfgChips options={SCRIPT_TYPES} value={cfg.script_type} onChange={(v) => onSaveCfg({ script_type: v })} />
        </section>

        <details className="rounded-md bg-ink-950/35 px-2 py-1.5">
          <summary className="cursor-pointer text-micro text-ink-400">高级设置：模型策略与创作模式</summary>
          <div className="space-y-4 pt-3">
            <section className="space-y-2">
              <h3 className="text-micro font-medium text-ink-400">模型策略</h3>
              <CfgChips
                options={MODEL_STRATEGIES}
                value={cfg.model_strategy}
                onChange={(v) => onSaveCfg({ model_strategy: v })}
              />
              <p className="text-micro leading-4 text-ink-500">自动制作偏重质量或速度；具体模型在「设置 → 模型配置」里选。</p>
              {noProvider ? (
                <p className="text-micro leading-4 text-ink-500">还没有可用的文字模型：到「设置」配置</p>
              ) : null}
            </section>

            <section className="space-y-2">
              <h3 className="text-micro font-medium text-ink-400">创作模式</h3>
              <CfgChips
                options={CREATION_MODES}
                value={cfg.creation_mode}
                onChange={(v) => onSaveCfg({ creation_mode: v })}
              />
              <p className="text-micro leading-4 text-ink-500">自动推进或逐步确认。</p>
            </section>
          </div>
        </details>
      </div>
    </aside>
  );
}
