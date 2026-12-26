import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Lock, UserRoundCog } from "lucide-react";
import { cn } from "../lib/utils";
import type { WorkspaceKey } from "../store";
import type { FlowFacts, FlowStepKey } from "../lib/flow";
import { isFlowTabVisible, type TeamRolePref } from "../lib/teamRole";
import { DEMO_STEPS, type DemoSeedResult } from "../lib/demoStarter";

/**
 * 项目内流程条（复刻 aid-studio v10 的 create-workflow 滑轨式步骤条）。
 *
 * 源码依据（F:\MarvisAI\_refs\aid-studio-src\frontend\web）：
 *   components/create/create-flow-shell/CreateFlowStepStrip.tsx
 *     结构 = nav.create-workflow > div.create-workflow__scroll.flow-rail > span.flow-rail__thumb + button.flow-step
 *     状态 = active / locked / done / open；done 显示勾，生成中显示环（本地无生成态，只保留勾与锁）
 *     thumb 位置 = useLayoutEffect 量当前步骤的 offsetLeft / offsetWidth，写进 --flow-tx / --flow-tw
 *   assets/css/v10/flow.css
 *     轨道 padding 4px、gap 4px、圆角 14px、inset hair；按钮高 34px、padding 0 18px、圆角 10px、
 *     13px/500、letter-spacing .02em；thumb 用 --v10-primary(#f1f2f4) 底、on-thumb(#0f1012) 字，
 *     位移过渡 .5s var(--v10-spring)
 *   assets/css/v10/tokens.css
 *     轨道 #141518、thumb #f1f2f4、thumb 字 #0f1012、锁定色 #8b8e98、hover rgba(255,255,255,.05)
 *
 * 落到本项目的取舍：
 *   1. 圆角按全站纪律收敛（轨道 10px / 按钮 7px），色值仍用本项目的黑白反相强调（选中=白底黑字）；
 *   2. 完成态勾点用全站唯一彩色（状态绿 #679a67），与阶段点口径一致；
 *   3. 业务口径一律沿用 lib/flow.ts 的 locks / stepStates，组件内不重算；
 *   4. 资产库（art）是产物查询库，不进流程条（activeFlowTab 返回 null）。
 */
export type FlowTabKey = "config" | "script" | "assets" | "storyboard" | "final";

interface TabDef {
  key: FlowTabKey;
  label: string;
  /** 点击后落到哪个工作区（沿用既有 key，不改路由） */
  ws: WorkspaceKey;
  /** 对应 deriveFlow 的阶段，用于状态与锁定判定 */
  step?: FlowStepKey;
}

/**
 * 顺向 5 步（PRD v2.0 §2.3）：项目设定 → 剧本创作 → 角色与场景 → 分镜制作 → 合成出片。
 *
 * 2026-12-17 由 7 步合并：原来独立的「项目配置」并入第 1 步「项目设定」（原「制片筹划」）；
 * 「视频生成」与「音画同步」不再是流程条上的独立一步 —— 生视频归第 4 步「分镜制作」（shoot 工作区），
 * 合成与审片归第 5 步「合成出片」（compose 工作区），流程条只保留 5 个格。
 *
 * 2026-12-24 P0 菜单命名统一：制片筹划 → 项目设定、资产筹备 → 角色与场景、
 * 分镜摄制 → 分镜制作、成片审片 → 合成出片。只改文案，key / ws / step 映射一律不动。
 */
export const FLOW_TABS: TabDef[] = [
  { key: "config", label: "项目设定", ws: "writing", step: "writing" },
  { key: "script", label: "剧本创作", ws: "writing", step: "writing" },
  { key: "assets", label: "角色与场景", ws: "casting", step: "casting" },
  { key: "storyboard", label: "分镜制作", ws: "storyboard", step: "storyboard" },
  { key: "final", label: "合成出片", ws: "compose", step: "compose" },
];

/** 当前工作区 + 二级焦点 → 应该点亮哪个标签 */
export function activeFlowTab(ws: WorkspaceKey, focus: FlowTabKey | null): FlowTabKey | null {
  switch (ws) {
    case "writing":
      return focus === "config" ? "config" : "script";
    case "casting":
      return "assets";
    // 资产库是产物查询库，不属于制作流程：进资产库不点亮任何流程标签，流程条也就不渲染
    case "art":
      return null;
    case "storyboard":
      return "storyboard";
    // 生视频属于第 4 步「分镜制作」，进入 shoot 工作区时仍点亮分镜制作
    case "shoot":
      return "storyboard";
    // 合成与审片同属第 5 步「合成出片」
    case "compose":
      return "final";
    default:
      return null;
  }
}

/** 侧栏 key → 默认流程焦点（从侧栏直接进来时用） */
export function defaultFocusOf(ws: WorkspaceKey): FlowTabKey | null {
  switch (ws) {
    case "writing":
      return "script";
    case "casting":
      return "assets";
    case "art":
      return null;
    case "storyboard":
      return "storyboard";
    case "shoot":
      return "storyboard";
    case "compose":
      return "final";
    default:
      return null;
  }
}

type StepState = "done" | "doing" | "todo";

/** 各阶段完成口径与顶栏五段进度一致，只认真实数据 */
function stepStates(f: FlowFacts): Record<FlowStepKey, StepState> {
  const picked = f.imageOk > 0 || f.videoOk > 0 || f.audioOk > 0;
  const shotDone = f.shotTotal > 0 && f.imageOk >= f.shotTotal && f.videoOk >= f.shotTotal && f.audioOk >= f.shotTotal;
  return {
    writing: f.hasScript ? "done" : "todo",
    casting: f.shotTotal > 0 && f.castReady >= f.shotTotal ? "done" : f.castReady > 0 ? "doing" : "todo",
    storyboard: f.shotTotal > 0 ? "done" : f.hasScript ? "doing" : "todo",
    shoot: shotDone ? "done" : picked ? "doing" : "todo",
    compose: f.hasCompose ? "done" : f.canCompose > 0 ? "doing" : "todo",
  };
}

/** 步骤圆勾（aid flow-step__check 同构：实心圆 + 描边勾） */
function CheckMark() {
  return (
    <svg className="f2-flow-step__check" viewBox="0 0 20 20" aria-hidden="true">
      <circle cx="10" cy="10" r="9" fill="currentColor" />
      <path d="m5.2 10.1 3.1 3.2 6.5-6.6" fill="none" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function FlowTabs({
  ws,
  focus,
  facts,
  locks,
  onPick,
  onGoto,
  right,
  children,
  rolePref,
  demoSeed,
}: {
  ws: WorkspaceKey;
  focus: FlowTabKey | null;
  facts: FlowFacts;
  locks: Partial<Record<WorkspaceKey, string>>;
  /** 点标签：由 App 统一走阶段守卫（锁住会 toast 并带回该去的那一步） */
  onPick: (tab: TabDef) => void;
  /** 角色与场景的二级切换用（当前流程条不做二级，保留签名不改调用方） */
  onGoto?: (ws: WorkspaceKey) => void;
  /** 同行右侧的紧凑控件（剧集选择 / 刷新） */
  right?: ReactNode;
  /** 阶段回填条（FlowBanner）作为卡片最后一行嵌进来 */
  children?: ReactNode;
  /** NF-13 团队角色视图：按角色过滤可见流程标签（空列表 = 全流程，不过滤） */
  rolePref?: TeamRolePref | null;
  /** NF-12 新手三分钟样片：本次会话刚载入的示例项目（有值时流程条下显示四步跟点） */
  demoSeed?: DemoSeedResult | null;
}) {
  const tabs = FLOW_TABS.filter((t) => isFlowTabVisible(rolePref ?? null, t.key));
  const roleFilterOn = Boolean(rolePref && rolePref.visible_flow_tabs.length > 0);
  const activeTab = activeFlowTab(ws, focus);
  const states = stepStates(facts);
  const railRef = useRef<HTMLDivElement>(null);
  const [thumb, setThumb] = useState({ x: 0, w: 0 });
  const locksKey = FLOW_TABS.map((t) => locks[t.ws] ?? "").join("|");

  useLayoutEffect(() => {
    const rail = railRef.current;
    if (!rail) return;
    const measure = () => {
      if (!rail.isConnected) return;
      const el = rail.querySelector<HTMLElement>('[data-active="1"]');
      if (!el) return;
      setThumb({ x: el.offsetLeft, w: el.offsetWidth });
    };
    measure();
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    ro?.observe(rail);
    rail.querySelectorAll<HTMLElement>(".f2-flow-step").forEach((n) => ro?.observe(n));
    return () => ro?.disconnect();
  }, [activeTab, locksKey, facts.hasScript, facts.shotTotal]);

  return (
    <div className="f2-glass-bar shrink-0 rounded-card bg-ink-850">
      {/* 首行固定高度：右侧控件（剧集选择 / 刷新 / 任务胶囊）在各页数量不同，不加最小高度会让流程条高度随页面变（切 tab 跳） */}
      <div className="flex min-h-[46px] items-center gap-2 px-2 py-1.5">
        <div className="f2-flow-rail" ref={railRef} role="tablist" aria-label="创作流程">
          <span
            className="f2-flow-rail__thumb"
            aria-hidden="true"
            style={{ "--tx": `${thumb.x}px`, "--tw": `${thumb.w}px` } as CSSProperties}
          />
          {tabs.map((t) => {
            const on = activeTab === t.key;
            const state = t.step ? states[t.step] : "todo";
            // 项目配置是项目级入口，不跟随「还没有剧集」的上游锁
            const lock = t.key === "config" ? "" : t.step ? (locks[t.ws] ?? "") : "";
            const railState = on ? "active" : lock ? "locked" : state === "done" ? "done" : "open";
            return (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={on}
                data-state={railState}
                data-active={on ? "1" : undefined}
                onClick={() => onPick(t)}
                title={lock ? `锁住：${lock}` : t.label}
                className="f2-flow-step f2-focus"
              >
                {lock ? <Lock size={12} className="mr-1.5 shrink-0 opacity-70" strokeWidth={1.8} /> : null}
                <span className="f2-flow-step__mark" aria-hidden="true">
                  <CheckMark />
                </span>
                <span className="f2-flow-step__label">{t.label}</span>
              </button>
            );
          })}
        </div>
        {/* 固定 h-8：右侧控件（剧集选择 / 刷新 / 胶囊）有无都不改变流程条高度，切 tab 不跳 */}
        {right ? <div className="flex h-8 shrink-0 items-center gap-1.5">{right}</div> : null}
        {/* NF-13 角色视图过滤态：明示「只显示该角色的步骤」，点一下去设置里换角色 */}
        {roleFilterOn ? (
          <button
            type="button"
            title="当前按团队角色过滤：点一下到「设置 → 团队角色」切换"
            onClick={() => window.dispatchEvent(new CustomEvent("f2-goto", { detail: "settings" }))}
            className="f2-focus flex h-6 shrink-0 items-center gap-1 rounded-tag bg-ink-800 px-2 text-micro text-ink-400 transition-colors hover:text-ink-100"
          >
            <UserRoundCog size={12} strokeWidth={1.5} />
            {(rolePref && rolePref.role === "writer" ? "编剧" : rolePref && rolePref.role === "director" ? "导演" : "角色") + "视图"}
          </button>
        ) : null}
      </div>

      {/* NF-12 新手三分钟样片跟点：刚载入示例项目时在流程条下显示四步（写剧本 → 定人物 → 拆镜头 → 出片） */}
      {demoSeed && demoSeed.ok ? (
        <div className="flex flex-wrap items-center gap-1.5 border-t border-ink-800 px-2 py-1.5">
          <span className="text-micro text-ink-500">新手样片跟点：</span>
          {DEMO_STEPS.map((s, i) => (
            <button
              key={s.step}
              type="button"
              title={s.hint}
              onClick={() => onGoto?.(s.step as WorkspaceKey)}
              className="f2-focus inline-flex items-center gap-1 rounded-tag bg-ink-850 px-2 py-0.5 text-micro text-ink-300 transition-colors hover:bg-ink-800 hover:text-ink-100"
            >
              <span className="font-mono text-ink-500">{i + 1}</span>
              {s.label}
            </button>
          ))}
          <span className="text-micro text-ink-600">（{String(demoSeed.title ?? "")} · 1 集 3 镜）</span>
        </div>
      ) : null}

      {/* 阶段回填条：给一个最小高度，避免有的页面有提示、有的没有导致流程条整体高度变化（切 tab 会跳） */}
      {children ? <div className="min-h-[40px]">{children}</div> : null}
    </div>
  );
}