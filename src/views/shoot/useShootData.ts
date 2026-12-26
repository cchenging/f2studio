/**
 * 分镜制作页 · 数据层（P3 拆分：只做代码移动）
 *
 * 范围 / 镜头 / 计划 / 任务快照的读取与副作用，深链定位与防重入按钮态。
 * 不含 JSX，不改变任何业务判断。
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  api,
  assetUrl,
  type EpisodeProductionPlan,
  type Shot,
  type ShotAsset,
} from "../../lib/api";
import { useJobRefresh } from "../../lib/useJobRefresh";
import {
  TASK_ACTIVE,
  TASK_KIND_LABEL,
  shotIndexLabel,
  type TaskRowLite,
} from "../../lib/tasks";
import { useChannelBrief } from "../../lib/channels";
import { type LightboxItem, toast } from "../../components/ui";
import {
  avgSecByKind,
  runningJobFor,
  useNow,
  type JobRow,
} from "../../lib/jobctx";
import { useApp } from "../../store";
import { ACTIONS } from "../../lib/actions";
import { EpMeta, LineKey, SHOOT_FOCUS_KEY, ScopeKey, errText, toTaskRow } from "./shared";

export function useShootData() {
  const { project, projects, episodes, episode } = useApp();
  const epId = episode?.id ? String(episode.id) : "";

  /** 范围选择器：默认「全项目」＝当前项目下所有集的镜头排队执行（视觉稿标注 11） */
  const [scope, setScope] = useState<ScopeKey>("project");
  /** 范围内的镜头（按集号 → 镜号排序）；范围变了就重查 */
  const [shots, setShots] = useState<Shot[]>([]);
  /** 范围内的集元信息：EP 徽标、范围文案都读它 */
  const [epMeta, setEpMeta] = useState<EpMeta[]>([]);
  /** 全项目范围下的定妆率现算所需：角色就绪表（id → ready） */
  const [castReady, setCastReady] = useState<Record<string, boolean>>({});
  const [plan, setPlan] = useState<EpisodeProductionPlan | null>(null);
  const [taskRows, setTaskRows] = useState<TaskRowLite[]>([]);
  /** 任务快照就是本集任务表：镜头行下方的细条与秒级耗时直接读它，不另开一路轮询 */
  const jobs = taskRows as unknown as JobRow[];
  const now = useNow(jobs.some((r) => String(r.status ?? "") === "running"));
  const avgSec = useMemo(() => avgSecByKind(jobs), [jobs]);
  const runOfShot = (sid: string) => runningJobFor(jobs, { shotId: sid });
  /** 每镜候选产物数量：只用于「候选(N)」标签，读失败就显示不带数字的「候选」 */
  const [assetCount, setAssetCount] = useState<Record<string, number>>({});
  /** 正在提交的按钮：key = `${kind}:${shotId}`，决定 loading + disabled */
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");
  const [taskErr, setTaskErr] = useState("");
  const [taskAct, setTaskAct] = useState("");
  const [taskOpen, setTaskOpen] = useState(false);
  const [assetsOpen, setAssetsOpen] = useState<{
    shotId: string;
    indexNo: number;
    rows: ShotAsset[];
    loading: boolean;
  } | null>(null);
  /** 大图预览：一次带上一组图（本镜候选 / 全片静帧），可左右点按 / ← → / 拖动连续翻看 */
  const [zoom, setZoom] = useState<{ items: LightboxItem[]; index: number } | null>(null);
  const openZoom = (items: LightboxItem[], target?: string, fallbackCaption?: string) => {
    let list = items.filter((it) => String(it?.src ?? "").trim());
    if (!list.length && !target) return;
    const at = target ? list.findIndex((it) => it.src === target) : 0;
    if (target && at < 0) list = [{ src: target, caption: fallbackCaption }, ...list];
    setZoom({ items: list, index: target && at > 0 ? at : 0 });
  };
  /** 全片已有的静帧：按镜号排，滑动就能连着看下来 */
  const shotZoomItems = (): LightboxItem[] =>
    shots
      .map((s) => ({ path: String(s.image_path ?? "").trim(), label: `第${Number(s.index_no)}镜` }))
      .filter((x) => x.path)
      .map((x) => ({ src: assetUrl(x.path), caption: x.label }));
  /** 配音按钮 hover 时探一次「这一镜会用谁的音色」，避免配完才知道 */
  const [voiceHint, setVoiceHint] = useState<Record<string, string>>({});
  /** 深链目标镜：只高亮 3 秒（一次性提示，不做持久选中态） */
  const [focusId, setFocusId] = useState("");
  const [focusRing, setFocusRing] = useState(false);
  /** 当前聚焦的产线：只决定「强调哪一列、哪个按钮是主操作」，不藏镜头行 */
  const [lineTab, setLineTab] = useState<LineKey>("image");
  /** 只看该产线待办：默认勾上（分镜制作页绝大多数时间是来补产物的） */
  const [onlyPending, setOnlyPending] = useState(true);
  /** 视频通道摘要：批量生视频的 disabled / 原因提示都读它（不新增 API，复用通道摘要缓存） */
  const videoChannel = useChannelBrief("video");

  const mounted = useRef(true);
  const busyRef = useRef<Set<string>>(new Set());
  const focusDone = useRef(false);
  const focusScrolled = useRef(false);
  /** 深链「替用户取消筛选」每切一条产线只做一次：之后尊重用户手动勾选 */
  const focusUnfiltered = useRef<Set<LineKey>>(new Set());
  /** 任务状态快照：active → 非 active 时自动刷新镜头列表（产物路径回填） */
  const prevTaskStatus = useRef<Record<string, string>>({});

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  /** 同步防重入 + 异步按钮态：双击同一按钮只会发一次任务 */
  const begin = useCallback((key: string): boolean => {
    if (busyRef.current.has(key)) return false;
    busyRef.current.add(key);
    setBusy(new Set(busyRef.current));
    return true;
  }, []);

  const end = useCallback((key: string) => {
    if (!busyRef.current.has(key)) return;
    busyRef.current.delete(key);
    setBusy(new Set(busyRef.current));
  }, []);

  /* -------------------------------------------------------------- 数据 */

  const loadAssetCount = useCallback(async (list: Shot[]) => {
    if (list.length === 0 || list.length > 80) return;
    const settled = await Promise.allSettled(list.map((s) => api.shotAssetsList(String(s.id))));
    if (!mounted.current) return;
    const next: Record<string, number> = {};
    settled.forEach((r, i) => {
      const sid = String(list[i]?.id ?? "");
      if (!sid) return;
      next[sid] = r.status === "fulfilled" ? r.value.length : 0;
    });
    setAssetCount(next);
  }, []);

  const load = useCallback(async () => {
    if (!epId) {
      setShots([]);
      setPlan(null);
      return;
    }
    setLoading(true);
    try {
      const rows = await api.list<Shot>("shot", "episode_id", epId);
      if (!mounted.current) return;
      // 软删的旧镜头不参与展示（重建时留在库里，避免磁盘产物变孤儿）
      const alive = rows.filter((r) => !String(r.deleted_at ?? "").trim());
      alive.sort((a, b) => Number(a.index_no) - Number(b.index_no));
      setShots(alive);
      setErr("");
      void loadAssetCount(alive);
    } catch (e) {
      if (mounted.current) setErr(`读取镜头失败：${errText(e)}`);
    } finally {
      if (mounted.current) setLoading(false);
    }
    // 计划统计是只读聚合，失败不影响主流程（顶栏也用它，报错就退化成「—」）
    try {
      const p = await api.episodeProductionPlan(epId);
      if (mounted.current) setPlan(p);
    } catch {
      if (mounted.current) setPlan(null);
    }
  }, [epId, loadAssetCount]);

  const refreshTasks = useCallback(async () => {
    if (!epId) {
      setTaskRows([]);
      return;
    }
    try {
      const rows = await api.taskList(epId, 80);
      if (!mounted.current) return;
      setTaskRows(rows.map(toTaskRow));
      setTaskErr("");
    } catch (e) {
      if (mounted.current) setTaskErr(`读取任务失败：${errText(e)}`);
    }
  }, [epId]);

  useEffect(() => {
    void load();
  }, [load]);

  // 任务一落库就重取镜头列表：新静帧 / 新视频不用等下一次轮询或手动刷新
  useJobRefresh(load);

  useEffect(() => {
    void refreshTasks();
  }, [refreshTasks]);

  const hasActive = taskRows.some((r) => TASK_ACTIVE.has(String(r.status ?? "")));
  const activeCount = taskRows.filter((r) => TASK_ACTIVE.has(String(r.status ?? ""))).length;

  /**
   * 轮询条件（照分镜页口径，改窄了一点）：**任务面板开着 / 有 active 任务 / 有请求在飞** 才每 2.5s
   * 拉一次 task_list；三者都不成立就停掉，不做无意义的后端打点。
   * 「有请求在飞」这一条是本页特有：本页按钮 await 结果，没有它的话提交后到任务行落库之间
   * 会有一段「面板还是空的」的窗口。
   */
  useEffect(() => {
    if (!taskOpen && !hasActive && busy.size === 0) return;
    const t = window.setInterval(() => void refreshTasks(), 2500);
    return () => window.clearInterval(t);
  }, [taskOpen, hasActive, busy, refreshTasks]);

  // 任务刚跑完（active → completed/failed）→ 自动刷新镜头列表，把新产物路径显示出来
  useEffect(() => {
    const prev = prevTaskStatus.current;
    const finished = taskRows.filter((r) => {
      const cur = String(r.status ?? "");
      const old = prev[r.id] ?? "";
      return old !== "" && TASK_ACTIVE.has(old) && !TASK_ACTIVE.has(cur);
    });
    prevTaskStatus.current = Object.fromEntries(taskRows.map((r) => [r.id, String(r.status ?? "")]));
    if (finished.length === 0) return;
    void load();
    for (const r of finished) {
      const label = TASK_KIND_LABEL[String(r.kind ?? "")] ?? "任务";
      const who = shotIndexLabel(shots, r);
      if (String(r.status ?? "") === "completed") {
        toast({ tone: "ok", text: `${label}完成${who ? `（${who}）` : ""}：镜头表已刷新` });
      } else {
        toast({
          tone: "err",
          text: `${label}失败${who ? `（${who}）` : ""}：${String(r.error_message ?? r.error_detail ?? "详情见任务面板").slice(0, 120)}`,
          action: { label: ACTIONS.tasks.label, onClick: () => setTaskOpen(true) },
        });
      }
    }
  }, [taskRows, load, shots]);

  /* -------------------------------------------------------------- 深链 */

  // 挂载时读一次 sessionStorage 并立刻删掉：深链只表达「进来后聚焦到哪一镜」这一次意图
  useEffect(() => {
    if (focusDone.current) return;
    focusDone.current = true;
    const id = sessionStorage.getItem(SHOOT_FOCUS_KEY);
    if (!id) return;
    sessionStorage.removeItem(SHOOT_FOCUS_KEY);
    setFocusId(id);
  }, []);

  // 镜头表到手后再滚（60ms 让行先渲染出来），高亮 3 秒后自动褪掉。
  // 只滚一次：用 ref 记住已处理，否则 focusRing 复位时这个 effect 会再跑一轮、又高亮又滚。
  useEffect(() => {
    if (!focusId || shots.length === 0) return;
    if (focusScrolled.current) return;
    focusScrolled.current = true;
    setFocusRing(true);
    // 深链目标可能被「只看待办」筛掉：先等筛选让行的那次重渲染落地，找得到再滚；
    // 找不到就小步重试（最多 ~1s），别因为一次抢跑就把高亮丢在原地。
    let tries = 0;
    let tScroll = 0;
    const tryScroll = () => {
      const el = document.getElementById(`shoot-shot-${focusId}`);
      if (el) {
        el.scrollIntoView({ block: "center", behavior: "smooth" });
        return;
      }
      if (tries++ < 8) tScroll = window.setTimeout(tryScroll, 120);
    };
    tScroll = window.setTimeout(tryScroll, 60);
    const tClear = window.setTimeout(() => setFocusRing(false), 3060);
    return () => {
      window.clearTimeout(tScroll);
      window.clearTimeout(tClear);
    };
    // 依赖里**不能**放 focusRing：setFocusRing(true) 会立刻触发重渲染，若它也在依赖里，
    // 清理函数会在 60ms 内把滚动定时器清掉（连滚动都不发生），随后又因 ref 已置位直接 return。
  }, [focusId, shots.length]);


  return {
    activeCount, assetCount, assetsOpen, avgSec, begin, busy, busyRef, castReady, end, epId, epMeta, episode, episodes, err, focusDone, focusId, focusRing, focusScrolled, focusUnfiltered, hasActive, jobs, lineTab, load, loadAssetCount, loading, mounted, now, onlyPending, openZoom, plan, prevTaskStatus, project, projects, refreshTasks, runOfShot, scope, setAssetCount, setAssetsOpen, setBusy, setCastReady, setEpMeta, setErr, setFocusId, setFocusRing, setLineTab, setLoading, setOnlyPending, setPlan, setScope, setShots, setTaskAct, setTaskErr, setTaskOpen, setTaskRows, setVoiceHint, setZoom, shotZoomItems, shots, taskAct, taskErr, taskOpen, taskRows, videoChannel, voiceHint, zoom,
  };
}

export type ShootData = ReturnType<typeof useShootData>;
