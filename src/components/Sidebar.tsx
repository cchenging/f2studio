import { BookOpen, FolderKanban, LibraryBig, ListTodo, PackageOpen, Settings, Wand2 } from "lucide-react";
import { cn } from "../lib/utils";
import type { Scope } from "../lib/scope";
import type { WorkspaceKey } from "../store";
import { isWorkspaceVisible, type TeamRolePref } from "../lib/teamRole";

/**
 * 全局导航（6 项，平铺）。
 *
 * 顺序：首页 → 项目 → 资产库 → 任务 → 技能包 → 设置。
 * 制作流程不再占侧栏：进入项目后由内容区顶部的流程条承载（见 components/FlowTabs.tsx），
 * 于是侧栏只留「跨项目」的能力入口。
 *
 * 版式：窄栏（96px）。只留图标 + 短标签，不放账号/余额等演示入口与重复说明。
 */
export const WORKSPACES: {
  key: WorkspaceKey;
  label: string;
  hint: string;
  scope: Scope | "global";
  icon: typeof FolderKanban;
}[] = [
  { key: "projects", label: "首页", hint: "一句话立项", scope: "global", icon: FolderKanban },
  { key: "projects-list", label: "项目", hint: "项目墙与回收站", scope: "global", icon: LibraryBig },
  { key: "art", label: "资产库", hint: "场景与道具参考图", scope: "project", icon: PackageOpen },
  { key: "jobs", label: "任务", hint: "渲染队列", scope: "episode", icon: ListTodo },
  { key: "skills", label: "技能包", hint: "可复用创作能力", scope: "global", icon: Wand2 },
  { key: "settings", label: "设置", hint: "模型配置与密钥", scope: "global", icon: Settings },
];

export function Sidebar({
  active,
  onChange,
  locks,
  rolePref,
}: {
  active: WorkspaceKey;
  onChange: (k: WorkspaceKey) => void;
  /**
   * 阶段锁定表：workspace → 锁定原因。锁住的入口仍可点击（由 App 的守卫统一
   * toast 说明并跳到该去的阶段），这里只把它画成「不可进入」的样子。
   */
  locks?: Partial<Record<WorkspaceKey, string>>;
  /** NF-13 团队角色视图：按角色隐藏不关心的入口（设置永远保留，便于切回） */
  rolePref?: TeamRolePref | null;
}) {
  const items = WORKSPACES.filter((w) => w.key === "settings" || isWorkspaceVisible(rolePref ?? null, w.key));
  return (
    // 竖向活动栏：总宽 88（≤96，不挤压内容区）。每项图标在上、文字在下，共用一条竖轴。
    <div className="w-[88px] shrink-0 py-2 pl-1 pr-1">
      <nav className="f2-sidebar-float flex h-full flex-col overflow-hidden rounded-card">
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

      </nav>
    </div>
  );
}
