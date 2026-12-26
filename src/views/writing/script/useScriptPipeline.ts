import { useRef } from "react";
import {
  api,
  type Character,
  type Episode,
} from "../../../lib/api";
import {
  runCostume,
  runEpisode,
  runPlan,
  runProject,
  runRefimg,
  runReview,
  runSetting,
  summarize,
  type ShotRebuildConfirm,
  type StepKey,
  type StepResult,
} from "../../../lib/pipeline";
import type { ScriptActionBase } from "./scriptActionBase";

/** 批量执行：把勾选步骤交给流水线（项目级 + 本集），并逐节点汇报给剧组状态机 */
export function useScriptPipeline(
  base: ScriptActionBase,
  deps: { askShotConfirm: (info: ShotRebuildConfirm) => Promise<boolean> },
) {
  const { project, episode, episodes, reloadEpisodes, reloadProjects, state, derived } = base;
  const {
    providerId,
    setErr,
    setInfo,
    epCount,
    stopRef,
    pipeSteps,
    pipeRedo,
    pipeRange,
    setPipeRunning,
    setPaused,
    setPipeMsg,
    setPipeResults,
    waitWhile,
  } = state;
  const { askShotConfirm } = deps;
  /** 整段流水线的失败标记：给剧组状态机最后一次汇报用 */
  const resultsRef = useRef({ failed: false });

  /** 剧集级步骤（含门控：门控在本集里执行，失败会停在该集分镜前） */
  const episodeSteps: StepKey[] = ["outline", "script", "dress", "shots", "images", "videos"];
  /** 项目级步骤（做一次；costume/refimg 都在正文定稿之后，review 看全季剧本+分镜） */
  const projectSteps: StepKey[] = ["setting", "plan", "costume", "refimg", "review"];

  /** 批量执行：范围由卡片单选声明，勾 plan 也不改目标集。 */
  async function startPipeline(override?: StepKey[]) {
    if (!project) return;
    const picked = override ?? (Object.keys(pipeSteps) as StepKey[]).filter((k) => pipeSteps[k]);
    if (picked.length === 0) {
      setErr("至少勾选一个步骤");
      return;
    }
    if (picked.some((k) => episodeSteps.includes(k)) && !derived.hasTopic) {
      setErr("还没填故事梗概：先到「项目设定」写一段并保存");
      return;
    }
    if (pipeRange === "episode" && !episode) {
      setErr("当前没有选中剧集：先在上方选一集，或把范围改成「跑完全季」");
      return;
    }

    // 交一次给后端剧组状态机（PRD §5.2）：状态与事件由 Rust 侧维护，执行仍在这里
    let crewRunId = "";
    try {
      const run0 = await api.crewStart({
        projectId: String(project.id),
        episodeId: episode ? String(episode.id) : null,
        steps: picked as string[],
        confirmAt: [],
      });
      crewRunId = String(run0?.run_id ?? "");
    } catch (e) {
      console.warn("[pipeline] 剧组状态机启动失败（不影响本地执行）", e);
    }

    stopRef.current = false;
    setPipeRunning(true);
    setErr("");
    setInfo("");
    setPipeResults([]);
    setPipeMsg("启动…");

    const opts = {
      project,
      providerId: providerId || undefined,
      steps: picked,
      episodeCount: Math.max(1, Math.min(60, parseInt(epCount, 10) || 12)),
      onProgress: (m: string) => setPipeMsg(m),
      waitWhile,
      // 逐节点汇报给剧组状态机：群聊与任务胶囊能看到「第 3 集出图完成」这种粒度
      onStepDone: (r: StepResult) => {
        if (!crewRunId) return;
        void api
          .crewReport({
            runId: crewRunId,
            step: `${String(r.step)}·第${r.episodeNo}集`,
            ok: r.ok,
            detail: r.detail,
          })
          .catch(() => undefined);
      },
      shouldStop: () => stopRef.current,
      // 续跑语义：默认不重做已有产物；勾了「重做已完成步骤」才把勾选步骤全部列为 redo
      redo: pipeRedo ? picked : [],
      // T0-3：重建分镜前先出差异表让用户确认（单集模式才逐条问；跑全季时不弹窗，只在结果里记待确认）
      onShotRebuildConfirm: pipeRange === "episode" ? askShotConfirm : undefined,
    };

    try {
      let results: StepResult[] = [];
      if (pipeRange === "all") {
        results = await runProject({ ...opts, episodes });
      } else {
        const wantedProject = picked.filter((k) => projectSteps.includes(k));
        for (const s of wantedProject) {
          const r =
            s === "setting"
              ? await runSetting(opts)
              : s === "plan"
                ? await runPlan({ ...opts, episodes })
                : s === "costume"
                  ? await (async () => {
                      const [freshEps, chars] = await Promise.all([
                        api.list<Episode>("episode", "project_id", project.id),
                        api.list<Character>("character", "project_id", project.id),
                      ]);
                      freshEps.sort((a, b) => Number(a.index_no) - Number(b.index_no));
                      return runCostume({ ...opts, episodes: freshEps, allCharacters: chars });
                    })()
                  : s === "review"
                    ? await runReview({ ...opts, episodes })
                    : null;
          if (r) {
            results.push(r);
            // 造型与连戏审查没有定稿剧本只记一条说明，不该掐掉后面的第一步
            if (!r.ok && s !== "costume" && s !== "review") break;
          }
          // refimg 是项目级批量，在 plan（以及 costume）之后、本集之前跑；失败只记数不阻断
          if (s === "refimg") results.push(...(await runRefimg(opts)));
        }
        // 边界 3：只勾了 dress 没勾 refimg → 先自动补跑一次 refimg（失败不阻断）
        if (!picked.includes("refimg") && picked.includes("dress")) {
          setPipeMsg("勾了定妆门控但没勾参考图候选：先自动补跑一次（失败不阻断）");
          results.push(...(await runRefimg(opts)));
        }
        if (!results.some((r) => !r.ok)) {
          const epSteps = picked.filter((k) => episodeSteps.includes(k));
          if (epSteps.length > 0) {
            // 严格使用当前选中的那一集：勾 plan 只更新集表，不改跑哪一集。
            let target: Episode | null = episode;
            if (picked.includes("plan")) {
              const fresh = await api.list<Episode>("episode", "project_id", project.id);
              fresh.sort((a, b) => Number(a.index_no) - Number(b.index_no));
              target =
                fresh.find((e) => e.id === episode?.id) ??
                fresh.find((e) => Number(e.index_no) === Number(episode?.index_no)) ??
                null;
              if (!target) {
                results.push({
                  step: "outline",
                  label: "分集",
                  ok: false,
                  detail: "刚建成的集与当前选中的集对不上，请先在上方选好要跑哪一集，再跑一次",
                });
              }
            }
            if (target) results.push(...(await runEpisode({ ...opts, steps: epSteps, episode: target })));
          }
        }
      }

      setPipeResults(results);
      const summary = summarize(results);
      setPipeMsg(summary);
      setInfo(results.some((r) => !r.ok) ? `${summary}，明细见下` : summary);
      await reloadEpisodes(project.id);
      await reloadProjects();
    } catch (e) {
      setErr(String(e));
    } finally {
      if (crewRunId) {
        const failed = resultsRef.current.failed;
        void api
          .crewReport({
            runId: crewRunId,
            step: "全自动成片",
            ok: !failed,
            detail: failed ? "有步骤失败，详见批量执行结果" : "全部步骤完成",
          })
          .catch(() => undefined);
      }
      setPaused(false);
      setPipeRunning(false);
    }
  }

  return { startPipeline, episodeSteps, projectSteps };
}

export type ScriptPipeline = ReturnType<typeof useScriptPipeline>;
