/**
 * 剧本正文页 · 动作层：有副作用的操作全部收在这里（保存、定稿锁、AI 生成/改稿、版本快照与恢复、
 * AI 变更台账、批量执行与分镜重建确认）。
 *
 * 2026-12-22 P3 拆分：版本、台账、生成、批量执行分到 useScriptVersions / useScriptChanges /
 * useScriptGenerate / useScriptPipeline，本文件只做装配与对外出口（返回形状不变）。
 */
import type { Episode, Project } from "../../../lib/api";
import { canLock, isLocked } from "../../../lib/episodeLock";
import type { ShotRebuildConfirm } from "../../../lib/pipeline";
import type { ScriptData } from "./useScriptData";
import type { ScriptDerived } from "./useScriptDerived";
import type { ScriptState } from "./useScriptState";
import type { ScriptActionBase } from "./scriptActionBase";
import { useScriptChanges } from "./useScriptChanges";
import { useScriptGenerate } from "./useScriptGenerate";
import { useScriptPipeline } from "./useScriptPipeline";
import { useScriptVersions } from "./useScriptVersions";

export function useScriptActions({
  project,
  episode,
  episodes,
  state,
  derived,
  data,
  reloadEpisodes,
  reloadProjects,
  onLockChange,
}: {
  project: Project | null;
  episode: Episode | null;
  episodes: Episode[];
  state: ScriptState;
  derived: ScriptDerived;
  data: ScriptData;
  reloadEpisodes: (projectId: string) => Promise<void> | void;
  reloadProjects: () => Promise<void> | void;
  onLockChange?: (locked: boolean) => void;
}) {
  const base: ScriptActionBase = {
    project,
    episode,
    episodes,
    state,
    derived,
    data,
    reloadEpisodes,
    reloadProjects,
    onLockChange,
  };
  const {
    script,
    shotConfirm,
    setShotConfirm,
    shotConfirmResolve,
  } = state;

  /** 交给 pipeline 的确认通道：挂起 Promise，等用户在弹窗里点确认或取消 */
  function askShotConfirm(info: ShotRebuildConfirm): Promise<boolean> {
    setShotConfirm(info);
    return new Promise<boolean>((resolve) => {
      shotConfirmResolve.current = resolve;
    });
  }
  function answerShotConfirm(ok: boolean) {
    setShotConfirm(null);
    shotConfirmResolve.current?.(ok);
    shotConfirmResolve.current = null;
  }

  const versions = useScriptVersions(base);
  const changes = useScriptChanges(base);
  const generate = useScriptGenerate(base, { versions, changes });
  const pipeline = useScriptPipeline(base, { askShotConfirm });

  return {
    askShotConfirm,
    answerShotConfirm,
    snapshot: versions.snapshot,
    createSnapshot: versions.createSnapshot,
    restoreVersion: versions.restoreVersion,
    deleteVersion: versions.deleteVersion,
    recordAiChange: changes.recordAiChange,
    rollback: changes.rollback,
    acceptChange: changes.acceptChange,
    baseInputs: generate.baseInputs,
    run: generate.run,
    generateScript: generate.generateScript,
    reviseScript: generate.reviseScript,
    saveEpisode: generate.saveEpisode,
    setLock: generate.setLock,
    startPipeline: pipeline.startPipeline,
    episodeSteps: pipeline.episodeSteps,
    projectSteps: pipeline.projectSteps,
    shotConfirm,
    lockable: canLock({ script }),
    isLockedNow: isLocked(episode),
  };
}

export type ScriptActions = ReturnType<typeof useScriptActions>;
