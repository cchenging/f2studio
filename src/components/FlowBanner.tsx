/**
 * 阶段回填条（结果回填的唯一 UI 落点）。
 *
 * 为什么做成一条通栏而不是每个页面各写一个：
 *   - 四步流程的「上游产物 → 下游动作」关系是全站一致的，散在五个视图里必然走形；
 *   - 这条只读 App 已经算好的 plan.stats（不额外请求），切换页面时天然同步；
 *   - 它同时承担「下一步去哪儿」的导航职责，于是阶段限制既能在侧栏拦住，
 *     也能在页面里主动指路，不需要用户自己猜顺序。
 *
 * 样式遵循全站主次收口口径：默认态只有描边，不出现第二块实心强调块。
 */

import { AlertTriangle, ArrowRight, Info } from "lucide-react";
import { cn } from "../lib/utils";
import type { WorkspaceKey } from "../store";
import { FLOW_LABEL, type FlowFacts, type FlowStaleNote, type FlowStepKey } from "../lib/flow";
import type { FlowTabKey } from "../lib/flow/tabStates";

interface Props {
  ws: WorkspaceKey;
  /** 剧本创作区内要区分「项目设定 / 剧本创作」两页 */
  focus?: FlowTabKey | null;
  facts: FlowFacts;
  /** 本集正文字数：由调用方传入，避免这里再读一次 episode */
  scriptChars: number;
  /** 推荐下一步（首个未完成阶段）；全部完成时为 null */
  nextKey: FlowStepKey | null;
  /** 上游已变的提示（来自 flow.staleNotes）；为空表示没有确定过期的节点 */
  staleNotes?: FlowStaleNote[];
  /** 点击按钮跳转（走 App 的守卫，锁定阶段会被拦下并解释） */
  onGoto: (k: WorkspaceKey) => void;
  /**
   * true 时作为头部卡片的第三行嵌入（无外边距、无独立圆角与外框，只用上分割线），
   * 与「面包屑 / 阶段进度条」连成一体；false 时是可独立摆放的条带。
   */
  embedded?: boolean;
}

/**
 * 流程先后序号：判断「过期处理点是不是在当前页上游」用。
 * 只认五段主线，旁支页面（美术 / 场务 / 技能 / 设置）不在表里，于是按 undefined 处理、不改写按钮。
 */
const FLOW_ORDER: Partial<Record<WorkspaceKey, number>> = {
  writing: 0,
  casting: 1,
  storyboard: 2,
  shoot: 3,
  compose: 4,
};

/** 各阶段回填条左侧的一句话：只报事实，不写解释性长句 */
function summaryOf(ws: WorkspaceKey, focus: FlowTabKey | null | undefined, f: FlowFacts, scriptChars: number): string {
  if (!f.hasEpisode) return "还没有剧集：先写故事梗概，生成分集规划，再按规划建立剧集";
  switch (ws) {
    case "writing":
      if (focus === "config") {
        return f.hasEpisode ? "项目设定已完成：已有剧集，可以继续逐集写正文" : "先写故事梗概，再生成分集规划并建立剧集";
      }
      return f.hasScript ? `本集正文已保存（${scriptChars} 字），下一步去准备角色参考图` : "写本集正文；写好后才能拆镜头和出图";
    case "casting":
      return f.assetsTotal > 0
        ? `给角色和场景准备统一形象图 · 已就绪 ${f.assetsReady}/${f.assetsTotal} 个`
        : "给角色和场景准备统一形象图（参考图），之后每个镜头都按它保持人物一致";
    case "storyboard":
      return f.shotTotal > 0 ? `把正文拆成镜头 · 当前 ${f.shotTotal} 镜；接着逐镜出图、配音` : "把本集正文拆成可制作的镜头；正文为空时先回去写正文";
    case "shoot":
      return f.shotTotal > 0
        ? `给镜头准备画面、配音和视频 · 画面 ${f.imageOk}/${f.shotTotal} · 视频 ${f.videoOk}/${f.shotTotal} · 配音 ${f.audioOk}/${f.shotTotal}`
        : "先把正文拆成镜头，再给每个镜头准备画面、配音和视频";
    case "compose":
      return f.hasCompose ? "本集已经生成成片，可以播放、检查或重新合成" : f.shotTotal > 0 ? `最后一步：把 ${f.shotTotal} 个镜头合成为成片 · 当前可合成 ${f.canCompose}/${f.shotTotal} 镜` : "先把正文拆成镜头，再来合成成片";
    default:
      return "";
  }
}

/** 当前阶段对应的「下一步」目标：已完成成片的不再劝进 */
function targetOf(ws: WorkspaceKey, focus: FlowTabKey | null | undefined, f: FlowFacts, nextKey: FlowStepKey | null): FlowStepKey | null {
  switch (ws) {
    case "writing":
      return focus === "config" ? null : f.hasScript ? "casting" : null;
    case "casting":
      return "storyboard";
    case "storyboard":
      return f.shotTotal > 0 ? "shoot" : null;
    case "shoot":
      return f.canCompose > 0 ? "compose" : null;
    case "compose":
      return null;
    default:
      return nextKey;
  }
}

function targetLabelOf(target: FlowStepKey): string {
  if (target === "shoot") return "出图与配音";
  if (target === "writing") return "写剧本";
  return FLOW_LABEL[target];
}

/** 目标阶段被锁时把按钮变成不可点，并在右侧说明缺什么 */
export function FlowBanner({ ws, focus, facts, scriptChars, nextKey, staleNotes = [], onGoto, embedded = false }: Props) {
  const summary = summaryOf(ws, focus, facts, scriptChars);
  if (!summary) return null;
  const target = targetOf(ws, focus, facts, nextKey);
  /** 上游已变只报第一条（最靠上游的那条），全部说明挂在 title 上，不让条带变高 */
  const stale = staleNotes[0] ?? null;
  /**
   * 上游已变且会直接产出废片（rank 0）时，按钮先说「先处理上游」再说「下一步」。
   * 例：正文改过（分镜基于旧正文）而人已经站在摄影页，直接推「成片」等于拿旧素材合片。
   * 判定四条，缺一不改写：
   * 1) rank === 0，只有「不处理必出废片」才拦；大纲 / 设定变了属于建议核对，只管提示。
   * 2) 处理点必须在当前页上游。否则要么点回原地（死按钮），要么把还没走到那一步的人
   * 硬拽回去——比如编剧页本页还在「选题 → 设定」里打转，流程条却喊他先去分镜。
   * 3) 当前页确实有下一步可推，否则没有按钮可改。
   * 4) 当前页在处理点下游，说明这一步的产物已经在了，才谈得上「作废」。
   */
  const here = FLOW_ORDER[ws];
  const back = FLOW_ORDER[stale?.goto ?? "writing"];
  const recalcFirst =
    stale != null &&
    stale.rank === 0 &&
    target !== null &&
    here !== undefined &&
    back !== undefined &&
    back < here;
  const realTarget = recalcFirst && stale ? (stale.goto as FlowStepKey) : target;
  const targetLocked = realTarget === "storyboard" && !facts.hasScript;
  const targetBlocked = realTarget === "shoot" && facts.shotTotal <= 0;

  return (
    <div
      className={cn(
        "flex items-center gap-2",
        embedded
          ? "px-3 py-1.5"
          : "mt-2 rounded-card bg-white/4 px-3 py-1.5",
      )}
    >
      <Info size={13} className="shrink-0 text-ink-500" strokeWidth={1.8} />
      <span className="min-w-0 flex-1 truncate text-note text-ink-400" title={summary}>
        {summary}
      </span>
      {stale ? (
        <button
          type="button"
          onClick={() => onGoto(stale.goto)}
          title={staleNotes.map((n) => `· ${n.text}`).join("\n")}
          className="f2-focus flex shrink-0 items-center gap-1 rounded-md bg-amber-950/30 px-1.5 py-0.5 text-note text-amber-300 transition-colors hover:bg-amber-900/40"
        >
          <AlertTriangle size={11} strokeWidth={1.9} />
          <span>{`内容有改动：${stale.label}${staleNotes.length > 1 ? ` 等 ${staleNotes.length} 处` : ""}`}</span>
        </button>
      ) : null}
      {realTarget ? (
        <button
          type="button"
          onClick={() => onGoto(realTarget)}
          disabled={targetLocked || targetBlocked}
          title={
            targetLocked
              ? "本集还没有正文：先在「剧本创作」写完保存"
              : targetBlocked
                ? "本集还没有镜头：先在「分镜制作」拆镜"
                : recalcFirst && stale
                  ? stale.text
                  : `跳到「${FLOW_LABEL[realTarget]}」`
          }
          className={cn(
            "f2-focus flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-note transition-colors",
            targetLocked || targetBlocked
              ? "cursor-not-allowed text-ink-600"
              : recalcFirst
                ? "text-amber-200 hover:bg-amber-900/40 bg-amber-950/70"
                : "text-ink-300 hover:bg-white/8 hover:text-ink-100",
          )}
        >
          <span>{`${recalcFirst ? "先处理" : "下一步"}：${targetLabelOf(realTarget)}`}</span>
          <ArrowRight size={12} strokeWidth={1.8} />
        </button>
      ) : null}
    </div>
  );
}
