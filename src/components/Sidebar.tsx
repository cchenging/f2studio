import { BookOpen, Clapperboard, FolderKanban, Image, Layers, ListVideo, PenLine, Settings, Sparkles, Wand2 } from "lucide-react";
import { cn } from "../lib/utils";
import type { Scope } from "../lib/scope";
import type { WorkspaceKey } from "../store";

/**
 * 导航表：顺序即「先筹备、再写作、再生产、最后合成」的工作流顺序。
 * scope 决定顶栏是否启用剧集选择器，也决定页面标题怎么表达作用域。
 */
export const WORKSPACES: { key: WorkspaceKey; label: string; hint: string; scope: Scope | "global"; icon: typeof FolderKanban }[] = [
  { key: "projects", label: "项目", hint: "工程与剧集管理", scope: "global", icon: FolderKanban },
  { key: "prep", label: "筹备", hint: "选题 / 设定 / 分集规划（项目级）", scope: "project", icon: Wand2 },
  { key: "script", label: "剧本", hint: "本集大纲与正文", scope: "episode", icon: PenLine },
  { key: "storyboard", label: "分镜", hint: "本集镜头与提示词", scope: "episode", icon: Layers },
  { key: "assets", label: "资产", hint: "项目级角色 / 场景 / 道具", scope: "project", icon: Image },
  { key: "jobs", label: "生成", hint: "本集出图与生视频记录", scope: "episode", icon: Sparkles },
  { key: "compose", label: "成片", hint: "本集配音字幕与合成", scope: "episode", icon: Clapperboard },
  { key: "skills", label: "技能包", hint: "各阶段注入的提示词", scope: "global", icon: BookOpen },
  { key: "settings", label: "设置", hint: "模型通道与密钥", scope: "global", icon: Settings },
];

const SCOPE_TAG: Record<string, string> = {
  project: "项目级",
  episode: "剧集级",
  global: "",
};

export function Sidebar({ active, onChange }: { active: WorkspaceKey; onChange: (k: WorkspaceKey) => void }) {
  return (
    <nav className="flex h-full w-[212px] shrink-0 flex-col border-r border-ink-800 bg-ink-900/60">
      <div className="flex items-center gap-2.5 px-4 pt-4 pb-3">
        <div className="flex h-8 w-8 items-center justify-center rounded-md bg-ember-500 text-[13px] font-bold text-ink-950">
          F2
        </div>
        <div className="leading-tight">
          <div className="text-[13px] font-semibold tracking-tight text-ink-100">F2Studio</div>
          <div className="text-[11.5px] uppercase tracking-[0.12em] text-ink-500">frame flow</div>
        </div>
      </div>

      <div className="flex-1 space-y-0.5 overflow-y-auto px-2 py-1">
        {WORKSPACES.map((w) => {
          const Icon = w.icon;
          const on = active === w.key;
          const tag = SCOPE_TAG[w.scope] ?? "";
          return (
            <button
              key={w.key}
              onClick={() => onChange(w.key)}
              title={tag ? `${w.hint} · ${tag}` : w.hint}
              className={cn(
                "f2-focus group flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left transition-colors",
                on ? "bg-ink-800 text-ink-100" : "text-ink-400 hover:bg-ink-850 hover:text-ink-200",
              )}
            >
              <Icon size={15} className={on ? "text-ember-400" : "text-ink-500 group-hover:text-ink-300"} strokeWidth={1.8} />
              <span className="text-[13px] font-medium">{w.label}</span>
              {on ? <span className="ml-auto h-1 w-1 rounded-full bg-ember-500" /> : null}
            </button>
          );
        })}
      </div>

      <div className="border-t border-ink-800 px-3 py-2.5">
        <div className="flex items-center gap-1.5 text-[12px] text-ink-500">
          <ListVideo size={12} />
          <span>v0.1.0 · 本地单机</span>
        </div>
      </div>
    </nav>
  );
}