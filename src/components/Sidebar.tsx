import { BookOpen, CornerUpLeft, FolderKanban, Image, LibraryBig, Settings, Sparkles, Wand2 } from "lucide-react";
import { cn } from "../lib/utils";
import type { Scope } from "../lib/scope";
import type { WorkspaceKey } from "../store";
import { isWorkspaceVisible, type TeamRolePref } from "../lib/teamRole";
import { toast } from "./ui";
import { MOCK_BALANCE, MOCK_USER } from "../views/home/mockHome";

/**
 * 全局导航（6 项，平铺）。
 *
 * 顺序：首页 → 项目 → 资产库 → 任务 → 技能包 → 设置。
 * 制作流程不再占侧栏：进入项目后由内容区顶部的流程条承载（见 components/FlowTabs.tsx），
 * 于是侧栏只留「跨项目」的能力入口。
 *
 * 版式：窄栏（96px）。不放产品名、不放作用域标签、不放账号副文本、不放余额与充值文案 ——
 * 只留图标 + 短标签 + 一个无文字的头像入口。作用域（项目级 / 剧集级）已在各页内容区表达，
 * 侧栏再写一遍是噪声。
 */
export const WORKSPACES: {
  key: WorkspaceKey;
  label: string;
  hint: string;
  scope: Scope | "global";
  icon: typeof FolderKanban;
}[] = [
  { key: "projects", label: "首页", hint: "首页：一句话立项 + 模板 + 案例广场", scope: "global", icon: FolderKanban },
  // 2026-12-29 导航重构：项目独立菜单（项目墙 + 回收站 + 新手样片 + 0 项目空态）
  { key: "projects-list", label: "项目", hint: "项目：项目墙 / 回收站 / 新手样片", scope: "global", icon: LibraryBig },
  { key: "art", label: "资产库", hint: "资产库：场景与道具参考图", scope: "project", icon: Image },
  { key: "jobs", label: "任务", hint: "任务：渲染队列 / 台账 / 变更留痕", scope: "episode", icon: Sparkles },
  { key: "skills", label: "技能包", hint: "技能包：可复用的创作能力与团队技能包", scope: "global", icon: Wand2 },
  { key: "settings", label: "设置", hint: "设置：模型通道与密钥", scope: "global", icon: Settings },
];

export function Sidebar({
  active,
  onChange,
  locks,
  rolePref,
  backToProject,
}: {
  active: WorkspaceKey;
  onChange: (k: WorkspaceKey) => void;
  /**
   * 阶段锁定表：workspace → 锁定原因。锁住的入口仍可点击（由 App 的守卫统一
   * toast 说明并跳到该去的阶段），这里只把它画成「不可进入」的样子。
   */
  /** 2026-12-28 用户拍板 B：项目开着时传入，侧栏顶部出现「← 项目」直达按钮 */
  backToProject?: () => void;
  locks?: Partial<Record<WorkspaceKey, string>>;
  /** NF-13 团队角色视图：按角色隐藏不关心的入口（设置永远保留，便于切回） */
  rolePref?: TeamRolePref | null;
}) {
  const items = WORKSPACES.filter((w) => w.key === "settings" || isWorkspaceVisible(rolePref ?? null, w.key));
  return (
    // 竖向活动栏：总宽 88（≤96，不挤压内容区）。每项图标在上、文字在下，共用一条竖轴。
    <div className="w-[88px] shrink-0 py-2 pl-1 pr-1">
      <nav className="f2-sidebar-float flex h-full flex-col overflow-hidden rounded-card">
        {/* 产品名：纯文字，不用图标块也不用渐变 */}
        <div className="shrink-0 px-2 pb-2 pt-3 text-center text-body font-semibold tracking-tight text-ink-200">
          F2Studio
        </div>
        {/* 2026-12-28 用户拍板 B：项目开着时，侧栏顶部多一项「← 项目」直达原工位，
            切去任何菜单（资产库/任务/技能包/首页/设置）都能一键回项目，不用重新点项目卡 */}
        {backToProject ? (
          <button
            type="button"
            onClick={backToProject}
            title="回到刚才的项目工位（项目上下文一直开着）"
            className="f2-focus mx-1 mb-1 flex h-9 shrink-0 items-center justify-center gap-1 rounded-ctl bg-ink-800/70 text-micro text-ink-200 transition-colors hover:bg-ink-800 hover:text-ink-100"
          >
            <CornerUpLeft size={14} strokeWidth={1.5} /> 项目
          </button>
        ) : null}

        <div className="flex-1 space-y-2 overflow-y-auto px-1 pb-1">
          {items.map((w) => {
            const Icon = w.icon;
            const on = active === w.key;
            const lockReason = locks?.[w.key] ?? "";
            const locked = Boolean(lockReason) && !on;
            return (
              <button
                key={w.key}
                onClick={() => onChange(w.key)}
                title={locked ? `已锁定：${lockReason}` : w.hint}
                aria-current={on ? "page" : undefined}
                className={cn(
                  "f2-focus relative flex h-14 w-full flex-col items-center justify-center gap-1 rounded-ctl transition-colors",
                  on ? "bg-ink-800 text-ink-100" : "text-ink-500",
                  locked ? "opacity-60" : "hover:bg-ink-850/60 hover:text-ink-300",
                )}
              >
                {/* 选中态：左侧 2px ember 指示条；未选中只换文字与图标色 */}
                {on ? (
                  <span className="absolute left-0 top-1/2 h-6 w-0.5 -translate-y-1/2 rounded-full bg-ember-500" />
                ) : null}
                <Icon size={20} strokeWidth={1.5} className="shrink-0" />
                <span className="max-w-full truncate text-micro leading-4">{w.label}</span>
              </button>
            );
          })}
        </div>

        {/* 底部只留一个无文字的头像入口；余额与充值文案是噪声，已去掉 */}
        <div className="flex shrink-0 items-center justify-center px-2 py-2">
          <button
            type="button"
            onClick={() => toast({ text: `账号设置暂未开放（本地单机 · ${MOCK_USER.handle}），漫点余额 ${MOCK_BALANCE.points}`, tone: "info" })}
            title={`${MOCK_USER.name} · ${MOCK_USER.status} · 漫点 ${MOCK_BALANCE.points}`}
            className="f2-focus grid h-6 w-6 shrink-0 place-items-center rounded-full bg-ink-700 text-micro font-semibold text-ink-100 transition-colors hover:bg-ink-800"
          >
            {MOCK_USER.initial}
          </button>
        </div>
      </nav>
    </div>
  );
}
