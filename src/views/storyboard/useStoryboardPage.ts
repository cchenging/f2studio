/**
 * 分镜页 · 装配层（P3 拆分：只做代码移动）
 *
 * 按依赖顺序串起：状态 → 数据 → 既有领域 hook（定妆 / 任务 / 资产 / 提示词）
 * → 体检条 → 派生 → 动作，最后摊平成渲染区需要的扁平对象。不含 JSX、不改业务判断。
 */
import { useState } from "react";
import { useCastPanel } from "./useCastPanel";
import { api, type Shot } from "../../lib/api";
import { CAMERA_POSITION_DEFAULT } from "../../lib/shots";
import { useShotAssets } from "./useShotAssets";
import { useShotPrompt } from "./useShotPrompt";
import { useShotTasks } from "./useShotTasks";
import { missingName, taskElapsed } from "./shared";
import { useStoryboardActions } from "./useStoryboardActions";
import { useStoryboardData } from "./useStoryboardData";
import { useStoryboardDerived } from "./useStoryboardDerived";
import { useStoryboardHealth } from "./useStoryboardHealth";
import { useStoryboardState } from "./useStoryboardState";
import { useShotKeyboard } from "./useShotKeyboard";

export function useStoryboardPage() {
  const s = useStoryboardState();
  const {
    episode, project, reloadEpisodes, shots, chars, gate, setGate,
    preview, rebind, rebindWithHash, rebindBusy, splitBusy,
    editing, fixBusy, pbPreview, epBuildTarget, epBuildOnly, epBuildBusy,
    plan, locations, props, sceneBusy,
  } = s;
  const {
    setAssetsPanel, setBusy, setGateNonce, setImgErr, setZoom, setOrphans, setPreview,
    setPreviewSrc, setRebind, setRebindBusy, setSplitBusy, setSplitNote, setEditing,
    setFixBusy, setFixNote, setAuditNote, setPbPreview, setPbOpen, setPbBusy, setPbErr,
    setEpBuild, setEpBuildBusy, setEpBuildErr, setSceneBusy, setPlan, setPlanBusy,
    setPlanErr, setPlanOpen, setGateOpen, setView, setTtsNote,
  } = s;

  const { load } = useStoryboardData(s);

  /* ---- P7-3 定妆抽屉 / 参考集预览（hook 外提）---- */
  const castPanel = useCastPanel({
    episode,
    chars,
    shots,
    gate,
    setGate,
    project,
    missingName,
    load,
    setGateNonce,
  });
  const {
    castOpen, setCastOpen, castRows, setCastRows, castFocus, setCastFocus, castPhotos, setCastPhotos,
    castBusy, setCastBusy, castErr, setCastErr, castNote, setCastNote, castAct, setCastAct,
    castPick, setCastPick, castAnchor, setCastAnchor, refPrev, setRefPrev,
    gateAnchorEdit, setGateAnchorEdit,
    loadCastAgg, expandCastRow, openCast, openCastForCharacter, closeCast,
    ensureSheetPlan, castProjectId, castSheet, castAdopt, castExtraImage, castAnchorAI, castAnchorSave, saveGateAnchor,
  } = castPanel;
  /* ---- 任务口径 + 批量出图/出视频（hook 外提）---- */
  const shotTasks = useShotTasks({
    episode,
    shots,
    load,
    loadCastAgg,
    castOpen,
    castFocus,
    setImgErr,
    setZoom,
  });
  const {
    submitted, setSubmitted, taskOpen, setTaskOpen, taskRows, setTaskRows, taskErr, setTaskErr,
    taskLoading, setTaskLoading, taskAct, setTaskAct,
    batchVideoBusy, setBatchVideoBusy, batchVideoNote, setBatchVideoNote, batchStopRef, prevTaskStatus,
    refreshTasks, markSubmitted, clearSubmitted, isSubmitted, retryTask, cancelTask,
    submitImageTask, submitVideoTask, batchGenVideos, genImage, genVideo,
  } = shotTasks;
  /* ---- 拆本集/资产/回填（hook 外提）---- */
  const shotAssets = useShotAssets({
    episode,
    project,
    shots,
    preview,
    rebind,
    chars,
    rebindWithHash,
    rebindBusy,
    splitBusy,
    load,
    reloadEpisodes,
    setAssetsPanel,
    setBusy,
    setGateNonce,
    setImgErr,
    setOrphans,
    setPreview,
    setPreviewSrc,
    setRebind,
    setRebindBusy,
    setSplitBusy,
    setSplitNote,
  });
  const { buildPreview, openAssetsPanel, adoptAsset, applyPreview, openRebind, applyRebind, move } = shotAssets;

  /* ---- T2-1 体检条数据（依赖任务行数，必须排在任务 hook 之后）---- */
  useStoryboardHealth({
    episode,
    shots,
    gateNonce: s.gateNonce,
    taskRows,
    setHealth: s.setHealth,
    setHealthBusy: s.setHealthBusy,
  });

  /* ---- 派生层：提示词体检 / 门禁口径 / 体检条分段 ---- */
  const dv = useStoryboardDerived({
    episode,
    shots,
    chars,
    gate,
    health: s.health,
    editing,
    drawerShotId: s.drawerShotId,
    taskRows,
    submitted,
  });
  const { audits, stale } = dv;

  /* ---- 提示词体检/重生成 + 镜头增删改 + 提示词构建（hook 外提）---- */
  const shotPrompt = useShotPrompt({
    episode,
    project,
    shots,
    audits,
    editing,
    setEditing,
    stale,
    fixBusy,
    setFixBusy,
    setFixNote,
    setAuditNote,
    setBusy,
    load,
    pbPreview,
    setPbPreview,
    setPbOpen,
    setPbBusy,
    setPbErr,
    epBuildTarget,
    epBuildOnly,
    epBuildBusy,
    setEpBuild,
    setEpBuildBusy,
    setEpBuildErr,
  });
  const {
    fillMissingAnchors, regenShotPrompt, saveShot, patchShot, removeShot, promptOverrides,
    previewShotPrompt, commitShotPrompt, runEpisodeBuild,
  } = shotPrompt;
  const pbOpen = s.pbOpen;

  /* ---- 生视频/出图 提交闭环（2026-12-28 用户反馈修复）----
   * 旧 bug：commitShotPrompt 只认「编辑弹窗里的镜头 editing」，从镜头卡直接点生视频时
   * editing 为空，预览弹窗里点「确认写入」直接 return——表现就是「确认也点不了/没反应」。
   * 修法：预览时把目标镜头记进 pbShot；「确认写入」先把 editing 对齐到这颗镜头再落库，
   * 成功后接着提交出图/生视频任务（手改稿被拒只提示，不提交任务）。 */
  const [pbShot, setPbShot] = useState<Shot | null>(null);
  const previewShotPromptFrom = (target: "image" | "video", shotArg?: Shot) => {
    if (shotArg) setPbShot(shotArg);
    void previewShotPrompt(target, shotArg);
  };
  /** 2026-12-28 用户拍板：拆镜时提示词已写好，生视频不再二次确认——直接后台写回提示词并提交任务。
   *  预览弹窗保留给「我想先看看/手改这段提示词」的场景（编辑弹窗入口），日常卡片按钮不走它。 */
  const genVideoWithPrompt = async (shot: Shot) => {
    if (pbPreview || pbOpen) return; // 预览弹窗开着时不抢戏，让用户走弹窗里的确认
    setEditing(shot);
    // 后台组装写回（直接 write，不开预览弹窗）：手改稿被后端拒只记日志，不挡提交；
    // 组装失败也继续提交任务——提交侧 shot.video_prompt || shot.prompt 有既有回落。
    try {
      await api.upsert<Shot>("shot", {
        ...shot,
        episode_id: episode?.id ?? shot.episode_id,
        index_no: Number(shot.index_no ?? 1),
        duration_sec: Number(shot.duration_sec ?? 5),
        camera_position: String(shot.camera_position ?? "").trim() || CAMERA_POSITION_DEFAULT,
        prompt_auto: Number(shot.prompt_auto ?? 1) === 0 ? 0 : 1,
        video_prompt_auto: Number(shot.video_prompt_auto ?? 1) === 0 ? 0 : 1,
      });
      await api.shotPromptBuild(shot.id, "video", "write");
    } catch {
      /* 组装写回失败不挡提交：后端提交时自有回落 */
    }
    await submitVideoTask(shot);
  };
  /** 预览弹窗「确认写入」：先落库提示词（能落就落），再按 target 提交任务 */
  const commitPromptAndSubmit = async () => {
    const shot = pbShot ?? ((editing as Shot | null) ?? null);
    const target = pbPreview?.target === "video" ? "video" : "image";
    if (!shot) return;
    // commitShotPrompt 以 editing 为镜头来源：把预览的那颗镜头对齐进去，
    // 顺带让「先落库弹窗改动再组装」的既有口径继续成立。
    if (String(editing?.id ?? "") !== String(shot.id)) setEditing(shot);
    // commitShotPrompt 自己消化异常并回传结果：手改稿被拒 / 写库失败时不提交任务
    const written = await commitShotPrompt().catch(() => false);
    if (!written) return;
    if (target === "video") {
      setPbOpen(false);
      await submitVideoTask(shot);
    } else {
      setPbOpen(false);
      await submitImageTask(shot);
    }
  };

  /* ---- 动作层：生产向导 / 场景绑定 / 配音与出图任务提交 ---- */
  const act = useStoryboardActions({
    episode,
    shots,
    plan,
    chars,
    locations,
    sceneBusy,
    setSceneBusy,
    setPlan,
    setPlanBusy,
    setPlanErr,
    setPlanOpen,
    setGateOpen,
    setView,
    setGateNonce,
    setTtsNote,
    setImgErr,
    setTaskOpen,
    openRebind,
    load,
    openCastForCharacter,
    batchGenVideos,
    isSubmitted,
    markSubmitted,
    clearSubmitted,
    refreshTasks,
    submitImageTask,
    gateBlocked: dv.gateBlocked,
    unreadyDetail: dv.unreadyDetail,
    shotsNoCasting: dv.shotsNoCasting,
    voiceFor: dv.voiceFor,
  });

  /* ---- G-13 镜头键盘流：J/K 切镜、1–4 采用候选、Space 预览、D 标草案、? 帮助 ---- */
  useShotKeyboard({
    shots,
    selId: s.selId,
    setSelId: s.setSelId,
    load,
    patchShot,
    setZoom: s.setZoom,
    setVideoOpen: s.setVideoOpen,
    setHelpOpen: s.setHelpOpen,
  });

  /* 渲染区一律拿扁平对象，避免再穿一层命名空间 */
  return {
    ...s,
    ...dv,
    ...act,
    // 分镜卡的手动道具补绑：与 state.props 同源
    propsList: props,
    load,
    missingName,
    taskElapsed,
    castOpen, setCastOpen, castRows, setCastRows, castFocus, setCastFocus, castPhotos, setCastPhotos,
    castBusy, setCastBusy, castErr, setCastErr, castNote, setCastNote, castAct, setCastAct,
    castPick, setCastPick, castAnchor, setCastAnchor, refPrev, setRefPrev,
    gateAnchorEdit, setGateAnchorEdit,
    loadCastAgg, expandCastRow, openCast, openCastForCharacter, closeCast,
    ensureSheetPlan, castProjectId, castSheet, castAdopt, castExtraImage, castAnchorAI, castAnchorSave, saveGateAnchor,
    submitted, setSubmitted, taskOpen, setTaskOpen, taskRows, setTaskRows, taskErr, setTaskErr,
    taskLoading, setTaskLoading, taskAct, setTaskAct,
    batchVideoBusy, setBatchVideoBusy, batchVideoNote, setBatchVideoNote, batchStopRef, prevTaskStatus,
    refreshTasks, markSubmitted, clearSubmitted, isSubmitted, retryTask, cancelTask,
    submitImageTask, submitVideoTask, batchGenVideos, genImage, genVideo, genVideoWithPrompt,
    buildPreview, openAssetsPanel, adoptAsset, applyPreview, openRebind, applyRebind, move,
    fillMissingAnchors, regenShotPrompt, saveShot, patchShot, removeShot, promptOverrides,
    previewShotPrompt, commitShotPrompt, runEpisodeBuild,
    // 预览弹窗「确认写入」= 落库提示词 + 提交出图/生视频任务（2026-12-28 闭环修复）
    commitPromptAndSubmit,
  };
}

export type StoryboardPage = ReturnType<typeof useStoryboardPage>;
