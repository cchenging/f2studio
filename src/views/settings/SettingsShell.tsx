/**
 * 设置页外壳（spec §2/§3）：**覆盖式全屏面板**（弹出窗口语义）。
 * 进入设置后固定覆盖层接管整个窗口内容区（含遮罩语义：aria-modal + 不透明底），
 * 应用侧栏与顶部流程条都被盖住；右上角 X / Esc 关闭并回到进入前的页面。
 *
 * 2027-01-01 全站风格统一：外壳几何与全局 App 完全对齐 ——
 *   顶栏 36px + 左侧 88px 窄导航（图标 20 + text-micro 短标签 + 左侧 2px ember 选中条）
 *   + 右侧 pt-2 8px / pr-3 / f2-home-wrap / PageHead（20/600 + 标题下 14px）。
 * 只改布局/外壳/宽度/字号，五个面板常驻挂载、切组不丢状态，功能逻辑不变。
 * 2027-01-01 技能中心整合：原「岗位技能」(crew) 分组已移除，统一并入独立技能中心页。
 *
 * 分组状态存 localStorage["f2studio.settings.tab"]，默认 model；
 * 分组标题 11px ink-500、上 24 下 8 由各面板自己负责。
 */
import { useEffect, useState } from "react";
import { BookMarked, HardDrive, Info, SlidersHorizontal, UserRoundCog, X } from "lucide-react";
import { cn } from "../../lib/utils";
import { PageHead } from "../../components/ui";
import { AboutPanel } from "./panels/AboutPanel";
import { GlossaryPanel } from "./panels/GlossaryPanel";
import { ModelPanel } from "./panels/ModelPanel";
import { StoragePanel } from "./panels/StoragePanel";
import { TeamRolePanel } from "./panels/TeamRolePanel";
import type { SettingsApi } from "./useSettings";

const TAB_KEY = "f2studio.settings.tab";
type Tab = "model" | "role" | "glossary" | "storage" | "about";

const TABS: { key: Tab; label: string; icon: typeof SlidersHorizontal }[] = [
  { key: "model", label: "模型配置", icon: SlidersHorizontal },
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
      {/* 顶栏：与全局 TitleBar 同高 36px，data-tauri-drag-region 拖动整个应用窗口；右上角 X 关闭（18px / 1.5 stroke） */}
      <div
        data-tauri-drag-region
        className="relative z-20 flex h-9 shrink-0 items-center gap-2 bg-ink-950/60 pl-3 pr-0 select-none"
      >
        <span className="pointer-events-none text-micro leading-4 text-ink-500">Esc 或右上角关闭，回到进入前的页面</span>
        <button
          type="button"
          onMouseDown={(e) => e.stopPropagation()}
          onClick={onClose}
          title="关闭设置（Esc）"
          aria-label="关闭设置"
          className="f2-focus ml-auto grid h-9 w-9 shrink-0 place-items-center text-ink-400 transition-colors hover:bg-ink-800 hover:text-ink-100"
        >
          <X size={18} strokeWidth={1.5} />
        </button>
      </div>

      {/* 主体：88px 窄导航（与全局 Sidebar 同构）+ 右侧统一页壳 */}
      <div className="flex min-h-0 flex-1">
        <div className="w-[88px] shrink-0 py-2 pl-1 pr-1">
          <nav className="f2-sidebar-float flex h-full flex-col gap-2 overflow-y-auto rounded-card p-1" aria-label="设置分组">
            {TABS.map((t) => {
              const Icon = t.icon;
              const on = tab === t.key;
              return (
                <button
                  key={t.key}
                  onClick={() => pick(t.key)}
                  aria-current={on ? "page" : undefined}
                  className={cn(
                    "f2-focus relative flex h-14 w-full flex-col items-center justify-center gap-1 rounded-ctl transition-colors",
                    on ? "bg-ink-800 text-ink-100" : "text-ink-500 hover:bg-ink-850/60 hover:text-ink-300",
                  )}
                >
                  {/* 选中态：左侧 2px ember 指示条，与全局活动栏同一套语言 */}
                  {on ? (
                    <span className="absolute left-0 top-1/2 h-6 w-0.5 -translate-y-1/2 rounded-full bg-ember-500" />
                  ) : null}
                  <Icon size={20} strokeWidth={1.5} className="shrink-0" />
                  <span className="max-w-full truncate text-micro leading-4">{t.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="flex min-w-0 flex-1 flex-col pb-3 pr-3 pt-2">
          <div className="f2-home-wrap flex min-h-0 flex-1 flex-col">
            {/* 标题区也可拖动窗口（与顶栏同一套 Tauri drag region，不影响下方各 tab 内容） */}
            <div data-tauri-drag-region className="select-none">
              <PageHead title="设置" />
            </div>
            <div className="f2-thin-scroll min-h-0 min-w-0 flex-1 overflow-y-auto">
              <div className="mx-auto w-full max-w-[1240px] pb-2">
                {pane("model", <ModelPanel s={s} />)}
                {pane("role", <TeamRolePanel />)}
                {pane("glossary", <GlossaryPanel />)}
                {pane("storage", <StoragePanel s={s} />)}
                {pane("about", <AboutPanel s={s} />)}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
