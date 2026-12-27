/**
 * 剧本正文页 · 派生层：只算不写（选中集文案、定稿锁、全季总览、脏标记三态、门控原因、场次解析）。
 */
import { useMemo } from "react";
import type { Episode, EpisodeStalenessReport, Project, ProviderConfig } from "../../../lib/api";
import { canLock, isLocked } from "../../../lib/episodeLock";
import { blockedReason } from "../../../lib/scope";
import { parseScenes } from "../../../lib/writing/shared";
import { humanStaleDetail } from "../../../lib/flow/stale";
import type { ScriptState } from "./useScriptState";

export function useScriptDerived({
  project,
  episode,
  episodes,
  providers,
  health,
  script,
  outline,
  state,
}: {
  project: Project | null;
  episode: Episode | null;
  episodes: Episode[];
  providers: ProviderConfig[];
  health: EpisodeStalenessReport | null;
  script: string;
  outline: string;
  state: ScriptState;
}) {
  const { pipeSteps, pipeRange } = state;

  const noProvider = providers.length === 0;
  const hasTopic = !!String(project?.topic ?? "").trim();
  const epNo = Number(episode?.index_no ?? 0);
  const epText = episode ? `第${epNo}集 · ${String(episode.title ?? "")}` : "未选剧集";
  /** 剧本定稿锁：locked 的集正文只读、不许被生成/保存覆盖（判定见 lib/episodeLock.ts） */
  const locked = isLocked(episode);
  const lockable = canLock({ script });

  /** 全季总览：从 episodes 派生汇总与每集字数（去空白口径与正文页一致） */
  const overviewRows = episodes
    .slice()
    .sort((a, b) => Number(a.index_no) - Number(b.index_no))
    .map((e) => ({
      ep: e,
      outlineLen: String(e.outline ?? "").replace(/\s/g, "").length,
      scriptLen: String(e.script ?? "").replace(/\s/g, "").length,
      isLocked: isLocked(e),
    }));
  const totalEps = overviewRows.length;
  const withScript = overviewRows.filter((r) => r.scriptLen > 0).length;
  const lockedEps = overviewRows.filter((r) => r.isLocked).length;

  /** 场次卡片：正文一变就重算，纯函数解析，不改写正文 */
  const scriptScenes = useMemo(() => parseScenes(script), [script]);

  /** stale 优先；空集 / 取不到指纹一律 unknown（绝不冒充正常） */
  const staleNodes = (health?.nodes ?? []).filter((n) => n.key === "script" || n.key === "outline");
  const staleState: "fresh" | "stale" | "unknown" = staleNodes.some((n) => n.state === "stale")
    ? "stale"
    : staleNodes.length === 0 || staleNodes.some((n) => n.state !== "fresh")
      ? "unknown"
      : "fresh";
  const staleNode = staleNodes.find((n) => n.state === staleState) ?? staleNodes[0];
  const staleDetail = staleState === "stale"
    ? humanStaleDetail(staleNode?.detail, "设定改过，但本集大纲或正文还没同步更新")
    : staleState === "unknown"
      ? "暂时无法自动判断大纲和正文是否一致，请人工核对"
      : "";
  const staleText =
    staleState === "fresh"
      ? "本集大纲和正文与项目设定一致"
      : staleState === "stale"
        ? `需要更新：${staleDetail}`
        : `暂时无法自动判断：${staleDetail}`;

  const outlineBlocked = blockedReason([
    { ok: !!project, hint: "先在「项目」页新建一个项目" },
    { ok: !!episode, hint: "当前没有选中剧集：先在上方选一集" },
    { ok: !noProvider, hint: "还没有可用的文字模型：到「设置」添加一个文字模型" },
  ]);
  const scriptBlocked = blockedReason([
    { ok: !!episode, hint: "当前没有选中剧集：先在上方选一集" },
    { ok: !noProvider, hint: "还没有可用的文字模型：到「设置」添加一个文字模型" },
    { ok: !!outline.trim(), hint: "本集还没有大纲：先点「生成本集大纲」或手写大纲" },
  ]);
  const batchBlocked = blockedReason([
    { ok: !!project, hint: "先在「项目」页新建一个项目" },
    { ok: !noProvider, hint: "还没有可用的文字模型：到「设置」添加一个文字模型" },
    { ok: pipeRange === "all" || !!episode, hint: "当前没有选中剧集：先在上方选一集，或改成「跑完全季」" },
    {
      ok: !pipeSteps.plan || hasTopic,
      hint: "勾了「分集大纲」但没有故事梗概：先到「项目设定」填写",
    },
  ]);
  const pickedCount = (Object.keys(pipeSteps) as (keyof typeof pipeSteps)[]).filter((k) => pipeSteps[k]).length;

  return {
    noProvider,
    hasTopic,
    epNo,
    epText,
    locked,
    lockable,
    overviewRows,
    totalEps,
    withScript,
    lockedEps,
    scriptScenes,
    staleNodes,
    staleState,
    staleNode,
    staleText,
    staleDetail,
    outlineBlocked,
    scriptBlocked,
    batchBlocked,
    pickedCount,
  };
}

export type ScriptDerived = ReturnType<typeof useScriptDerived>;
