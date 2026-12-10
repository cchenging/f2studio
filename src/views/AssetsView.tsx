/**
 * 资产页（P7-5 瘦身版）
 *
 * 职责收敛为：分类浏览 / 搜索筛选 / 照片墙与大图 / 属性与提示词文字编辑 /
 * 只读就绪概览（谁缺锚点、谁缺定妆）/ 「去分镜页第 N 镜处理」跳转。
 *
 * **生图入口已全部迁到分镜页的「定妆抽屉」**（出三视图 / 选图 / 设为定妆 / 补锚点），
 * 因此本文件里 genAll / genOne / genCasting / setCasting / batchPlan 等函数虽然保留，
 * 但界面不再有入口——留着是为了后续若要恢复入口时不必重写协议适配，不要误以为还能点。
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  CircleDashed,
  Film,
  ImageIcon,
  Layers,
  Loader2,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Wand2,
  Check,
} from "lucide-react";
import { api, assetUrl, isTauri, type AssetPhoto, type AssetView, type Character, type Shot } from "../lib/api";
import { pickAudioFile } from "../lib/pickFile";
import { useApp } from "../store";
import { Badge, Button, Card, EmptyState, Field, Input, Lightbox, Modal, SectionTitle, Select, Textarea, Thumb, toast } from "../components/ui";
import { cn } from "../lib/utils";
import { checkAssetPrompt as promptCheck } from "../lib/promptcheck";

type TabKey = "character" | "prop" | "location";

const TABS: { key: TabKey; label: string; desc: string }[] = [
  { key: "character", label: "角色", desc: "一人一张设定板：一致性锚点锁住外观，多视角锁住角度" },
  { key: "prop", label: "道具", desc: "反复出现的关键道具，统一描述与材质，避免前后不一致" },
  { key: "location", label: "场景", desc: "同一场景的镜头共用场景设定板，保证空间连贯" },
];

/** 视角骨架：模型没跑或还没生成提示词时，先在界面上把位置摆出来。 */
const VIEW_PLAN: Record<TabKey, AssetView[]> = {
  character: [
    { key: "front", label: "正面全身" },
    { key: "side", label: "45° 侧面" },
    { key: "back", label: "背面全身" },
    { key: "face", label: "面部特写" },
    { key: "detail", label: "服饰细节" },
  ],
  prop: [
    { key: "front", label: "正面全貌" },
    { key: "angle45", label: "45° 斜侧" },
    { key: "detail", label: "材质细节" },
  ],
  location: [
    { key: "wide", label: "大全景" },
    { key: "reverse", label: "反打机位" },
    { key: "detail", label: "环境细节" },
  ],
};

const SIZES = ["1024x1536", "1024x1024", "768x1024"];

interface AssetRow {
  id: string;
  project_id: string;
  name: string;
  role?: string;
  appearance?: string;
  ref_images?: string;
  voice?: string;
  sheet_prompt?: string;
  views_json?: string;
  /** 采用的定妆图（三视图拼片）：出图时优先当参考图 */
  casting_ref?: string | null;
  /** 道具专属：功能用途（P6-0 遗留字段，P6-1 补齐暴露） */
  func_desc?: string;
  /** 场景专属：氛围基调（P6-0 遗留字段，P6-1 补齐暴露） */
  atmosphere?: string;
  /* ---- P6-1 / P6-3 就绪状态与定妆照（asset_list 返回，照片表为唯一真源） ---- */
  prompt_ready?: boolean;
  casting_adopted?: boolean;
  photo_count?: number;
  ready?: boolean;
  adopted_path?: string;
  missing?: ("prompt" | "casting")[];
  created_at?: string;
  updated_at?: string;
}

type TaskState = "idle" | "queue" | "run" | "ok" | "err";
interface Task {
  state: TaskState;
  msg?: string;
}

function parseViews(raw: string | undefined, tab: TabKey): AssetView[] {
  const text = String(raw ?? "").trim();
  let list: AssetView[] = [];
  if (text) {
    try {
      const v = JSON.parse(text);
      if (Array.isArray(v)) list = v as AssetView[];
      else if (Array.isArray(v?.views)) list = v.views as AssetView[];
    } catch {
      list = [];
    }
  }
  for (const base of VIEW_PLAN[tab]) {
    if (!list.some((x) => x.key === base.key)) list.push({ ...base });
  }
  return list;
}

function refList(r: AssetRow) {
  return String(r.ref_images ?? "")
    .split(/[;\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * 当前定妆照路径（P6-3）：以照片表为准（`adopted_path`），表里还没有时后端回退旧 `casting_ref`。
 * 道具 / 场景没有 casting_ref 列，它们的定妆状态从此只认照片表。
 */
function adoptedOf(r: AssetRow | null | undefined) {
  if (!r) return "";
  return String(r.adopted_path ?? "").trim() || String(r.casting_ref ?? "").trim();
}

/** 缺项的人话名（界面统一口径，避免各处自己拼） */
function missingLabel(key: string) {
  if (key === "prompt") return "外观提示词";
  if (key === "casting") return "定妆照";
  if (key === "deleted") return "角色已删除";
  return key;
}

function errText(e: unknown) {
  return e instanceof Error ? e.message : String(e);
}

/** P7-5：「生图已迁至分镜页」提示只自动出现一次（之后可在右上角点小字重看） */
const ASSET_MIGRATE_KEY = "f2studio.assets.genMovedTip.v1";

function stateMeta(state: TaskState) {
  if (state === "run") return { label: "生成中", cls: "text-ember-400", icon: <Loader2 size={12} className="animate-spin" /> };
  if (state === "ok") return { label: "已完成", cls: "text-emerald-400", icon: <CheckCircle2 size={12} /> };
  if (state === "err") return { label: "失败", cls: "text-red-400", icon: <AlertTriangle size={12} /> };
  if (state === "queue") return { label: "排队中", cls: "text-ink-400", icon: <CircleDashed size={12} /> };
  return { label: "待出图", cls: "text-ink-500", icon: <CircleDashed size={12} /> };
}

/** 提示词体检的口径统一在 lib/promptcheck.ts，页面只负责展示。 */

export function AssetsView() {
  const { projectId, project, episode } = useApp();
  const [tab, setTab] = useState<TabKey>("character");
  const [rows, setRows] = useState<AssetRow[]>([]);
  const [keyword, setKeyword] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [anchor, setAnchor] = useState("");
  const [views, setViews] = useState<AssetView[]>([]);
  const [editing, setEditing] = useState<Partial<AssetRow> | null>(null);
  const [busy, setBusy] = useState(false);
  const [planBusy, setPlanBusy] = useState(false);
  const [batchBusy, setBatchBusy] = useState(false);
  const [batchProg, setBatchProg] = useState("");
  const [sheetBusy, setSheetBusy] = useState(false);
  /** 一次出齐的进度文案：出图中 3/5 */
  const [sheetProg, setSheetProg] = useState("");
  const [viewBusy, setViewBusy] = useState("");
  const [imgBusy, setImgBusy] = useState(false);
  const [err, setErr] = useState("");
  const [note, setNote] = useState("");
  const [shotTexts, setShotTexts] = useState<string[]>([]);
  const [zoom, setZoom] = useState<{ src: string; caption: string } | null>(null);
  /** P7-5：生图入口已迁到分镜页的一次性提示 */
  const [migrateTipOpen, setMigrateTipOpen] = useState(() => {
    try {
      return localStorage.getItem(ASSET_MIGRATE_KEY) !== "1";
    } catch {
      return true;
    }
  });
  const [size, setSize] = useState(SIZES[0]);
  /** 一次出三视图定妆的忙碌态 */
  const [castingBusy, setCastingBusy] = useState(false);
  const [castingProg, setCastingProg] = useState("");
  /** 角色音色草稿（保存即写 voice_profile 并置 adopted） */
  const [voiceName, setVoiceName] = useState("");
  const [voiceRate, setVoiceRate] = useState("1");
  const [voiceEmotion, setVoiceEmotion] = useState("");
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [voiceMsg, setVoiceMsg] = useState("");
  /** 音频素材库弹窗 */
  const [mediaOpen, setMediaOpen] = useState(false);
  const [mediaRows, setMediaRows] = useState<
    { id: string; kind?: string | null; name?: string | null; path?: string | null; duration_sec?: number | null; note?: string | null }[]
  >([]);
  const [mediaKind, setMediaKind] = useState("bgm");
  const [mediaPath, setMediaPath] = useState("");
  const [mediaMsg, setMediaMsg] = useState("");
  const [tasks, setTasks] = useState<Record<string, Task>>({});
  /* ---- P6-0 界面重构新增的纯 UI 状态（不参与任何业务逻辑） ---- */
  /** 列表状态筛选：全部 / 就绪 / 未就绪 / 无图 */
  const [statusFilter, setStatusFilter] = useState<"all" | "ready" | "unready" | "noimg">("all");
  /** 中栏多选（视角 key），用于批量重出 */
  const [pickedViews, setPickedViews] = useState<Record<string, boolean>>({});
  /** 中栏大图当前聚焦的视角 key（空 = 取第一张有图的视角） */
  const [heroKey, setHeroKey] = useState("");
  /** 右栏属性草稿 */
  const [propUse, setPropUse] = useState("");
  /** P6-3：当前资产在统一照片表里的全部照片（含「来自分镜」回流图） */
  const [photos, setPhotos] = useState<AssetPhoto[]>([]);

  const preview = !isTauri();

  const load = useCallback(async () => {
    if (!projectId) {
      setRows([]);
      setSelectedId("");
      return;
    }
    const list = await api.list<AssetRow>(tab, "project_id", projectId);
    setRows(list);
    setSelectedId((prev) => (list.some((r) => r.id === prev) ? prev : (list[0]?.id ?? "")));
  }, [tab, projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    let alive = true;
    (async () => {
      if (!episode) {
        setShotTexts([]);
        return;
      }
      try {
        const shots = await api.list<Shot>("shot", "episode_id", episode.id);
        if (alive) setShotTexts(shots.map((s) => `镜头${s.index_no}：${s.description ?? ""} ${s.dialogue ? `台词「${s.dialogue}」` : ""}`));
      } catch {
        if (alive) setShotTexts([]);
      }
    })();
    return () => {
      alive = false;
    };
  }, [episode?.id]);

  const selected = useMemo(() => rows.find((r) => r.id === selectedId) ?? null, [rows, selectedId]);

  // P6-3：选中资产的照片（统一照片表，含分镜回流图）。rows 变化（load 之后）也刷新。
  useEffect(() => {
    let alive = true;
    (async () => {
      if (!selected) {
        setPhotos([]);
        return;
      }
      try {
        const list = await api.assetPhotos(tab, selected.id);
        if (alive) setPhotos(list);
      } catch {
        if (alive) setPhotos([]);
      }
    })();
    return () => {
      alive = false;
    };
  }, [tab, selected?.id, rows]);

  /** 「来自分镜」：分镜采用后回流进资产库的照片 */
  const shotPhotos = useMemo(() => photos.filter((p) => String(p.source ?? "") === "from_shot"), [photos]);

  // 出图队列只在切换资产 / 分类时清空；出图后 load() 刷新数据不能把队列打回空。
  useEffect(() => {
    setTasks({});
    setViewBusy("");
  }, [tab, selectedId]);

  useEffect(() => {
    // 切换角色时把已采用的音色回填到草稿
    setVoiceMsg("");
    if (!selected || tab !== "character") {
      setVoiceName("");
      return;
    }
    void (async () => {
      try {
        const list = await api.voiceList(projectId || undefined);
        const mine = list.find((v) => String(v.character_id ?? "") === String(selected.id) && Number(v.adopted ?? 0) === 1);
        setVoiceName(String(mine?.voice ?? ""));
        setVoiceRate(String(mine?.rate ?? 1));
        setVoiceEmotion(String(mine?.emotion ?? ""));
      } catch {
        /* 读不到就留空 */
      }
    })();
  }, [selected?.id, tab, projectId]);

  useEffect(() => {
    if (!selected) {
      setAnchor("");
      setViews(VIEW_PLAN[tab].map((v) => ({ ...v })));
      return;
    }
    setAnchor(String(selected.sheet_prompt ?? ""));
    setViews(parseViews(selected.views_json, tab));
  }, [selected?.id, selected?.sheet_prompt, selected?.views_json, tab]);

  const filtered = useMemo(() => {
    const k = keyword.trim();
    if (!k) return rows;
    return rows.filter((r) => `${r.name} ${r.role ?? ""} ${r.appearance ?? ""}`.includes(k));
  }, [rows, keyword]);

  const refCount = (name: string) => {
    const n = String(name ?? "").trim();
    if (!n) return 0;
    return shotTexts.filter((t) => t.includes(n)).length;
  };

  const shotRefs = (r: AssetRow) => {
    const n = String(r.name ?? "").trim();
    const hits = shotTexts.filter((t) => n && t.includes(n));
    if (hits.length === 0) return "（本集没有引用该资产的镜头）";
    return hits.slice(0, 12).join("\n");
  };

  /** 本集哪些镜号引用了这个资产（按角色名匹配，与 shotRefs 同口径） */
  function shotNosOf(r: AssetRow): number[] {
    const n = String(r.name ?? "").trim();
    if (!n) return [];
    const out: number[] = [];
    for (const t of shotTexts) {
      if (!t.includes(n)) continue;
      const m = t.match(/^镜头(\d+)：/);
      if (m) out.push(Number(m[1]));
    }
    return out;
  }

  /**
   * P7-5：生图/定妆入口已迁到分镜页。
   * 这里只做「跳到引用该资产的第一镜」：切工作区 → 让分镜页高亮那一镜（f2-focus-shot）。
   */
  function gotoStoryboard(r: AssetRow) {
    const nos = shotNosOf(r);
    window.dispatchEvent(new CustomEvent("f2-goto", { detail: "storyboard" }));
    if (nos.length === 0) {
      toast({
        text: `本集没有镜头引用「${String(r.name ?? "")}」：到分镜页先把角色绑到镜头上，再在定妆抽屉里出图`,
        tone: "info",
        ttl: 7000,
      });
      return;
    }
    const first = nos[0];
    window.setTimeout(() => {
      window.dispatchEvent(new CustomEvent("f2-focus-shot", { detail: { index_no: first } }));
    }, 150);
    toast({
      text: `已切到分镜页第 ${first} 镜${nos.length > 1 ? `（本集还有 ${nos.length - 1} 镜引用它）` : ""}：点镜头卡上的「定妆」即可出三视图 / 设定妆`,
      tone: "ok",
      ttl: 7000,
    });
  }

  async function persist(r: AssetRow, anchorText: string, list: AssetView[]) {
    await api.upsert<AssetRow>(tab, {
      id: r.id,
      sheet_prompt: anchorText,
      views_json: JSON.stringify(list),
    } as Partial<AssetRow>);
  }

  /** 生成单个资产的锚点与视角提示词并落库；只回数据，不碰当前选中行的编辑区（批量要用）。 */
  async function planSheet(r: AssetRow) {
    const res = await api.generate("asset", {
      project_title: project?.title ?? "",
      genre: project?.genre ?? "",
      platform: project?.platform ?? "",
      style: project?.style_prompt ?? "",
      world: project?.world ?? "",
      asset_kind: tab,
      asset_name: r.name,
      asset_desc: r.appearance ?? "",
      shot_refs: shotRefs(r),
    });
    const sheet = res.asset_sheet;
    if (!sheet || !sheet.views || sheet.views.length === 0) {
      throw new Error("模型没有返回可用的视角提示词，可再点一次，或直接在视角卡片里手写");
    }
    const merged = sheet.views.map((v) => ({ ...v }));
    for (const base of VIEW_PLAN[tab]) {
      if (!merged.some((x) => x.key === base.key)) merged.push({ ...base });
    }
    await persist(r, sheet.anchor ?? "", merged);
    // 模型常常只回一部分视角，缺的用骨架补成空提示词；这里把「真的有几条能用」算清楚，
    // 否则批量结果会显示「已补齐」，实际留着几个永远出不了图的空视角。
    const filled = merged.filter((v) => String(v.prompt ?? "").trim()).length;
    return { anchor: sheet.anchor ?? "", views: merged, got: sheet.views.length, filled, want: VIEW_PLAN[tab].length };
  }

  async function genPlan(r: AssetRow) {
    if (planBusy || batchBusy) return;
    setErr("");
    setNote("");
    setPlanBusy(true);
    try {
      const sheet = await planSheet(r);
      setAnchor(sheet.anchor);
      setViews(sheet.views);
      await load();
      setNote(
        sheet.filled < sheet.want
          ? `「${r.name}」锚点已生成，视角提示词 ${sheet.filled}/${sheet.want}：模型漏掉的 ${sheet.want - sheet.filled} 个视角要单独补或手写，空视角出不了图`
          : `「${r.name}」提示词已生成：锚点 1 条 + ${sheet.got} 个视角`,
      );
    } catch (e) {
      setErr(`「${r.name}」提示词生成失败：${errText(e)}`);
    } finally {
      setPlanBusy(false);
    }
  }

  /**
   * 一键补齐当前分类的设定板：给缺锚点、或一个视角提示词都没有的资产逐条生成并落库。
   * 串行而不是并发：文本通道并发有限，且一条失败不该把其他条带崩；失败的收尾汇总报出来。
   * 已经有锚点也有提示词的资产一律不碰，避免把手工调好的内容覆盖掉。
   */
  async function batchPlan() {
    if (batchBusy || planBusy) return;
    const targets = rows.filter(needPlan);
    if (targets.length === 0) {
      setNote(`当前分类下的${meta.label}都已有锚点和视角提示词，没有要补的`);
      return;
    }
    setErr("");
    setNote("");
    setBatchBusy(true);
    let ok = 0;
    const fails: string[] = [];
    const made: Record<string, { anchor: string; views: AssetView[] }> = {};
    const short: string[] = [];
    try {
      for (let i = 0; i < targets.length; i += 1) {
        const r = targets[i];
        setBatchProg(`${i + 1}/${targets.length} ${r.name}`);
        try {
          const sheet = await planSheet(r);
          made[r.id] = { anchor: sheet.anchor, views: sheet.views };
          if (sheet.filled < sheet.want) short.push(`${r.name}（${sheet.filled}/${sheet.want}）`);
          ok += 1;
        } catch (e) {
          fails.push(`${r.name}：${errText(e)}`);
        }
      }
      await load();
      const mine = made[selectedId];
      if (mine) {
        setAnchor(mine.anchor);
        setViews(mine.views);
      }
      const failTip =
        fails.length === 0
          ? `设定板已补齐 ${ok}/${targets.length}，出图与分镜现在都有锚点可锁`
          : `设定板补齐 ${ok}/${targets.length}，${fails.length} 个失败（失败的多半是模型没按 JSON 回，可单独重试）`;
      setNote(
        short.length === 0
          ? failTip
          : `${failTip}；但 ${short.length} 个资产视角提示词不全：${short.slice(0, 3).join("、")}，空视角出不了图，需对它们单独点「生成提示词」或手写`,
      );
      if (fails.length > 0) setErr(fails.slice(0, 3).join("；"));
    } finally {
      setBatchBusy(false);
      setBatchProg("");
    }
  }

  /** 逐视角串行出图：每张独立成任务，单张失败不影响其他视角。 */
  async function genAll(r: AssetRow) {
    if (sheetBusy) return;
    const targets = views.filter((v) => String(v.prompt ?? "").trim());
    if (targets.length === 0) {
      setErr("还没有视角提示词：先点「生成提示词」，或直接在视角卡片里手写一句");
      return;
    }
    setErr("");
    setNote("");
    setSheetBusy(true);
    const init: Record<string, Task> = {};
    for (const v of views) init[v.key] = { state: String(v.prompt ?? "").trim() ? "queue" : "idle" };
    setTasks(init);
    try {
      await persist(r, anchor, views);
      let done = 0;
      const errs: string[] = [];
      setSheetProg(`0/${targets.length}`);
      for (const [i, v] of targets.entries()) {
        setSheetProg(`${i}/${targets.length}`);
        setViewBusy(v.key);
        setTasks((t) => ({ ...t, [v.key]: { state: "run" } }));
        try {
          const res = await api.assetSheetGenerate(tab, r.id, [{ key: v.key, label: v.label, prompt: v.prompt }], size);
          if (!res.ok || res.failed > 0) throw new Error(res.error || "出图失败");
          done += 1;
          setTasks((t) => ({ ...t, [v.key]: { state: "ok" } }));
        } catch (e) {
          errs.push(`${v.label ?? v.key}：${errText(e)}`);
          setTasks((t) => ({ ...t, [v.key]: { state: "err", msg: errText(e) } }));
        }
      }
      setViewBusy("");
      setSheetProg("");
      await load();
      setNote(errs.length === 0 ? `「${r.name}」出图完成：${done} 张视角图已入库` : `「${r.name}」出图 ${done}/${targets.length}，${errs.length} 张失败`);
      if (errs.length > 0) setErr(errs.slice(0, 3).join("；"));
      const first = String((await api.list<AssetRow>(tab, "project_id", projectId)).find((x) => String(x.id) === String(r.id))?.ref_images ?? "")
        .split("\n")
        .map((x) => x.trim())
        .filter(Boolean)[0];
      reportGenResult({
        label: `「${r.name}」批量出图`,
        okCount: done,
        failCount: errs.length,
        failMsg: errs[0],
        firstImage: first,
      });
    } catch (e) {
      setErr(`「${r.name}」出图失败：${errText(e)}`);
    } finally {
      setSheetBusy(false);
      setViewBusy("");
    }
  }

  async function genOne(r: AssetRow, v: AssetView) {
    if (viewBusy) return;
    if (!String(v.prompt ?? "").trim()) {
      setErr(`「${v.label ?? v.key}」还没有提示词，先写一句再出图`);
      return;
    }
    setErr("");
    setNote("");
    setViewBusy(v.key);
    setTasks((t) => ({ ...t, [v.key]: { state: "run" } }));
    try {
      await persist(r, anchor, views);
      const res = await api.assetSheetGenerate(tab, r.id, [{ key: v.key, label: v.label, prompt: v.prompt }], size);
      await load();
      if (res.failed > 0 || !res.ok) {
        setTasks((t) => ({ ...t, [v.key]: { state: "err", msg: res.error || "出图失败" } }));
        setErr(`「${v.label ?? v.key}」出图失败：${res.error}`);
        reportGenResult({ label: `「${r.name} · ${v.label ?? v.key}」出图`, okCount: 0, failCount: 1, failMsg: res.error });
      } else {
        setTasks((t) => ({ ...t, [v.key]: { state: "ok" } }));
        setNote(`「${v.label ?? v.key}」已重新出图`);
        const img = String(res.views?.[0]?.image ?? res.ref_images?.split("\n")[0] ?? "");
        reportGenResult({ label: `「${r.name} · ${v.label ?? v.key}」出图`, okCount: 1, failCount: 0, firstImage: img });
      }
    } catch (e) {
      setTasks((t) => ({ ...t, [v.key]: { state: "err", msg: errText(e) } }));
      setErr(`「${v.label ?? v.key}」出图失败：${errText(e)}`);
      reportGenResult({ label: `「${r.name} · ${v.label ?? v.key}」出图`, okCount: 0, failCount: 1, failMsg: errText(e) });
    } finally {
      setViewBusy("");
    }
  }

  async function retryFailed(r: AssetRow) {
    const failed = views.filter((v) => tasks[v.key]?.state === "err");
    if (failed.length === 0) {
      setNote("没有失败的任务");
      return;
    }
    for (const v of failed) await genOne(r, v);
  }

  /** 一次出三视图定妆（正面 / 3⁄4 侧 / 全身），并把第一张设为 casting_ref */
  async function genCasting() {
    if (!selected || castingBusy) return;
    setCastingBusy(true);
    setErr("");
    try {
      const slots = [
        { key: "front", label: "正面全身", prompt: "正面全身站姿，双臂自然下垂，正面平视镜头，纯色背景，全身入画" },
        { key: "side", label: "3/4 侧", prompt: "身体向右转 45 度的 3/4 侧面视角，可见侧脸轮廓与服装侧面结构，纯色背景" },
        { key: "back", label: "全身背面", prompt: "背面全身站姿，展示发型背面与服装背部结构，纯色背景" },
      ];
      setCastingProg("0/3");
      await api.assetSheetGenerate(tab, selected.id, slots, size);
      setCastingProg("3/3");
      // 取出图结果里前三张，第一张（正面）作为采用的定妆图
      const fresh = await api.list<AssetRow>(tab, "project_id", projectId);
      const row = fresh.find((r) => String(r.id) === String(selected.id));
      const first = String(row?.ref_images ?? "")
        .split("\n")
        .map((x) => x.trim())
        .filter(Boolean)[0];
      if (first) {
        // P6-3：定妆图落在照片表（角色同时回写 casting_ref 兼容旧读取）
        await api.assetPhotoAdopt(tab, selected.id, { path: first, projectId });
      }
      await load();
      setNote(first ? "三视图定妆已出图，正面图已设为采用的定妆图" : "三视图已出图，但没拿到可用的参考图路径");
      toast({
        tone: first ? "ok" : "info",
        text: first
          ? `三视图定妆完成：3 张已入库，正面图已设为定妆图`
          : `三视图已出图，但没有拿到可用路径，请到「生成」页看详情`,
        action: first ? { label: "查看", onClick: () => setZoom({ src: assetUrl(first), caption: "定妆图" }) } : undefined,
      });
    } catch (e) {
      setErr(`三视图定妆失败：${String(e)}`);
      reportGenResult({ label: "三视图定妆", okCount: 0, failCount: 1, failMsg: String(e) });
    } finally {
      setCastingBusy(false);
    }
  }


  /** 出图后的统一反馈：toast（含「查看」）+ 未设定妆图提醒 + 失败跳生成页 */
  function reportGenResult(opts: {
    label: string;
    okCount: number;
    failCount: number;
    failMsg?: string;
    firstImage?: string;
  }) {
    const { label, okCount, failCount, failMsg, firstImage } = opts;
    if (okCount > 0) {
      toast({
        tone: "ok",
        text:
          failCount > 0
            ? `${label}：已生成 ${okCount} 张，${failCount} 张失败并已入库记录（可到「生成」页看原因）`
            : `${label}：已生成 ${okCount} 张，已入库`,
        action: firstImage
          ? { label: "查看", onClick: () => setZoom({ src: assetUrl(firstImage), caption: label }) }
          : undefined,
      });
    }
    if (failCount > 0 && okCount === 0) {
      toast({
        tone: "err",
        text: `${label}失败：${failMsg || "上游没有返回可用图像"}（详情见「生成」页）`,
        action: {
          label: "查看详情",
          onClick: () => window.dispatchEvent(new CustomEvent("f2-goto", { detail: "jobs" })),
        },
      });
    }
    // 用户当前踩的坑：出了图但没设定妆图 → 分镜出图不会带参考
    if (okCount > 0 && selected && tab === "character" && !adoptedOf(selected)) {
      toast({
        tone: "info",
        text: `已出 ${okCount} 张视角图，但还没设定妆图；点「设为定妆图」才能让分镜出图带上参考`,
        ttl: 9000,
      });
    }
  }

  /** 判一张图是不是「三视图拼片」：宽高比 ≥1.4 且宽度 ≥1200 */
  function looksLikeRefSheet(path: string): Promise<boolean> {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        const ratio = img.naturalWidth / Math.max(1, img.naturalHeight);
        resolve(ratio >= 1.4 && img.naturalWidth >= 1200);
      };
      img.onerror = () => resolve(false);
      img.src = assetUrl(path);
    });
  }

  /** 手动把某张参考图设为定妆图（校验不成拼片时二次确认） */
  async function setCasting(path: string, photoId?: string) {
    if (!selected) return;
    const ok = await looksLikeRefSheet(path);
    if (!ok) {
      const go = confirm(
        "这看起来是单张正面图（或分辨率偏低），不是三视图拼片。\n\n建议先用「一次出三视图定妆」，跨镜一致性才稳。\n仍要把它设为定妆图吗？",
      );
      if (!go) return;
    }
    try {
      // P6-3：设定妆统一走照片表（同资产只留一张 adopted；角色同时回写 casting_ref）
      await api.assetPhotoAdopt(tab, selected.id, photoId ? { photoId } : { path, projectId });
      await load();
      setVoiceMsg(ok ? "已设为定妆图（三视图拼片）" : "已强制设为定妆图（非拼片，一致性可能不足）");
      toast({ tone: "ok", text: `已把这张设为「${selected.name}」的定妆图，分镜出图会带它当参考` });
    } catch (e) {
      setVoiceMsg(`设置失败：${String(e)}`);
    }
  }

  /** 打开音频素材库并拉列表 */
  async function openMedia() {
    setMediaOpen(true);
    setMediaMsg("");
    await loadMedia();
  }

  async function loadMedia() {
    try {
      setMediaRows((await api.mediaList()) as never);
    } catch (e) {
      setMediaMsg(`读取素材失败：${String(e)}`);
    }
  }

  /** 导入：接系统文件选择（桌面版），拿不到就退回路径输入 */
  async function importMedia(filePath?: string) {
    const p = (filePath ?? mediaPath).trim();
    if (!p) {
      setMediaMsg("请先粘贴音频文件的绝对路径（当前未接入系统文件选择框）");
      return;
    }
    setMediaMsg("导入中…");
    try {
      const row = await api.mediaImport(mediaKind, p);
      setMediaPath("");
      setMediaMsg(`已导入：${String(row.name ?? "")}（${mediaKind}）→ ${String(row.path ?? "")}`);
      await loadMedia();
    } catch (e) {
      setMediaMsg(`导入失败：${String(e)}`);
    }
  }

  async function renameMedia(id: string, name: string) {
    try {
      await api.mediaUpdate(id, { name });
      await loadMedia();
    } catch (e) {
      setMediaMsg(`改名失败：${String(e)}`);
    }
  }

  async function deleteMedia(id: string) {
    if (!confirm("从素材库移除这一条？（只标记删除，文件保留在磁盘）")) return;
    try {
      await api.mediaDelete(id);
      await loadMedia();
    } catch (e) {
      setMediaMsg(`删除失败：${String(e)}`);
    }
  }

  /** 保存角色音色：写 voice_profile 并置 adopted */
  async function saveVoice() {
    if (!selected || !projectId) return;
    setVoiceBusy(true);
    setVoiceMsg("");
    try {
      await api.voiceSave({
        projectId,
        characterId: selected.id,
        voice: voiceName.trim(),
        rate: Number(voiceRate) || 1,
        emotion: voiceEmotion.trim() || undefined,
      });
      setVoiceMsg(`已保存：${voiceName.trim() || "（空）"}（本角色配音将用它）`);
    } catch (e) {
      setVoiceMsg(`保存失败：${String(e)}`);
    } finally {
      setVoiceBusy(false);
    }
  }

  /** 试听：后端合成一句固定样例台词 */
  async function previewVoice() {
    if (!selected) return;
    setVoiceBusy(true);
    setVoiceMsg("试听生成中…");
    try {
      const r = await api.voicePreview({ characterId: selected.id, projectId: projectId || undefined });
      setVoiceMsg(`试听完成：来源 ${r.voice_source ?? "?"} · 音色 ${r.voice ?? "?"} · ${Math.round((r.audio_duration ?? 0) * 100) / 100}s → ${r.path ?? ""}`);
    } catch (e) {
      setVoiceMsg(`试听失败：${String(e)}`);
    } finally {
      setVoiceBusy(false);
    }
  }

  async function genRef(r: AssetRow) {
    if (imgBusy) return;
    setErr("");
    setNote("");
    setImgBusy(true);
    try {
      await api.assetImageGenerate(tab, r.id);
      await load();
      setNote(`「${r.name}」参考图已追加一张`);
    } catch (e) {
      setErr(`「${r.name}」参考图生成失败：${errText(e)}`);
    } finally {
      setImgBusy(false);
    }
  }

  async function saveSheet(r: AssetRow) {
    setErr("");
    setNote("");
    try {
      await persist(r, anchor, views);
      await load();
      setNote("提示词已保存");
    } catch (e) {
      setErr(`保存失败：${errText(e)}`);
    }
  }

  function updateView(key: string, prompt: string) {
    setViews((list) => list.map((v) => (v.key === key ? { ...v, prompt } : v)));
  }

  /** 一键把所有缺锚点的视角补上锚点开头（模型/手写漏掉时的统一兜底）。 */
  function fillAnchor() {
    const a = anchor.trim();
    if (!a) {
      setNote("先填上面的「一致性锚点」，再一键补齐");
      return;
    }
    let fixed = 0;
    // 用当前快照算，不在 setState updater 里做副作用（StrictMode 会重复执行 updater）。
    const next = views.map((v) => {
      const p = String(v.prompt ?? "").trim();
      if (!p || p.includes(a)) return v;
      fixed += 1;
      return { ...v, prompt: `${a}，${p.replace(/^[，,。；：\s]+/, "")}` };
    });
    setViews(next);
    setNote(fixed > 0 ? `已为 ${fixed} 个视角补上锚点开头，记得点「保存提示词」` : "所有视角提示词都已包含锚点");
  }

  async function save() {
    if (!editing || !projectId) return;
    if (!String(editing.name ?? "").trim()) return;
    setBusy(true);
    try {
      await api.upsert<AssetRow & Character>(tab, { ...editing, project_id: projectId } as Partial<AssetRow & Character>);
      setEditing(null);
      await load();
    } finally {
      setBusy(false);
    }
  }

  async function remove(r: AssetRow) {
    if (!confirm(`删除「${r.name}」？`)) return;
    await api.remove(tab, r.id);
    setSelectedId("");
    await load();
  }

  /** 缺锚点，或者一个视角提示词都没有 —— 这两种资产不补齐，分镜出图时锁脸会失效。 */
  function needPlan(r: AssetRow) {
    const vs = parseViews(r.views_json, tab);
    return !String(r.sheet_prompt ?? "").trim() || vs.every((v) => !String(v.prompt ?? "").trim());
  }

  const meta = TABS.find((t) => t.key === tab)!;
  const doneViews = views.filter((v) => !!v.image).length;
  const withPrompt = views.filter((v) => String(v.prompt ?? "").trim()).length;
  const checks = views.map((v) => ({ key: v.key, ...promptCheck(String(v.prompt ?? ""), anchor) }));
  const goodPrompt = checks.filter((c) => c.ok).length;
  const badPrompt = checks.filter((c) => c.issues.length > 0 && c.issues[0] !== "空").length;
  const refs = selected ? refList(selected) : [];
  const used = selected ? refCount(selected.name) : 0;
  // 缺锚点、或者没有一条视角提示词：这两种资产不补齐，分镜出图就没有可锁的脸。
  const planTargets = rows.filter(needPlan);
  const failedCount = Object.values(tasks).filter((t) => t.state === "err").length;
  // 队列计数与行状态同源，避免一边显示已完成、计数还是 0。
  const okCount = views.filter((v) => tasks[v.key]?.state === "ok" || (!tasks[v.key] && !!v.image)).length;

  /**
   * 还缺什么（P6-1）：后端 `missing` 是唯一真源（prompt / casting）。
   * 只在拿不到后端字段时（老数据 / 极早的预览库）才按同一口径本地兜底，
   * 避免前后端各算一套、界面和门禁对不上。
   */
  const missingOf = (r: AssetRow): string[] => {
    if (Array.isArray(r.missing)) return r.missing.map(String);
    const out: string[] = [];
    if (!String(r.sheet_prompt ?? "").trim() && !String(r.appearance ?? "").trim()) out.push("prompt");
    if (!adoptedOf(r)) out.push("casting");
    return out;
  };
  /** 「就绪」= 外观提示词非空 && 已采用定妆照（与后端 ready 字段同源） */
  const isReady = (r: AssetRow) => {
    if (typeof r.ready === "boolean") return r.ready;
    return missingOf(r).length === 0;
  };
  /** 就绪缺项的两个快捷动作：直接滚到对应控件，别让用户自己在右栏里找 */
  function focusAnchor() {
    const el = document.getElementById("asset-anchor-input") as HTMLTextAreaElement | null;
    el?.scrollIntoView({ block: "center", behavior: "smooth" });
    el?.focus();
  }
  function focusCasting() {
    document.getElementById("asset-casting-card")?.scrollIntoView({ block: "center", behavior: "smooth" });
  }
  /** 列表最终数据：keyword 过滤之后再按状态筛选 */
  // 本标签页的就绪概况：用来把「全部未就绪」讲成数据现状，而不是故障
  const readyStats = {
    total: rows.length,
    ready: rows.filter((r) => isReady(r)).length,
    noPrompt: rows.filter((r) => missingOf(r).includes("prompt")).length,
    noCasting: rows.filter((r) => missingOf(r).includes("casting")).length,
  };
  const listed = rows
    .filter((r) => filtered.includes(r))
    .filter((r) => {
      if (statusFilter === "all") return true;
      const vs = parseViews(r.views_json, tab);
      const hasImg = vs.some((v) => !!v.image);
      if (statusFilter === "noimg") return !hasImg;
      if (statusFilter === "ready") return isReady(r);
      return !isReady(r);
    });

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      {/* ── 顶部：作用域说明 + 全局动作（音频素材收进「更多」，不再挤占主区） ── */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="text-[14px] font-semibold text-ink-100">资产库</div>
        <Badge tone="neutral">项目级</Badge>
        <span className="text-[12px] text-ink-500">
          {project ? String(project.title) : ""} · 角色 {rows.length} 个（跨镜复用，引用统计只算当前集）
        </span>
        <div className="ml-auto flex items-center gap-1.5">
          <button
            type="button"
            className="text-[11.5px] text-ink-500 underline decoration-dotted hover:text-ink-300"
            onClick={() => setMigrateTipOpen(true)}
            title="生图入口已迁到分镜页的定妆抽屉"
          >
            生图已迁至分镜页
          </button>
          <Button size="sm" variant="outline" onClick={() => setMediaOpen(true)} title="BGM / 音效 / 片头片尾 / 转场素材，成片页可直接选">
            更多 · 音频素材
          </Button>
        </div>
      </div>

      {/* P7-5 瘦身提示：生图相关入口已迁到分镜页（首次进入提示一次，之后可点右上角小字再看） */}
      {migrateTipOpen ? (
        <div className="flex flex-wrap items-start gap-2 rounded-md border border-indigo-900/60 bg-indigo-950/20 px-3 py-2 text-[12px] leading-5 text-indigo-300">
          <Wand2 size={13} className="mt-[3px] shrink-0" />
          <span className="min-w-0 flex-1">
            生图已迁至分镜页：出三视图、选图、设为定妆、补锚点都在「分镜页 · 镜头卡 → 定妆抽屉」里完成；
            资产页只做分类浏览、照片墙、大图查看与属性文字编辑（就绪状态在这里只读展示）。
            <span className="block text-indigo-400/80">
              为什么搬：定妆是「为这一镜出图」服务的，放在镜头旁边才能看见「这张脸现在用的是哪张图」。
            </span>
          </span>
          <Button
            size="sm"
            variant="ghost"
            className="shrink-0"
            onClick={() => {
              setMigrateTipOpen(false);
              try {
                localStorage.setItem(ASSET_MIGRATE_KEY, "1");
              } catch {
                /* localStorage 不可用时只是每次进来都提示一次 */
              }
            }}
          >
            知道了
          </Button>
        </div>
      ) : null}

      {/* ── 工具条：类型 tab + 搜索 + 状态筛选 + 批量动作 ── */}
      <div className="flex flex-wrap items-center gap-2 border-b border-ink-800 pb-2">
        <div className="flex items-center gap-1">
          {TABS.map((t) => (
            <button
              key={t.key}
              onClick={() => {
                setTab(t.key);
                setSelectedId("");
                setErr("");
                setNote("");
              }}
              title={t.desc}
              className={cn(
                "f2-focus h-7 rounded-md border px-2.5 text-[12px] font-medium transition-colors",
                tab === t.key
                  ? "border-ember-500/70 bg-ember-500/10 text-ink-100"
                  : "border-ink-800 bg-ink-950/40 text-ink-400 hover:text-ink-200",
              )}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className="relative w-[180px]">
          <Search size={12} className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-ink-500" />
          <Input value={keyword} onChange={(e) => setKeyword(e.target.value)} placeholder={`搜索${meta.label}名称/描述`} className="h-7 pl-6 text-[12px]" />
        </div>
        <div className="flex items-center gap-1">
          {([
            ["all", `全部 ${filtered.length}`],
            ["ready", "就绪"],
            ["unready", "未就绪"],
            ["noimg", "无图"],
          ] as const).map(([k2, label]) => (
            <button
              key={k2}
              onClick={() => setStatusFilter(k2)}
              title={`只看${label.split(" ")[0]}的${meta.label}`}
              className={cn(
                "f2-focus h-7 rounded-md border px-2 text-[11.5px] transition-colors",
                statusFilter === k2 ? "border-emerald-700/70 bg-emerald-950/30 text-emerald-300" : "border-ink-800 text-ink-400 hover:text-ink-200",
              )}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="ml-auto flex items-center gap-1.5">
          <span className="text-[11.5px] text-ink-600">
            生图 / 设定妆 / 重出都在「分镜页 → 镜头卡 → 定妆抽屉」，本页不再提供
          </span>
        </div>
      </div>

      {/* P6-1：整库就绪概况。本库当前「全部未就绪」是数据现状（P6-1 之前没有「采用定妆照」这一步），
          这里必须主动讲清楚，否则用户会以为门禁坏了 */}
      {readyStats.total > 0 && readyStats.ready === 0 ? (
        <div className="flex flex-wrap items-start gap-2 rounded-md border border-amber-900/70 bg-amber-950/25 px-3 py-2 text-[12px] leading-5 text-amber-300">
          <AlertTriangle size={13} className="mt-[3px] shrink-0" />
          <span className="min-w-0 flex-1">
            {meta.label} {readyStats.total} 个目前全部未就绪
            {readyStats.noPrompt > 0 ? `（缺外观提示词 ${readyStats.noPrompt} 个` : "（"}
            {readyStats.noCasting > 0 ? `，缺已采用定妆照 ${readyStats.noCasting} 个）` : "）"}。
            这是当前库的真实状态而非故障：在「采用定妆照」这一步上线前，资产只存了参考图，没有「用哪一张」的明确标记。
            <span className="block text-amber-400/80">
              处理方式：到分镜页对应镜头的「定妆」抽屉里出三视图 / 选一张 → 设为定妆（本页只读展示）；没填外观提示词的先在这里补文字。
              未就绪不影响出图，但分镜出图取不到参考，结果只能标「草案 · 参考待绑定」，不进合成。
            </span>
          </span>
          <Button
            size="sm"
            variant="outline"
            className="shrink-0"
            title="只看未就绪的，逐个补齐"
            onClick={() => setStatusFilter("unready")}
          >
            只看未就绪
          </Button>
        </div>
      ) : readyStats.total > 0 && readyStats.ready < readyStats.total ? (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-ink-800 bg-ink-950/40 px-3 py-1.5 text-[11.5px] leading-5 text-ink-400">
          <span className="min-w-0 flex-1">
            就绪 {readyStats.ready}/{readyStats.total}
            {readyStats.noPrompt > 0 ? ` · 缺外观提示词 ${readyStats.noPrompt}` : ""}
            {readyStats.noCasting > 0 ? ` · 缺定妆照 ${readyStats.noCasting}` : ""}
            <span className="text-ink-600">（就绪 = 外观提示词非空 且 已采用一张定妆照）</span>
          </span>
          <Button size="sm" variant="ghost" className="shrink-0" onClick={() => setStatusFilter("unready")}>
            只看未就绪
          </Button>
        </div>
      ) : null}

      <div className="grid min-h-0 flex-1 gap-3 xl:grid-cols-[300px_minmax(0,1fr)_344px]">
        {/* ── 左栏：资产列表（缩略图 + 定位 + 状态，一眼可扫） ── */}
        <Card className="flex min-h-0 flex-col overflow-hidden p-0">
          <div className="flex items-center justify-between border-b border-ink-800 px-2.5 py-2">
            <span className="text-[12px] font-medium text-ink-300">{meta.label}列表</span>
            <span className="text-[11.5px] text-ink-500">{listed.length} / {rows.length}</span>
          </div>
          <div className="min-h-0 flex-1 space-y-1 overflow-auto p-1.5">
            <Button
              variant="primary"
              size="sm"
              className="mb-1 h-8 w-full"
              title={`新建一个${meta.label}（名称可后改）`}
              onClick={() => setEditing({ name: "", role: "", appearance: "", ref_images: "", voice: "", sheet_prompt: "", views_json: "" })}
            >
              <Plus size={13} /> 新增{meta.label}
            </Button>
            {listed.length === 0 ? (
              <p className="px-1 py-6 text-center text-[12px] text-ink-500">
                {rows.length === 0 ? `还没有${meta.label}` : "没有符合筛选条件的资产"}
              </p>
            ) : (
              listed.map((r) => {
                const vs = parseViews(r.views_json, tab);
                const imgs = vs.filter((v) => !!v.image).length;
                const first = adoptedOf(r) || refList(r)[0] || "";
                const active = r.id === selectedId;
                const ready = isReady(r);
                return (
                  <button
                    key={r.id}
                    onClick={() => {
                      setSelectedId(r.id);
                      setHeroKey("");
                      setPickedViews({});
                      setErr("");
                      setNote("");
                    }}
                    title={`${r.name}${r.role ? ` · ${r.role}` : ""}｜已出 ${imgs}/${vs.length} 视角｜${
                      ready ? "已就绪" : `未就绪（缺：${missingOf(r).map(missingLabel).join("、") || "—"}）`
                    }`}
                    className={cn(
                      "f2-focus flex w-full items-center gap-2 rounded-md border px-1.5 py-1.5 text-left transition-colors",
                      active ? "border-ember-500/70 bg-ember-500/10" : "border-transparent hover:border-ink-700 hover:bg-ink-900/60",
                    )}
                  >
                    <Thumb
                      src={first ? assetUrl(first) : null}
                      width={52}
                      height={52}
                      rounded="rounded"
                      placeholder="无图"
                      mockLabel={r.name}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1">
                        <span className="truncate text-[12.5px] font-medium text-ink-100">{r.name}</span>
                        {r.role ? <span className="shrink-0 rounded border border-ink-700 px-1 text-[10px] text-ink-400">{r.role}</span> : null}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1">
                        <span
                          className={cn(
                            "rounded px-1 text-[10px]",
                            ready ? "bg-emerald-950/40 text-emerald-300" : imgs === 0 ? "bg-ink-900 text-ink-500" : "bg-amber-950/40 text-amber-300",
                          )}
                        >
                          {ready ? "就绪" : imgs === 0 ? "无图" : "未就绪"}
                        </span>
                        <span className="text-[10.5px] text-ink-500">{imgs}/{vs.length} 视角</span>
                        {adoptedOf(r) ? <span className="text-[10.5px] text-emerald-400/80">已定妆</span> : null}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </Card>

        {/* ── 中栏：大图预览 + 照片/视角网格（多选批量重出） ── */}
        <div className="min-h-0 space-y-3 overflow-auto pr-0.5">
          {!selected ? (
            <Card className="p-6">
              <EmptyState
                title={rows.length === 0 ? `还没有${meta.label}` : `选择左侧一个${meta.label}`}
                desc={`左侧选中${meta.label}后，这里显示当前采用的定妆图与全部视角；右栏编辑外观提示词与属性。`}
              />
            </Card>
          ) : (
            <>
              <Card className="p-3">
                {(() => {
                  const heroView = views.find((v) => v.key === heroKey && v.image) ?? views.find((v) => !!v.image);
                  const heroSrc = adoptedOf(selected) || String(heroView?.image ?? "") || refList(selected)[0] || "";
                  const adoptedRef = adoptedOf(selected);
                  const heroIsAdopted = !!adoptedRef && adoptedRef === heroSrc;
                  return (
                    <>
                      <div className="mb-2 flex flex-wrap items-center gap-1.5">
                        <span className="text-[13px] font-semibold text-ink-100">{selected.name}</span>
                        {selected.role ? <Badge tone="neutral">{selected.role}</Badge> : null}
                        {heroIsAdopted ? <Badge tone="ok">当前定妆图</Badge> : <Badge tone="warn">未定妆</Badge>}
                        <span className="text-[11.5px] text-ink-500">
                          {heroView ? `视角：${heroView.label || heroView.key}` : "参考图（无视角）"}
                        </span>
                        <div className="ml-auto flex items-center gap-1">
                          <Button size="sm" variant="ghost" title="全屏查看当前大图" onClick={() => heroSrc && setZoom({ src: assetUrl(heroSrc), caption: `${selected.name} · 大图` })}>
                            全屏
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            title="设定妆 / 出三视图已迁到分镜页：跳到引用该角色的镜头，打开定妆抽屉处理"
                            onClick={() => gotoStoryboard(selected)}
                          >
                            去分镜页处理
                          </Button>
                        </div>
                      </div>
                      <div className="flex items-center justify-center rounded-md border border-ink-800 bg-ink-950/60 p-2">
                        <Thumb
                          src={heroSrc ? assetUrl(heroSrc) : null}
                          width={320}
                          height={430}
                          rounded="rounded"
                          placeholder={`${selected.name} 还没有图`}
                          mockLabel={selected.name}
                          onExpand={heroSrc ? () => setZoom({ src: assetUrl(heroSrc), caption: `${selected.name} · 大图` }) : undefined}
                        />
                      </div>
                    </>
                  );
                })()}
              </Card>

              {shotPhotos.length > 0 ? (
                <Card className="p-3">
                  <div className="mb-2 flex flex-wrap items-center gap-2 border-b border-ink-800 pb-2">
                    <Film size={14} className="text-sky-400" />
                    <span className="text-[13px] font-semibold text-ink-100">来自分镜</span>
                    <span className="text-[11.5px] text-ink-500">
                      {shotPhotos.length} 张 · 分镜采用后自动回流，资产库随生产越做越厚
                    </span>
                    <span className="ml-auto text-[11px] text-ink-500">定妆状态只读；要换定妆请到分镜页的定妆抽屉</span>
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2 2xl:grid-cols-3">
                    {shotPhotos.map((p) => {
                      const path = String(p.path ?? "");
                      const isAdopted = !!adoptedOf(selected) && adoptedOf(selected) === path;
                      return (
                        <div
                          key={String(p.id)}
                          className={cn(
                            "rounded-md border bg-ink-950/40 p-1.5",
                            isAdopted ? "border-emerald-700/70" : "border-ink-800",
                          )}
                        >
                          <div className="mb-1 flex items-center gap-1">
                            <span className="shrink-0 rounded bg-sky-950/60 px-1 text-[10px] text-sky-300">来自分镜</span>
                            <span className="truncate text-[11px] text-ink-400">{String(p.name ?? "分镜图")}</span>
                            {isAdopted ? (
                              <span className="ml-auto shrink-0 text-[10px] text-emerald-400/90">定妆中</span>
                            ) : null}
                          </div>
                          <Thumb
                            src={path ? assetUrl(path) : null}
                            width={112}
                            height={150}
                            className="mt-1 w-full"
                            mockLabel={String(p.name ?? "分镜图")}
                            placeholder="图片缺失"
                            onExpand={
                              path
                                ? () => setZoom({ src: assetUrl(path), caption: `${selected.name} · ${String(p.name ?? "分镜图")}` })
                                : undefined
                            }
                          />
                          <div className="mt-1 flex h-7 items-center justify-center rounded border border-ink-800 text-[10.5px] text-ink-500">
                            {isAdopted ? "当前定妆（只读）" : "未定妆 · 去分镜页设定妆"}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </Card>
              ) : null}

              <Card className="p-3">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2 border-b border-ink-800 pb-2">
                  <div className="flex items-center gap-2">
                    <Wand2 size={14} className="text-ember-500" />
                    <span className="text-[13px] font-semibold text-ink-100">照片 / 视角</span>
                    <span className="text-[11.5px] text-ink-500">
                      {views.length} 个 · 已出 {doneViews} 张
                    </span>
                  </div>
                  <div className="flex items-center gap-1">
                    <Button size="sm" variant="ghost" title="保存所有视角的提示词改动（本页只做文字编辑，不出图）" onClick={() => void saveSheet(selected)}>
                      保存提示词
                    </Button>
                  </div>
                </div>

                <div className="grid gap-2 sm:grid-cols-2 2xl:grid-cols-3">
                  {views.map((v) => {
                    const st = stateMeta(tasks[v.key]?.state ?? (v.image ? "ok" : "idle"));
                    const ck = promptCheck(String(v.prompt ?? ""), anchor);
                    const adopted = !!adoptedOf(selected) && adoptedOf(selected) === String(v.image ?? "");
                    return (
                      <div
                        key={v.key}
                        className={cn(
                          "group relative rounded-md border bg-ink-950/40 p-1.5 transition-colors",
                          tasks[v.key]?.state === "err" ? "border-red-900/70" : adopted ? "border-emerald-700/70" : "border-ink-800",
                        )}
                      >
                        <div className="flex items-center gap-1">
                          <span className="truncate text-[11.5px] font-medium text-ink-100">{v.label || v.key}</span>
                          {adopted ? <span className="shrink-0 text-[10px] text-emerald-400/90">已定妆</span> : null}
                          <span className={cn("ml-auto shrink-0 text-[10.5px]", st.cls)} title={ck.ok ? "提示词体检通过" : `待改：${ck.issues.join("、")}`}>
                            {st.label}
                          </span>
                        </div>
                        <Thumb
                          src={v.image ? assetUrl(v.image) : null}
                          width={112}
                          height={150}
                          className="mt-1 w-full"
                          mockLabel={v.label || v.key}
                          placeholder={viewBusy === v.key ? "生成中…" : "待出图"}
                          onExpand={v.image ? () => setZoom({ src: assetUrl(v.image), caption: `${selected.name} · ${v.label || v.key}` }) : undefined}
                        />
                        <div className="mt-1 flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                          <button
                            className="f2-focus h-7 flex-1 rounded border border-ink-700 text-[10.5px] text-ink-300 hover:text-ink-100"
                            title="在右栏编辑这一格的提示词（出图已迁到分镜页）"
                            onClick={() => setHeroKey(v.key)}
                          >
                            改提示词
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </Card>
            </>
          )}
        </div>

        {/* ── 右栏：属性面板（提示词 / 定妆 / 音色）+ 底部固定操作条 ── */}
        <div className="flex min-h-0 flex-col gap-2">
          <div className="min-h-0 flex-1 space-y-2 overflow-auto pr-0.5">
            {!selected ? (
              <Card className="p-3 text-[11.5px] leading-5 text-ink-500">
                选中左侧资产后，这里显示它的属性、外观提示词与定妆图。
              </Card>
            ) : (
              <>
                <Card className="space-y-2 p-3">
                  <div className="flex items-center gap-2 border-b border-ink-800 pb-2">
                    <span className="text-[12.5px] font-semibold text-ink-100">属性</span>
                    <Badge tone={isReady(selected) ? "ok" : "warn"}>{isReady(selected) ? "就绪" : "未就绪"}</Badge>
                    <Button size="sm" variant="ghost" className="ml-auto" title="打开完整编辑表单（名称/定位/参考图等）" onClick={() => setEditing(selected)}>
                      编辑资料
                    </Button>
                  </div>

                  {/* P6-1：就绪关口——缺什么就写清楚，并且给出下一步动作 */}
                  {(() => {
                    const miss = missingOf(selected);
                    const photos = typeof selected.photo_count === "number" ? selected.photo_count : refList(selected).length;
                    if (miss.length === 0) {
                      return (
                        <div className="flex items-start gap-1.5 rounded-md border border-emerald-900/60 bg-emerald-950/25 px-2 py-1.5 text-[11.5px] leading-5 text-emerald-300">
                          <CheckCircle2 size={12} className="mt-[3px] shrink-0" />
                          <span>已就绪：外观提示词与定妆照都齐了，分镜出图会拿它当参考图，结果按正式图进合成。</span>
                        </div>
                      );
                    }
                    return (
                      <div className="space-y-1.5 rounded-md border border-amber-900/70 bg-amber-950/25 px-2 py-1.5 text-[11.5px] leading-5 text-amber-300">
                        <div className="flex items-center gap-1.5 font-medium">
                          <AlertTriangle size={12} className="shrink-0" />
                          <span>未就绪 · 还缺 {miss.length} 项</span>
                        </div>
                        <ul className="space-y-1">
                          {miss.includes("prompt") ? (
                            <li className="flex items-start gap-1.5">
                              <span className="mt-[3px] shrink-0">·</span>
                              <span className="min-w-0 flex-1">
                                <b className="font-medium text-amber-200">外观提示词为空</b>
                                ：没有不可变外观锚点，每张视角图（以及分镜锁脸）都没有可对齐的描述。
                              </span>
                              <Button size="sm" variant="ghost" className="shrink-0" title="滚到「外观提示词」并聚焦" onClick={focusAnchor}>
                                去填
                              </Button>
                            </li>
                          ) : null}
                          {miss.includes("casting") ? (
                            <li className="flex items-start gap-1.5">
                              <span className="mt-[3px] shrink-0">·</span>
                              <span className="min-w-0 flex-1">
                                <b className="font-medium text-amber-200">没有采用的定妆照</b>
                                ：当前 {photos} 张图、0 张已采用。
                                {tab === "character" ? "分镜出图取不到角色参考" : "分镜出图取不到该资产参考"}
                                ，结果只能标「草案 · 参考待绑定」，不进合成。
                              </span>
                              <Button size="sm" variant="ghost" className="shrink-0" title="去分镜页的定妆抽屉里设定妆" onClick={() => gotoStoryboard(selected)}>
                                去分镜页定妆
                              </Button>
                            </li>
                          ) : null}
                        </ul>
                      </div>
                    );
                  })()}

                  <Field label={tab === "character" ? "角色定位" : tab === "prop" ? "道具用途" : "场景类型"} hint="只读；点右侧「改」在完整表单里编辑">
                    <div className="flex items-center gap-1">
                      <span className="min-w-0 flex-1 truncate rounded border border-ink-800 bg-ink-950/40 px-2 py-1 text-[12px] text-ink-200">
                        {String(selected.role ?? "") || "未填写"}
                      </span>
                      <Button size="sm" variant="ghost" title="在完整表单里改定位/参考图等" onClick={() => setEditing(selected)}>
                        改
                      </Button>
                    </div>
                  </Field>

                  {/* P6-1：道具「功能」与场景「氛围」不再是隐形字段，右栏直接可见 */}
                  {tab === "prop" ? (
                    <Field label="功能用途" hint="这个道具在剧情里做什么用；只读，点「改」在完整表单里编辑">
                      <div className="break-words rounded border border-ink-800 bg-ink-950/40 px-2 py-1 text-[12px] leading-5 text-ink-200">
                        {String(selected.func_desc ?? "").trim() || <span className="text-ink-500">未填写</span>}
                      </div>
                    </Field>
                  ) : null}
                  {tab === "location" ? (
                    <Field label="氛围基调" hint="这个场景的光线与情绪基调；只读，点「改」在完整表单里编辑">
                      <div className="break-words rounded border border-ink-800 bg-ink-950/40 px-2 py-1 text-[12px] leading-5 text-ink-200">
                        {String(selected.atmosphere ?? "").trim() || <span className="text-ink-500">未填写</span>}
                      </div>
                    </Field>
                  ) : null}

                  <Field label="外观提示词（一致性锚点）" hint="把不可变外观压成一句话，每张视角图都会强制前置；改完点「保存并重出」">
                    <Textarea
                      id="asset-anchor-input"
                      rows={3}
                      className="text-[11.5px] leading-5"
                      value={anchor}
                      onChange={(e) => setAnchor(e.target.value)}
                    />
                  </Field>

                  {(() => {
                    const heroView = views.find((v) => v.key === heroKey) ?? views.find((v) => !!v.image) ?? views[0];
                    if (!heroView) return null;
                    return (
                      <Field label={`当前视角提示词 · ${heroView.label || heroView.key}`} hint="只影响这一格；留空则不会出图">
                        <Textarea
                          rows={4}
                          className="text-[11.5px] leading-5"
                          value={String(heroView.prompt ?? "")}
                          onChange={(e) => updateView(heroView.key, e.target.value)}
                          placeholder="例如：正面全身，工装外套敞开，双手插兜，冷色环境光"
                        />
                      </Field>
                    );
                  })()}

                  <div className="flex flex-wrap gap-1.5">
                    <Button size="sm" variant="outline" title="保存锚点与全部视角提示词（文字编辑）" onClick={() => selected && void saveSheet(selected)}>
                      <Check size={12} /> 保存提示词
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      title="统一给缺锚点的视角提示词补上锚点（纯文字，不出图）"
                      onClick={fillAnchor}
                    >
                      统一补锚点
                    </Button>
                    <span className="self-center text-[11px] text-ink-600">出图 / 重出已迁到分镜页定妆抽屉</span>
                  </div>
                </Card>
                {/* 定妆图 / 主图采用：角色=三视图；道具/场景=参考图前 3 张 */}
                <Card id="asset-casting-card" className="space-y-2 p-3">
                  <div className="flex items-center gap-2 border-b border-ink-800 pb-2">
                    <span className="text-[12.5px] font-semibold text-ink-100">{tab === "character" ? "定妆图（三视图）" : "主图 / 参考图"}</span>
                    <Badge tone={adoptedOf(selected) ? "ok" : "warn"}>
                      {adoptedOf(selected) ? "已采用" : "未采用"}
                    </Badge>
                    {tab === "character" ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="ml-auto"
                        title="出三视图已迁到分镜页定妆抽屉：跳到引用该角色的镜头处理"
                        onClick={() => gotoStoryboard(selected)}
                      >
                        去分镜页出三视图
                      </Button>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {(() => {
                      const refs = refList(selected);
                      const slots = tab === "character" ? ["正面", "3⁄4 侧", "全身"] : ["参考图 1", "参考图 2", "参考图 3"];
                      const items = [0, 1, 2].map((i) => ({ label: slots[i], img: refs[i] ?? "" }));
                      if (refs.length === 0) {
                        return <p className="text-[11.5px] leading-5 text-ink-500">还没有参考图：先出图，再在这里采用一张当{tab === "character" ? "定妆图" : "主图"}。</p>;
                      }
                      return items.map((it) =>
                        it.img ? (
                          <div key={it.label} className="w-[92px] space-y-1">
                            <Thumb
                              src={assetUrl(it.img)}
                              width={92}
                              height={132}
                              mockLabel={it.label}
                              onExpand={() => setZoom({ src: assetUrl(it.img), caption: `${selected.name} · ${it.label}` })}
                            />
                            <div className="flex items-center gap-1">
                              <span className="text-[10.5px] text-ink-500">{it.label}</span>
                              {adoptedOf(selected) === it.img ? (
                                <span className="text-[10px] text-emerald-400/90">采用</span>
                              ) : (
                                <span className="ml-auto text-[10px] text-ink-600">未采用</span>
                              )}
                            </div>
                          </div>
                        ) : null,
                      );
                    })()}
                  </div>
                </Card>

                {tab === "character" ? (
                  <Card className="space-y-2 p-3">
                    <div className="flex items-center gap-2 border-b border-ink-800 pb-2">
                      <span className="text-[12.5px] font-semibold text-ink-100">音色</span>
                      <span className="text-[11px] text-ink-500">分镜配音按这里的角色音色走</span>
                    </div>
                    <div className="flex flex-wrap items-end gap-2">
                      <div className="w-[150px]">
                        <Field label="音色名">
                          <Input className="h-7 text-[12px]" value={voiceName} onChange={(e) => setVoiceName(e.target.value)} placeholder="如 yixiaoling" />
                        </Field>
                      </div>
                      <div className="w-[76px]">
                        <Field label="语速">
                          <Input className="h-7 text-[12px]" value={voiceRate} onChange={(e) => setVoiceRate(e.target.value)} inputMode="decimal" />
                        </Field>
                      </div>
                      <div className="w-[110px]">
                        <Field label="情绪基线">
                          <Input className="h-7 text-[12px]" value={voiceEmotion} onChange={(e) => setVoiceEmotion(e.target.value)} placeholder="如 平静" />
                        </Field>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button size="sm" variant="primary" disabled={voiceBusy} title="保存为该角色采用的音色" onClick={() => void saveVoice()}>
                        {voiceBusy ? <Loader2 size={12} className="animate-spin" /> : null} 保存音色
                      </Button>
                      <Button size="sm" disabled={voiceBusy} title="用一句固定样例台词合成，不写镜头" onClick={() => void previewVoice()}>
                        试听
                      </Button>
                      <span className="text-[10.5px] leading-4 text-ink-500">语速本地后处理生效；该通道不支持音高，仅记录不生效</span>
                    </div>
                    {voiceMsg ? <p className="text-[11px] leading-4 break-words text-ink-400">{voiceMsg}</p> : null}
                  </Card>
                ) : null}
              </>
            )}
          </div>

          {/* 底部固定操作条：出图 / 定妆 / 更多 */}
          <div className="flex shrink-0 items-center gap-1.5 border-t border-ink-800 pt-2">
            <Button
              size="sm"
              variant="primary"
              className="h-8 flex-1"
              disabled={!selected}
              title="出图已迁到分镜页：跳到引用该资产的镜头，打开定妆抽屉出图"
              onClick={() => selected && gotoStoryboard(selected)}
            >
              <ImageIcon size={13} /> 去分镜页出图
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="h-8 text-red-400/80 hover:text-red-300"
              title={`删除这个${meta.label}（二次确认）`}
              disabled={!selected}
              onClick={() => {
                if (!selected) return;
                if (!confirm(`删除${meta.label}「${selected.name}」？该操作不可撤销。`)) return;
                void remove(selected);
              }}
            >
              <Trash2 size={13} />
            </Button>
          </div>
        </div>
      </div>

      {err ? (
        <div className="shrink-0 rounded-md border border-[#7a3b2e]/70 bg-[#2a1a16]/40 px-3 py-2 text-[11.5px] leading-5 text-[#e8a68c]">{err}</div>
      ) : null}
      {note ? (
        <div className="shrink-0 rounded-md border border-ember-500/30 bg-ember-500/5 px-3 py-2 text-[11.5px] leading-5 text-ink-200">{note}</div>
      ) : null}

      <Modal
        open={!!editing}
        title={`${editing?.id ? "编辑" : "新增"}${meta.label}`}
        onClose={() => setEditing(null)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setEditing(null)}>
              取消
            </Button>
            <Button variant="primary" disabled={busy} onClick={() => void save()}>
              保存
            </Button>
          </>
        }
      >
        <Field label="名称">
          <Input autoFocus value={String(editing?.name ?? "")} onChange={(e) => setEditing((s) => ({ ...(s ?? {}), name: e.target.value }))} />
        </Field>
        {tab === "character" ? (
          <>
            <Field label="身份 / 定位">
              <Input value={String(editing?.role ?? "")} onChange={(e) => setEditing((s) => ({ ...(s ?? {}), role: e.target.value }))} placeholder="主角 / 反派 / 配角" />
            </Field>
            <Field label="固定外观串" hint="出图时强制拼接，例如：黑发短寸，灰色工装，右眉疤">
              <Textarea rows={3} value={String(editing?.appearance ?? "")} onChange={(e) => setEditing((s) => ({ ...(s ?? {}), appearance: e.target.value }))} />
            </Field>
            <Field label="参考图路径" hint="每行一个绝对路径；用设定板出图会自动写回这里">
              <Textarea rows={3} value={String(editing?.ref_images ?? "")} onChange={(e) => setEditing((s) => ({ ...(s ?? {}), ref_images: e.target.value }))} />
            </Field>
            <Field label="配音音色">
              <Input value={String(editing?.voice ?? "")} onChange={(e) => setEditing((s) => ({ ...(s ?? {}), voice: e.target.value }))} placeholder="例如：云希-青年男声" />
            </Field>
          </>
        ) : (
          <>
            <Field label="描述">
              <Textarea rows={4} value={String(editing?.appearance ?? "")} onChange={(e) => setEditing((s) => ({ ...(s ?? {}), appearance: e.target.value }))} />
            </Field>
            <Field label="参考图路径" hint="每行一个绝对路径；用设定板出图会自动写回这里">
              <Textarea rows={3} value={String(editing?.ref_images ?? "")} onChange={(e) => setEditing((s) => ({ ...(s ?? {}), ref_images: e.target.value }))} />
            </Field>
          </>
        )}
      </Modal>

      <Lightbox src={zoom?.src ?? null} caption={zoom?.caption} onClose={() => setZoom(null)} />
      <Modal
        size="lg"
        open={mediaOpen}
        title={`音频素材库 · ${mediaRows.length} 条`}
        onClose={() => setMediaOpen(false)}
        footer={
          <Button variant="ghost" onClick={() => setMediaOpen(false)}>
            关闭
          </Button>
        }
      >
        <div className="space-y-2">
          <div className="flex flex-wrap items-end gap-2">
            <div className="w-[120px]">
              <Field label="类型">
                <Select className="h-7 text-[12px]" value={mediaKind} onChange={(e) => setMediaKind(e.target.value)}>
                  {["bgm", "sfx", "opening", "ending", "transition"].map((k) => (
                    <option key={k} value={k}>
                      {k}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            <div className="min-w-[240px] flex-1">
              <Field label="本地文件路径" hint="可从系统选择文件，或直接粘贴绝对路径">
                <Input
                  className="h-7 text-[12px]"
                  value={mediaPath}
                  onChange={(e) => setMediaPath(e.target.value)}
                  placeholder="点「选择文件…」或粘贴路径，如 D:\\music\\bgm.mp3"
                />
              </Field>
            </div>
            <Button
              size="sm"
              variant="outline"
              title="用系统文件选择框挑一个音频文件（桌面版）"
              onClick={() =>
                void (async () => {
                  const f = await pickAudioFile("选择要导入的音频素材");
                  if (!f) {
                    setMediaMsg("未选到文件（浏览器预览模式不支持系统文件框，请用下面的路径输入）");
                    return;
                  }
                  setMediaPath(f);
                  await importMedia(f);
                })()
              }
            >
              选择文件…
            </Button>
            <Button size="sm" variant="primary" title="按上面的路径导入" onClick={() => void importMedia()}>
              导入
            </Button>
          </div>
          {mediaMsg ? <div className="text-[11.5px] leading-4 text-ink-400">{mediaMsg}</div> : null}

          {mediaRows.length === 0 ? (
            <p className="text-[12px] text-ink-500">素材库为空：导入一个音频文件后，成片页的 BGM 下拉就能选到它。</p>
          ) : (
            ["bgm", "sfx", "opening", "ending", "transition"].map((k) => {
              const rows = mediaRows.filter((r) => String(r.kind ?? "") === k);
              if (rows.length === 0) return null;
              return (
                <div key={k} className="rounded-md border border-ink-800">
                  <div className="border-b border-ink-800 bg-ink-850/60 px-2 py-1 text-[12px] text-ink-300">
                    {k} · {rows.length}
                  </div>
                  {rows.map((r) => (
                    <div key={String(r.id)} className="flex flex-wrap items-center gap-2 border-b border-ink-800/60 px-2 py-1.5 last:border-b-0">
                      <Input
                        className="h-6 w-[180px] text-[12px]"
                        defaultValue={String(r.name ?? "")}
                        onBlur={(e) => {
                          const v = e.target.value.trim();
                          if (v && v !== String(r.name ?? "")) void renameMedia(String(r.id), v);
                        }}
                      />
                      <span className="font-mono text-[11px] text-ink-500">{Number(r.duration_sec ?? 0).toFixed(2)}s</span>
                      <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-ink-600" title={String(r.path ?? "")}>
                        {String(r.path ?? "")}
                      </span>
                      <audio controls preload="none" src={assetUrl(String(r.path ?? ""))} className="h-7 w-[180px]" />
                      <Button size="sm" variant="ghost" className="text-red-400/80" onClick={() => void deleteMedia(String(r.id))}>
                        移除
                      </Button>
                    </div>
                  ))}
                </div>
              );
            })
          )}
        </div>
      </Modal>
    </div>
  );
}
