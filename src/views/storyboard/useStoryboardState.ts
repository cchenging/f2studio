/**
 * 分镜页 · 状态层（P3 拆分：只做代码移动）
 *
 * 只放 useState 与当前剧集上下文，不做数据读取、不写 JSX。
 */
import { useState } from "react";
import type {
  Character,
  EpisodeAssetReadiness,
  EpisodeProductionPlan,
  EpisodeStalenessReport,
  PromptBuildEpisodeResult,
  PromptBuildResult,
  Shot,
  ShotAsset,
} from "../../lib/api";
import type { RebindPlan } from "../../lib/characterBinding";
import type { PreviewShot } from "../../lib/shots";
import { useApp } from "../../store";

export function useStoryboardState() {
  const { episode, project, reloadEpisodes } = useApp();
  const [shots, setShots] = useState<Shot[]>([]);
  const [editing, setEditing] = useState<Partial<Shot> | null>(null);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<PreviewShot[] | null>(null);
  const [previewSrc, setPreviewSrc] = useState("");
  const [splitBusy, setSplitBusy] = useState(false);
  const [splitNote, setSplitNote] = useState("");
  const [imgBusy, setImgBusy] = useState<Record<string, boolean>>({});
  const [imgErr, setImgErr] = useState("");
  const [batch, setBatch] = useState<{ done: number; total: number } | null>(null);
  const [vidBusy, setVidBusy] = useState<Record<string, boolean>>({});
  const [ttsBusy, setTtsBusy] = useState<Record<string, boolean>>({});
  const [ttsNote, setTtsNote] = useState("");
  const [ttsBatch, setTtsBatch] = useState<{ done: number; total: number } | null>(null);
  const [view, setView] = useState<"table" | "grid">("table");
  const [selId, setSelId] = useState<string>("");
  /** 镜头总览弹窗（2026-12-28）：整集缩略图网格，点一格滚动定位 */
  const [overviewOpen, setOverviewOpen] = useState(false);
  const [zoom, setZoom] = useState<{ items: { src: string; caption?: string }[]; index: number } | null>(null);
  /** Task 11 批量生视频：串行队列，只处理「有图无视频」的镜 */
  /** 故事板网格点开格子后的编辑抽屉（与表格高亮 selId 分开，切视图不会误开） */
  const [drawerShotId, setDrawerShotId] = useState("");
  const [chars, setChars] = useState<Character[]>([]);
  /** P6-1 门禁：本集关联角色的就绪快照（后端为准；取不到时为 null，界面回退本地估算） */
  const [gate, setGate] = useState<EpisodeAssetReadiness | null>(null);
  const [auditOpen, setAuditOpen] = useState(false);
  const [auditNote, setAuditNote] = useState("");
  /** 角色表没读到 / 项目还没有角色时，提示词这项是空转的，必须显式说明，不能显示成「全部通过」。 */
  const [charWarn, setCharWarn] = useState("");
  const [fixBusy, setFixBusy] = useState<Record<string, boolean>>({});
  const [fixNote, setFixNote] = useState("");
  /** 重建后没能对齐到新镜头的旧产物：只展示、不删除 */
  const [orphans, setOrphans] = useState<{ index_no: number; kind: string; path: string }[]>([]);
  /** 候选产物面板：按镜头分组展示 shot_assets，采用才写回 shot.image_path */
  const [assetsPanel, setAssetsPanel] = useState<{ shot: Shot; rows: ShotAsset[] }[] | null>(null);
  /** 历史镜头回填：按角色名把 character_ids 补回（计划先算、确认后才写库） */
  const [rebind, setRebind] = useState<RebindPlan | null>(null);
  const [rebindBusy, setRebindBusy] = useState(false);
  const [rebindWithHash, setRebindWithHash] = useState(true);
  /** 回填只改 character_ids、不改镜头数，得靠这个序号手动触发门禁重算 */
  const [gateNonce, setGateNonce] = useState(0);

  /* ---- P7-2 提示词组装器（单镜预览 / 本集批量） ---- */
  /** 正在跑组装的 target（image / video），空串表示空闲 */
  const [pbBusy, setPbBusy] = useState<"" | "image" | "video">("");
  /** 预览弹窗：dry_run 的结果，确认后才 write */
  const [pbPreview, setPbPreview] = useState<PromptBuildResult | null>(null);
  /** 预览弹窗开关（写入被跳过时保持打开，好让用户看到原因） */
  const [pbOpen, setPbOpen] = useState(false);
  const [pbErr, setPbErr] = useState("");
  /** 本集批量的目标与范围（only） */
  const [epBuildTarget, setEpBuildTarget] = useState<"image" | "video">("image");
  const [epBuildOnly, setEpBuildOnly] = useState<"missing" | "all" | "stale">("missing");
  const [epBuildBusy, setEpBuildBusy] = useState(false);
  const [epBuild, setEpBuild] = useState<PromptBuildEpisodeResult | null>(null);
  const [epBuildErr, setEpBuildErr] = useState("");



  /* ---- P7-5 本集生产向导；P7-6 网格视图 + 场景绑定 ---- */
  const [planOpen, setPlanOpen] = useState(false);
  const [plan, setPlan] = useState<EpisodeProductionPlan | null>(null);
  const [planBusy, setPlanBusy] = useState(false);
  const [planErr, setPlanErr] = useState("");
  /** 本项目的场景列表（场景下拉用；scene_id → 名称映射） */
  const [locations, setLocations] = useState<{ id: string; name: string }[]>([]);
  /** 道具下拉选项（与场景同一套口径） */
  const [props, setProps] = useState<{ id: string; name: string }[]>([]);
  const [sceneBusy, setSceneBusy] = useState<Record<string, boolean>>({});

  /* ---- 任务口径：提交即返回 + 任务面板 ---- */
  /** 已提交、后端还在跑的任务：key = `<kind>:<shotId>`，值为提交时间 */
  const [videoOpen, setVideoOpen] = useState<{ src: string; title: string; shotId?: string; indexNo?: number } | null>(null);
  /* ---- T2-1 体检条：逐节点过期报告（unknown ≠ 正常） ---- */
  const [health, setHealth] = useState<EpisodeStalenessReport | null>(null);
  const [healthOpen, setHealthOpen] = useState("");
  const [healthBusy, setHealthBusy] = useState(false);
  /** G-13：`?` 快捷键帮助弹窗 */
  const [helpOpen, setHelpOpen] = useState(false);
  /** 门禁横幅是否展开成可操作清单 */
  const [gateOpen, setGateOpen] = useState(false);
  return {
    episode,
    project,
    reloadEpisodes,
    shots,
    setShots,
    editing,
    setEditing,
    busy,
    setBusy,
    preview,
    setPreview,
    previewSrc,
    setPreviewSrc,
    splitBusy,
    setSplitBusy,
    splitNote,
    setSplitNote,
    imgBusy,
    setImgBusy,
    imgErr,
    setImgErr,
    batch,
    setBatch,
    vidBusy,
    setVidBusy,
    ttsBusy,
    setTtsBusy,
    ttsNote,
    setTtsNote,
    ttsBatch,
    setTtsBatch,
    view,
    setView,
    selId,
    setSelId,
    overviewOpen,
    setOverviewOpen,
    zoom,
    setZoom,
    drawerShotId,
    setDrawerShotId,
    chars,
    setChars,
    gate,
    setGate,
    auditOpen,
    setAuditOpen,
    auditNote,
    setAuditNote,
    charWarn,
    setCharWarn,
    fixBusy,
    setFixBusy,
    fixNote,
    setFixNote,
    orphans,
    setOrphans,
    assetsPanel,
    setAssetsPanel,
    rebind,
    setRebind,
    rebindBusy,
    setRebindBusy,
    rebindWithHash,
    setRebindWithHash,
    gateNonce,
    setGateNonce,
    pbBusy,
    setPbBusy,
    pbPreview,
    setPbPreview,
    pbOpen,
    setPbOpen,
    pbErr,
    setPbErr,
    epBuildTarget,
    setEpBuildTarget,
    epBuildOnly,
    setEpBuildOnly,
    epBuildBusy,
    setEpBuildBusy,
    epBuild,
    setEpBuild,
    epBuildErr,
    setEpBuildErr,
    planOpen,
    setPlanOpen,
    plan,
    setPlan,
    planBusy,
    setPlanBusy,
    planErr,
    setPlanErr,
    locations,
    setLocations,
    props,
    setProps,
    sceneBusy,
    setSceneBusy,
    videoOpen,
    setVideoOpen,
    health,
    setHealth,
    healthOpen,
    setHealthOpen,
    healthBusy,
    setHealthBusy,
    helpOpen,
    setHelpOpen,
    gateOpen,
    setGateOpen,
  };
}

export type StoryboardState = ReturnType<typeof useStoryboardState>;
