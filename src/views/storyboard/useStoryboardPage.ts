/**
 * 分镜页 · 装配层（P3 拆分：只做代码移动）
 *
 * 按依赖顺序串起：状态 → 数据 → 既有领域 hook（定妆 / 任务 / 资产 / 提示词）
 * → 体检条 → 派生 → 动作，最后摊平成渲染区需要的扁平对象。不含 JSX、不改业务判断。
 */
import { useCastPanel } from "./useCastPanel";
import type { Shot } from "../../lib/api";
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

  /* ---- 生视频前先看提示词（2026-12-27）：直接按镜头 dry_run 视频提示词预览 ---- */
  const genVideoWithPrompt = (shot: Shot) => {
    void previewShotPrompt("video", shot);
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
  };
}

export type StoryboardPage = ReturnType<typeof useStoryboardPage>;
