import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronUp,
  Check,
  Clapperboard,
  Film,
  GalleryHorizontalEnd,
  Play,
  ImageIcon,
  LayoutGrid,
  ListChecks,
  Loader2,
  Maximize2,
  Mic,
  Pencil,
  Plus,
  Quote,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Table2,
  Trash2,
  UserPlus,
  Users,
  Wand2,
} from "lucide-react";
import {
  api,
  assetUrl,
  isTauri,
  type AssetPhoto,
  type Character,
  type Episode,
  type EpisodeAssetReadiness,
  type EpisodeProductionPlan,
  type EpisodeStalenessReport,
  type PromptBuildEpisodeResult,
  type PromptBuildResult,
  type Shot,
  type ShotAsset,
  type ShotCastCharacter,
  type ShotCastPanel,
  type ShotRefPreview,
} from "../lib/api";
import { contentHash } from "../lib/hash";
import { planShotRebuild } from "../lib/shotRebuild";
import {
  bindShotCharacterIds,
  buildCharacterIndex,
  parseCharacterIds,
  planCharacterRebind,
  type RebindPlan,
} from "../lib/characterBinding";
import { useApp } from "../store";
import { Badge, Button, Card, EmptyState, Field, Input, Lightbox, Modal, SectionTitle, Select, Textarea, Thumb, toast } from "../components/ui";
import { cn, fmtDuration } from "../lib/utils";
import { anchorsInShot, checkShotImage, checkShotVideo, prependAnchors } from "../lib/promptcheck";
import {
  CAMERAS,
  CAMERA_POSITIONS,
  CAMERA_POSITION_DEFAULT,
  SIZES,
  blankShot,
  llmShotsToRows,
  splitScriptToShots,
  type PreviewShot,
} from "../lib/shots";

const THUMB_W = 108;
const THUMB_H = 192;

/** P6-1：就绪缺项的人话名（与资产页同一口径） */
function missingName(key: string) {
  if (key === "prompt") return "外观提示词";
  if (key === "casting") return "定妆照";
  if (key === "deleted") return "角色已删除";
  return key;
}

/* ------------------------------------------------------------------ *
 * 任务口径（P7-5b）：界面上的「出图 / 生视频 / 配音」统一叫「任务」，
 * 交互统一为「提交即返回」，进度与结果看任务面板（数据来自 job 表 task_list）。
 * ------------------------------------------------------------------ */

/** 任务面板用的一行（job 表子集） */
interface TaskRowLite {
  id: string;
  kind?: string | null;
  status?: string | null;
  scope_shot_id?: string | null;
  shot_id?: string | null;
  error_code?: string | null;
  error_message?: string | null;
  error_detail?: string | null;
  output_path?: string | null;
  result_path?: string | null;
  attempt?: number | null;
  started_at?: string | null;
  created_at?: string | null;
  finished_at?: string | null;
  request_json?: string | null;
}

/** T2-1：定妆抽屉的聚合行——一个角色 + 本集引用它的镜号 */
interface CastAggRow {
  id: string;
  name: string;
  role: string;
  anchor: string;
  ready: boolean;
  prompt_ready: boolean;
  casting_adopted: boolean;
  photo_count: number;
  adopted_path: string;
  /** 缺项（已翻译成人话：外观提示词 / 定妆照 / 角色已删除） */
  missing: string[];
  shotNos: number[];
}

const TASK_ACTIVE = new Set(["queued", "running"]);
const TASK_RETRYABLE = new Set(["failed", "action_required", "cancelled"]);
const TASK_KIND_LABEL: Record<string, string> = {
  image: "出图任务",
  video: "视频任务",
  tts: "配音任务",
  compose: "合成任务",
};
const TASK_STATUS_LABEL: Record<string, string> = {
  queued: "排队中",
  running: "执行中",
  action_required: "需处理",
  completed: "已完成",
  failed: "失败",
  cancelled: "已取消",
};

function taskTone(s: string): "neutral" | "accent" | "ok" | "err" | "warn" {
  if (s === "completed") return "ok";
  if (s === "failed") return "err";
  if (s === "action_required") return "warn";
  if (TASK_ACTIVE.has(s)) return "accent";
  return "neutral";
}

function taskElapsed(row: TaskRowLite): string {
  const start = row.started_at ?? row.created_at;
  if (!start) return "—";
  const t0 = Date.parse(start);
  if (!Number.isFinite(t0)) return "—";
  const end = row.finished_at ? Date.parse(row.finished_at) : Date.now();
  if (!Number.isFinite(end)) return "—";
  const sec = Math.max(0, Math.round((end - t0) / 1000));
  return sec >= 60 ? `${Math.floor(sec / 60)}m${sec % 60}s` : `${sec}s`;
}

/** 长文本块：默认折叠 2 行，可展开看全文 */
function Expandable({
  text,
  label,
  tone = "normal",
  lines = 2,
  mono = false,
}: {
  text: string;
  label?: string;
  tone?: "normal" | "dim";
  lines?: number;
  mono?: boolean;
}) {
  const [open, setOpen] = useState(false);
  if (!text.trim()) return <p className="text-[12px] text-ink-400">—</p>;
  return (
    <div>
      {label ? <span className="mr-1 text-[12px] font-medium text-ink-500">{label}</span> : null}
      <span
        className={cn(
          "break-words whitespace-pre-wrap text-[12.5px] leading-6",
          tone === "dim" ? "text-ink-400" : "text-ink-200",
          mono && "font-mono text-[12px]",
          !open && (lines === 2 ? "line-clamp-2" : lines === 3 ? "line-clamp-3" : "line-clamp-4"),
        )}
      >
        {text}
      </span>
      {text.length > 60 ? (
        <button
          type="button"
          className="f2-focus ml-1 inline-flex items-center gap-0.5 text-[12px] text-ember-400 hover:text-ember-300"
          onClick={() => setOpen((v) => !v)}
        >
          {open ? "收起" : "展开全文"}
          {open ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
        </button>
      ) : null}
    </div>
  );
}

export function StoryboardView() {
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
  const [view, setView] = useState<"card" | "table" | "canvas">("card");
  const [selId, setSelId] = useState<string>("");
  const [zoom, setZoom] = useState<{ src: string; caption: string } | null>(null);
  const [chars, setChars] = useState<Character[]>([]);
  /** P6-1 门禁：本集关联角色的就绪快照（后端为准；取不到时为 null，界面回退本地估算） */
  const [gate, setGate] = useState<EpisodeAssetReadiness | null>(null);
  const [auditOpen, setAuditOpen] = useState(false);
  const [auditNote, setAuditNote] = useState("");
  /** 角色表没读到 / 项目还没有角色时，锚点这项是空转的，必须显式说明，不能显示成「全部通过」。 */
  const [charWarn, setCharWarn] = useState("");
  const [fixBusy, setFixBusy] = useState<Record<string, boolean>>({});
  const [fixNote, setFixNote] = useState("");
  /** 重建后没能对齐到新镜头的旧产物：只展示、不删除 */
  const [orphans, setOrphans] = useState<{ index_no: number; kind: string; path: string }[]>([]);
  /** 分镜文本的 AI 变更台账（可接受/回滚） */
  const [changes, setChanges] = useState<
    {
      id: string;
      resource_id?: string | null;
      field?: string | null;
      summary?: string | null;
      old_text?: string | null;
      new_text?: string | null;
      base_version?: string | null;
    }[]
  >([]);
  const [changesOpen, setChangesOpen] = useState(false);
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

  /* ---- P7-3 定妆抽屉 / 参考集预览；P7-4 门禁可操作清单 ---- */
  /** 抽屉是否打开（T2-1：不再绑定单镜，改为按角色聚合整集） */
  const [castOpen, setCastOpen] = useState(false);
  /** 聚合行（一个角色一行）与当前展开的角色 id */
  const [castRows, setCastRows] = useState<CastAggRow[] | null>(null);
  const [castFocus, setCastFocus] = useState("");
  /** 角色照片墙（懒加载：展开某一行才拉） */
  const [castPhotos, setCastPhotos] = useState<Record<string, AssetPhoto[]>>({});
  const [castBusy, setCastBusy] = useState(false);
  const [castErr, setCastErr] = useState("");
  const [castNote, setCastNote] = useState("");
  /** 正在跑的动作：sheet:<charId> / adopt:<charId> / image:<charId> / anchor:<charId> */
  const [castAct, setCastAct] = useState("");
  /** 每个角色当前选中的照片路径（点缩略图选，再点「设为定妆」） */
  const [castPick, setCastPick] = useState<Record<string, string>>({});
  /** 每个角色正在编辑的锚点文本 */
  const [castAnchor, setCastAnchor] = useState<Record<string, string>>({});
  /** 参考集预览（与出图同口径） */
  const [refPrev, setRefPrev] = useState<ShotRefPreview | null>(null);
  /** 门禁横幅是否展开成可操作清单 */
  const [gateOpen, setGateOpen] = useState(false);
  /** 门禁清单里就地编辑锚点 */
  const [gateAnchorEdit, setGateAnchorEdit] = useState<{ id: string; name: string; text: string } | null>(null);
  /** 每镜的草案成因（由 episode_production_plan 一次算全，避免 N 次请求） */
  const [draftReasons, setDraftReasons] = useState<Record<string, string>>({});

  /* ---- P7-5 本集生产向导；P7-6 画布视图 + 场景绑定 ---- */
  const [planOpen, setPlanOpen] = useState(false);
  const [plan, setPlan] = useState<EpisodeProductionPlan | null>(null);
  const [planBusy, setPlanBusy] = useState(false);
  const [planErr, setPlanErr] = useState("");
  /** 本项目的场景列表（场景下拉用；scene_id → 名称映射） */
  const [locations, setLocations] = useState<{ id: string; name: string }[]>([]);
  const [sceneBusy, setSceneBusy] = useState<Record<string, boolean>>({});

  /* ---- 任务口径：提交即返回 + 任务面板 ---- */
  /** 已提交、后端还在跑的任务：key = `<kind>:<shotId>`，值为提交时间 */
  const [submitted, setSubmitted] = useState<Record<string, number>>({});
  const [taskOpen, setTaskOpen] = useState(false);
  const [taskRows, setTaskRows] = useState<TaskRowLite[]>([]);
  const [taskErr, setTaskErr] = useState("");
  const [taskLoading, setTaskLoading] = useState(false);
  const [taskAct, setTaskAct] = useState("");
  /** 视频播放弹窗 */
  const [videoOpen, setVideoOpen] = useState<{ src: string; title: string } | null>(null);
  /* ---- T2-1 体检条：逐节点过期报告（unknown ≠ 正常） ---- */
  const [health, setHealth] = useState<EpisodeStalenessReport | null>(null);
  const [healthOpen, setHealthOpen] = useState("");
  const [healthBusy, setHealthBusy] = useState(false);
  /** 上一轮任务状态（用于识别「刚跑完」→ 自动刷新镜头卡与定妆抽屉） */
  const prevTaskStatus = useRef<Record<string, string>>({});

  // P7-4：一次拿全「哪几镜是草案、成因是什么」，徽章 hover 就有据可依（失败不影响主流程）
  useEffect(() => {
    let alive = true;
    if (!episode?.id) {
      setDraftReasons({});
      return;
    }
    void (async () => {
      try {
        const plan = await api.episodeProductionPlan(episode.id);
        if (!alive) return;
        const m: Record<string, string> = {};
        for (const r of plan.shots) {
          if (r.draft_reason) m[r.shot_id] = r.draft_reason;
        }
        setDraftReasons(m);
      } catch {
        if (alive) setDraftReasons({});
      }
    })();
    return () => {
      alive = false;
    };
  }, [episode?.id, shots.length, gateNonce]);

  // T2-1：体检条数据（逐节点 fresh/stale/unknown）；镜头数、门禁重算、任务完成后都刷新
  useEffect(() => {
    let alive = true;
    if (!episode?.id) {
      setHealth(null);
      return;
    }
    setHealthBusy(true);
    api
      .episodeStalenessReport(String(episode.id))
      .then((r) => {
        if (alive) setHealth(r);
      })
      .catch(() => {
        // 取不到就保持 null：体检条会显示 unknown「未知 · 需确认」，绝不冒充正常
        if (alive) setHealth(null);
      })
      .finally(() => {
        if (alive) setHealthBusy(false);
      });
    return () => {
      alive = false;
    };
  }, [episode?.id, shots.length, gateNonce, taskRows.length]);

  // P7-6：场景下拉的选项（按项目取 location；失败就只剩「未绑定」一项，不影响编辑镜头）
  useEffect(() => {
    let alive = true;
    if (!project?.id) {
      setLocations([]);
      return;
    }
    void (async () => {
      try {
        const rows = await api.list<{ id: string; name?: string }>("location", "project_id", project.id);
        if (!alive) return;
        setLocations(
          rows
            .map((r) => ({ id: String(r.id ?? ""), name: String(r.name ?? "").trim() }))
            .filter((r) => !!r.id),
        );
      } catch {
        if (alive) setLocations([]);
      }
    })();
    return () => {
      alive = false;
    };
  }, [project?.id]);

  // 从资产页「去分镜页第 N 镜处理」跳过来时：切到卡片视图并高亮/滚动到那一镜
  useEffect(() => {
    function onFocus(e: Event) {
      const idx = Number((e as CustomEvent).detail?.index_no ?? 0);
      if (!idx) return;
      const hit = shots.find((s) => Number(s.index_no) === idx);
      if (!hit) return;
      setView("card");
      setSelId(String(hit.id));
      window.setTimeout(() => {
        const el = document.getElementById(`shot-${hit.id}`);
        el?.scrollIntoView({ block: "center", behavior: "smooth" });
      }, 60);
    }
    window.addEventListener("f2-focus-shot", onFocus as EventListener);
    return () => window.removeEventListener("f2-focus-shot", onFocus as EventListener);
  }, [shots]);

  async function loadChanges() {
    try {
      const rows = await api.wcList({ resourceType: "shot", status: "active" });
      const ids = new Set(shots.map((x) => String(x.id)));
      setChanges(
        (rows as unknown as { resource_id?: string | null; id: string; field?: string | null; summary?: string | null; old_text?: string | null; new_text?: string | null; base_version?: string | null }[]).filter(
          (r) => ids.has(String(r.resource_id ?? "")),
        ),
      );
    } catch {
      setChanges([]);
    }
  }

  /** 回滚一条分镜台账：先校验 base_version，冲突不覆盖 */
  async function rollbackShotChange(c: { id: string; resource_id?: string | null; old_text?: string | null }) {
    try {
      const shot = shots.find((x) => String(x.id) === String(c.resource_id ?? ""));
      const curVer = String(shot?.source_script_hash ?? "");
      const r = await api.wcReject(String(c.id), curVer);
      if (!r.ok || r.conflict) {
        setImgErr(r.message ?? "回滚失败：内容已变更，未覆盖");
        return;
      }
      if (shot) {
        await api.upsert<Shot>("shot", { id: String(shot.id), description: String(r.old_text ?? "") } as Partial<Shot>);
        await load();
      }
      await loadChanges();
      setImgErr("已回滚该镜的 AI 改写（旧文本已恢复）");
    } catch (e) {
      setImgErr(`回滚失败：${String(e)}`);
    }
  }

  async function acceptShotChange(id: string) {
    try {
      await api.wcAccept(id);
      await loadChanges();
    } catch (e) {
      setImgErr(`接受失败：${String(e)}`);
    }
  }

  const load = useCallback(async () => {
    if (!episode) {
      setShots([]);
      return;
    }
    const rows = await api.list<Shot>("shot", "episode_id", episode.id);
    // 软删的旧镜头不参与展示（重建时保留在库里，避免磁盘产物变孤儿）
    const alive = rows.filter((r) => !String(r.deleted_at ?? "").trim());
    alive.sort((a, b) => Number(a.index_no) - Number(b.index_no));
    setShots(alive);
  }, [episode?.id]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setEditing(null);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    void loadChanges();
  }, [shots.length]);

  // P6-1 门禁数据：镜头数变化（拆镜/删镜）后角色关联会变，必须重新统计。
  useEffect(() => {
    if (!episode?.id) {
      setGate(null);
      return;
    }
    let alive = true;
    api
      .episodeAssetReadiness(String(episode.id))
      .then((r) => {
        if (alive) setGate(r);
      })
      .catch(() => {
        if (alive) setGate(null);
      });
    return () => {
      alive = false;
    };
  }, [episode?.id, shots.length, gateNonce]);

  // 锁脸要核对的是「这一镜出场角色的锚点原句」，所以角色表必须先读进来。
  useEffect(() => {
    if (!project?.id) {
      setChars([]);
      return;
    }
    api
      .list<Character>("character", "project_id", project.id)
      .then((rows) => {
        setChars(rows);
        const withAnchor = rows.filter((c) => String(c.sheet_prompt ?? "").trim().length > 0).length;
        setCharWarn(
          rows.length === 0
            ? "本项目还没有角色，锚点检查无从核对（先去角色页生成设定板）"
            : withAnchor === 0
              ? "本项目角色都还没有外观锚点，锁脸这项现在核不了（先去角色页生成锚点）"
              : "",
        );
      })
      .catch((e) => {
        setChars([]);
        setCharWarn(`角色表读取失败，锚点检查已跳过：${e instanceof Error ? e.message : String(e)}`);
      });
  }, [project?.id]);

  /** 提示词体检：出图查锚点原句与字数，生视频查字数与纯净度。口径见 lib/promptcheck.ts */
  const audits = useMemo(() => {
    return shots.map((s) => {
      const onStageText = `${String(s.description ?? "")} ${String(s.dialogue ?? "")}`;
      const refs = anchorsInShot(onStageText, chars);
      const img = checkShotImage(String(s.prompt ?? ""), refs);
      const vid = checkShotVideo(String(s.video_prompt ?? ""));
      // 出场了、但角色本身还没外观锚点：这不是提示词写错，是设定板还没做，要单独点出来，否则体检会假通过。
      const bare = chars
        .filter((c) => String(c.name ?? "") && onStageText.includes(String(c.name ?? "")))
        .filter((c) => !String(c.sheet_prompt ?? "").trim())
        .map((c) => `出场角色无外观锚点·${String(c.name)}`);
      const issues = [...bare, ...img.issues, ...vid.issues.map((x) => `视频·${x}`)];
      return { shot: s, refs, img, vid, issues, ok: issues.length === 0 };
    });
  }, [shots, chars]);

  const auditMap = useMemo(() => new Map(audits.map((a) => [a.shot.id, a])), [audits]);
  const auditBad = audits.filter((a) => !a.ok);
  const auditOk = audits.length - auditBad.length;

  /** 只补缺的锚点：已含锚点原句的提示词一个字都不动。 */
  async function fillMissingAnchors() {
    const targets = audits.filter((a) => a.refs.length > 0 && a.img.issues.some((i) => i.startsWith("缺锚点")));
    if (targets.length === 0) {
      setAuditNote("没有需要补锚点的镜头");
      return;
    }
    setBusy(true);
    setAuditNote(`正在补 ${targets.length} 个镜头…`);
    try {
      for (const t of targets) {
        await api.upsert<Shot>("shot", { ...t.shot, prompt: prependAnchors(String(t.shot.prompt ?? ""), t.refs) });
      }
      await load();
      setAuditNote(`已为 ${targets.length} 个镜头补上锚点原句（锚点插在姓名之后）`);
    } catch (e) {
      setAuditNote(`补锚点失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  }

  /**
   * 单镜返工：把体检不合格的那一镜交回模型重写出图/生视频提示词。
   * 只改 prompt 与 video_prompt，镜头内容、时长、景别一律不动。
   * 重试策略：最多两轮；第二轮把上一轮的问题清单塞回提示词逼它针对性改；
   * 两轮都不过就留问题最少的那版落库，并如实报出还剩哪几项。
   */
  async function regenShotPrompt(a: (typeof audits)[number]) {
    const id = a.shot.id;
    if (fixBusy[id]) return;
    const wantImage = a.img.issues.length > 0;
    const wantVideo = a.vid.issues.length > 0;
    if (!wantImage && !wantVideo) {
      setFixNote(`第 ${no(a.shot)} 镜提示词本身合格，不用重算`);
      return;
    }
    setFixBusy((m) => ({ ...m, [id]: true }));
    setFixNote("");
    const at = shots.findIndex((s) => s.id === id);
    const ctx = [shots[at - 1], shots[at + 1]]
      .filter((s): s is Shot => !!s)
      .map((s) => `第 ${no(s)} 镜：${String(s.description ?? "")}`)
      .join("\n");
    const characters = a.refs.length
      ? a.refs.map((r) => `${r.name}｜外观锚点：${r.anchor}`).join("\n")
      : "（本镜没有出场角色，按画面描述写）";
    let issues = a.issues.join("；");
    let left = issues;
    let best: { prompt: string; video: string; bad: number } | null = null;
    try {
      for (let round = 1; round <= 2; round += 1) {
        const r = await api.generate("shot_fix", {
          project_title: String(project?.title ?? "未命名项目"),
          style: String(project?.style_prompt ?? ""),
          shot_index: Number(a.shot.index_no ?? at + 1),
          shot_size: String(a.shot.shot_size ?? ""),
          camera: String(a.shot.camera ?? ""),
          duration_sec: Number(a.shot.duration_sec ?? 0),
          description: String(a.shot.description ?? ""),
          dialogue: String(a.shot.dialogue ?? ""),
          characters,
          context: ctx,
          current_prompt: String(a.shot.prompt ?? ""),
          current_video_prompt: String(a.shot.video_prompt ?? ""),
          issues,
        });
        const fix = r.fix ?? {};
        const nextPrompt = wantImage ? String(fix.image_prompt ?? "").trim() : String(a.shot.prompt ?? "");
        const nextVideo = wantVideo ? String(fix.video_prompt ?? "").trim() : String(a.shot.video_prompt ?? "");
        if (!nextPrompt && !nextVideo) throw new Error("模型没有回传可用的提示词");
        const img = wantImage ? checkShotImage(nextPrompt, a.refs) : null;
        const vid = wantVideo ? checkShotVideo(nextVideo) : null;
        const bad = (img?.issues.length ?? 0) + (vid?.issues.length ?? 0);
        left = [...(img?.issues ?? []), ...(vid?.issues ?? []).map((x) => `视频·${x}`)].join("；");
        if (!best || bad < best.bad) best = { prompt: nextPrompt, video: nextVideo, bad };
        if (bad === 0) break;
        issues = left;
      }
      if (!best) throw new Error("模型没有回传可用的提示词");
      await api.upsert<Shot>("shot", {
        ...a.shot,
        prompt: best.prompt,
        video_prompt: best.video,
        // 这是模型重写的提示词，不是人手改的，来源标记要回到「自动」，否则以后重拆会误当手改稿永久护住
        prompt_auto: 1,
        video_prompt_auto: 1,
      });
      await load();
      setFixNote(
        best.bad === 0
          ? `第 ${no(a.shot)} 镜已重算并通过体检`
          : `第 ${no(a.shot)} 镜重算两轮仍有 ${best.bad} 项不过（已存问题最少的一版）：${left}`,
      );
    } catch (e) {
      setFixNote(`第 ${no(a.shot)} 镜重算失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setFixBusy((m) => {
        const c = { ...m };
        delete c[id];
        return c;
      });
    }
  }

  async function saveShot() {
    if (!editing || !episode) return;
    setBusy(true);
    try {
      await api.upsert<Shot>("shot", {
        ...editing,
        episode_id: episode.id,
        index_no: Number(editing.index_no ?? shots.length + 1),
        duration_sec: Number(editing.duration_sec ?? 5),
        // 新字段落库前统一收口：机位空值兜默认、来源标记必须是 0/1
        camera_position: String(editing.camera_position ?? "").trim() || CAMERA_POSITION_DEFAULT,
        prompt_auto: Number(editing.prompt_auto ?? 1) === 0 ? 0 : 1,
        video_prompt_auto: Number(editing.video_prompt_auto ?? 1) === 0 ? 0 : 1,
      });
      setEditing(null);
      await load();
    } finally {
      setBusy(false);
    }
  }

  async function removeShot(s: Shot) {
    if (!confirm(`删除镜头 ${Number(s.index_no)}？`)) return;
    await api.remove("shot", s.id);
    await load();
  }

  /* ------------------------------------------------------------------ *
   * P7-2 提示词组装器：七段结构预览 → 确认后落库
   * 后端口径见 docs/STORYBOARD_REDESIGN.md §4.2 / §4.5：
   * - dry_run 只体检不写库；write 才写回 prompt + prompt_auto=1 + prompt_meta 快照；
   * - prompt_auto=0 的手改稿 write 会被跳过（written=false + skipped 说明）。
   * ------------------------------------------------------------------ */

  /** 预览时把「弹窗里还没保存的改动」一起带过去，保证预览与实际要写的素材一致 */
  function promptOverrides(src: Partial<Shot> | null): Record<string, unknown> | undefined {
    if (!src) return undefined;
    const row = src as Record<string, unknown>;
    const keys = [
      "description",
      "dialogue",
      "shot_size",
      "camera_position",
      "camera",
      "action",
      "emotion",
      "lighting",
      "scene_note",
      "cast_state",
      "duration_sec",
      "character_ids",
    ];
    const out: Record<string, unknown> = {};
    for (const k of keys) {
      const v = row[k];
      if (v === undefined) continue;
      out[k] = typeof v === "number" ? v : String(v ?? "");
    }
    return Object.keys(out).length > 0 ? out : undefined;
  }

  /** ① 单镜：dry_run 预览（不写库） */
  async function previewShotPrompt(target: "image" | "video") {
    const shotId = String(editing?.id ?? "").trim();
    if (!shotId) {
      toast({ text: "先保存镜头，再重组提示词", tone: "warn" });
      return;
    }
    setPbBusy(target);
    setPbErr("");
    try {
      const res = await api.shotPromptBuild(shotId, target, "dry_run", promptOverrides(editing));
      setPbPreview(res);
      setPbOpen(true);
    } catch (e) {
      setPbErr(`重组预览失败：${String(e)}`);
      toast({ text: `重组预览失败：${String(e)}`, tone: "err", ttl: 8000 });
    } finally {
      setPbBusy("");
    }
  }

  /** ① 单镜：确认后 write 落库，并把编辑弹窗里的文本同步成刚写进去的内容 */
  async function commitShotPrompt() {
    const shotId = String(editing?.id ?? "").trim();
    const target = pbPreview?.target ?? "image";
    if (!shotId || !pbPreview) return;
    setPbBusy(target);
    setPbErr("");
    try {
      // 先把弹窗里的改动落库（复用与「保存」相同的收口），再让后端以库为准组装，
      // 这样「预览的素材」与「写入的素材」不会是两份不同的东西。
      await api.upsert<Shot>("shot", {
        ...editing,
        episode_id: episode?.id ?? editing?.episode_id,
        index_no: Number(editing?.index_no ?? shots.length + 1),
        duration_sec: Number(editing?.duration_sec ?? 5),
        camera_position: String(editing?.camera_position ?? "").trim() || CAMERA_POSITION_DEFAULT,
        prompt_auto: Number(editing?.prompt_auto ?? 1) === 0 ? 0 : 1,
        video_prompt_auto: Number(editing?.video_prompt_auto ?? 1) === 0 ? 0 : 1,
      });
      const res = await api.shotPromptBuild(shotId, target, "write");
      setPbPreview(res);
      await load();
      if (episode) {
        const rows = await api.list<Shot>("shot", "episode_id", episode.id);
        const fresh = rows.find((r) => String(r.id) === shotId);
        if (fresh) setEditing(fresh);
      }
      if (!res.written) {
        // 手改稿：后端明确拒绝覆盖，把原因原样摆在用户面前，不做静默失败
        toast({
          text: res.skipped ?? "未覆盖：这段提示词是手改稿（prompt_auto=0）",
          tone: "warn",
          ttl: 9000,
        });
      } else {
        setPbOpen(false);
        toast({
          text: `已重组并写入${target === "video" ? "生视频" : "出图"}提示词（${res.len} 字${
            res.checks.issues.length > 0 ? `，仍有 ${res.checks.issues.length} 条硬告警` : "，体检通过"
          }）`,
          tone: res.checks.ok ? "ok" : "warn",
          ttl: 7000,
        });
      }
    } catch (e) {
      setPbErr(`写入失败：${String(e)}`);
      toast({ text: `写入失败：${String(e)}`, tone: "err", ttl: 8000 });
    } finally {
      setPbBusy("");
    }
  }

  /** ② 本集：批量重组（only = missing / all / stale） */
  async function runEpisodeBuild() {
    if (!episode || epBuildBusy) return;
    setEpBuildBusy(true);
    setEpBuildErr("");
    try {
      const res = await api.shotPromptBuildEpisode(episode.id, epBuildTarget, "write", epBuildOnly);
      setEpBuild(res);
      await load();
      const s = res.stats;
      toast({
        text: `本集重组完成：写入 ${s.written} 镜 · 跳过手改 ${s.skipped_manual} 镜 · 字数 ${s.len_min}~${s.len_max} 字`,
        tone: res.ok ? "ok" : "warn",
        ttl: 8000,
      });
    } catch (e) {
      setEpBuildErr(`本集重组失败：${String(e)}`);
      toast({ text: `本集重组失败：${String(e)}`, tone: "err", ttl: 8000 });
    } finally {
      setEpBuildBusy(false);
    }
  }

  /* ------------------------------------------------------------------ *
   * P7-3 定妆抽屉（T2-1：**按角色聚合**）
   * 同一角色在本集多镜出现时只出现一次，并列出被哪些镜号引用（shotNos）。
   * 数据源：episode_asset_readiness（门禁真源：锚点=prompt_ready，定妆=casting_adopted
   * ＝casting_ref 或照片表 adopted=1）；照片墙展开时才按角色懒加载。
   * 四个操作全部复用现有命令，不新增写语义。
   * ------------------------------------------------------------------ */

  async function loadCastAgg(focusId = "") {
    if (!episode) return;
    setCastBusy(true);
    setCastErr("");
    setRefPrev(null);
    setCastFocus(focusId);
    try {
      const g = await api.episodeAssetReadiness(String(episode.id));
      setGate(g);
      const full = new Map<string, Character>();
      for (const c of chars) full.set(String(c.id), c);

      const rows = new Map<string, CastAggRow>();
      for (const c of g.characters ?? []) {
        const f = full.get(String(c.id));
        const sheet = String(f?.sheet_prompt ?? "").trim();
        const appearance = String(f?.appearance ?? "").trim();
        rows.set(String(c.id), {
          id: String(c.id),
          name: String(c.name ?? f?.name ?? "").trim() || String(c.id),
          role: String(f?.role ?? "").trim(),
          anchor: sheet || appearance,
          ready: c.ready === true,
          prompt_ready: c.prompt_ready !== false,
          casting_adopted: c.casting_adopted === true,
          photo_count: Number(c.photo_count ?? 0),
          adopted_path: String(c.adopted_path ?? ""),
          missing: (c.missing ?? []).map((m) => missingName(m)),
          shotNos: [],
        });
      }
      // 引用镜号：一镜多用同一角色只算一次
      for (const sh of shots) {
        for (const id of parseCharacterIds(sh.character_ids)) {
          const row = rows.get(String(id));
          if (!row) continue;
          const no = Number(sh.index_no);
          if (!row.shotNos.includes(no)) row.shotNos.push(no);
        }
      }
      const list = [...rows.values()].map((r) => ({ ...r, shotNos: [...r.shotNos].sort((a, b) => a - b) }));
      // 未就绪排前面，便于先处理问题角色
      list.sort((a, b) => Number(a.ready) - Number(b.ready) || a.name.localeCompare(b.name));
      setCastRows(list);
      const anchors: Record<string, string> = {};
      for (const r of list) anchors[r.id] = r.anchor;
      setCastAnchor(anchors);
      if (focusId) void expandCastRow(focusId, list);
    } catch (e) {
      setCastRows(null);
      setCastErr(`读取本集角色定妆状态失败：${String(e)}`);
    } finally {
      setCastBusy(false);
    }
  }

  /** 展开某角色：懒加载照片墙 + 取「代表镜头」的参考集预览 */
  async function expandCastRow(charId: string, rowsArg?: CastAggRow[]) {
    const list = rowsArg ?? castRows ?? [];
    const row = list.find((r) => String(r.id) === charId);
    if (!row) return;
    setCastFocus(charId);
    if (!castPhotos[charId]) {
      try {
        const photos = await api.assetPhotos("character", charId);
        setCastPhotos((m) => ({ ...m, [charId]: photos }));
      } catch {
        /* 照片墙拉不到不影响定妆状态判定 */
      }
    }
    const repShot = shots.find((sh) => Number(sh.index_no) === row.shotNos[0]);
    if (repShot) {
      try {
        setRefPrev(await api.shotReferencePreview(String(repShot.id)));
      } catch {
        setRefPrev(null);
      }
    } else {
      setRefPrev(null);
    }
  }

  /** 从镜头卡 / 草案徽章进来：聚合抽屉，聚焦到该镜的第一个角色 */
  function openCast(s: Shot, note = "") {
    const ids = parseCharacterIds(s.character_ids);
    setCastOpen(true);
    setCastNote(note);
    setCastPick({});
    setCastPhotos({});
    void loadCastAgg(ids[0] ?? "");
  }

  /** 从门禁清单进来：直接聚焦某个角色 */
  function openCastForCharacter(charId: string) {
    setCastOpen(true);
    setCastPick({});
    setCastPhotos({});
    setCastNote(`从门禁清单进来：正在处理「${chars.find((c) => String(c.id) === charId)?.name ?? charId}」`);
    void loadCastAgg(charId);
  }

  function closeCast() {
    setCastOpen(false);
    setCastRows(null);
    setRefPrev(null);
    setCastErr("");
    setCastNote("");
    setCastAct("");
    setCastFocus("");
  }

  /** 角色还没有可用的视角提示词时，先走资产页同一条 llm 场景（asset）生成计划并落库 */
  async function ensureSheetPlan(c: { id: string; name: string; anchor: string }, projectId: string) {
    const rows = projectId ? await api.list<Character>("character", "project_id", projectId) : [];
    const row = rows.find((r) => String(r.id) === String(c.id));
    let usable = false;
    try {
      const v = JSON.parse(String(row?.views_json ?? "") || "[]");
      usable = Array.isArray(v) && v.some((x) => String((x as { prompt?: string })?.prompt ?? "").trim());
    } catch {
      usable = false;
    }
    if (usable) return;
    const res = await api.generate("asset", {
      project_title: project?.title ?? "",
      genre: project?.genre ?? "",
      platform: project?.platform ?? "",
      style: project?.style_prompt ?? "",
      world: project?.world ?? "",
      asset_kind: "character",
      asset_name: c.name,
      asset_desc: "",
      shot_refs: shots
        .map((sh) => [String(sh.description ?? ""), String(sh.dialogue ?? "")].filter(Boolean).join(" "))
        .filter(Boolean)
        .join("\n"),
    });
    const sheet = res.asset_sheet;
    if (!sheet || !Array.isArray(sheet.views) || sheet.views.length === 0) {
      throw new Error("模型没有返回可用的视角提示词，可再点一次「出三视图」，或到资产页手写视角");
    }
    await api.upsert<Character>("character", {
      id: c.id,
      sheet_prompt: String(sheet.anchor ?? c.anchor ?? ""),
      views_json: JSON.stringify(sheet.views),
    } as Partial<Character>);
  }

  const castProjectId = () => String(gate?.project_id ?? project?.id ?? "");

  /** 操作①出三视图 */
  async function castSheet(c: CastAggRow) {
    if (castAct) return;
    setCastAct(`sheet:${c.id}`);
    setCastErr("");
    setCastNote("");
    try {
      await ensureSheetPlan(c, castProjectId());
      const r = await api.assetSheetGenerate("character", c.id);
      setCastNote(
        `「${c.name}」三视图：成功 ${r.done}/${r.total}${r.done < r.total && r.error ? ` · 首个失败：${r.error}` : ""}`,
      );
      await Promise.all([loadCastAgg(c.id), load()]);
    } catch (e) {
      setCastErr(`「${c.name}」出三视图失败：${String(e)}`);
    } finally {
      setCastAct("");
    }
  }

  /** 操作②设为定妆（照片表 adopted=1，角色级、与镜头无关） */
  async function castAdopt(c: CastAggRow) {
    if (castAct) return;
    const photos = castPhotos[c.id] ?? [];
    const picked =
      castPick[c.id] ||
      c.adopted_path ||
      String(photos.find((p) => Number(p.adopted ?? 0) === 1)?.path ?? "") ||
      String(photos[0]?.path ?? "");
    if (!picked) {
      setCastErr(`「${c.name}」还没有可选照片：先点「出三视图」或「补参考图」`);
      return;
    }
    setCastAct(`adopt:${c.id}`);
    setCastErr("");
    setCastNote("");
    try {
      await api.assetPhotoAdopt("character", c.id, { path: picked, projectId: castProjectId() });
      setCastNote(`已把「${c.name}」的这张照片设为定妆照（旧定妆自动让位，全项目生效）`);
      await Promise.all([loadCastAgg(c.id), load()]);
    } catch (e) {
      setCastErr(`「${c.name}」设定妆失败：${String(e)}`);
    } finally {
      setCastAct("");
    }
  }

  /** 操作③补一张参考图（资产单视角出图，结果进照片表） */
  async function castExtraImage(c: CastAggRow) {
    if (castAct) return;
    setCastAct(`image:${c.id}`);
    setCastErr("");
    setCastNote("");
    try {
      await api.assetImageGenerate("character", c.id);
      setCastNote(`已给「${c.name}」补出一张参考图（进照片墙，可直接设为定妆）`);
      await Promise.all([loadCastAgg(c.id), load()]);
    } catch (e) {
      setCastErr(`「${c.name}」补参考图失败：${String(e)}`);
    } finally {
      setCastAct("");
    }
  }

  /** 操作④补锚点（AI） */
  async function castAnchorAI(c: CastAggRow) {
    if (castAct) return;
    setCastAct(`anchor:${c.id}`);
    setCastErr("");
    setCastNote("");
    try {
      const res = await api.generate("asset", {
        project_title: project?.title ?? "",
        genre: project?.genre ?? "",
        platform: project?.platform ?? "",
        style: project?.style_prompt ?? "",
        world: project?.world ?? "",
        asset_kind: "character",
        asset_name: c.name,
        asset_desc: "",
        shot_refs: shots
          .map((sh) => [String(sh.description ?? ""), String(sh.dialogue ?? "")].filter(Boolean).join(" "))
          .filter(Boolean)
          .join("\n"),
      });
      const anchor = String(res.asset_sheet?.anchor ?? "").trim();
      if (!anchor) throw new Error("模型没有返回锚点，可手写后点「保存锚点」");
      await api.upsert<Character>("character", { id: c.id, sheet_prompt: anchor } as Partial<Character>);
      setCastNote(`「${c.name}」锚点已更新（${anchor.length} 字）`);
      await Promise.all([loadCastAgg(c.id), load()]);
    } catch (e) {
      setCastErr(`「${c.name}」生成锚点失败：${String(e)}`);
    } finally {
      setCastAct("");
    }
  }

  /** 操作④补锚点（手写） */
  async function castAnchorSave(c: CastAggRow) {
    if (castAct) return;
    const text = String(castAnchor[c.id] ?? "").trim();
    if (!text) {
      setCastErr(`「${c.name}」锚点不能为空`);
      return;
    }
    setCastAct(`anchor:${c.id}`);
    setCastErr("");
    try {
      await api.upsert<Character>("character", { id: c.id, sheet_prompt: text } as Partial<Character>);
      setCastNote(`「${c.name}」锚点已保存（${text.length} 字）`);
      await Promise.all([loadCastAgg(c.id), load()]);
    } catch (e) {
      setCastErr(`「${c.name}」保存锚点失败：${String(e)}`);
    } finally {
      setCastAct("");
    }
  }

  /** 门禁清单里就地补锚点（写 character.sheet_prompt，与资产页同一字段） */
  async function saveGateAnchor() {
    const ed = gateAnchorEdit;
    if (!ed) return;
    const text = ed.text.trim();
    if (!text) {
      toast({ text: "锚点不能为空", tone: "warn" });
      return;
    }
    try {
      await api.upsert<Character>("character", { id: ed.id, sheet_prompt: text } as Partial<Character>);
      setGateAnchorEdit(null);
      setGateNonce((n) => n + 1);
      await load();
      toast({ text: `「${ed.name || ed.id}」锚点已保存（${text.length} 字）`, tone: "ok" });
    } catch (e) {
      toast({ text: `保存锚点失败：${String(e)}`, tone: "err" });
    }
  }

  /* ------------------------------------------------------------------ *
   * P7-5 本集生产向导：三段式（状态总览 / 按 steps 的待办 / 合成前检查）
   * ------------------------------------------------------------------ */

  async function loadPlan() {
    if (!episode) return;
    setPlanBusy(true);
    setPlanErr("");
    try {
      setPlan(await api.episodeProductionPlan(episode.id));
    } catch (e) {
      setPlan(null);
      setPlanErr(`读取生产计划失败：${String(e)}`);
    } finally {
      setPlanBusy(false);
    }
  }

  function openPlan() {
    setPlanOpen(true);
    void loadPlan();
  }

  /** 向导里每个 step 的「去做」：跳到本页已有的操作，不新造一键跑完 */
  function runStep(kind: string) {
    if (!episode) return;
    switch (kind) {
      case "rebind":
        setPlanOpen(false);
        openRebind();
        return;
      case "anchor":
        setPlanOpen(false);
        setGateOpen(true);
        toast({ text: "已展开门禁清单：逐个点「补锚点」即可", tone: "info", ttl: 6000 });
        return;
      case "casting": {
        const names = plan?.steps.find((s) => s.kind === "casting")?.items ?? [];
        const charId = String(names[0] ?? "");
        const hit = chars.find((c) => String(c.name ?? "") === charId);
        setPlanOpen(false);
        if (hit) openCastForCharacter(String(hit.id));
        else toast({ text: "打开门禁清单里的「去定妆」逐人处理", tone: "info", ttl: 6000 });
        return;
      }
      case "image":
        setPlanOpen(false);
        void genAllImages();
        return;
      case "audio":
        setPlanOpen(false);
        void genAllVoices();
        return;
      case "video":
        setPlanOpen(false);
        setView("card");
        toast({ text: "生视频没有批量入口：在卡片上逐镜点「生视频」（避免一次性排队把通道打满）", tone: "info", ttl: 7000 });
        return;
      default:
        setPlanOpen(false);
    }
  }

  /** P7-6 场景绑定：改下拉即落 shot.scene_id（空串 = 解绑，回落文案匹配） */
  async function bindScene(s: Shot, locationId: string) {
    const sid = String(s.id);
    setSceneBusy((m) => ({ ...m, [sid]: true }));
    try {
      await api.shotSceneBind(sid, locationId);
      await load();
      setGateNonce((n) => n + 1);
      toast({
        text: locationId
          ? `第${Number(s.index_no)}镜已绑定场景「${locations.find((l) => l.id === locationId)?.name ?? locationId}」：出图时按 scene_id 取场景参考图`
          : `第${Number(s.index_no)}镜已解绑场景：出图时回落到按画面描述猜场景`,
        tone: "ok",
      });
    } catch (e) {
      toast({ text: `绑定场景失败：${String(e)}`, tone: "err", ttl: 8000 });
    } finally {
      setSceneBusy((m) => {
        const c = { ...m };
        delete c[sid];
        return c;
      });
    }
  }

  /* ------------------------------------------------------------------ *
   * 任务面板：job 表是唯一真源（进度、失败原因、重试都在这里）
   * ------------------------------------------------------------------ */

  const refreshTasks = useCallback(async () => {
    if (!episode?.id) {
      setTaskRows([]);
      return;
    }
    try {
      const rows = (await api.taskList(episode.id, 80)) as unknown as TaskRowLite[];
      setTaskRows(rows);
      setTaskErr("");
    } catch (e) {
      setTaskErr(`读取任务失败：${String(e)}`);
    }
  }, [episode?.id]);

  const markSubmitted = useCallback((key: string) => {
    setSubmitted((m) => ({ ...m, [key]: Date.now() }));
  }, []);

  const clearSubmitted = useCallback((key: string) => {
    setSubmitted((m) => {
      if (!(key in m)) return m;
      const c = { ...m };
      delete c[key];
      return c;
    });
  }, []);

  function isSubmitted(kind: string, shotId: string) {
    return !!submitted[`${kind}:${shotId}`];
  }

  // 进页面/切集时先拉一次，让顶栏「任务 N」角标与面板一打开就有数据
  useEffect(() => {
    void refreshTasks();
  }, [refreshTasks]);

  // 有活跃任务 / 有刚提交的任务 / 面板开着时轮询，其余时刻不白白打后端
  useEffect(() => {
    const hasActive = taskRows.some((r) => TASK_ACTIVE.has(String(r.status ?? "")));
    if (!taskOpen && !hasActive && Object.keys(submitted).length === 0) return;
    const t = window.setInterval(() => void refreshTasks(), 2500);
    return () => window.clearInterval(t);
  }, [taskOpen, taskRows, submitted, refreshTasks]);

  // 任务刚跑完（active → completed/failed）→ 自动刷新镜头卡（图片/视频徽章、封面）与定妆抽屉
  useEffect(() => {
    const prev = prevTaskStatus.current;
    const finished: TaskRowLite[] = [];
    for (const r of taskRows) {
      const cur = String(r.status ?? "");
      const old = prev[r.id] ?? "";
      if (old && TASK_ACTIVE.has(old) && !TASK_ACTIVE.has(cur)) finished.push(r);
    }
    prevTaskStatus.current = Object.fromEntries(taskRows.map((r) => [r.id, String(r.status ?? "")]));
    if (finished.length === 0) return;
    void load();
    if (castOpen) void loadCastAgg(castFocus);
    for (const r of finished) {
      const sid = String(r.scope_shot_id ?? r.shot_id ?? "");
      const idx = shots.find((s) => String(s.id) === sid)?.index_no;
      const label = TASK_KIND_LABEL[String(r.kind ?? "")] ?? "任务";
      if (String(r.status ?? "") === "completed") {
        const path = String(r.result_path ?? r.output_path ?? "");
        toast({
          tone: "ok",
          text: `${label}完成${idx ? `（第 ${Number(idx)} 镜）` : ""}：镜头卡已刷新`,
          action:
            path && !/\.(mp4|mov|webm|mkv)$/i.test(path)
              ? { label: "查看", onClick: () => setZoom({ src: assetUrl(path), caption: label }) }
              : undefined,
        });
      } else {
        toast({
          tone: "err",
          text: `${label}失败${idx ? `（第 ${Number(idx)} 镜）` : ""}：${String(r.error_message ?? r.error_detail ?? "详情见任务面板").slice(0, 120)}`,
          action: { label: "去任务面板", onClick: () => setTaskOpen(true) },
        });
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [taskRows]);

  async function retryTask(row: TaskRowLite) {
    setTaskAct(row.id);
    setTaskErr("");
    try {
      await api.taskRetry(row.id);
      await refreshTasks();
      toast({ text: `${TASK_KIND_LABEL[String(row.kind ?? "")] ?? "任务"}已按原参数重新提交`, tone: "ok" });
    } catch (e) {
      setTaskErr(`重试失败：${String(e)}`);
    } finally {
      setTaskAct("");
    }
  }

  async function cancelTask(row: TaskRowLite) {
    setTaskAct(row.id);
    setTaskErr("");
    try {
      await api.taskCancel(row.id);
      await refreshTasks();
    } catch (e) {
      setTaskErr(`取消失败：${String(e)}`);
    } finally {
      setTaskAct("");
    }
  }

  /* ------------------------------------------------------------------ *
   * 提交任务（不等结果）：点完立刻返回，进度看任务面板；失败可一键重试
   * ------------------------------------------------------------------ */

  /** 提交单镜出图任务 */
  function submitImageTask(s: Shot) {
    const key = `image:${s.id}`;
    if (isSubmitted("image", s.id)) return;
    setImgErr("");
    markSubmitted(key);
    const hadOld = !!String(s.image_path ?? "").trim();
    // 关键：这里**不 await** —— 提交完就返回，UI 不被阻塞；结果由轮询与任务面板回填
    void api
      .imageGenerate(s.id, undefined, undefined, undefined, true)
      .then(async (r) => {
        await load();
        const view = r?.path
          ? { label: "查看", onClick: () => setZoom({ src: assetUrl(r.path), caption: `第${Number(s.index_no)}镜` }) }
          : undefined;
        if (r?.draft) {
          toast({
            tone: "warn",
            text: `第${Number(s.index_no)}镜出图任务完成，但标为草案（${r.draft}）：没取到定妆照，这张图不进合成`,
            action: view,
          });
        } else {
          toast({
            tone: "ok",
            text: hadOld
              ? `第${Number(s.index_no)}镜出图任务完成并覆盖当前画面（旧图留在产物候选）`
              : `第${Number(s.index_no)}镜出图任务完成，已入库`,
            action: view,
          });
        }
      })
      .catch((e) => {
        const msg = e instanceof Error ? e.message : String(e);
        setImgErr(`第${String(s.index_no).padStart(2, "0")} 镜出图任务失败：${msg}`);
        toast({
          tone: "err",
          text: `第${Number(s.index_no)}镜出图任务失败：${msg.slice(0, 120)}`,
          action: { label: "重试", onClick: () => submitImageTask(s) },
          ttl: 9000,
        });
      })
      .finally(() => {
        clearSubmitted(key);
        void refreshTasks();
      });
    toast({
      text: `已提交第 ${Number(s.index_no)} 镜出图任务（不阻塞界面，进度看「任务」面板）`,
      tone: "info",
      action: { label: "任务面板", onClick: () => setTaskOpen(true) },
    });
    void refreshTasks();
  }

  /** 提交单镜生视频任务（最慢的一种，必须提交即返回） */
  function submitVideoTask(s: Shot) {
    const key = `video:${s.id}`;
    if (isSubmitted("video", s.id)) return;
    setImgErr("");
    markSubmitted(key);
    void api
      .videoGenerate(s.id)
      .then(async () => {
        await load();
        toast({ tone: "ok", text: `第${Number(s.index_no)}镜视频任务完成：卡片已出封面，点播放可预览` });
      })
      .catch((e) => {
        const msg = e instanceof Error ? e.message : String(e);
        setImgErr(`第${String(s.index_no).padStart(2, "0")} 镜视频任务失败：${msg}`);
        toast({
          tone: "err",
          text: `第${Number(s.index_no)}镜视频任务失败：${msg.slice(0, 120)}`,
          action: { label: "重试", onClick: () => submitVideoTask(s) },
          ttl: 9000,
        });
      })
      .finally(() => {
        clearSubmitted(key);
        void refreshTasks();
      });
    toast({
      text: `已提交第 ${Number(s.index_no)} 镜视频任务（较慢，可先做别的；进度看「任务」面板）`,
      tone: "info",
      action: { label: "任务面板", onClick: () => setTaskOpen(true) },
    });
    void refreshTasks();
  }

  /** 兼容旧调用点：语义已改成「提交任务」 */
  function genImage(s: Shot) {
    submitImageTask(s);
  }
  function genVideo(s: Shot) {
    submitVideoTask(s);
  }

  async function buildPreview() {
    if (!episode || !project || splitBusy) return;
    const text = String(episode.script ?? "");
    if (!text.trim()) {
      alert("本集还没有剧本正文，先去「剧本」生成或粘贴正文。");
      return;
    }
    setImgErr("");
    setSplitBusy(true);
    // 首字节到首镜之间可能干等几十秒，用秒级心跳让界面看起来在动。
    const ph = { first: 0, n: 0 };
    const t0 = Date.now();
    setSplitNote("等待首字节…已等 0s");
    const tick = window.setInterval(() => {
      const el = Math.round((Date.now() - t0) / 1000);
      if (ph.n > 0) setSplitNote(`已收到 ${ph.n} 镜…（已等 ${el}s）`);
      else if (ph.first > 0) setSplitNote(`已连通（${ph.first}ms），已等 ${el}s，逐镜生成中…`);
      else setSplitNote(`等待首字节…已等 ${el}s`);
    }, 1000);
    try {
      let known = new Set<string>();
      let charDesc = "";
      try {
        const chars = await api.list<Character>("character", "project_id", project.id);
        known = new Set(chars.map((c) => String(c.name ?? "")).filter(Boolean));
        charDesc = chars
          .map((c) => {
            const anchor = String(c.sheet_prompt ?? "").trim();
            const base = [String(c.name ?? ""), String(c.role ?? ""), String(c.identity ?? ""), String(c.appearance ?? ""), String(c.personality ?? "")]
              .map((x) => x.trim())
              .join("｜");
            return anchor ? `${base}｜外观锚点：${anchor}` : base;
          })
          .filter((s) => s.replace(/｜/g, "").trim())
          .join("\n");
      } catch {
        known = new Set<string>();
      }

      // 模型拆镜：每镜带出图与生视频两段详细提示词；失败才回落本地规则。
      let rows: PreviewShot[] = [];
      let source = "";
      try {
        const r = await api.generate("shot", {
          project_title: String(project.title ?? "未命名项目"),
          genre: String(project.genre ?? ""),
          platform: String(project.platform ?? ""),
          brief: String(project.logline ?? ""),
          topic: String(project.topic ?? ""),
          setting: String(project.world ?? ""),
          ep_index: Number(episode.index_no ?? 1),
          episode_title: String(episode.title ?? ""),
          script: text,
          style: String(project.style_prompt ?? ""),
          characters: charDesc,
        }, undefined, (ev) => {
          // 流式回吐：first_byte 报延迟，shot 报已收到的镜数，done 收尾。
          const t = String((ev as { type?: string }).type ?? "");
          if (t === "first_byte") {
            ph.first = Number((ev as { ms?: number }).ms ?? 0);
            setSplitNote(`已连通（${ph.first}ms），逐镜生成中…`);
          } else if (t === "shot") {
            ph.n = Number((ev as { n?: number }).n ?? 0);
            setSplitNote(`已收到 ${ph.n} 镜…`);
          } else if (t === "done") setSplitNote("整理中…");
        });
        rows = llmShotsToRows(r.shots ?? [], String(project.style_prompt ?? ""));
        if (rows.length > 0) source = `模型拆镜 · ${r.provider || r.model || "已配置通道"}`;
      } catch (e) {
        setImgErr(`模型拆镜失败：${e instanceof Error ? e.message : String(e)}，已回落本地规则`);
      }
      if (rows.length === 0) {
        rows = splitScriptToShots(text, String(project.style_prompt ?? ""), known);
        source = rows.length > 0 ? "本地规则兜底（提示词较粗，建议改用模型拆镜）" : "";
      }
      if (rows.length === 0) {
        alert("模型与本地规则都没拆出镜头，请检查正文格式或模型通道。");
        return;
      }
      setPreviewSrc(source);
      setPreview(rows);
    } finally {
      window.clearInterval(tick);
      setSplitBusy(false);
      setSplitNote("");
    }
  }

  /**
   * 写入镜头表（重建）：默认保留已有产物。
   * - 旧镜头一律软删（写 deleted_at），不物理删，磁盘产物不会变孤儿；
   * - 按集号把 image_path / video_path / audio_path / audio_duration / duration_sec 迁到新镜头；
   * - 对不上的旧产物进「未挂载产物」列表，只展示不删除；
   * - discard=true 时才是真正的全部丢弃（产物路径不迁移）。
   */
  /**
   * 写入镜头表（重建）：默认保留已有产物（实现在 lib/shotRebuild.ts，可单测）。
   */
  /** 打开候选产物面板：一次读全本集所有镜头的候选 */
  async function openAssetsPanel() {
    try {
      const groups: { shot: Shot; rows: ShotAsset[] }[] = [];
      for (const s of shots) {
        const rows = await api.shotAssetsList(String(s.id));
        if (rows.length > 0) groups.push({ shot: s, rows });
      }
      setAssetsPanel(groups);
    } catch (e) {
      setImgErr(`读取候选产物失败：${String(e)}`);
    }
  }

  /** 采用某个候选：更新 shot.image_path 与 adopted_from_task_id */
  async function adoptAsset(shotId: string, assetId: string) {
    try {
      await api.shotAssetAdopt(assetId);
      setImgErr("");
      await load();
      // 面板里同步刷新这一镜的候选
      const rows = await api.shotAssetsList(shotId);
      setAssetsPanel((prev) => prev?.map((g) => (String(g.shot.id) === shotId ? { ...g, rows } : g)) ?? null);
    } catch (e) {
      setImgErr(`采用失败：${String(e)}`);
    }
  }

  async function applyPreview(opts?: { discard?: boolean }) {
    if (!episode || !preview) return;
    const discard = opts?.discard === true;
    const curHash2 = String(episode.script_hash ?? "").trim() || contentHash(String(episode.script ?? ""));
    const plan = planShotRebuild(episode.id, shots, preview, curHash2, discard, new Date().toISOString());

    if (plan.softDeleteCount > 0) {
      const msg = discard
        ? `将重建 ${preview.length} 个镜头，并丢弃 ${plan.withAssets} 个已有出图/配音的产物（文件仍在磁盘，但不再挂到镜头上）。继续？`
        : plan.withAssets > 0
          ? `将重建 ${preview.length} 个镜头，其中 ${plan.withAssets} 个已有出图/配音，默认保留其产物（按镜头序号迁移）。继续？`
          : `当前已有 ${plan.softDeleteCount} 个镜头，写入会全部软删后重建 ${preview.length} 个。继续？`;
      if (!confirm(msg)) return;
    }

    setBusy(true);
    try {
      // 1) 旧镜头软删（不物理删）
      for (const d of plan.softDelete) {
        const row = shots.find((x) => String(x.id) === d.id);
        if (!row) continue;
        await api.upsert<Shot>("shot", { ...row, deleted_at: d.deleted_at } as Partial<Shot>);
      }
      // 2) 写新镜头（含迁移来的产物、正文指纹，以及按角色名匹配出的 character_ids）
      //    匹配规则与「历史镜头回填」共用 lib/characterBinding，保证两处结果一致。
      const charIndex = buildCharacterIndex(chars);
      let boundShots = 0;
      for (const row of plan.inserts) {
        const ids = bindShotCharacterIds(row, charIndex);
        if (parseCharacterIds(ids).length > 0) boundShots += 1;
        await api.upsert<Shot>("shot", { ...row, character_ids: ids });
      }
      if (charIndex.length > 0 && boundShots === 0) {
        setImgErr(
          "拆镜已写入，但没有一个镜头匹配到本项目的角色名（分镜文本里用的可能是别称/职业名）。请到角色页核对名字，或用镜头编辑把出场角色名写进描述。",
        );
      }
      // 台账：拆镜改写了镜头文本，先记一条（第一镜 description），可回滚
      try {
        const firstNew = plan.inserts[0];
        if (firstNew && String(firstNew.description ?? "").trim()) {
          const oldFirst = shots.find((x) => Number(x.index_no) === Number(firstNew.index_no));
          const oldText = String(oldFirst?.description ?? "");
          const newText = String(firstNew.description ?? "");
          if (oldText !== newText) {
            await api.wcRecord({
              resourceType: "shot",
              resourceId: String(oldFirst?.id ?? episode.id),
              field: "description",
              changeType: "ai_shots",
              summary: `AI 拆镜重建 ${plan.inserts.length} 镜（第${firstNew.index_no}镜文本）`,
              oldText,
              newText,
              baseVersion: curHash2,
              resourcePath: `episode/${episode.id}/shots`,
            });
          }
        }
      } catch {
        /* 台账失败不影响重建 */
      }
      setOrphans(plan.unmounted);
      setImgErr(
        plan.kept.length > 0 || plan.unmounted.length > 0
          ? `重建完成：软删 ${plan.softDeleteCount} 个旧镜头，保留 ${plan.kept.length} 个产物挂到新镜头${plan.unmounted.length ? `；${plan.unmounted.length} 个旧产物未能对齐，列在下方「未挂载产物」` : ""}`
          : "",
      );
      setPreview(null);
      await load();
    } finally {
      setBusy(false);
    }
  }

  /** 打开「按角色名回填」：先算计划给用户看，确认后才写库 */
  function openRebind() {
    if (chars.length === 0) {
      setImgErr("本项目还没有角色，回填无从匹配：先去角色页生成本集出场角色。");
      return;
    }
    setImgErr("");
    setRebind(planCharacterRebind(shots, chars));
  }

  /**
   * 执行回填（用户确认后触发）。
   * - 只写 `character_ids`（默认只补空绑定，已有绑定不动）；
   * - 勾选「同时补正文指纹」时，把 `episode.script_hash` 写进这些镜头的 `source_script_hash`；
   *   本集还没有 script_hash 但有正文时，先用同一套 `contentHash` 补 episode 的指纹，避免两侧对不上。
   */
  async function applyRebind() {
    if (!episode || !rebind || rebindBusy) return;
    const todo = rebind.rows.filter((r) => r.write);
    if (todo.length === 0) return;
    setRebindBusy(true);
    try {
      let hash = String(episode.script_hash ?? "").trim();
      let hashFilled = false;
      if (rebindWithHash && !hash) {
        const text = String(episode.script ?? "");
        if (text.trim()) {
          hash = contentHash(text);
          await api.upsert<Episode>("episode", { ...episode, script_hash: hash });
          hashFilled = true;
        }
      }
      let ok = 0;
      const failed: string[] = [];
      for (const r of todo) {
        const row = shots.find((s) => String(s.id) === r.shot_id);
        if (!row) continue;
        const patch: Partial<Shot> = { ...row, character_ids: JSON.stringify(r.ids) };
        if (rebindWithHash && hash) patch.source_script_hash = hash;
        try {
          await api.upsert<Shot>("shot", patch);
          ok += 1;
        } catch (e) {
          failed.push(`第${r.index_no}镜：${e instanceof Error ? e.message : String(e)}`);
        }
      }
      setRebind(null);
      await load();
      setGateNonce((n) => n + 1);
      if (hashFilled) await reloadEpisodes();
      toast({
        tone: failed.length ? "warn" : "ok",
        text: failed.length
          ? `回填完成 ${ok} 镜，失败 ${failed.length} 镜：${failed.slice(0, 3).join("；")}`
          : `已回填 ${ok} 个镜头的角色关联${hashFilled ? "（并补写了本集正文指纹）" : ""}`,
      });
    } catch (e) {
      setImgErr(`回填失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setRebindBusy(false);
    }
  }

  async function move(s: Shot, dir: -1 | 1) {
    const idx = shots.findIndex((x) => x.id === s.id);
    const target = shots[idx + dir];
    if (!target) return;
    await api.upsert<Shot>("shot", { ...s, index_no: Number(target.index_no) });
    await api.upsert<Shot>("shot", { ...target, index_no: Number(s.index_no) });
    await load();
  }

  const totalSec = shots.reduce((n, s) => n + Number(s.duration_sec ?? 0), 0);
  /** 正文指纹与镜头记录的不一致 → 分镜可能已过期（旧数据没有 hash，不误报） */
  const curHash = String(episode?.script_hash ?? "").trim();
  const staleShots = curHash
    ? shots.filter((s) => String(s.source_script_hash ?? "").trim() !== curHash)
    : [];
  const stale = curHash.length > 0 && shots.length > 0 && staleShots.length > 0;
  /** 关联角色但该角色还没有定妆图（casting_ref / ref_images 都空）→ 跨镜一致性无法保证 */
  const charsNoCasting = chars.filter(
    (c) => !String(c.casting_ref ?? "").trim() && !String(c.ref_images ?? "").trim(),
  );
  const shotsNoCasting = shots.filter((s) => {
    const ids = parseCharacterIds(s.character_ids);
    return ids.some((id) => charsNoCasting.some((c) => String(c.id) === id));
  }).length;
  /**
   * P6-1 门禁口径：`ready = 外观提示词非空 && 已采用定妆照`。
   * 后端 `episode_asset_readiness` 是唯一真源；只有拿不到时才回退本地估算——
   * 本地只能看到 casting_ref / ref_images，看不到照片表的 adopted，判断会偏乐观。
   */
  const unreadyNames = gate
    ? gate.not_ready
    : charsNoCasting.map((c) => String(c.name ?? "")).filter(Boolean);
  const unreadyDetail = gate
    ? gate.characters
        .filter((c) => !c.ready)
        .map((c) => `${c.name || c.id}（缺 ${(c.missing ?? []).map(missingName).join("、") || "—"}）`)
    : charsNoCasting.map((c) => `${String(c.name ?? "")}（本地估算：没有参考图）`);
  const gateBlocked = gate ? gate.blocked : shotsNoCasting > 0;
  /** 本集没有绑定角色的镜头数：历史数据（character_ids 为空）时门禁无从判定，必须讲清楚 */
  const unboundCount = gate?.unbound_shots.length ?? 0;
  /** 预览弹窗用：当前集已有产物的镜头数（决定提示文案与「全部丢弃」入口） */
  const withAssetsCount = shots.filter(
    (s) => String(s.image_path ?? "").trim() || String(s.video_path ?? "").trim() || String(s.audio_path ?? "").trim(),
  ).length;
  const missingImg = shots.filter((s) => !s.image_path).length;
  const withImg = shots.length - missingImg;
  /** 待配音 = 有台词但还没有 audio_path 的镜头 */
  const missingVoice = shots.filter((s) => String(s.dialogue ?? "").trim() && !s.audio_path).length;
  const voiced = shots.filter((s) => !!s.audio_path).length;
  /** 任务口径：本集活跃任务数（任务面板角标）与「已提交未回」的本地计数 */
  const activeTaskCount = taskRows.filter((r) => TASK_ACTIVE.has(String(r.status ?? ""))).length;
  const submittedCount = Object.keys(submitted).length;

  /* ------------------------------------------------------------------ *
   * T2-1 体检条：正文 / 锚点 / 定妆 / 合成
   * - 正文、合成：来自 episode_staleness_report（逐节点 fresh/stale/unknown）
   * - 锚点、定妆：报告里没有这两个节点，取自门禁真源 episode_asset_readiness
   *   （锚点=prompt_ready，定妆=casting_adopted，后者等价 casting_ref 或照片表 adopted=1）
   * - 任何取不到 / 指纹为 NULL 的情况一律 unknown，界面写「未知 · 需确认」，不写「正常」
   * ------------------------------------------------------------------ */
  type HealthState = "fresh" | "stale" | "unknown";
  const healthNode = (key: string) => health?.nodes.find((n) => n.key === key);
  const mergeHealth = (states: (string | undefined)[]): HealthState => {
    if (states.some((x) => x === "stale")) return "stale";
    if (states.length === 0) return "unknown";
    if (states.some((x) => !x || x === "unknown")) return "unknown";
    return "fresh";
  };
  const gateChars = gate?.characters ?? [];
  const castMissing = gateChars.filter((c) => c.casting_adopted !== true);
  const anchorMissing = gateChars.filter((c) => c.prompt_ready === false);

  const healthSegments = (): { key: string; label: string; state: HealthState; detail: string }[] => {
    const scriptN = healthNode("script");
    const shotsN = healthNode("shots");
    const composeN = healthNode("compose");
    const imagesN = healthNode("images");
    const videosN = healthNode("videos");

    const content: { state: HealthState; detail: string } = {
      state: mergeHealth([scriptN?.state, shotsN?.state]),
      detail: [
        scriptN ? `正文：${scriptN.detail}` : "正文：未取到过期报告（未知 · 需确认）",
        shotsN ? `分镜：${shotsN.detail}` : "",
      ]
        .filter(Boolean)
        .join("；"),
    };

    const anchor: { state: HealthState; detail: string } = !gate
      ? { state: "unknown", detail: "锚点：未取到门禁数据（未知 · 需确认），点「刷新」重试" }
      : gateChars.length === 0
        ? { state: "unknown", detail: "锚点：本集还没有绑定角色，无从判定（未知 · 需确认）" }
        : anchorMissing.length > 0
          ? {
              state: "stale",
              detail: `锚点：${anchorMissing.length}/${gateChars.length} 个角色缺外观锚点 —— ${anchorMissing
                .map((c) => c.name || c.id)
                .slice(0, 6)
                .join("、")}（锚点原句会逐字进提示词，缺了跨镜会漂）`,
            }
          : { state: "fresh", detail: `锚点：${gateChars.length} 个角色都有外观锚点` };

    const casting: { state: HealthState; detail: string } = !gate
      ? { state: "unknown", detail: "定妆：未取到门禁数据（未知 · 需确认），点「刷新」重试" }
      : gateChars.length === 0
        ? { state: "unknown", detail: "定妆：本集还没有绑定角色，无从判定（未知 · 需确认）" }
        : castMissing.length > 0
          ? {
              state: "stale",
              detail: `定妆：${castMissing.length}/${gateChars.length} 个角色未定妆 —— ${castMissing
                .map((c) => c.name || c.id)
                .slice(0, 6)
                .join("、")}（判定依据 casting_ref 或照片表 adopted=1，不看 ref_images）`,
            }
          : { state: "fresh", detail: `定妆：${gateChars.length} 个角色都已确认定妆` };

    const compose: { state: HealthState; detail: string } = {
      state: mergeHealth([composeN?.state]),
      detail: [
        composeN ? composeN.detail : "成片：未取到过期报告（未知 · 需确认）",
        imagesN && imagesN.state !== "fresh" ? `静帧：${imagesN.detail}` : "",
        videosN && videosN.state !== "fresh" ? `视频：${videosN.detail}` : "",
      ]
        .filter(Boolean)
        .join("；"),
    };

    return [
      { key: "content", label: "正文", ...content },
      { key: "anchor", label: "锚点", ...anchor },
      { key: "casting", label: "定妆", ...casting },
      { key: "compose", label: "合成", ...compose },
    ];
  };

  const healthStateText = (st: HealthState) =>
    st === "fresh" ? "正常" : st === "stale" ? "已过期" : "未知 · 需确认";

  /**
   * 这一镜该用谁的音色：按台词优先、画面描述其次，找出出场角色里第一个配了 voice 的。
   * 一场戏多人时只取第一个配了音色的，其余音色需后续做「一句一音色」再细分；
   * 都没配就返回空串，交给后端回落到 provider.model / 官方默认音色，不在前端硬编。
   */
  function voiceFor(s: Shot): string {
    const dialogue = String(s.dialogue ?? "");
    const onStage = `${String(s.description ?? "")} ${dialogue}`;
    const hit = chars.filter((c) => {
      const name = String(c.name ?? "").trim();
      return !!name && onStage.includes(name) && String(c.voice ?? "").trim().length > 0;
    });
    if (hit.length === 0) return "";
    // 说话的人优先：在台词里出现的那位音色最对
    const speaker = hit.find((c) => dialogue.includes(String(c.name ?? "").trim()));
    return String((speaker ?? hit[0]).voice ?? "").trim();
  }

  /** 这一镜配音会用什么音色（按钮 tooltip 用，避免配完才知道） */
  const [voiceHint, setVoiceHint] = useState<Record<string, string>>({});
  async function probeVoice(s: Shot) {
    if (voiceHint[String(s.id)]) return;
    try {
      const r = await api.voiceResolve(String(s.id));
      const label =
        r.source === "character"
          ? `将使用：角色音色 ${r.character_name ?? ""}（${r.voice ?? "通道默认"}）`
          : r.source === "project_default"
            ? `将使用：项目默认音色（${r.voice ?? "通道默认"}）`
            : "将使用：全局参数（通道默认音色）";
      setVoiceHint((m) => ({ ...m, [String(s.id)]: label }));
      return label;
    } catch {
      return "";
    }
  }

  /** 提交单镜配音任务（提交即返回） */
  function submitVoiceTask(s: Shot) {
    const key = `tts:${s.id}`;
    if (isSubmitted("tts", s.id)) return;
    if (!String(s.dialogue ?? "").trim()) {
      setTtsNote(`第 ${String(Number(s.index_no)).padStart(2, "0")} 镜没有台词，先填台词再提交配音任务`);
      return;
    }
    setTtsNote("");
    markSubmitted(key);
    void api
      .ttsGenerate(s.id, { voice: voiceFor(s) || undefined })
      .then(async (r) => {
        await load();
        const secs = r.audio_duration ? ` · ${r.audio_duration.toFixed(2)}s` : "";
        toast({ tone: "ok", text: `第${Number(s.index_no)}镜配音任务完成（音色 ${r.voice}${secs}）` });
      })
      .catch((e) => {
        const msg = e instanceof Error ? e.message : String(e);
        setTtsNote(`第 ${String(s.index_no).padStart(2, "0")} 镜配音任务失败：${msg}`);
        toast({
          tone: "err",
          text: `第${Number(s.index_no)}镜配音任务失败：${msg.slice(0, 120)}`,
          action: { label: "重试", onClick: () => submitVoiceTask(s) },
          ttl: 9000,
        });
      })
      .finally(() => {
        clearSubmitted(key);
        void refreshTasks();
      });
    toast({
      text: `已提交第 ${Number(s.index_no)} 镜配音任务`,
      tone: "info",
      action: { label: "任务面板", onClick: () => setTaskOpen(true) },
    });
    void refreshTasks();
  }

  /** 兼容旧调用点：语义已改成「提交任务」 */
  function genVoice(s: Shot) {
    submitVoiceTask(s);
  }

  /**
   * 批量提交配音任务：只补还没配音、且有台词的镜头（避免覆盖已花钱合成的音频）。
   * 交互改成「提交即返回」：一次性提交、按 250ms 错峰发车，不等结果；
   * 进度、失败与重试全部在「任务」面板里看。
   */
  function genAllVoices() {
    const targets = shots.filter((s) => !s.audio_path && String(s.dialogue ?? "").trim());
    if (targets.length === 0) {
      const noLine = shots.filter((s) => !String(s.dialogue ?? "").trim()).length;
      setTtsNote(noLine > 0 ? `没有可配音的镜头：${noLine} 镜都还没填台词` : "所有镜头都已配好音");
      return;
    }
    setTtsNote("");
    targets.forEach((s, i) => window.setTimeout(() => submitVoiceTask(s), i * 250));
    toast({
      text: `已提交 ${targets.length} 个配音任务（不阻塞；进度与失败重试见「任务」面板）`,
      tone: "info",
      action: { label: "任务面板", onClick: () => setTaskOpen(true) },
      ttl: 7000,
    });
  }

  /**
   * 批量提交出图任务：给缺静帧的镜头一次性提交，**不等待**（进度看任务面板）。
   * 门禁提示保留：角色未就绪时出的图是草案，用户可以选择强制继续。
   */
  function genAllImages() {
    const targets = shots.filter((s) => !s.image_path);
    if (targets.length === 0) {
      setImgErr("所有镜头都已有静帧");
      return;
    }
    // P6-1 门禁：角色未就绪先讲清代价，用户可手动强制（强制出的图是草案，不进合成）
    if (gateBlocked) {
      const who = unreadyDetail.length
        ? unreadyDetail.slice(0, 8).join("、") + (unreadyDetail.length > 8 ? ` 等 ${unreadyDetail.length} 个` : "")
        : "（本地估算，未能读取后端就绪状态）";
      const ok = confirm(
        `本批次 ${targets.length} 个镜头里，有 ${shotsNoCasting} 个镜头的角色还没就绪。\n\n` +
          `未就绪：${who}\n` +
          `未就绪 = 缺外观提示词或缺「已采用的定妆照」。这种情况下只能靠文字锚点，同一角色跨镜会漂。\n\n` +
          `仍要提交任务的话：这些镜头会照常出图，但结果标「草案 · 参考待绑定」，不进合成；补齐定妆后重出即转正式。\n` +
          `建议先到「资产 · 角色」出三视图并采用定妆照。\n\n强制继续吗？`,
      );
      if (!ok) return;
    }
    setImgErr("");
    targets.forEach((s, i) => window.setTimeout(() => submitImageTask(s), i * 250));
    toast({
      text: `已提交 ${targets.length} 个出图任务（不阻塞；进度与失败重试见「任务」面板）`,
      tone: "info",
      action: { label: "任务面板", onClick: () => setTaskOpen(true) },
      ttl: 7000,
    });
  }

  if (!episode) {
    return <div className="rounded-lg border border-dashed border-ink-800 px-6 py-14 text-center text-[12.5px] text-ink-500">先选一集剧集。</div>;
  }

  const editShot = editing?.id ? shots.find((x) => x.id === editing.id) : undefined;
  const no = (s: Shot) => String(Number(s.index_no)).padStart(2, "0");
  const overLong = (s: Shot) => Number(s.duration_sec) > 8;

  /**
   * 镜头操作条（P7-5c 可见性修复）：**文案始终显示**，不再用「紧凑模式」把标签藏成纯图标。
   * 布局方案：容器 `flex flex-wrap` + 每个按钮 `shrink-0 whitespace-nowrap`，
   * 文案短的用 11px、表格里用 10.5px；宽度不够时整体换行而不是挤压/截断。
   */
  function renderActions(s: Shot, dense = false) {
    const btn = dense ? "h-6 px-1.5 text-[10.5px]" : "h-7 px-1.5 text-[11px]";
    const icon = dense ? 12 : 13;
    return (
      <div className="flex flex-wrap items-center gap-1" onDoubleClick={(e) => e.stopPropagation()}>
        <Button
          size="sm"
          variant="ghost"
          className={cn("shrink-0 gap-1 whitespace-nowrap", btn)}
          disabled={isSubmitted("image", String(s.id)) || !isTauri()}
          onClick={() => submitImageTask(s)}
          title={
            !isTauri()
              ? "浏览器预览模式无法提交出图任务，请在桌面版操作"
              : isSubmitted("image", String(s.id))
                ? "出图任务已提交，正在执行：进度看「任务」面板"
                : s.image_path
                  ? "提交出图任务（重新生成一版，旧图留在产物候选）"
                  : "提交出图任务：按提示词出一张静帧"
          }
        >
          {isSubmitted("image", String(s.id)) ? <Loader2 size={icon} className="animate-spin" /> : <ImageIcon size={icon} />}
          <span>{isSubmitted("image", String(s.id)) ? "已提交" : "出图任务"}</span>
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className={cn("shrink-0 gap-1 whitespace-nowrap", btn)}
          disabled={isSubmitted("video", String(s.id)) || !isTauri()}
          onClick={() => submitVideoTask(s)}
          title={
            !isTauri()
              ? "浏览器预览模式无法提交视频任务，请在桌面版操作"
              : isSubmitted("video", String(s.id))
                ? "视频任务已提交（生成较慢），进度看「任务」面板"
                : s.video_path
                  ? "提交视频任务（重新生成一版）"
                  : "提交视频任务：按提示词生成一段视频"
          }
        >
          {isSubmitted("video", String(s.id)) ? <Loader2 size={icon} className="animate-spin" /> : <Clapperboard size={icon} />}
          <span>{isSubmitted("video", String(s.id)) ? "已提交" : "视频任务"}</span>
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className={cn("shrink-0 gap-1 whitespace-nowrap", btn)}
          disabled={isSubmitted("tts", String(s.id)) || !isTauri()}
          onMouseEnter={() => void probeVoice(s)}
          onClick={() => submitVoiceTask(s)}
          title={
            !String(s.dialogue ?? "").trim()
              ? "这一镜还没有台词，先填台词再提交配音任务"
              : isSubmitted("tts", String(s.id))
                ? "配音任务已提交，进度看「任务」面板"
                : (voiceHint[String(s.id)] ||
                    (s.audio_path
                      ? "提交配音任务（重新合成一版）"
                      : `提交配音任务${voiceFor(s) ? `（音色 ${voiceFor(s)}）` : ""}`)) +
                  " ｜ 该通道不支持音高，仅记录不生效"
          }
        >
          {isSubmitted("tts", String(s.id)) ? <Loader2 size={icon} className="animate-spin" /> : <Mic size={icon} />}
          <span>{isSubmitted("tts", String(s.id)) ? "已提交" : "配音任务"}</span>
        </Button>
        {String(s.video_path ?? "").trim() ? (
          <Button
            size="sm"
            variant="ghost"
            className={cn("shrink-0 gap-1 whitespace-nowrap text-emerald-400/90 hover:text-emerald-300", btn)}
            onClick={() => setVideoOpen({ src: assetUrl(s.video_path), title: `第 ${no(s)} 镜 · 视频预览` })}
            title="播放这一镜的视频（卡片缩略图就是首帧封面）"
          >
            <Play size={icon} />
            <span>播放</span>
          </Button>
        ) : null}
        <Button
          size="sm"
          variant="ghost"
          className={cn("shrink-0 gap-1 whitespace-nowrap", btn)}
          onClick={() => openCast(s)}
          title="定妆抽屉：本镜角色就绪灯、定妆状态、照片墙与参考集预览，就地补锚点 / 出三视图 / 选图定妆"
        >
          <Users size={icon} />
          <span>定妆</span>
        </Button>
        <span className="mx-0.5 h-5 w-px shrink-0 bg-ink-800" aria-hidden />
        <Button size="sm" variant="ghost" className={cn("shrink-0", dense ? "h-6 px-1" : "h-7 px-1.5")} onClick={() => void move(s, -1)} title="上移">
          <ArrowUp size={icon} />
        </Button>
        <Button size="sm" variant="ghost" className={cn("shrink-0", dense ? "h-6 px-1" : "h-7 px-1.5")} onClick={() => void move(s, 1)} title="下移">
          <ArrowDown size={icon} />
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className={cn("shrink-0 gap-1 whitespace-nowrap", btn)}
          onClick={() => setEditing(s)}
          title="编辑这一镜的全部字段"
        >
          <Pencil size={icon} />
          <span>编辑</span>
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className={cn("shrink-0 text-red-400/80 hover:text-red-300", dense ? "h-6 px-1" : "h-7 px-1.5")}
          onClick={() => void removeShot(s)}
          title="删除这一镜（软删，产物仍留在候选里）"
        >
          <Trash2 size={icon} />
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <SectionTitle
        extra={
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[12px] text-ink-500">
              {episode ? `第${Number(episode.index_no)}集 · ${String(episode.title ?? "")}` : "未选剧集"}
              {" · "}
              {shots.length} 镜 · 合计 {fmtDuration(totalSec)} · 已出图 {withImg}/{shots.length} · 已配音 {voiced}/{shots.length}
            </span>
            {shots.length > 0 ? (
              <button
                className={cn(
                  "f2-focus flex h-7 items-center gap-1 rounded-md border px-2 text-[12px]",
                  auditBad.length === 0
                    ? "border-emerald-900/60 text-emerald-400/90"
                    : "border-amber-900/70 text-amber-400 hover:border-amber-700",
                )}
                onClick={() => {
                  setAuditNote("");
                  setAuditOpen(true);
                }}
                title={auditBad.length === 0 ? "全部镜头的提示词体检通过" : "点开看哪些镜头的提示词不合格"}
              >
                <ShieldCheck size={13} /> 体检 {auditOk}/{audits.length}
              </button>
            ) : null}
            <div className="flex items-center overflow-hidden rounded-md border border-ink-700">
              <button
                className={cn(
                  "f2-focus flex h-7 shrink-0 items-center gap-1 px-2 text-[12px]",
                  view === "card" ? "bg-ink-800 text-ink-100" : "text-ink-500 hover:text-ink-200",
                )}
                onClick={() => setView("card")}
                title="卡片视图：缩略图 + 全文可读"
              >
                <LayoutGrid size={13} /> <span className="whitespace-nowrap">卡片</span>
              </button>
              <button
                className={cn(
                  "f2-focus flex h-7 shrink-0 items-center gap-1 border-l border-ink-700 px-2 text-[12px]",
                  view === "table" ? "bg-ink-800 text-ink-100" : "text-ink-500 hover:text-ink-200",
                )}
                onClick={() => setView("table")}
                title="紧凑表格视图：一屏看更多镜头"
              >
                <Table2 size={13} /> <span className="whitespace-nowrap">表格</span>
              </button>
              <button
                className={cn(
                  "f2-focus flex h-7 shrink-0 items-center gap-1 border-l border-ink-700 px-2 text-[12px]",
                  view === "canvas" ? "bg-ink-800 text-ink-100" : "text-ink-500 hover:text-ink-200",
                )}
                onClick={() => setView("canvas")}
                title="画布视图（只读）：网格排布整集静帧，看节奏与景别重复；点一格跳回卡片"
              >
                <GalleryHorizontalEnd size={13} /> <span className="whitespace-nowrap">画布</span>
              </button>
            </div>
            <Button
              disabled={!episode || shots.length === 0}
              onClick={() => openPlan()}
              title="本集生产向导：状态总览 / 按步骤待办 / 合成前检查（每一步都跳到本页现有操作，可随时中断）"
            >
              <ListChecks size={14} /> 本集生产向导
            </Button>
            <Button
              onClick={() => {
                setTaskOpen(true);
                void refreshTasks();
              }}
              title="任务面板：出图 / 视频 / 配音任务的进度、失败原因与重试（数据来自 job 表）"
            >
              {activeTaskCount > 0 ? <Loader2 size={14} className="animate-spin" /> : <ListChecks size={14} />} 任务
              {activeTaskCount > 0 ? ` ${activeTaskCount}` : submittedCount > 0 ? ` ${submittedCount}…` : ""}
            </Button>
            <div className="flex items-center gap-1 rounded-md border border-ink-700 px-1">
              <Select
                className="h-7 w-auto border-0 bg-transparent px-1 text-[11.5px]"
                value={epBuildTarget}
                onChange={(e) => setEpBuildTarget(e.target.value as "image" | "video")}
                title="要重组哪一路提示词（出图 110-190 字 / 生视频 60-120 字）"
              >
                <option value="image">出图</option>
                <option value="video">生视频</option>
              </Select>
              <Select
                className="h-7 w-auto border-0 bg-transparent px-1 text-[11.5px]"
                value={epBuildOnly}
                onChange={(e) => setEpBuildOnly(e.target.value as "missing" | "all" | "stale")}
                title="范围：只补空提示词的镜头 / 只重装快照过期的镜头 / 全部重装"
              >
                <option value="missing">只补空的</option>
                <option value="stale">只重装过期的</option>
                <option value="all">全部重装</option>
              </Select>
              <Button
                size="sm"
                variant="ghost"
                disabled={!episode || shots.length === 0 || epBuildBusy || pbBusy !== ""}
                onClick={() => void runEpisodeBuild()}
                title={
                  !episode
                    ? "先选一集"
                    : shots.length === 0
                      ? "本集还没有镜头"
                      : "按七段结构给本集镜头重组提示词：只写自动稿，手改稿（prompt_auto=0）一律跳过"
                }
              >
                {epBuildBusy ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />} 本集重组提示词
              </Button>
            </div>
            <Button
              disabled={shots.length === 0}
              onClick={() => void openAssetsPanel()}
              title={shots.length === 0 ? "本集还没有镜头" : "查看本集所有镜头的候选产物，并把其中一个设为当前采用"}
            >
              <ImageIcon size={14} /> 产物候选
            </Button>
            <Button
              disabled={!!batch || missingImg === 0 || !isTauri()}
              onClick={() => void genAllImages()}
              title={
                !isTauri()
                  ? "浏览器预览模式无法调用出图通道，请在桌面版操作"
                  : missingImg === 0
                    ? "本集所有镜头都已有静帧，无需再出图"
                    : `批量提交出图任务：给 ${missingImg} 个缺静帧的镜头各提交一个出图任务（不阻塞界面）`
              }
            >
              {batch ? <Loader2 size={14} className="animate-spin" /> : <ImageIcon size={14} />}
              {`批量提交出图任务${missingImg ? ` (${missingImg})` : ""}`}
            </Button>
            {/* T2-1：批量出图旁常驻状态——缺定妆时给出可点跳转与原因，定妆齐了自动消失 */}
            {castMissing.length > 0 ? (
              <button
                type="button"
                className="f2-focus flex items-center gap-1 rounded border border-amber-900/70 bg-amber-950/25 px-2 py-1 text-[11.5px] text-amber-300 hover:border-amber-700"
                title={`${castMissing.length} 个角色还没定妆（${castMissing
                  .map((c) => c.name || c.id)
                  .slice(0, 6)
                  .join("、")}）：现在出图会标「草案 · 参考待绑定」且不进合成。判定依据 casting_ref 或照片表 adopted=1。`}
                onClick={() => window.dispatchEvent(new CustomEvent("f2-goto", { detail: "assets" }))}
              >
                先去资产页定妆（{castMissing.length}）
              </button>
            ) : gate ? (
              <span className="text-[11.5px] text-emerald-400/80" title="本集关联角色都已定妆，可以放心批量出图">
                定妆已齐
              </span>
            ) : null}
            <Button
              disabled={!isTauri() || missingVoice === shots.length}
              onClick={() => void genAllVoices()}
              title={
                !isTauri()
                  ? "浏览器预览模式无法调用配音通道，请在桌面版操作"
                  : missingVoice === 0
                    ? "本集所有有台词的镜头都已有配音"
                    : `全部配本集音：给 ${missingVoice} 个有台词但缺配音的镜头配音（已有配音的不覆盖）`
              }
            >
              <Mic size={14} />
              {`批量提交配音任务${missingVoice ? ` (${missingVoice})` : ""}`}
            </Button>
            <Button
              disabled={splitBusy || !!batch}
              onClick={() => void buildPreview()}
              title={
                !String(episode?.script ?? "").trim()
                  ? "本集还没有已保存的剧本正文：先去「剧本」生成并保存正文"
                  : "模型拆本集镜：按已保存的正文拆镜，并为每镜写出图与生视频提示词（失败回落本地规则）"
              }
            >
              {splitBusy ? <Loader2 size={14} className="animate-spin" /> : <Wand2 size={14} />} {splitBusy ? splitNote || "拆镜中…" : "模型拆本集镜"}
            </Button>
            <Button variant="primary" onClick={() => setEditing(blankShot(episode.id, shots.length + 1))}>
              <Plus size={14} /> 新增镜头
            </Button>
          </div>
        }
      >
        镜头表
      </SectionTitle>

      {/* T2-1 体检条：正文 / 锚点 / 定妆 / 合成。unknown 必须显示「未知 · 需确认」，不许写「正常」 */}
      <div className="rounded-md border border-ink-800 bg-ink-950/40 px-2 py-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-[11px] font-medium tracking-wider text-ink-500">体检</span>
          {healthSegments().map((seg) => {
            const open = healthOpen === seg.key;
            const tone =
              seg.state === "fresh"
                ? "border-emerald-900/60 bg-emerald-950/25 text-emerald-300"
                : seg.state === "stale"
                  ? "border-amber-900/70 bg-amber-950/25 text-amber-300 hover:border-amber-700"
                  : "border-ink-700 bg-ink-900/50 text-ink-400 hover:border-ink-500";
            return (
              <button
                key={seg.key}
                type="button"
                className={cn("f2-focus flex items-center gap-1.5 rounded border px-2 py-1 text-[11.5px]", tone)}
                title={seg.detail}
                onClick={() => setHealthOpen(open ? "" : seg.key)}
              >
                <span className="text-ink-200">{seg.label}</span>
                <span>{healthStateText(seg.state)}</span>
                {seg.state === "stale" ? <span className="text-[10.5px]">（点开看原因）</span> : null}
                <ChevronDown size={11} className={open ? "rotate-180 transition-transform" : "transition-transform"} />
              </button>
            );
          })}
          <Button
            size="sm"
            variant="ghost"
            className="ml-auto h-6 px-1.5 text-[11px]"
            disabled={healthBusy}
            onClick={() => setGateNonce((n) => n + 1)}
            title="重新计算本集逐节点过期状态（写库操作后也可用）"
          >
            {healthBusy ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />} 刷新
          </Button>
        </div>
        {healthOpen ? (
          <div className="mt-1.5 space-y-1 border-t border-ink-800 pt-1.5 text-[11.5px] leading-5">
            {(() => {
              const seg = healthSegments().find((x) => x.key === healthOpen);
              if (!seg) return null;
              return (
                <>
                  <div className="text-ink-300">
                    {seg.label}：{healthStateText(seg.state)}
                  </div>
                  <div className="break-words text-ink-500">{seg.detail}</div>
                  {seg.key === "casting" && castMissing.length > 0 ? (
                    <Button
                      size="sm"
                      variant="outline"
                      className="mt-1"
                      onClick={() => window.dispatchEvent(new CustomEvent("f2-goto", { detail: "assets" }))}
                    >
                      去资产页定妆
                    </Button>
                  ) : null}
                  {health ? (
                    <div className="text-[10.5px] text-ink-600">
                      报告时间 {health.checked_at} · 新鲜 {health.summary.fresh} / 过期 {health.summary.stale} / 未知{" "}
                      {health.summary.unknown}（节点：setting → outline → script → shots → images → videos → compose）
                    </div>
                  ) : (
                    <div className="text-[10.5px] text-ink-600">
                      没取到过期报告：所有节点按「未知 · 需确认」显示，不代表一致
                    </div>
                  )}
                </>
              );
            })()}
          </div>
        ) : null}
      </div>

      {/* P7-2 本集批量重组的统计（只在跑过一次后出现；口径与后端 stats 一一对应） */}
      {epBuild ? (
        <div className="rounded-md border border-ink-800 bg-ink-950/40 px-3 py-2 text-[11.5px] leading-5">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-ink-400">
            <span className="rounded border border-ink-700 px-1.5 py-0.5 text-[10.5px] text-ink-300">
              本集重组 · {epBuild.target === "video" ? "生视频" : "出图"} ·{" "}
              {epBuild.only === "all" ? "全部重装" : epBuild.only === "stale" ? "只重装过期的" : "只补空的"}
            </span>
            <span className="text-emerald-400/90">写入 {epBuild.stats.written} 镜</span>
            <span className="text-amber-400/90">跳过手改 {epBuild.stats.skipped_manual} 镜</span>
            <span className="text-ink-500">跳过已删 {epBuild.stats.skipped_deleted} 镜</span>
            <span className="text-ink-500">
              未命中范围 {Math.max(0, epBuild.stats.skipped - epBuild.stats.skipped_manual)} 镜
            </span>
            <span>
              字数 {epBuild.stats.len_min}~{epBuild.stats.len_max}（目标 {epBuild.stats.band.min}-
              {epBuild.stats.band.max}）· 达标 {Math.round(epBuild.stats.in_range_ratio * 100)}%
            </span>
            {epBuild.stats.failed > 0 ? <span className="text-red-400">失败 {epBuild.stats.failed} 镜</span> : null}
            <button
              className="ml-auto text-ink-500 underline decoration-dotted hover:text-ink-300"
              onClick={() => setEpBuild(null)}
              title="关掉这条统计（不影响已写入内容）"
            >
              收起
            </button>
          </div>
          {epBuild.rows.filter((r) => !r.ok || (r.issues?.length ?? 0) > 0).length > 0 ? (
            <ul className="mt-1 space-y-0.5 text-amber-400/90">
              {epBuild.rows
                .filter((r) => !r.ok || (r.issues?.length ?? 0) > 0)
                .slice(0, 5)
                .map((r) => (
                  <li key={r.shot_id}>
                    第 {Number(r.index_no ?? 0)} 镜：{(r.issues ?? []).join("；") || "体检未通过"}
                  </li>
                ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {epBuildErr ? (
        <div className="rounded-md border border-red-900/60 bg-red-950/20 px-3 py-2 text-[11.5px] leading-5 text-red-300">
          {epBuildErr}
        </div>
      ) : null}

      {changes.length > 0 ? (
        <div className="rounded-md border border-indigo-900/60 bg-indigo-950/20 px-3 py-2 text-[12px] leading-5 text-indigo-300">
          <button className="text-left underline" onClick={() => setChangesOpen((v) => !v)}>
            AI 修改过 {changes.length} 处{changesOpen ? "（收起）" : "（点开看）"}
          </button>
          {changesOpen ? (
            <ul className="mt-1 space-y-1">
              {changes.map((c) => (
                <li key={c.id} className="flex flex-wrap items-center gap-2">
                  <span className="rounded border border-indigo-800/60 px-1.5 py-0.5 text-[11px]">{String(c.field ?? "description")}</span>
                  <span className="min-w-0 flex-1 truncate text-indigo-200/80">{String(c.summary ?? "")}</span>
                  <Button size="sm" variant="ghost" title="确认保留 AI 改后的文本" onClick={() => void acceptShotChange(c.id)}>
                    接受
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-amber-400/80 hover:text-amber-300"
                    title="恢复 AI 改写前的文本；若当前版本已变则拒绝覆盖"
                    onClick={() => void rollbackShotChange(c)}
                  >
                    回滚
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {changes.length === 0 ? (
        <div className="rounded-md border border-ink-800 bg-ink-950/30 px-3 py-1.5 text-[11.5px] leading-5 text-ink-500">
          AI 修改 0 处 —— 拆镜或 AI 改写镜头文本后，这里会出现「AI 修改过 N 处」，可逐条接受或回滚
        </div>
      ) : null}

      {gateBlocked ? (
        <div className="rounded-md border border-amber-900/70 bg-amber-950/25 px-3 py-2 text-[12px] leading-5 text-amber-300">
          <div className="flex flex-wrap items-start gap-2">
            <span className="min-w-0 flex-1">
              角色未就绪 {unreadyNames.length} 个，本集有 {shotsNoCasting} 个镜头受影响，跨镜一致性无法保证。
              展开清单可以就地补：缺锚点就补锚点，缺定妆就在本页设定妆，不用再跳资产页。
              <span className="block text-amber-400/80">
                未就绪：{unreadyDetail.slice(0, 6).join("、")}
                {unreadyDetail.length > 6 ? ` 等 ${unreadyDetail.length} 个` : ""}
              </span>
              <span className="block text-amber-500/70">
                现在出图不会拦死：结果标「草案 · 参考待绑定」、卡片带黄色「草案」徽章，且不进合成；补齐定妆后重出即成正式。
              </span>
              {unboundCount > 0 ? (
                <span className="block text-amber-500/70">
                  另有 {unboundCount}/{shots.length} 个镜头没绑定角色（历史数据没有 character_ids），这些镜头门禁无从判定，只会按空镜出图。
                  重新拆镜（按角色名匹配）后才会写入关联。
                </span>
              ) : null}
            </span>
            <Button
              size="sm"
              variant="ghost"
              className="shrink-0"
              onClick={() => setGateOpen((v) => !v)}
              title={gateOpen ? "收起缺口清单" : "展开成可操作清单：每个角色缺什么、就地补什么"}
            >
              {gateOpen ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
              {gateOpen ? "收起清单" : "展开清单"}
            </Button>
          </div>

          {gateOpen && gate ? (
            <div className="mt-2 space-y-1 border-t border-amber-900/50 pt-2">
              {gate.characters.filter((c) => !c.ready).length === 0 ? (
                <div className="text-amber-400/80">清单里的角色都已经就绪了。</div>
              ) : (
                gate.characters
                  .filter((c) => !c.ready)
                  .map((c) => {
                    const miss = (c.missing ?? []).map(missingName).join("、") || "—";
                    const needAnchor = (c.missing ?? []).includes("prompt");
                    const needCasting = (c.missing ?? []).includes("casting");
                    return (
                      <div
                        key={c.id}
                        className="flex flex-wrap items-center gap-2 rounded border border-amber-900/40 bg-amber-950/20 px-2 py-1"
                      >
                        <span className="min-w-0 flex-1 truncate text-amber-200">
                          {c.name || c.id}
                          <span className="ml-2 text-amber-400/80">缺 {miss}</span>
                          <span className="ml-2 text-amber-500/70">
                            {Number(c.photo_count ?? 0)} 张照片
                          </span>
                        </span>
                        {needAnchor ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="shrink-0"
                            onClick={() =>
                              setGateAnchorEdit({ id: String(c.id), name: String(c.name ?? ""), text: "" })
                            }
                            title="就地填写外观锚点（写 character.sheet_prompt，与资产页同一字段）"
                          >
                            <Pencil size={12} /> 补锚点
                          </Button>
                        ) : null}
                        {needCasting ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="shrink-0"
                            onClick={() => openCastForCharacter(String(c.id))}
                            title="打开用到该角色的镜头定妆抽屉：出三视图 / 选图 / 设为定妆"
                          >
                            <ImageIcon size={12} /> 去定妆
                          </Button>
                        ) : null}
                      </div>
                    );
                  })
              )}

              {gateAnchorEdit ? (
                <div className="rounded border border-ink-700 bg-ink-950/50 px-2 py-1.5">
                  <div className="mb-1 text-[11.5px] text-ink-300">
                    补锚点 · {gateAnchorEdit.name || gateAnchorEdit.id}
                    <span className="ml-2 text-ink-500">写进 character.sheet_prompt（锚点原句会逐字进提示词）</span>
                  </div>
                  <Textarea
                    rows={2}
                    value={gateAnchorEdit.text}
                    placeholder="例：林渡，二十七八岁男性，窄长脸，单眼皮，眉骨高，短发略乱，常穿深灰立领外套。"
                    onChange={(e) => setGateAnchorEdit((s) => (s ? { ...s, text: e.target.value } : s))}
                  />
                  <div className="mt-1 flex items-center gap-2">
                    <Button size="sm" variant="primary" onClick={() => void saveGateAnchor()}>
                      保存锚点
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setGateAnchorEdit(null)}>
                      取消
                    </Button>
                  </div>
                </div>
              ) : null}

              {gate.unbound_shots.length > 0 ? (
                <div className="flex flex-wrap items-center gap-2 rounded border border-amber-900/40 bg-amber-950/20 px-2 py-1">
                  <span className="min-w-0 flex-1 text-amber-200">
                    未绑定角色的镜头：第 {gate.unbound_shots.slice(0, 12).join("、")} 镜
                    {gate.unbound_shots.length > 12 ? ` 等 ${gate.unbound_shots.length} 个` : ""}
                  </span>
                  <Button size="sm" variant="ghost" className="shrink-0" onClick={openRebind} title="按角色名批量回填 character_ids">
                    <UserPlus size={12} /> 按角色名回填
                  </Button>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : gate && gate.characters.length === 0 ? (
        <div className="rounded-md border border-ink-800 bg-ink-950/40 px-3 py-2 text-[12px] leading-5 text-ink-400">
          本集镜头还没有绑定任何角色（{unboundCount}/{shots.length} 个镜头无 character_ids），门禁无从判定。
          重新拆镜后会按角色名自动写入关联，届时这里才显示角色就绪状态。
        </div>
      ) : null}

      {unboundCount > 0 ? (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-ink-700 bg-ink-900/60 px-3 py-2 text-[12px] leading-5 text-ink-300">
          <span className="min-w-0 flex-1">
            本集有 {unboundCount}/{shots.length} 个镜头没有角色关联，门禁对它们无从判定。
            可以按「镜头描述 + 台词」里的角色名把这些关联补回来：默认只补空绑定（已有的一律不动），先给清单、你确认后才写库。
          </span>
          <Button
            size="sm"
            className="shrink-0"
            onClick={openRebind}
            title="按镜头描述/台词中的角色名匹配，回填 shot.character_ids"
          >
            <UserPlus size={12} /> 按角色名回填关联
          </Button>
        </div>
      ) : null}

      {stale ? (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-amber-900/70 bg-amber-950/30 px-3 py-2 text-[12px] leading-5 text-amber-300">
          <span className="min-w-0 flex-1">
            本集正文已变更，分镜可能已过期（{staleShots.length}/{shots.length} 个镜头基于旧正文）。
            重新拆镜默认保留已有出图/配音，只有对不上的旧产物会被列出来。
          </span>
          <Button size="sm" disabled={splitBusy || !!batch} title="按当前已保存的正文重新拆本集镜（走保留产物的重建流程）" onClick={() => void buildPreview()}>
            {splitBusy ? <Loader2 size={12} className="animate-spin" /> : <Wand2 size={12} />} 重新拆本集镜
          </Button>
        </div>
      ) : null}

      {orphans.length > 0 ? (
        <div className="rounded-md border border-ink-800 bg-ink-950/40 px-3 py-2 text-[12px] leading-5 text-ink-400">
          <div className="flex items-center gap-2">
            <span className="font-medium text-ink-300">未挂载产物 {orphans.length} 个</span>
            <span className="text-ink-600">重建后没能对齐到新镜头，文件仍在磁盘、未删除</span>
            <button className="ml-auto text-ink-500 underline" onClick={() => setOrphans([])}>
              清除列表
            </button>
          </div>
          <ul className="mt-1 max-h-28 overflow-auto">
            {orphans.slice(0, 20).map((o, k) => (
              <li key={k} className="truncate font-mono text-[11.5px]">
                第{o.index_no}集旧镜头 · {o.kind} · {o.path}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {imgErr ? (
        <div className="rounded-md border border-[#7a3b2e]/70 bg-[#2a1a16]/40 px-3 py-2 text-[12px] leading-5 text-[#e8a68c]">{imgErr}</div>
      ) : null}

      {ttsNote ? (
        <div className="rounded-md border border-ink-700 bg-ink-850/60 px-3 py-2 text-[12px] leading-5 text-ink-300">{ttsNote}</div>
      ) : null}

      {shots.length === 0 ? (
        <EmptyState
          title="还没有镜头"
          desc="单镜目标 1.5-8 秒；超过 8 秒的连续动作必须在这里拆成两个镜头，不要用长镜头糊过去。"
          action={
            <Button variant="primary" className="mt-2" onClick={() => setEditing(blankShot(episode.id, 1))}>
              <Plus size={14} /> 新增镜头
            </Button>
          }
        />
      ) : view === "card" ? (
        <div className="space-y-2.5">
          {shots.map((s) => (
            <Card
              key={s.id}
              id={`shot-${s.id}`}
              className={cn(
                "p-3 transition-colors",
                selId === s.id ? "border-ember-500/60 bg-ink-850/50" : "hover:border-ink-700",
              )}
              onClick={() => setSelId(s.id)}
              onDoubleClick={() => setEditing(s)}
            >
              <div className="flex gap-3">
                <div className="flex shrink-0 flex-col items-stretch gap-1.5">
                  {String(s.video_path ?? "").trim() ? (
                    <button
                      type="button"
                      className="group relative shrink-0 overflow-hidden rounded-md border border-ink-700 bg-black"
                      style={{ width: THUMB_W, height: THUMB_H }}
                      title="点击播放这条视频（卡片上是首帧封面）"
                      onClick={(e) => {
                        e.stopPropagation();
                        setVideoOpen({ src: assetUrl(s.video_path), title: `第 ${no(s)} 镜 · 视频预览` });
                      }}
                    >
                      <video
                        src={`${assetUrl(s.video_path)}#t=0.1`}
                        preload="metadata"
                        muted
                        playsInline
                        className="h-full w-full object-cover opacity-90 group-hover:opacity-100"
                      />
                      <span className="pointer-events-none absolute inset-0 flex items-center justify-center">
                        <span className="flex h-9 w-9 items-center justify-center rounded-full bg-black/60 text-white ring-1 ring-white/40 group-hover:bg-black/85">
                          <Play size={16} />
                        </span>
                      </span>
                      <span className="pointer-events-none absolute bottom-1 left-1 rounded bg-black/70 px-1 text-[10px] text-white/90">
                        视频
                      </span>
                    </button>
                  ) : (
                    <Thumb
                      src={assetUrl(s.image_path)}
                      width={THUMB_W}
                      height={THUMB_H}
                      placeholder={isSubmitted("image", String(s.id)) ? "出图任务已提交…" : "待出图"}
                      onExpand={() => setZoom({ src: assetUrl(s.image_path), caption: `镜头 ${no(s)} · ${String(s.description ?? "")}` })}
                    />
                  )}
                  <div className="flex items-center justify-between text-[11.5px] text-ink-500">
                    <span className="font-mono">#{no(s)}</span>
                    {s.video_path ? (
                      <button
                        type="button"
                        className="inline-flex items-center gap-0.5 text-emerald-400 hover:text-emerald-300"
                        title="播放视频（首帧即卡片封面）"
                        onClick={(e) => {
                          e.stopPropagation();
                          setVideoOpen({ src: assetUrl(s.video_path), title: `第 ${no(s)} 镜 · 视频预览` });
                        }}
                      >
                        <Film size={10} /> 播放
                      </button>
                    ) : null}
                    {s.audio_path ? (
                      <span className="inline-flex items-center gap-0.5 text-emerald-400" title={`配音：${s.audio_path}`}>
                        <Mic size={10} /> {s.audio_duration ? `${Number(s.audio_duration).toFixed(1)}s` : "有配音"}
                      </span>
                    ) : null}
                  </div>
                </div>

                <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <Badge tone={String(s.status) === "done" ? "ok" : "neutral"}>{String(s.status ?? "draft")}</Badge>
                      <Badge tone="neutral">{String(s.shot_size ?? "中景")}</Badge>
                      <Badge tone="neutral">{String(s.camera ?? "固定")}</Badge>
                      <Badge tone={overLong(s) ? "warn" : "accent"}>{Number(s.duration_sec ?? 0)}s</Badge>
                      <span
                        className="inline-flex items-center gap-1"
                        title={
                          String(s.scene_id ?? "").trim()
                            ? "已绑定场景：出图时按 scene_id 取场景参考图，不再靠文案猜"
                            : "未绑定场景：出图时回落到「描述里出现场景名 / 场景氛围词」的文案匹配"
                        }
                      >
                        <Select
                          className="h-6 w-auto border-ink-800 bg-ink-950/60 px-1 text-[10.5px]"
                          value={String(s.scene_id ?? "")}
                          disabled={!!sceneBusy[String(s.id)]}
                          onClick={(e) => e.stopPropagation()}
                          onDoubleClick={(e) => e.stopPropagation()}
                          onChange={(e) => void bindScene(s, e.target.value)}
                        >
                          <option value="">场景：未绑定（文案兜底）</option>
                          {locations.map((l) => (
                            <option key={l.id} value={l.id}>
                              {l.name || l.id}
                            </option>
                          ))}
                        </Select>
                        <span
                          className={
                            String(s.scene_id ?? "").trim() ? "text-[10.5px] text-emerald-400/80" : "text-[10.5px] text-ink-600"
                          }
                        >
                          {String(s.scene_id ?? "").trim() ? "scene_id 命中" : "文案兜底"}
                        </span>
                      </span>
                      {s.image_draft ? (
                        <span className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            className="f2-focus rounded border border-amber-800/70 bg-amber-950/40 px-1.5 py-0.5 text-[10.5px] text-amber-300 hover:border-amber-600"
                            title={`草案成因：${draftReasons[String(s.id)] || "参考待绑定"}（本镜出图时没取到定妆照，只能靠文字锚点，这张静帧不进合成）。点开定妆抽屉看是谁没定妆`}
                            onClick={() => openCast(s)}
                          >
                            草案 · {draftReasons[String(s.id)] || "参考待绑定"}
                          </button>
                          <button
                            type="button"
                            className="f2-focus rounded border border-ink-700 px-1.5 py-0.5 text-[10.5px] text-ink-300 hover:border-ink-500 hover:text-ink-100"
                            title="补齐定妆后按参考集重出这一镜（旧草案图留在候选里，不删）"
                            onClick={() => openCast(s, "补定妆后在底部点「提交重出任务」，即可把这张草案换成正式图")}
                          >
                            补定妆·重出
                          </button>
                        </span>
                      ) : null}
                      {overLong(s) ? <span className="text-[12px] text-amber-400">超过 8 秒，需拆镜</span> : null}
                    </div>
                  </div>

                  {/* 操作条单独占一行并允许换行：文案始终可见，不会被卡片宽度挤成图标 */}
                  <div className="mt-1.5 border-t border-ink-800/70 pt-1.5">{renderActions(s)}</div>

                  <div className="text-[13px] leading-6 text-ink-100">
                    {String(s.description ?? "").trim() ? (
                      <Expandable text={String(s.description)} lines={2} />
                    ) : (
                      <span className="text-ink-400">未填写画面描述</span>
                    )}
                  </div>

                  {String(s.dialogue ?? "").trim() ? (
                    <div className="flex gap-1.5 rounded-md bg-ink-950/50 px-2 py-1.5">
                      <Quote size={13} className="mt-1 shrink-0 text-ink-400" />
                      <div className="min-w-0 flex-1">
                        <Expandable text={String(s.dialogue)} lines={2} />
                      </div>
                    </div>
                  ) : null}

                  {(() => {
                    const au = auditMap.get(s.id);
                    if (!au || au.issues.length === 0) return null;
                    return (
                      <div className="flex flex-wrap items-center gap-1.5 rounded-md border border-amber-900/50 bg-amber-950/20 px-2 py-1">
                        <AlertTriangle size={12} className="shrink-0 text-amber-400" />
                        <span className="text-[11.5px] leading-5 text-amber-300/90">{au.issues.join(" · ")}</span>
                      </div>
                    );
                  })()}

                  <div className="grid grid-cols-1 gap-x-4 gap-y-1 border-t border-ink-800 pt-1.5 xl:grid-cols-2">
                    <Expandable label="出图提示词" text={String(s.prompt ?? "")} tone="dim" lines={2} />
                    <Expandable label="生视频提示词" text={String(s.video_prompt ?? "")} tone="dim" lines={2} />
                  </div>
                </div>
              </div>
            </Card>
          ))}
        </div>
      ) : view === "canvas" ? (
        <Card className="p-3">
          <div className="mb-2 flex flex-wrap items-center gap-2 text-[11.5px] leading-5 text-ink-500">
            <span>画布视图（只读）：按镜号排布整集静帧，看节奏与景别重复；点一格跳回卡片视图</span>
            <span className="text-ink-600">
              已出图 {withImg}/{shots.length} · 草案 {shots.filter((s) => s.image_draft).length}
            </span>
            {(() => {
              const dup = shots
                .filter(
                  (s, i) =>
                    i > 0 &&
                    String(s.shot_size ?? "").trim() !== "" &&
                    String(s.shot_size ?? "") === String(shots[i - 1].shot_size ?? ""),
                )
                .map((s) => Number(s.index_no));
              return dup.length > 0 ? (
                <span className="text-amber-400/90" title="相邻两镜同一个景别：连看会显得平，考虑换景别或拆镜">
                  连续同景别：第 {dup.slice(0, 12).join("、")} 镜{dup.length > 12 ? " 等" : ""}
                </span>
              ) : (
                <span className="text-emerald-400/80">没有连续同景别</span>
              );
            })()}
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            {shots.map((s) => (
              <button
                key={s.id}
                type="button"
                className="group flex flex-col overflow-hidden rounded-md border border-ink-800 bg-ink-950/40 p-1 text-left transition-colors hover:border-ember-500/60"
                title={`第${no(s)}镜 · ${String(s.description ?? "").slice(0, 60)}｜点击跳回卡片视图`}
                onClick={() => {
                  setView("card");
                  setSelId(String(s.id));
                  window.setTimeout(() => {
                    document.getElementById(`shot-${s.id}`)?.scrollIntoView({ block: "center", behavior: "smooth" });
                  }, 60);
                }}
              >
                <Thumb
                  src={assetUrl(s.image_path)}
                  width={160}
                  height={284}
                  placeholder={isSubmitted("image", String(s.id)) ? "任务已提交…" : "待出图"}
                  className="w-full"
                />
                <div className="mt-1 flex items-center justify-between text-[11px] text-ink-400">
                  <span className="font-mono">#{no(s)}</span>
                  <span>{Number(s.duration_sec ?? 0)}s</span>
                </div>
                <div className="flex flex-wrap items-center gap-1 text-[10.5px]">
                  <span className="text-ink-600">{String(s.shot_size ?? "") || "未设景别"}</span>
                  {s.video_path ? (
                    <button
                      type="button"
                      className="inline-flex items-center gap-0.5 text-emerald-400 hover:text-emerald-300"
                      title="播放视频"
                      onClick={(e) => {
                        e.stopPropagation();
                        setVideoOpen({ src: assetUrl(s.video_path), title: `第 ${no(s)} 镜 · 视频预览` });
                      }}
                    >
                      <Play size={9} /> 播放
                    </button>
                  ) : null}
                  {s.audio_path ? <span className="text-emerald-400/90">配音</span> : null}
                  {s.image_draft ? <span className="text-amber-400">草案</span> : null}
                  {!String(s.image_path ?? "").trim() && !String(s.video_path ?? "").trim() ? (
                    <span className="text-ink-600">无素材</span>
                  ) : null}
                </div>
              </button>
            ))}
          </div>
        </Card>
      ) : (
        <Card className="overflow-hidden">
          <table className="w-full table-fixed text-[12.5px]">
            <thead className="bg-ink-850/80 text-[12px] text-ink-500">
              <tr>
                <th className="w-[52px] px-2 py-2 text-left font-medium">#</th>
                <th className="w-[124px] px-2 py-2 text-left font-medium">静帧</th>
                <th className="px-2 py-2 text-left font-medium">画面 / 提示词</th>
                <th className="w-[26%] px-2 py-2 text-left font-medium">台词</th>
                <th className="w-[64px] px-2 py-2 text-left font-medium">景别</th>
                <th className="w-[76px] px-2 py-2 text-left font-medium">机位</th>
                <th className="w-[64px] px-2 py-2 text-left font-medium">运镜</th>
                <th className="w-[56px] px-2 py-2 text-left font-medium">时长</th>
                <th className="w-[224px] px-2 py-2 text-right font-medium">操作</th>
              </tr>
            </thead>
            <tbody>
              {shots.map((s) => (
                <tr
                  key={s.id}
                  className={cn(
                    "cursor-pointer border-t border-ink-800/80 align-top",
                    selId === s.id ? "bg-ink-850/70" : "hover:bg-ink-850/40",
                  )}
                  onClick={() => setSelId(s.id)}
                  onDoubleClick={() => setEditing(s)}
                  title="双击编辑本镜"
                >
                  <td className="px-2 py-2 font-mono text-ink-400">{no(s)}</td>
                  <td className="px-2 py-2">
                    <Thumb
                      src={assetUrl(s.image_path)}
                      width={56}
                      height={100}
                      rounded="rounded"
                      placeholder="无图"
                      onExpand={() => setZoom({ src: assetUrl(s.image_path), caption: `镜头 ${no(s)}` })}
                    />
                    {String(s.video_path ?? "").trim() ? (
                      <button
                        type="button"
                        className="mt-1 inline-flex w-full items-center justify-center gap-0.5 rounded border border-ink-700 py-0.5 text-[10.5px] text-emerald-400 hover:border-emerald-700 hover:text-emerald-300"
                        title="播放这一镜的视频（卡片/表格里都是首帧封面）"
                        onClick={(e) => {
                          e.stopPropagation();
                          setVideoOpen({ src: assetUrl(s.video_path), title: `第 ${no(s)} 镜 · 视频预览` });
                        }}
                      >
                        <Play size={10} /> 播放
                      </button>
                    ) : null}
                  </td>
                  <td className="px-2 py-2">
                    <div className="text-[12.5px] leading-5 text-ink-100">
                      <Expandable text={String(s.description ?? "")} lines={2} />
                    </div>
                    {String(s.prompt ?? "").trim() ? (
                      <div className="mt-1 text-[12px] leading-4 text-ink-500">
                        <Expandable text={String(s.prompt)} label="图：" lines={1} tone="dim" />
                        {Number(s.prompt_auto ?? 1) === 0 ? (
                          <span className="ml-1 text-[10.5px] text-sky-400/80" title="这段提示词被人工改过，重拆不会覆盖">
                            手改
                          </span>
                        ) : null}
                      </div>
                    ) : null}
                    {s.image_draft ? (
                      <div className="mt-1 flex flex-wrap items-center gap-1 text-[11px] leading-4 text-amber-400">
                        <button
                          type="button"
                          className="underline decoration-dotted hover:text-amber-300"
                          title={`草案成因：${draftReasons[String(s.id)] || "参考待绑定"}（没取到定妆照，这张静帧不进合成）`}
                          onClick={() => openCast(s)}
                        >
                          草案 · {draftReasons[String(s.id)] || "参考待绑定"}
                        </button>
                        <button
                          type="button"
                          className="text-ink-400 underline decoration-dotted hover:text-ink-200"
                          title="补齐定妆后按参考集重出这一镜"
                          onClick={() => openCast(s, "补定妆后在底部点「提交重出任务」")}
                        >
                          补定妆·重出
                        </button>
                      </div>
                    ) : null}
                    {(() => {
                      const au = auditMap.get(s.id);
                      if (!au || au.issues.length === 0) return null;
                      return <div className="mt-1 text-[11px] leading-4 text-amber-400/90">{au.issues.join(" · ")}</div>;
                    })()}
                  </td>
                  <td className="px-2 py-2">
                    <Expandable text={String(s.dialogue ?? "")} lines={2} tone="dim" />
                    {s.audio_path ? (
                      <div className="mt-0.5 inline-flex items-center gap-0.5 text-[11px] text-emerald-400" title={`配音：${s.audio_path}`}>
                        <Mic size={10} /> {s.audio_duration ? `${Number(s.audio_duration).toFixed(2)}s` : "已配音"}
                      </div>
                    ) : null}
                  </td>
                  <td className="px-2 py-2 text-ink-300">{String(s.shot_size ?? "-")}</td>
                  <td className="px-2 py-2 text-ink-300" title="机位 / 视角">
                    {String(s.camera_position ?? "").trim() || "-"}
                  </td>
                  <td className="px-2 py-2 text-ink-300">{String(s.camera ?? "-")}</td>
                  <td className={cn("px-2 py-2", overLong(s) ? "text-amber-400" : "text-ink-300")}>{Number(s.duration_sec ?? 0)}s</td>
                  <td className="px-2 py-2">
                    <div className="flex justify-end">{renderActions(s, true)}</div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      <Modal
        open={auditOpen}
        size="lg"
        title={`提示词体检 · ${audits.length} 镜`}
        onClose={() => setAuditOpen(false)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setAuditOpen(false)}>
              关闭
            </Button>
            <Button
              disabled={busy || auditBad.length === 0}
              onClick={() => void fillMissingAnchors()}
              title="把出场角色的锚点原句补齐到姓名之后，只补缺的，已有的一字不改"
            >
              {busy ? <Loader2 size={14} className="animate-spin" /> : <Wand2 size={14} />} 补齐缺的锚点
            </Button>
          </>
        }
      >
        <div className="space-y-2.5">
          <div className="rounded-md border border-ink-800 bg-ink-950/40 px-3 py-2 text-[12px] leading-5 text-ink-400">
            出图提示词要求 110-190 字、出场角色的锚点原句逐字在内、不得跨镜指代、不得出现多视图词；
            生视频提示词要求 60-120 字、不得跨镜指代。锚点缺失是换脸的头号原因，优先处理。
          </div>
          {charWarn ? (
            <div className="flex items-start gap-2 rounded-md border border-amber-900/50 bg-amber-950/20 px-3 py-2 text-[12px] leading-5 text-amber-300/90">
              <AlertTriangle size={14} className="mt-0.5 shrink-0" />
              <span>{charWarn}</span>
            </div>
          ) : null}
          {auditNote ? <div className="text-[12px] leading-5 text-emerald-400/90">{auditNote}</div> : null}
          {fixNote ? <div className="text-[12px] leading-5 text-sky-300/90">{fixNote}</div> : null}
          {auditBad.length === 0 ? (
            <div className="flex items-center gap-2 rounded-md border border-emerald-900/60 bg-emerald-950/20 px-3 py-2 text-[12.5px] text-emerald-400">
              <ShieldCheck size={14} /> {charWarn ? `字数与纯净度检查通过（${audits.length} 镜，锚点未核）` : `全部 ${audits.length} 镜体检通过`}
            </div>
          ) : (
            <div className="max-h-[52vh] space-y-1.5 overflow-y-auto pr-1">
              {auditBad.map((a) => (
                <div key={a.shot.id} className="rounded-md border border-amber-900/50 bg-ink-950/40 p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="shrink-0 font-mono text-[12px] text-ink-400">#{no(a.shot)}</span>
                      <span className="truncate text-[12.5px] text-ink-100">
                        {String(a.shot.description ?? "").slice(0, 42) || "（无画面描述）"}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-0.5">
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={!!fixBusy[a.shot.id]}
                        onClick={() => void regenShotPrompt(a)}
                        title="让模型按同一套口径重写这一镜的出图/生视频提示词，镜头内容与时长不动"
                      >
                        {fixBusy[a.shot.id] ? <Loader2 size={12} className="animate-spin" /> : <Wand2 size={12} />} 重算
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setAuditOpen(false);
                          setEditing(a.shot);
                        }}
                        title="打开这一镜的编辑面板"
                      >
                        <Pencil size={12} /> 改
                      </Button>
                    </div>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5">
                    {a.issues.map((it) => (
                      <span
                        key={it}
                        className="rounded border border-amber-900/60 bg-amber-950/30 px-1.5 py-0.5 text-[11px] text-amber-300/90"
                      >
                        {it}
                      </span>
                    ))}
                    <span className="text-[11px] text-ink-500">
                      出图 {a.img.len} 字 · 视频 {a.vid.len} 字
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </Modal>

      <Modal
        size="full"
        open={!!assetsPanel}
        title={`产物候选 · ${assetsPanel?.reduce((n, g) => n + g.rows.length, 0) ?? 0} 个`}
        onClose={() => setAssetsPanel(null)}
        footer={
          <Button variant="ghost" onClick={() => setAssetsPanel(null)}>
            关闭
          </Button>
        }
      >
        <p className="mb-2 text-[12px] leading-relaxed text-ink-500">
          生成只会追加候选，不会覆盖当前采用；点「采用」才更新镜头上的产物路径。
          有多个候选时，未被采用的会一直留在这里。
        </p>
        {assetsPanel && assetsPanel.length > 0 ? (
          <div className="space-y-2">
            {assetsPanel.map((g) => (
              <div key={String(g.shot.id)} className="rounded-md border border-ink-800 bg-ink-950/40 p-2">
                <div className="mb-1 text-[12px] text-ink-300">
                  第{Number(g.shot.index_no)}镜 · {String(g.shot.description ?? "").slice(0, 24)}
                </div>
                {/* T2-1：候选按 9:16 竖图卡展示（和成片画幅一致），采用状态用角标常显 */}
                <div className="flex flex-wrap gap-2">
                  {g.rows.map((a) => {
                    const adopted = Number(a.adopted ?? 0) === 1;
                    const isVideo = /^(video|audio)$/i.test(String(a.kind ?? ""));
                    return (
                      <div
                        key={String(a.id)}
                        className={cn(
                          "w-[104px] overflow-hidden rounded-md border bg-ink-950/40",
                          adopted ? "border-emerald-700/70 ring-1 ring-emerald-800/40" : "border-ink-800",
                        )}
                      >
                        <div className="relative">
                          {isVideo ? (
                            <div className="flex aspect-[9/16] w-full items-center justify-center rounded-t bg-black/40 text-[10.5px] text-ink-400">
                              {String(a.kind ?? "")}
                            </div>
                          ) : (
                            <img
                              src={assetUrl(String(a.path ?? ""))}
                              alt=""
                              className="aspect-[9/16] w-full rounded-t object-cover"
                            />
                          )}
                          <span
                            className={cn(
                              "absolute left-1 top-1 rounded px-1 text-[10px]",
                              adopted ? "bg-emerald-600/90 text-white" : "bg-black/70 text-ink-200",
                            )}
                          >
                            {adopted ? "采用中" : "候选"}
                          </span>
                          {a.draft ? (
                            <span
                              className="absolute right-1 top-1 rounded bg-amber-600/90 px-1 text-[10px] text-white"
                              title={`草案：${String(a.draft)}（出图时没取到定妆照，不进合成）`}
                            >
                              草案
                            </span>
                          ) : null}
                        </div>
                        <div className="space-y-1 p-1">
                          <div className="truncate text-[10.5px] text-ink-500" title={String(a.path ?? "")}>
                            {String(a.kind ?? "")} · {String(a.path ?? "").split(/[\\/]/).pop()}
                          </div>
                          <Button
                            size="sm"
                            className="h-6 w-full text-[10.5px]"
                            variant={adopted ? "outline" : "primary"}
                            disabled={adopted}
                            title={adopted ? "这就是当前采用的产物" : "把这个候选设为当前采用"}
                            onClick={() => void adoptAsset(String(g.shot.id), String(a.id))}
                          >
                            {adopted ? "已采用" : "采用"}
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-[12px] text-ink-500">本集还没有候选产物：先批量出图或全部配音。</p>
        )}
      </Modal>

      <Modal
        open={!!preview}
        size="full"
        title={`拆镜预览 · ${preview?.length ?? 0} 个镜头`}
        onClose={() => setPreview(null)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setPreview(null)}>
              取消
            </Button>
            {withAssetsCount > 0 ? (
              <Button
                variant="ghost"
                disabled={busy}
                className="text-red-400/80 hover:text-red-300"
                title={`不迁移产物：${withAssetsCount} 个已有出图/配音的产物将不再挂到新镜头上（文件不会被删）`}
                onClick={() => void applyPreview({ discard: true })}
              >
                全部丢弃产物后重建
              </Button>
            ) : null}
            <Button variant="primary" disabled={busy} onClick={() => void applyPreview()}>
              {busy ? <Loader2 size={14} className="animate-spin" /> : <Wand2 size={14} />}
              {busy ? "写入中…" : withAssetsCount > 0 ? `保留产物写入镜头表` : `写入镜头表`}
            </Button>
          </>
        }
      >
        <p className="text-[12px] leading-relaxed text-ink-500">
          {previewSrc ? `来源：${previewSrc}。` : ""}
          每镜含出图提示词（画面静态细节：人物外貌服装表情、环境、光线、景别、画风）与生视频提示词（运镜方向与速度、动作起止、物理细节）。写入后仍可逐镜编辑。
        </p>
        <div className="overflow-auto rounded-md border border-ink-800">
          <table className="w-full min-w-[1100px] table-fixed text-[12px]">
            <thead className="sticky top-0 z-10 bg-ink-850 text-[12px] text-ink-500">
              <tr>
                <th className="w-[44px] px-2 py-2 text-left font-medium">#</th>
                <th className="w-[8%] px-2 py-2 text-left font-medium">场景</th>
                <th className="w-[18%] px-2 py-2 text-left font-medium">画面</th>
                <th className="w-[14%] px-2 py-2 text-left font-medium">台词</th>
                <th className="w-[56px] px-2 py-2 text-left font-medium">景别</th>
                <th className="w-[64px] px-2 py-2 text-left font-medium">机位</th>
                <th className="w-[56px] px-2 py-2 text-left font-medium">运镜</th>
                <th className="w-[48px] px-2 py-2 text-left font-medium">时长</th>
                <th className="px-2 py-2 text-left font-medium">出图提示词</th>
                <th className="px-2 py-2 text-left font-medium">视频提示词</th>
              </tr>
            </thead>
            <tbody>
              {(preview ?? []).map((r) => (
                <tr key={r.index_no} className="border-t border-ink-800/70 align-top">
                  <td className="px-2 py-2 font-mono text-ink-500">{String(r.index_no).padStart(2, "0")}</td>
                  <td className="px-2 py-2 text-[12px] leading-5 text-ink-400">{r.scene}</td>
                  <td className="px-2 py-2 text-[12px] leading-5 text-ink-100">{r.description}</td>
                  <td className="px-2 py-2 text-[12px] leading-5 text-ink-300">{r.dialogue || "—"}</td>
                  <td className="px-2 py-2 text-ink-400">{r.shot_size}</td>
                  <td className="px-2 py-2 text-ink-400" title="机位 / 视角">
                    {r.camera_position || "-"}
                  </td>
                  <td className="px-2 py-2 text-ink-400">{r.camera}</td>
                  <td className={cn("px-2 py-2", Number(r.duration_sec) > 8 ? "text-amber-400" : "text-ink-400")}>{r.duration_sec}s</td>
                  <td className="px-2 py-2 text-[12px] leading-5">
                    <Expandable text={r.prompt || "—"} lines={4} tone="dim" />
                  </td>
                  <td className="px-2 py-2 text-[12px] leading-5">
                    <Expandable text={r.video_prompt || "（未给，回落出图提示词）"} lines={4} tone="dim" />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Modal>

      <Modal
        open={!!editing}
        size="lg"
        title={`镜头 ${String(editing?.index_no ?? "")} · ${editing?.id ? "编辑" : "新增"}`}
        onClose={() => setEditing(null)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setEditing(null)}>
              取消
            </Button>
            <Button variant="primary" disabled={busy} onClick={() => void saveShot()}>
              {busy ? "保存中…" : "保存"}
            </Button>
          </>
        }
      >
        <div className="grid grid-cols-1 gap-4 md:grid-cols-[220px_1fr]">
          <div className="space-y-2">
            <Thumb
              src={assetUrl(editShot?.image_path ?? editing?.image_path)}
              width={220}
              height={391}
              placeholder="暂无静帧"
              onExpand={() =>
                setZoom({
                  src: assetUrl(editShot?.image_path ?? editing?.image_path),
                  caption: `镜头 ${String(editing?.index_no ?? "")}`,
                })
              }
            />
            {editShot ? (
              <>
                <div className="grid grid-cols-2 gap-1.5">
                  <Button
                    size="sm"
                    disabled={isSubmitted("image", String(editShot.id)) || !isTauri()}
                    onClick={() => genImage(editShot)}
                    title="提交出图任务：提交后立刻返回，进度看顶部「任务」面板"
                  >
                    {isSubmitted("image", String(editShot.id)) ? (
                      <Loader2 size={13} className="animate-spin" />
                    ) : (
                      <ImageIcon size={13} />
                    )}{" "}
                    {isSubmitted("image", String(editShot.id)) ? "已提交" : "出图任务"}
                  </Button>
                  <Button
                    size="sm"
                    disabled={isSubmitted("video", String(editShot.id)) || !isTauri()}
                    onClick={() => genVideo(editShot)}
                    title="提交视频任务：提交后立刻返回，进度看「任务」面板"
                  >
                    {isSubmitted("video", String(editShot.id)) ? (
                      <Loader2 size={13} className="animate-spin" />
                    ) : (
                      <Clapperboard size={13} />
                    )}{" "}
                    {isSubmitted("video", String(editShot.id)) ? "已提交" : "视频任务"}
                  </Button>
                  <Button
                    size="sm"
                    disabled={isSubmitted("tts", String(editShot.id)) || !isTauri()}
                    onClick={() => genVoice(editShot)}
                    title="提交配音任务：提交后立刻返回，进度看「任务」面板"
                  >
                    {isSubmitted("tts", String(editShot.id)) ? <Loader2 size={13} className="animate-spin" /> : <Mic size={13} />}{" "}
                    {isSubmitted("tts", String(editShot.id)) ? "已提交" : "配音任务"}
                  </Button>
                  {String(editShot.video_path ?? "").trim() ? (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        setVideoOpen({ src: assetUrl(editShot.video_path), title: `镜头 ${String(editShot.index_no ?? "")} · 视频预览` })
                      }
                    >
                      <Play size={13} /> 播放视频
                    </Button>
                  ) : null}
                </div>
                <p className="break-all text-[11.5px] leading-4 text-ink-400">
                  {editShot.image_path ? `静帧：${editShot.image_path}` : "静帧：未生成"}
                </p>
                <p className="break-all text-[11.5px] leading-4 text-ink-400">
                  {editShot.video_path ? `视频：${editShot.video_path}` : "视频：未生成"}
                </p>
                <p className="break-all text-[11.5px] leading-4 text-ink-400">
                  {editShot.audio_path ? `配音：${editShot.audio_path}` : "配音：未生成"}
                </p>
              </>
            ) : (
              <p className="text-[12px] leading-5 text-ink-400">保存后可在此出图 / 生视频。</p>
            )}
          </div>

          <div className="space-y-4">
            {/* ① 构图与时长：景别 / 机位 / 运镜 三件事分开写，机位决定「从哪儿拍」，运镜决定「镜头怎么动」 */}
            <section className="space-y-2">
              <h4 className="text-[11px] font-medium tracking-wider text-ink-500">构图</h4>
              <div className="grid grid-cols-3 gap-2">
                <Field label="序号">
                  <Input type="number" value={Number(editing?.index_no ?? 1)} onChange={(e) => setEditing((s) => ({ ...(s ?? {}), index_no: Number(e.target.value) }))} />
                </Field>
                <Field label="景别">
                  <Select value={String(editing?.shot_size ?? "中景")} onChange={(e) => setEditing((s) => ({ ...(s ?? {}), shot_size: e.target.value }))}>
                    {SIZES.map((v) => (
                      <option key={v}>{v}</option>
                    ))}
                  </Select>
                </Field>
                <Field label="机位">
                  <Select
                    value={String(editing?.camera_position ?? CAMERA_POSITION_DEFAULT)}
                    onChange={(e) => setEditing((s) => ({ ...(s ?? {}), camera_position: e.target.value }))}
                  >
                    {CAMERA_POSITIONS.map((v) => (
                      <option key={v}>{v}</option>
                    ))}
                  </Select>
                </Field>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Field label="运镜" hint="只写镜头怎么动，别和机位混着写">
                  <Select value={String(editing?.camera ?? "固定")} onChange={(e) => setEditing((s) => ({ ...(s ?? {}), camera: e.target.value }))}>
                    {CAMERAS.map((v) => (
                      <option key={v}>{v}</option>
                    ))}
                  </Select>
                </Field>
                <Field label="时长（秒）" hint="目标 1.5-8 秒，超过 8 秒请拆镜头">
                  <Input type="number" step={0.5} min={0.5} max={12} value={Number(editing?.duration_sec ?? 5)} onChange={(e) => setEditing((s) => ({ ...(s ?? {}), duration_sec: Number(e.target.value) }))} />
                </Field>
              </div>
            </section>

            {/* ② 主体与台词 */}
            <section className="space-y-2">
              <h4 className="text-[11px] font-medium tracking-wider text-ink-500">主体与台词</h4>
              <Field label="画面描述">
                <Textarea rows={3} value={String(editing?.description ?? "")} onChange={(e) => setEditing((s) => ({ ...(s ?? {}), description: e.target.value }))} />
              </Field>
              <Field label="台词" hint="同一镜头多人台词用 —— 分隔">
                <Textarea rows={2} value={String(editing?.dialogue ?? "")} onChange={(e) => setEditing((s) => ({ ...(s ?? {}), dialogue: e.target.value }))} />
              </Field>
            </section>

            {/* ③ 动作与情绪：写「起手姿态 → 终态」，让模型知道这一镜里发生了什么变化 */}
            <section className="space-y-2">
              <h4 className="text-[11px] font-medium tracking-wider text-ink-500">动作与情绪</h4>
              <div className="grid grid-cols-2 gap-2">
                <Field label="连续动作" hint="起手姿态 → 终态，≤40 字">
                  <Textarea rows={2} value={String(editing?.action ?? "")} onChange={(e) => setEditing((s) => ({ ...(s ?? {}), action: e.target.value }))} />
                </Field>
                <Field label="情绪" hint="起始 → 结束，≤20 字">
                  <Input value={String(editing?.emotion ?? "")} onChange={(e) => setEditing((s) => ({ ...(s ?? {}), emotion: e.target.value }))} />
                </Field>
              </div>
            </section>

            {/* ④ 场景与光位 */}
            <section className="space-y-2">
              <h4 className="text-[11px] font-medium tracking-wider text-ink-500">场景与光位</h4>
              <div className="grid grid-cols-2 gap-2">
                <Field label="本镜陈设" hint="补充物件与位置，≤40 字">
                  <Textarea rows={2} value={String(editing?.scene_note ?? "")} onChange={(e) => setEditing((s) => ({ ...(s ?? {}), scene_note: e.target.value }))} />
                </Field>
                <Field label="光位与质感" hint="如「侧逆光，暖黄顶灯」，≤30 字">
                  <Textarea rows={2} value={String(editing?.lighting ?? "")} onChange={(e) => setEditing((s) => ({ ...(s ?? {}), lighting: e.target.value }))} />
                </Field>
              </div>
              <Field label="造型状态" hint='JSON：[{"id":"ch_x","state":"雨衣淋湿"}]；只写本镜造型有变化的角色'>
                <Textarea rows={2} value={String(editing?.cast_state ?? "")} onChange={(e) => setEditing((s) => ({ ...(s ?? {}), cast_state: e.target.value }))} />
              </Field>
            </section>

            {/* ④b 角色定妆（P7-3）：入口在这里，抽屉里做具体操作 */}
            <section className="space-y-2">
              <h4 className="text-[11px] font-medium tracking-wider text-ink-500">角色定妆</h4>
              <div className="flex flex-wrap items-center gap-2 text-[11.5px] leading-5">
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={!editing?.id}
                  onClick={() => {
                    const s = editing?.id ? shots.find((x) => String(x.id) === String(editing.id)) : undefined;
                    if (!s) {
                      toast({ text: "先保存镜头，再打开定妆抽屉", tone: "warn" });
                      return;
                    }
                    openCast(s);
                  }}
                  title={
                    editing?.id
                      ? "打开定妆抽屉：角色就绪灯 / 定妆状态 / 照片墙 / 参考集预览，就地补锚点、出三视图、选图设定妆"
                      : "先保存镜头（新镜头还没有 id）"
                  }
                >
                  <Users size={12} /> 打开定妆抽屉
                </Button>
                <span className="text-ink-500">
                  出图前先看这里的「参考集预览」：参考集为空的镜头出的图会被标「草案 · 参考待绑定」，不进合成。
                </span>
              </div>
            </section>

            {/* ⑤ 提示词：来源标记决定重建时会不会被模型输出覆盖（D3） */}
            <section className="space-y-2">
              <h4 className="text-[11px] font-medium tracking-wider text-ink-500">提示词</h4>
              <Field label="出图提示词" hint={`画风前缀会自动加在最前：${String(project?.style_prompt ?? "（未设置）")}`}>
                <div className="mb-1 flex items-center gap-2 text-[11px]">
                  {Number(editing?.prompt_auto ?? 1) === 0 ? (
                    <>
                      <span className="rounded border border-sky-700/60 bg-sky-950/40 px-1.5 py-0.5 text-sky-300">手改 · 重拆不覆盖</span>
                      <button
                        type="button"
                        className="text-ink-400 underline decoration-dotted hover:text-ink-200"
                        onClick={() => setEditing((s) => ({ ...(s ?? {}), prompt_auto: 1 }))}
                      >
                        改回自动
                      </button>
                    </>
                  ) : (
                    <span className="rounded border border-ink-700 bg-ink-900/60 px-1.5 py-0.5 text-ink-400">自动 · 重拆会覆盖</span>
                  )}
                </div>
                <div className="mb-1 flex flex-wrap items-center gap-2 text-[11px]">
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-6 px-2 text-[11px]"
                    disabled={!editing?.id || pbBusy !== ""}
                    onClick={() => void previewShotPrompt("image")}
                    title={
                      !editing?.id
                        ? "先保存镜头，再重组提示词"
                        : "按七段结构（主体 / 造型 / 动作表情 / 场景陈设 / 景别构图 / 光位 / 画风）重新组装出图提示词：先预览七段与字数，确认后才写入"
                    }
                  >
                    {pbBusy === "image" ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}{" "}
                    重组提示词
                  </Button>
                  <span className="text-ink-500">
                    先预览再写入；这段是「手改」时组装器不会覆盖
                  </span>
                </div>
                <Textarea
                  rows={4}
                  value={String(editing?.prompt ?? "")}
                  onChange={(e) =>
                    // 人手敲过就转成「手改」，否则下一次重拆会把它静默冲掉
                    setEditing((s) => ({ ...(s ?? {}), prompt: e.target.value, prompt_auto: 0 }))
                  }
                />
              </Field>
              <Field label="生视频提示词" hint="写运镜方向与速度、动作起止、物理细节；留空则生视频时回落上面的出图提示词">
                <div className="mb-1 flex items-center gap-2 text-[11px]">
                  {Number(editing?.video_prompt_auto ?? 1) === 0 ? (
                    <>
                      <span className="rounded border border-sky-700/60 bg-sky-950/40 px-1.5 py-0.5 text-sky-300">手改 · 重拆不覆盖</span>
                      <button
                        type="button"
                        className="text-ink-400 underline decoration-dotted hover:text-ink-200"
                        onClick={() => setEditing((s) => ({ ...(s ?? {}), video_prompt_auto: 1 }))}
                      >
                        改回自动
                      </button>
                    </>
                  ) : (
                    <span className="rounded border border-ink-700 bg-ink-900/60 px-1.5 py-0.5 text-ink-400">自动 · 重拆会覆盖</span>
                  )}
                </div>
                <div className="mb-1 flex flex-wrap items-center gap-2 text-[11px]">
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-6 px-2 text-[11px]"
                    disabled={!editing?.id || pbBusy !== ""}
                    onClick={() => void previewShotPrompt("video")}
                    title={
                      !editing?.id
                        ? "先保存镜头，再重组提示词"
                        : "按生视频结构（主体 / 动作 / 情绪 / 机位运动 / 时长 / 排除项）重新组装：先预览字数，确认后才写入"
                    }
                  >
                    {pbBusy === "video" ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}{" "}
                    重组提示词
                  </Button>
                  <span className="text-ink-500">先预览再写入；留空时生视频会回落出图提示词</span>
                </div>
                <Textarea
                  rows={4}
                  value={String(editing?.video_prompt ?? "")}
                  onChange={(e) =>
                    setEditing((s) => ({ ...(s ?? {}), video_prompt: e.target.value, video_prompt_auto: 0 }))
                  }
                />
              </Field>
            </section>
          </div>
        </div>
      </Modal>

      {/* P7-2 重组预览：dry_run 结果（七段结构 / 字数 / 被截断的段 / 体检告警），确认后才 write */}
      <Modal
        open={pbOpen && !!pbPreview}
        size="lg"
        title={`重组预览 · ${pbPreview?.target === "video" ? "生视频" : "出图"}提示词 · 第 ${Number(
          pbPreview?.index_no ?? editing?.index_no ?? 0,
        )} 镜`}
        onClose={() => {
          if (pbBusy === "") {
            setPbOpen(false);
            setPbErr("");
          }
        }}
        footer={
          <>
            <Button
              variant="ghost"
              disabled={pbBusy !== ""}
              onClick={() => {
                setPbOpen(false);
                setPbErr("");
              }}
            >
              取消
            </Button>
            <Button variant="primary" disabled={pbBusy !== ""} onClick={() => void commitShotPrompt()}>
              {pbBusy !== "" ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />} 确认写入
            </Button>
          </>
        }
      >
        {pbPreview ? (
          <>
            <p className="text-[11.5px] leading-5 text-ink-400">
              这里只是预览，<span className="text-amber-300">还没有写入</span>。确认后才会写回镜头并把来源标记置为「自动 · 重拆会覆盖」；
              若这段是「手改」稿（prompt_auto=0），后端会拒绝覆盖并在此说明原因。
            </p>

            <div className="flex flex-wrap items-center gap-2 text-[11.5px]">
              <span
                className={cn(
                  "rounded border px-1.5 py-0.5",
                  pbPreview.checks.ok
                    ? "border-emerald-900/60 text-emerald-400/90"
                    : "border-amber-900/70 text-amber-400",
                )}
              >
                {pbPreview.len} 字 / 目标 {pbPreview.band.min}-{pbPreview.band.max}
              </span>
              <span className="text-ink-500">
                体检区间 {pbPreview.checks.min}-{pbPreview.checks.max} 字
              </span>
              <span className="text-ink-500">
                画风锚点{pbPreview.style_applied ? "已带" : "未设置（项目里没填 style_prompt）"}
              </span>
              {pbPreview.stale ? (
                <span className="text-amber-400/90" title="组装快照与当前素材不一致：字段改过但还没重装">
                  快照已过期
                </span>
              ) : null}
              {pbPreview.missing_anchor.length > 0 ? (
                <span className="text-red-400" title="这些角色还没有外观锚点，出图会漂">
                  缺锚点：{pbPreview.missing_anchor.join("、")}
                </span>
              ) : null}
            </div>

            {pbPreview.checks.issues.length > 0 ? (
              <div className="rounded border border-red-900/60 bg-red-950/20 px-2 py-1.5 text-[11.5px] leading-5 text-red-300">
                <div className="font-medium">硬告警（写入后仍会保留，建议先补素材）</div>
                <ul className="list-disc pl-4">
                  {pbPreview.checks.issues.map((x, i) => (
                    <li key={`${x}-${i}`}>{x}</li>
                  ))}
                </ul>
              </div>
            ) : null}

            {pbPreview.checks.warnings.length > 0 ? (
              <div className="rounded border border-amber-900/70 bg-amber-950/20 px-2 py-1.5 text-[11.5px] leading-5 text-amber-300">
                <div className="font-medium">体检告警</div>
                <ul className="list-disc pl-4">
                  {pbPreview.checks.warnings.map((x, i) => (
                    <li key={`${x}-${i}`}>{x}</li>
                  ))}
                </ul>
              </div>
            ) : null}

            {pbPreview.trimmed.length > 0 ? (
              <div className="rounded border border-ink-700 bg-ink-950/40 px-2 py-1.5 text-[11.5px] leading-5 text-ink-300">
                <div className="font-medium text-ink-200">超上限被裁剪的段</div>
                <ul className="list-disc pl-4">
                  {pbPreview.trimmed.map((t) => (
                    <li key={`${t.key}-${t.from}`}>
                      {pbPreview.parts.find((p) => p.key === t.key)?.label ?? t.key}：{t.from} 字 → {t.to} 字
                      （丢弃 {t.dropped} 字）
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            <div className="space-y-1">
              <div className="text-[11px] font-medium tracking-wider text-ink-500">
                七段结构（顺序即拼装顺序，空段不参与拼接）
              </div>
              {pbPreview.parts.map((p) => (
                <div
                  key={p.key}
                  className={cn(
                    "rounded border px-2 py-1 text-[11.5px] leading-5",
                    p.text ? "border-ink-800 bg-ink-950/30" : "border-dashed border-ink-800 text-ink-600",
                    p.fallback ? "text-ink-400" : "",
                  )}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-ink-300">{p.label}</span>
                    <span className="text-ink-600">{p.len} 字</span>
                    {p.fallback ? <span className="text-amber-500/80">回落素材</span> : null}
                    <span className="text-ink-700" title={`取材：${p.sources.join(" / ")}`}>
                      {p.sources.join(" · ")}
                    </span>
                  </div>
                  <div className="whitespace-pre-wrap break-words text-ink-200">
                    {p.text || "（这段没素材，拼接时会跳过）"}
                  </div>
                </div>
              ))}
            </div>

            <div className="space-y-1">
              <div className="text-[11px] font-medium tracking-wider text-ink-500">最终提示词</div>
              <div className="max-h-40 overflow-auto whitespace-pre-wrap break-words rounded border border-ink-800 bg-ink-950/40 px-2 py-1.5 text-[11.5px] leading-5 text-ink-200">
                {pbPreview.prompt || "（空）"}
              </div>
            </div>

            {pbErr ? (
              <div className="rounded border border-red-900/60 bg-red-950/20 px-2 py-1.5 text-[11.5px] text-red-300">
                {pbErr}
              </div>
            ) : null}
          </>
        ) : null}
      </Modal>

      {/* P7-5 本集生产向导：状态总览 / 按 steps 的待办（每步跳到本页现有操作）/ 合成前检查 */}
      <Modal
        open={planOpen}
        size="lg"
        title={`本集生产向导 · 第 ${Number(episode?.index_no ?? 0)} 集`}
        onClose={() => setPlanOpen(false)}
        footer={
          <>
            <Button variant="ghost" disabled={planBusy} onClick={() => setPlanOpen(false)}>
              关闭
            </Button>
            <Button variant="ghost" disabled={planBusy} onClick={() => void loadPlan()}>
              {planBusy ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />} 刷新
            </Button>
            <Button
              variant="primary"
              disabled={!plan?.can_compose}
              onClick={() => {
                setPlanOpen(false);
                window.dispatchEvent(new CustomEvent("f2-goto", { detail: "compose" }));
              }}
              title={plan?.can_compose ? "本集每一镜都能进合成" : "还有镜头不可合成，先按上面的待办补齐"}
            >
              去合成页
            </Button>
          </>
        }
      >
        {planErr ? (
          <div className="rounded border border-red-900/60 bg-red-950/20 px-2 py-1.5 text-[11.5px] text-red-300">{planErr}</div>
        ) : null}
        {planBusy && !plan ? (
          <div className="flex items-center gap-2 px-1 py-6 text-[12px] text-ink-400">
            <Loader2 size={14} className="animate-spin" /> 正在统计本集生产状态…
          </div>
        ) : null}

        {plan ? (
          <>
            {/* ① 状态总览 */}
            <div>
              <div className="mb-1 text-[11px] font-medium tracking-wider text-ink-500">① 状态总览</div>
              <div className="flex flex-wrap gap-1.5 text-[11.5px]">
                {[
                  ["镜头", plan.stats.total, "neutral"],
                  ["分镜齐全", plan.stats.scripted, plan.stats.scripted === plan.stats.total ? "ok" : "warn"],
                  ["已绑角色", plan.stats.bound, plan.stats.unbound > 0 ? "warn" : "ok"],
                  ["角色就绪", plan.stats.cast_ready, "neutral"],
                  ["正式静帧", plan.stats.image_ok, "ok"],
                  ["草案静帧", plan.stats.image_draft, plan.stats.image_draft > 0 ? "warn" : "neutral"],
                  ["无静帧", plan.stats.no_image, plan.stats.no_image > 0 ? "warn" : "ok"],
                  ["已配音", plan.stats.audio_ok, "neutral"],
                  ["已生视频", plan.stats.video_ok, "neutral"],
                  ["可进合成", `${plan.stats.can_compose}/${plan.stats.total}`, plan.can_compose ? "ok" : "warn"],
                ].map(([label, value, tone]) => (
                  <span
                    key={String(label)}
                    className={cn(
                      "rounded border px-1.5 py-0.5",
                      tone === "ok"
                        ? "border-emerald-900/60 text-emerald-400/90"
                        : tone === "warn"
                          ? "border-amber-900/70 text-amber-400"
                          : "border-ink-700 text-ink-300",
                    )}
                  >
                    {String(label)} {String(value)}
                  </span>
                ))}
              </div>
            </div>

            {/* ② 待办（steps） */}
            <div>
              <div className="mb-1 text-[11px] font-medium tracking-wider text-ink-500">② 待办（按顺序做完即可合成）</div>
              <div className="space-y-1">
                {plan.steps.map((st) => (
                  <div
                    key={st.kind}
                    className={cn(
                      "flex flex-wrap items-center gap-2 rounded border px-2 py-1.5 text-[11.5px]",
                      st.count === 0 ? "border-ink-800 bg-ink-950/30 text-ink-500" : "border-ink-700 bg-ink-950/50 text-ink-200",
                    )}
                  >
                    <span className="w-[132px] shrink-0">{st.label}</span>
                    <span className={st.count === 0 ? "text-emerald-400/80" : "text-amber-400"}>{st.count} 项</span>
                    <span className="min-w-0 flex-1 truncate text-ink-500">
                      {st.count === 0
                        ? "已无待办"
                        : st.items.slice(0, 8).map((x) => String(x)).join("、") + (st.items.length > 8 ? " …" : "")}
                      {st.blocked && st.reason ? <span className="ml-2 text-amber-500/90">{st.reason}</span> : null}
                    </span>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="shrink-0"
                      disabled={st.count === 0}
                      onClick={() => runStep(st.kind)}
                      title="跳到本页对应操作（不在这里一键跑完，过程可见可中断）"
                    >
                      去做
                    </Button>
                  </div>
                ))}
              </div>
            </div>

            {/* ③ 合成前检查 */}
            <div
              className={cn(
                "rounded border px-2 py-1.5 text-[11.5px] leading-5",
                plan.can_compose
                  ? "border-emerald-900/60 bg-emerald-950/20 text-emerald-300"
                  : "border-amber-900/70 bg-amber-950/25 text-amber-300",
              )}
            >
              <div className="font-medium">
                ③ 合成前检查：{plan.can_compose ? "本集可以合成" : "还不能合成"}
              </div>
              {plan.can_compose ? (
                <div className="text-emerald-400/80">
                  每一镜都有可用素材（有视频，或有非草案静帧）。去「合成」页即可渲染成片。
                </div>
              ) : (
                <div>
                  不可合成的镜头：
                  {plan.shots.filter((s) => !s.can_compose).length} 个
                  <span className="ml-2">
                    （第{" "}
                    {plan.shots
                      .filter((s) => !s.can_compose)
                      .slice(0, 12)
                      .map((s) => Number(s.index_no))
                      .join("、")}
                    {plan.shots.filter((s) => !s.can_compose).length > 12 ? " 等" : ""}{" "}
                    镜）
                  </span>
                  {plan.blocked ? (
                    <div className="text-amber-400/90">
                      门禁未通过：有角色的定妆/锚点没补齐，先做上面的「补齐角色外观锚点 / 生成并采用定妆照」。
                    </div>
                  ) : null}
                  <div className="text-amber-500/80">
                    提示：静帧标了草案（参考待绑定）的镜头不进合成；给它补上定妆后「补定妆重出」即可转正式。
                  </div>
                </div>
              )}
            </div>
          </>
        ) : null}
      </Modal>

      {/* P7-3 定妆抽屉（T2-1 按角色聚合）：同一角色只出现一次，列出引用它的镜号 */}
      <Modal
        open={castOpen}
        size="lg"
        title={`定妆抽屉 · 本集 ${castRows?.length ?? 0} 个角色${
          castRows ? (castRows.some((r) => !r.ready) ? ` · ${castRows.filter((r) => !r.ready).length} 个未就绪` : " · 全部就绪") : ""
        }`}
        onClose={() => {
          if (!castAct) closeCast();
        }}
        footer={
          <>
            <Button variant="ghost" disabled={!!castAct} onClick={closeCast}>
              关闭
            </Button>
            <Button variant="ghost" disabled={castBusy || !!castAct} onClick={() => void loadCastAgg(castFocus)}>
              {castBusy ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />} 重新读取
            </Button>
          </>
        }
      >
        <p className="text-[11.5px] leading-5 text-ink-500">
          定妆是**角色级、项目级**的：这里每个角色只出现一次，改一次全项目生效。判定依据是
          「casting_ref 或照片表 adopted=1」，不看 ref_images（候选图不代表选过）。
        </p>

        {castErr ? (
          <div className="rounded border border-red-900/60 bg-red-950/20 px-2 py-1.5 text-[11.5px] leading-5 text-red-300">
            {castErr}
          </div>
        ) : null}
        {castNote ? (
          <div className="rounded border border-emerald-900/60 bg-emerald-950/20 px-2 py-1.5 text-[11.5px] leading-5 text-emerald-300">
            {castNote}
          </div>
        ) : null}

        {castBusy && !castRows ? (
          <div className="flex items-center gap-2 px-1 py-6 text-[12px] text-ink-400">
            <Loader2 size={14} className="animate-spin" /> 正在汇总本集角色…
          </div>
        ) : null}

        {castRows && castRows.length === 0 ? (
          <div className="rounded border border-dashed border-ink-800 px-2 py-4 text-[11.5px] text-ink-500">
            本集镜头还没有绑定任何角色：先在镜头卡上选角色（或上方「按角色名回填」），再回来定妆。
          </div>
        ) : null}

        {(castRows ?? []).map((c) => {
          const expanded = castFocus === c.id;
          const acting = castAct.endsWith(`:${c.id}`);
          const photos = castPhotos[c.id] ?? [];
          const picked = castPick[c.id] || "";
          return (
            <div
              key={c.id}
              className={cn(
                "rounded border bg-ink-950/30 px-2 py-2",
                expanded ? "border-ember-500/50" : "border-ink-800",
              )}
            >
              <button
                type="button"
                className="flex w-full flex-wrap items-center gap-2 text-left text-[12px]"
                onClick={() => void expandCastRow(c.id)}
                title="展开：照片墙 / 锚点编辑 / 参考集预览"
              >
                <span
                  className={cn(
                    "inline-block h-2 w-2 shrink-0 rounded-full",
                    c.ready ? "bg-emerald-400" : "bg-amber-400",
                  )}
                  title={c.ready ? "已就绪：有锚点 + 已定妆" : "未就绪"}
                />
                <span className="text-ink-100">{c.name}</span>
                {c.role ? <span className="text-ink-500">{c.role}</span> : null}
                <span
                  className={cn(
                    "rounded border px-1.5 py-0.5 text-[10.5px]",
                    c.casting_adopted ? "border-emerald-900/60 text-emerald-400/90" : "border-amber-900/70 text-amber-400",
                  )}
                >
                  {c.casting_adopted ? "已定妆" : "未定妆"}
                </span>
                <span className={c.prompt_ready ? "text-ink-500" : "text-red-400"}>
                  {c.prompt_ready ? `锚点 ${c.anchor.length} 字` : "缺锚点"}
                </span>
                <span className="text-ink-500">
                  照片 {c.photo_count}
                  {c.adopted_path ? " · 定妆：1 张" : ""}
                </span>
                <span className="min-w-0 flex-1 truncate text-ink-600" title={c.shotNos.map((n) => `第${n}镜`).join("、")}>
                  {c.shotNos.length > 0
                    ? `本集 ${c.shotNos.length} 镜在用：第 ${c.shotNos.slice(0, 8).join("、")} 镜${c.shotNos.length > 8 ? " …" : ""}`
                    : "本集镜头没用它（门禁里列出的角色）"}
                </span>
                <ChevronDown size={12} className={cn("shrink-0 text-ink-500", expanded && "rotate-180")} />
              </button>

              {expanded ? (
                <div className="mt-2 space-y-2 border-t border-ink-800 pt-2">
                  {/* 锚点：可就地改，也可以让模型重写 */}
                  <Textarea
                    rows={2}
                    value={castAnchor[c.id] ?? ""}
                    placeholder="一致性锚点：一句话描述不可变外观，锚点原句会逐字进提示词"
                    onChange={(e) => setCastAnchor((m) => ({ ...m, [c.id]: e.target.value }))}
                  />
                  <div className="flex flex-wrap items-center gap-1">
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 gap-1 px-1.5 text-[11px]"
                      disabled={acting}
                      onClick={() => void castSheet(c)}
                      title="按视角计划出三视图（缺视角提示词会先生成计划），结果进照片墙"
                    >
                      {castAct === `sheet:${c.id}` ? <Loader2 size={12} className="animate-spin" /> : <Wand2 size={12} />} 出三视图
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 gap-1 px-1.5 text-[11px]"
                      disabled={acting}
                      onClick={() => void castExtraImage(c)}
                      title="资产单视角出图：补一张参考图进照片墙（不改当前定妆）"
                    >
                      {castAct === `image:${c.id}` ? <Loader2 size={12} className="animate-spin" /> : <Plus size={12} />} 补参考图
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 gap-1 px-1.5 text-[11px]"
                      disabled={acting || !picked}
                      onClick={() => void castAdopt(c)}
                      title={picked ? `把选中的这张设为定妆照（全项目生效）` : "先点一张缩略图选中，再点这里设为定妆"}
                    >
                      {castAct === `adopt:${c.id}` ? <Loader2 size={12} className="animate-spin" /> : <ShieldCheck size={12} />} 设为定妆
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 gap-1 px-1.5 text-[11px]"
                      disabled={acting}
                      onClick={() => void castAnchorAI(c)}
                      title="让模型按本片风格重写这条锚点（写回 character.sheet_prompt）"
                    >
                      {castAct === `anchor:${c.id}` ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />} AI 生成锚点
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 gap-1 px-1.5 text-[11px]"
                      disabled={acting || !String(castAnchor[c.id] ?? "").trim()}
                      onClick={() => void castAnchorSave(c)}
                      title="保存手改后的锚点"
                    >
                      <Check size={12} /> 保存锚点
                    </Button>
                    <span className="text-[11px] text-ink-600">
                      {picked ? `已选图：${picked.split(/[\\/]/).pop()}` : "点下方缩略图选一张 → 设为定妆"}
                    </span>
                  </div>

                  {photos.length > 0 ? (
                    <div className="flex flex-wrap gap-1">
                      {photos.map((p) => {
                        const path = String(p.path ?? "");
                        const adopted = Number(p.adopted ?? 0) === 1;
                        return (
                          <button
                            key={String(p.id ?? path)}
                            type="button"
                            className={cn(
                              "relative h-16 w-16 overflow-hidden rounded border",
                              picked === path ? "border-emerald-500 ring-1 ring-emerald-500" : "border-ink-700 hover:border-ink-500",
                            )}
                            title={`${String(p.name ?? p.view_key ?? "照片")}${adopted ? " · 当前定妆" : ""}｜单击选中，双击看大图`}
                            onClick={() => {
                              setCastPick((m) => ({ ...m, [c.id]: path }));
                              setCastNote(`已选中「${c.name}」的这张（${path.split(/[\\/]/).pop()}），点「设为定妆」生效`);
                            }}
                            onDoubleClick={() =>
                              setZoom({ src: assetUrl(path), caption: `${c.name} · ${String(p.name ?? p.view_key ?? "参考图")}` })
                            }
                          >
                            <img src={assetUrl(path)} alt={String(p.name ?? "")} className="h-full w-full object-cover" />
                            {adopted ? (
                              <span className="absolute left-0 top-0 rounded-br bg-emerald-600/90 px-1 text-[9.5px] text-white">
                                定妆
                              </span>
                            ) : null}
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="text-[11px] text-ink-600">还没有照片：先「出三视图」或「补参考图」。</div>
                  )}

                  {/* 参考集预览（用本集第一张用到该角色的镜头做代表） */}
                  {refPrev ? (
                    <div className="rounded border border-ink-700 bg-ink-900/40 px-2 py-1.5 text-[11.5px]">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[11px] text-ink-500">参考集预览（代表镜头）</span>
                        <span
                          className={cn(
                            "rounded border px-1.5 py-0.5 text-[10.5px]",
                            refPrev.can_go ? "border-emerald-900/60 text-emerald-400/90" : "border-amber-900/70 text-amber-400",
                          )}
                        >
                          {refPrev.can_go ? `可出正式图 · ${refPrev.paths.length} 张` : "参考集为空"}
                        </span>
                        {refPrev.block_reason ? <span className="text-amber-400">{refPrev.block_reason}</span> : null}
                      </div>
                      {refPrev.paths.length > 0 ? (
                        <div className="mt-1 flex flex-wrap gap-1">
                          {refPrev.paths.map((p, i) => (
                            <button
                              key={`${p}-${i}`}
                              type="button"
                              className="h-12 w-12 overflow-hidden rounded border border-ink-700 hover:border-ink-500"
                              onClick={() => setZoom({ src: assetUrl(p), caption: refPrev.labels[i] ?? "参考图" })}
                              title={refPrev.labels[i] ?? ""}
                            >
                              <img src={assetUrl(p)} alt="" className="h-full w-full object-cover" />
                            </button>
                          ))}
                        </div>
                      ) : null}
                      {refPrev.dropped.length > 0 ? (
                        <div className="mt-1 text-[10.5px] leading-4 text-amber-400/90">
                          被丢弃：{refPrev.dropped.join("；")}
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          );
        })}
      </Modal>

      {/* P7-5 本集生产向导：状态总览 / 按 steps 的待办（每步跳到本页现有操作）/ 合成前检查 */}
      <Modal
        open={planOpen}
        size="lg"
        title={`本集生产向导 · 第 ${Number(episode?.index_no ?? 0)} 集`}
        onClose={() => setPlanOpen(false)}
        footer={
          <>
            <Button variant="ghost" disabled={planBusy} onClick={() => setPlanOpen(false)}>
              关闭
            </Button>
            <Button variant="ghost" disabled={planBusy} onClick={() => void loadPlan()}>
              {planBusy ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />} 刷新
            </Button>
            <Button
              variant="primary"
              disabled={!plan?.can_compose}
              onClick={() => {
                setPlanOpen(false);
                window.dispatchEvent(new CustomEvent("f2-goto", { detail: "compose" }));
              }}
              title={plan?.can_compose ? "本集每一镜都能进合成" : "还有镜头不可合成，先按上面的待办补齐"}
            >
              去合成页
            </Button>
          </>
        }
      >
        {planErr ? (
          <div className="rounded border border-red-900/60 bg-red-950/20 px-2 py-1.5 text-[11.5px] text-red-300">{planErr}</div>
        ) : null}
        {planBusy && !plan ? (
          <div className="flex items-center gap-2 px-1 py-6 text-[12px] text-ink-400">
            <Loader2 size={14} className="animate-spin" /> 正在统计本集生产状态…
          </div>
        ) : null}

        {plan ? (
          <>
            {/* ① 状态总览 */}
            <div>
              <div className="mb-1 text-[11px] font-medium tracking-wider text-ink-500">① 状态总览</div>
              <div className="flex flex-wrap gap-1.5 text-[11.5px]">
                {[
                  ["镜头", plan.stats.total, "neutral"],
                  ["分镜齐全", plan.stats.scripted, plan.stats.scripted === plan.stats.total ? "ok" : "warn"],
                  ["已绑角色", plan.stats.bound, plan.stats.unbound > 0 ? "warn" : "ok"],
                  ["角色就绪", plan.stats.cast_ready, "neutral"],
                  ["正式静帧", plan.stats.image_ok, "ok"],
                  ["草案静帧", plan.stats.image_draft, plan.stats.image_draft > 0 ? "warn" : "neutral"],
                  ["无静帧", plan.stats.no_image, plan.stats.no_image > 0 ? "warn" : "ok"],
                  ["已配音", plan.stats.audio_ok, "neutral"],
                  ["已生视频", plan.stats.video_ok, "neutral"],
                  ["可进合成", `${plan.stats.can_compose}/${plan.stats.total}`, plan.can_compose ? "ok" : "warn"],
                ].map(([label, value, tone]) => (
                  <span
                    key={String(label)}
                    className={cn(
                      "rounded border px-1.5 py-0.5",
                      tone === "ok"
                        ? "border-emerald-900/60 text-emerald-400/90"
                        : tone === "warn"
                          ? "border-amber-900/70 text-amber-400"
                          : "border-ink-700 text-ink-300",
                    )}
                  >
                    {String(label)} {String(value)}
                  </span>
                ))}
              </div>
            </div>

            {/* ② 待办（steps） */}
            <div>
              <div className="mb-1 text-[11px] font-medium tracking-wider text-ink-500">② 待办（按顺序做完即可合成）</div>
              <div className="space-y-1">
                {plan.steps.map((st) => (
                  <div
                    key={st.kind}
                    className={cn(
                      "flex flex-wrap items-center gap-2 rounded border px-2 py-1.5 text-[11.5px]",
                      st.count === 0 ? "border-ink-800 bg-ink-950/30 text-ink-500" : "border-ink-700 bg-ink-950/50 text-ink-200",
                    )}
                  >
                    <span className="w-[132px] shrink-0">{st.label}</span>
                    <span className={st.count === 0 ? "text-emerald-400/80" : "text-amber-400"}>{st.count} 项</span>
                    <span className="min-w-0 flex-1 truncate text-ink-500">
                      {st.count === 0
                        ? "已无待办"
                        : st.items.slice(0, 8).map((x) => String(x)).join("、") + (st.items.length > 8 ? " …" : "")}
                      {st.blocked && st.reason ? <span className="ml-2 text-amber-500/90">{st.reason}</span> : null}
                    </span>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="shrink-0"
                      disabled={st.count === 0}
                      onClick={() => runStep(st.kind)}
                      title="跳到本页对应操作（不在这里一键跑完，过程可见可中断）"
                    >
                      去做
                    </Button>
                  </div>
                ))}
              </div>
            </div>

            {/* ③ 合成前检查 */}
            <div
              className={cn(
                "rounded border px-2 py-1.5 text-[11.5px] leading-5",
                plan.can_compose
                  ? "border-emerald-900/60 bg-emerald-950/20 text-emerald-300"
                  : "border-amber-900/70 bg-amber-950/25 text-amber-300",
              )}
            >
              <div className="font-medium">
                ③ 合成前检查：{plan.can_compose ? "本集可以合成" : "还不能合成"}
              </div>
              {plan.can_compose ? (
                <div className="text-emerald-400/80">
                  每一镜都有可用素材（有视频，或有非草案静帧）。去「合成」页即可渲染成片。
                </div>
              ) : (
                <div>
                  不可合成的镜头：
                  {plan.shots.filter((s) => !s.can_compose).length} 个
                  <span className="ml-2">
                    （第{" "}
                    {plan.shots
                      .filter((s) => !s.can_compose)
                      .slice(0, 12)
                      .map((s) => Number(s.index_no))
                      .join("、")}
                    {plan.shots.filter((s) => !s.can_compose).length > 12 ? " 等" : ""}{" "}
                    镜）
                  </span>
                  {plan.blocked ? (
                    <div className="text-amber-400/90">
                      门禁未通过：有角色的定妆/锚点没补齐，先做上面的「补齐角色外观锚点 / 生成并采用定妆照」。
                    </div>
                  ) : null}
                  <div className="text-amber-500/80">
                    提示：静帧标了草案（参考待绑定）的镜头不进合成；给它补上定妆后「补定妆重出」即可转正式。
                  </div>
                </div>
              )}
            </div>
          </>
        ) : null}
      </Modal>


      <Modal
        open={!!rebind}
        size="lg"
        title="按角色名回填镜头角色关联"
        onClose={() => {
          if (!rebindBusy) setRebind(null);
        }}
        footer={
          <>
            <Button variant="ghost" disabled={rebindBusy} onClick={() => setRebind(null)}>
              取消
            </Button>
            <Button variant="primary" disabled={rebindBusy || !rebind || rebind.toWrite === 0} onClick={() => void applyRebind()}>
              {rebindBusy ? "写入中…" : `确认回填 ${rebind?.toWrite ?? 0} 个镜头`}
            </Button>
          </>
        }
      >
        {rebind ? (
          <div className="space-y-3 text-[12px] leading-5 text-ink-300">
            <p className="text-ink-400">
              规则：取每镜「画面描述 + 台词」里出现的角色名，按名字长度优先匹配（长名先吃，短名不重复命中）。
              默认<span className="text-ink-200">只补空绑定</span>，已经有 character_ids 的镜头一律跳过，不覆盖人工改过的结果。
            </p>
            <div className="flex flex-wrap gap-x-4 gap-y-1 rounded-md border border-ink-800 bg-ink-950/40 px-3 py-2">
              <span>扫描镜头 {rebind.rows.length} 个</span>
              <span className="text-emerald-400">可回填 {rebind.toWrite} 个</span>
              <span className="text-ink-500">已绑定跳过 {rebind.already} 个</span>
              <span className={rebind.noMatch.length ? "text-amber-400" : "text-ink-500"}>文本未匹配 {rebind.noMatch.length} 个</span>
            </div>

            {rebind.noCharacters ? (
              <p className="rounded-md border border-[#7a3b2e]/70 bg-[#2a1a16]/40 px-3 py-2 text-[#e8a68c]">
                本项目还没有可用角色（角色表为空），无法按名字匹配。请先到「资产 · 角色」生成本集出场角色。
              </p>
            ) : null}

            {rebind.toWrite > 0 ? (
              <div className="max-h-64 overflow-auto rounded-md border border-ink-800">
                <table className="w-full text-[11.5px]">
                  <thead className="sticky top-0 bg-ink-900 text-ink-400">
                    <tr>
                      <th className="px-2 py-1 text-left font-normal">镜头</th>
                      <th className="px-2 py-1 text-left font-normal">命中角色</th>
                      <th className="px-2 py-1 text-left font-normal">写入结果</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rebind.rows
                      .filter((r) => r.write)
                      .map((r) => (
                        <tr key={r.shot_id} className="border-t border-ink-850">
                          <td className="px-2 py-1 text-ink-400">第{r.index_no}镜</td>
                          <td className="px-2 py-1">{r.names.join("、")}</td>
                          <td className="px-2 py-1 font-mono text-[10.5px] text-ink-500">{r.ids.join(", ")}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            ) : null}

            {rebind.noMatch.length > 0 ? (
              <p className="text-amber-400/90">
                这些镜头文本里没出现任何角色名（{rebind.noMatch.length} 个：第
                {rebind.noMatch.slice(0, 12).join("、")}镜{rebind.noMatch.length > 12 ? " 等" : ""}）。
                分镜里若用别称或职业称呼（如「剑仙」「执法者」），需先把角色名改成与文本一致，或改镜头描述。
              </p>
            ) : null}

            <label className="flex items-start gap-2 rounded-md border border-ink-800 bg-ink-950/40 px-3 py-2">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={rebindWithHash}
                onChange={(e) => setRebindWithHash(e.target.checked)}
              />
              <span className="min-w-0 flex-1">
                同时补写镜头正文指纹（`source_script_hash` = 本集 `script_hash`），让这些镜头不再显示「分镜已过期」。
                <span className="block text-[11px] text-ink-500">
                  本集正文指纹：{curHash ? curHash.slice(0, 12) : "（还没有）"}
                  {curHash ? "" : " —— 保存一次正文，或本回填会按当前正文补算后写入"}
                </span>
              </span>
            </label>

            <p className="text-[11px] text-ink-500">
              回填只改角色关联与指纹，不动画面、提示词、产物；写库前建议先备份（设置页或 `VACUUM INTO`）。
            </p>
          </div>
        ) : null}
      </Modal>

      {/* 视频播放预览：原生控件（播放/暂停、进度、时长、音量），卡片上是首帧封面 */}
      <Modal
        open={!!videoOpen}
        size="lg"
        title={videoOpen?.title ?? "视频预览"}
        onClose={() => setVideoOpen(null)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setVideoOpen(null)}>
              关闭
            </Button>
            <Button
              variant="ghost"
              onClick={() => {
                setVideoOpen(null);
                setTaskOpen(true);
                void refreshTasks();
              }}
            >
              任务面板
            </Button>
          </>
        }
      >
        {videoOpen ? (
          <div className="space-y-2">
            <video
              key={videoOpen.src}
              src={videoOpen.src}
              controls
              playsInline
              preload="metadata"
              className="w-full rounded border border-ink-800 bg-black"
              style={{ maxHeight: "60vh" }}
              onError={() =>
                toast({
                  text: "这个视频文件打不开（可能已被移动或格式不受支持）：重新提交视频任务即可",
                  tone: "err",
                  ttl: 8000,
                })
              }
            />
            <div className="break-all font-mono text-[11px] leading-5 text-ink-600">{videoOpen.src}</div>
          </div>
        ) : null}
      </Modal>

      {/* 任务面板：提交即返回后的进度、失败原因与重试都在这里（job 表为唯一真源） */}
      <Modal
        open={taskOpen}
        size="lg"
        title="任务面板"
        onClose={() => setTaskOpen(false)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setTaskOpen(false)}>
              关闭
            </Button>
            <Button variant="ghost" onClick={() => void refreshTasks()} disabled={taskLoading}>
              {taskLoading ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />} 刷新
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                setTaskOpen(false);
                window.dispatchEvent(new CustomEvent("f2-goto", { detail: "jobs" }));
              }}
              title="去「任务」页看全部任务（含资产类项目级任务）"
            >
              打开任务页
            </Button>
          </>
        }
      >
        {taskErr ? (
          <div className="rounded border border-red-900/60 bg-red-950/20 px-2 py-1.5 text-[11.5px] leading-5 text-red-300">
            {taskErr}
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-2 text-[11.5px]">
          <span className="rounded border border-ink-700 px-1.5 py-0.5 text-ink-300">
            本集任务 {taskRows.length}
          </span>
          <span className={activeTaskCount > 0 ? "text-ember-400" : "text-ink-500"}>进行中 {activeTaskCount}</span>
          <span className="text-emerald-400/90">
            完成 {taskRows.filter((r) => String(r.status ?? "") === "completed").length}
          </span>
          <span className="text-red-400/90">
            失败 {taskRows.filter((r) => ["failed", "action_required"].includes(String(r.status ?? ""))).length}
          </span>
          {submittedCount > 0 ? <span className="text-ink-500">刚提交 {submittedCount}（等回执）</span> : null}
          <span className="ml-auto text-ink-600">有进行中的任务时每 2.5s 自动刷新；完成后镜头卡自动更新</span>
        </div>

        {taskRows.length === 0 ? (
          <div className="rounded border border-dashed border-ink-800 px-2 py-6 text-center text-[11.5px] text-ink-500">
            本集还没有任务。点镜头上的「出图任务 / 视频任务 / 配音任务」提交后，这里会实时显示进度。
          </div>
        ) : (
          <div className="space-y-1">
            {taskRows.slice(0, 40).map((r) => {
              const st = String(r.status ?? "");
              const sid = String(r.scope_shot_id ?? r.shot_id ?? "");
              const idx = shots.find((x) => String(x.id) === sid)?.index_no;
              const err1 = String(r.error_message ?? "").trim();
              const det = String(r.error_detail ?? "").trim();
              return (
                <div
                  key={r.id}
                  className={cn(
                    "flex flex-wrap items-center gap-2 rounded border px-2 py-1.5 text-[11.5px]",
                    st === "failed" || st === "action_required"
                      ? "border-red-900/60 bg-red-950/15"
                      : TASK_ACTIVE.has(st)
                        ? "border-ink-700 bg-ink-950/50"
                        : "border-ink-800 bg-ink-950/30",
                  )}
                >
                  <span className="w-[96px] shrink-0 text-ink-200">{TASK_KIND_LABEL[String(r.kind ?? "")] ?? "任务"}</span>
                  <span className="w-[68px] shrink-0 text-ink-500">{idx ? `第${Number(idx)}镜` : "—"}</span>
                  <Badge tone={taskTone(st)}>{TASK_STATUS_LABEL[st] ?? (st || "—")}</Badge>
                  <span className="w-[52px] shrink-0 text-ink-600">{taskElapsed(r)}</span>
                  <span className="min-w-0 flex-1 truncate text-ink-500" title={det || err1}>
                    {st === "completed" ? "已完成" : err1 || det || (TASK_ACTIVE.has(st) ? "执行中…" : "—")}
                  </span>
                  {TASK_ACTIVE.has(st) && st === "queued" ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="shrink-0"
                      disabled={taskAct === r.id}
                      onClick={() => void cancelTask(r)}
                    >
                      取消
                    </Button>
                  ) : null}
                  {TASK_RETRYABLE.has(st) ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="shrink-0 text-amber-400/90 hover:text-amber-300"
                      disabled={taskAct === r.id}
                      onClick={() => void retryTask(r)}
                      title="按 request_json 原参数重放这次任务"
                    >
                      {taskAct === r.id ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />} 重试
                    </Button>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </Modal>

      <Lightbox src={zoom?.src ?? null} caption={zoom?.caption} onClose={() => setZoom(null)} />
    </div>
  );
}