/**
 * 设置页外壳（spec §2/§3）：**覆盖式全屏面板**（弹出窗口语义）。
 * 进入设置后固定覆盖层接管整个窗口内容区（含遮罩语义：aria-modal + 不透明底），
 * 应用侧栏与顶部流程条都被盖住；面板内部保留分组导航，右上角 X / Esc 关闭并回到进入前的页面。
 *
 * 分组状态存 localStorage["f2studio.settings.tab"]，默认 model；
 * 五个面板**常驻挂载**、只切可见性 —— 切组不会丢各面板内部状态。
 * 视觉口径：导航行高 32 / 行间 4 / 18px 图标 1.5 stroke / 图标盒 16 + gap 8；
 * 分组标题 11px ink-500、上 24 下 8；内容区 padding 24。
 */
import { useEffect, useState } from "react";
import { BookMarked, HardDrive, Info, SlidersHorizontal, UserRoundCog, Users, X } from "lucide-react";
import { cn } from "../../lib/utils";
import { AboutPanel } from "./panels/AboutPanel";
import { GlossaryPanel } from "./panels/GlossaryPanel";
import { CrewSkillPanel } from "./panels/CrewSkillPanel";
import { ModelPanel } from "./panels/ModelPanel";
import { StoragePanel } from "./panels/StoragePanel";
import { TeamRolePanel } from "./panels/TeamRolePanel";
import type { SettingsApi } from "./useSettings";

const TAB_KEY = "f2studio.settings.tab";
type Tab = "model" | "crew" | "role" | "glossary" | "storage" | "about";

const TABS: { key: Tab; label: string; icon: typeof Users }[] = [
  { key: "model", label: "模型通道", icon: SlidersHorizontal },
  { key: "crew", label: "岗位技能", icon: Users },
  { key: "role", label: "团队角色", icon: UserRoundCog },
  { key: "glossary", label: "项目词典", icon: BookMarked },
  { key: "storage", label: "存储与工程", icon: HardDrive },
  { key: "about", label: "关于", icon: Info },
];

const readTab = (): Tab => {
  try {
    const v = localStorage.getItem(TAB_KEY);
    return TABS.some((t) => t.key === v) ? (v as Tab) : "model";
  } catch {
    return "model";
  }
};

export function SettingsShell({ s, onClose }: { s: SettingsApi; onClose: () => void }) {
  const [tab, setTab] = useState<Tab>(readTab);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const pick = (next: Tab) => {
    setTab(next);
    try {
      localStorage.setItem(TAB_KEY, next);
    } catch {
      /* 存不住只影响下次进来停在哪，不影响功能 */
    }
  };

  /** 组内节奏 8px（组间 24 由各面板自己的 mt-6 负责） */
  const pane = (key: Tab, node: React.ReactNode) => (
    <div hidden={tab !== key} aria-hidden={tab !== key} className="flex flex-col gap-2 self-start">
      {node}
    </div>
  );

  return (
    // 固定覆盖层：铺满窗口、盖住侧栏与流程条；不透明底 = 遮罩语义
    <div
      className="fixed inset-0 z-[80] flex flex-col bg-ink-950"
      role="dialog"
      aria-modal="true"
      aria-label="设置"
    >
      {/* 顶栏：标题 + 关闭（X 18px / 1.5 stroke） */}
      <div className="flex h-12 shrink-0 items-center gap-3 border-b border-ink-800 px-6">
        <h1 className="text-title font-semibold tracking-tight text-ink-100">设置</h1>
        <span className="text-micro leading-4 text-ink-500">Esc 或右上角关闭，回到进入前的页面</span>
        <button
          onClick={onClose}
          title="关闭设置（Esc）"
          aria-label="关闭设置"
          className="f2-focus ml-auto grid h-6 w-6 shrink-0 place-items-center rounded-tag text-ink-400 transition-colors hover:bg-ink-800 hover:text-ink-100"
        >
          <X size={18} strokeWidth={1.5} />
        </button>
      </div>

      {/* 主体：左导航（shrink-0）+ 内容列（min-h-0 flex-1 overflow-y-auto，不加 self-start） */}
      <div className="flex min-h-0 flex-1 gap-6 px-6 pb-4 pt-4">
        <nav className="w-[200px] shrink-0 self-start" aria-label="设置分组">
          <div className="mb-2 px-2 text-micro leading-4 text-ink-500">分组</div>
        <div className="flex flex-col gap-1">
          {TABS.map((t) => {
            const Icon = t.icon;
            const on = tab === t.key;
            return (
              <button
                key={t.key}
                onClick={() => pick(t.key)}
                aria-current={on ? "page" : undefined}
                className={cn(
                  "f2-focus relative flex h-9 items-center gap-1 rounded-ctl px-2 text-body transition-colors",
                  on ? "bg-ink-800 text-ink-100" : "text-ink-400 hover:bg-ink-850/60 hover:text-ink-200",
                )}
              >
                {/* 选中态：左侧 2px ember 指示条，与全局活动栏同一套语言 */}
                {on ? (
                  <span className="absolute left-0 top-1/2 h-6 w-0.5 -translate-y-1/2 rounded-full bg-ember-500" />
                ) : null}
                <span className="flex w-4 shrink-0 items-center justify-center">
                  <Icon size={18} strokeWidth={1.5} />
                </span>
                <span className="leading-none">{t.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

        <div className="f2-thin-scroll min-h-0 min-w-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-[1240px] pb-2">
            {pane("model", <ModelPanel s={s} />)}
            {pane("crew", <CrewSkillPanel s={s} />)}
            {pane("role", <TeamRolePanel />)}
            {pane("glossary", <GlossaryPanel />)}
            {pane("storage", <StoragePanel s={s} />)}
            {pane("about", <AboutPanel s={s} />)}
          </div>
        </div>
      </div>
    </div>
  );
}
