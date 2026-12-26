/**
 * 场务数据层：任务表 / 元数据索引 / 变更台账的加载与派生。
 *
 * 从 JobsView.tsx 原样搬出，逻辑一行未改。本 hook 只负责「把数据取回来 + 算出当前该显示哪些行」，
 * 不处理任何按钮动作（重试 / 取消 / 接受 / 回退在 useJobsActions 里）。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, type Episode, type Shot, type WorkingChange } from "../../lib/api";
import { useApp } from "../../store";
import { useJobRefresh } from "../../lib/useJobRefresh";
import {
  ACTIVE,
  PROBLEM,
  applyScope,
  resolveAll,
  type AssetRow,
  type EpInfo,
  type FilterKey,
  type JobsStat,
  type LedgerTab,
  type RowMeta,
  type ScopeKey,
  type ShotInfo,
  type TaskMaps,
  type TaskRow,
} from "./shared";

export function useJobsData() {
  const { episode, episodeId, projectId, projects, reloadAll } = useApp();
  /** 两个 tab，默认落在「任务台账」 */
  const [tab, setTab] = useState<LedgerTab>("tasks");
  /** 范围，默认全项目 */
  const [scope, setScope] = useState<ScopeKey>("project");
  /** 任务全量（前端按范围过滤，后端只提供原始行） */
  const [rows, setRows] = useState<TaskRow[]>([]);
  /** 元数据版本号：元数据变了就让归属判定重算 */
  const [metaVersion, setMetaVersion] = useState(0);
  const [filter, setFilter] = useState<FilterKey>("all");
  const [openId, setOpenId] = useState("");
  const [err, setErr] = useState("");
  /** 默认筛选只在「第一次读到数据」时自动判一次；用户点过就永不再抢 */
  const autoFilterRef = useRef(true);
  /** 资产 id → 名称（资产类任务的「作用域」列要显示成「角色:林渡 · 正面」） */
  const [assetNames, setAssetNames] = useState<Record<string, string>>({});
  /** 待确认的变更台账（全项目 active）：AI 每次写正文/世界观/画面描述都会留一条，这里集中处理 */
  const [wcRows, setWcRows] = useState<WorkingChange[]>([]);
  const [wcOpen, setWcOpen] = useState(true);

  /**
   * 元数据索引（剧集 / 镜头 / 资产→项目）放在 ref 里而不是 state：
   * 拉任务与拉元数据是两条并行的异步链，若只靠 state，任务回来时索引可能还没到，
   * 「集」列与范围过滤就会用上一份索引误判。所以取到索引当场写 ref，state 只负责触发重渲染。
   */
  const mapsRef = useRef<TaskMaps>({ epMap: new Map(), shotMap: new Map(), assetProject: {} });
  const metaSeqRef = useRef(0);
  const metaPromiseRef = useRef<Promise<void> | null>(null);
  const scopeRef = useRef<ScopeKey>(scope);
  scopeRef.current = scope;
  const episodeIdRef = useRef(episodeId);
  episodeIdRef.current = episodeId;
  const projectIdRef = useRef(projectId);
  projectIdRef.current = projectId;

  /** 读元数据：所有剧集 + 所有镜头 + 资产（名字与所属项目）。force=true 时重读一次（手动刷新用）。 */
  const loadMeta = useCallback((force = false): Promise<void> => {
    if (!force && metaPromiseRef.current) return metaPromiseRef.current;
    const seq = (metaSeqRef.current += 1);
    const p = (async () => {
      try {
        const [eps, shotRows, chars, props, locs] = await Promise.all([
          api.list<Episode>("episode"),
          api.list<Shot & { deleted_at?: string | null }>("shot"),
          api.list<AssetRow>("character"),
          api.list<AssetRow>("prop"),
          api.list<AssetRow>("location"),
        ]);
        // 乱序返回的后一次读不能覆盖前一次：只在序号还是最新时落地
        if (seq !== metaSeqRef.current) return;
        const epMap = new Map<string, EpInfo>();
        for (const e of eps) {
          epMap.set(String(e.id), { project_id: String(e.project_id ?? ""), index_no: Number(e.index_no ?? 0) });
        }
        const shotMap = new Map<string, ShotInfo>();
        for (const s of shotRows) {
          // 软删的镜头不进镜号索引（否则会算出已删镜头的镜号）
          if (String(s.deleted_at ?? "").trim()) continue;
          shotMap.set(String(s.id), { episode_id: String(s.episode_id ?? ""), index_no: Number(s.index_no ?? 0) });
        }
        const names: Record<string, string> = {};
        const projOf: Record<string, string> = {};
        for (const r of [...chars, ...props, ...locs]) {
          const id = String(r.id);
          names[id] = String(r.name ?? "");
          projOf[id] = String(r.project_id ?? "");
        }
        mapsRef.current = { epMap, shotMap, assetProject: projOf };
        setAssetNames(names);
        setMetaVersion((v) => v + 1);
      } catch {
        /* 取不到就退化：没有集号 / 镜头号，任务行照样显示 */
      }
    })();
    metaPromiseRef.current = p;
    return p;
  }, []);

  const load = useCallback(async () => {
    try {
      /*
       * 场务是项目级台账：一次拉全量再在前端按「范围」过滤。
       * 资产任务是「项目级」（scope_episode_id 为空），若在这里按集硬过滤就会把它们全丢掉，
       * 用户就看不到自己点的资产出图 —— 所以过滤只发生在 applyScope 里。
       */
      const list = (await api.taskList(undefined, 500)) as unknown as TaskRow[];
      // 等元数据到位再判归属：否则首帧可能把「本集 / 全项目」判错（项目级任务被误丢）
      await loadMeta();
      const res = resolveAll(list, mapsRef.current, projectIdRef.current);
      const scoped = applyScope(list, res, scopeRef.current, episodeIdRef.current, projectIdRef.current);
      setRows(list);
      /*
       * 默认入口：第一次读到「有内容」的任务时，只要有失败 / 需处理行就直接落到「需处理」，
       * 一进页面就能看到该重试的那几条；没有异常行则留在「全部」，
       * 避免新库 / 干净集一进来就是一张空表。
       * 判定必须写在 setRows 之后同步执行、不能放 useEffect —— 否则切集那一帧会用上一集的旧行误判；
       * 空结果不消耗这一次机会（等真有行再判），用户点过筛选项后 autoFilterRef 直接关死。
       */
      if (autoFilterRef.current && scoped.length > 0) {
        autoFilterRef.current = false;
        setFilter(scoped.some((r) => PROBLEM.has(String(r.status ?? ""))) ? "problem" : "all");
      }
      setErr("");
    } catch (e) {
      setErr(String(e));
    }
  }, [loadMeta]);

  useEffect(() => {
    void load();
  }, [load]);

  // 任务状态一变就重取台账：3s 轮询之外再加一层事件驱动，失败/完成不用等下一拍
  useJobRefresh(load);

  /**
   * 切集后重新给一次「默认筛选」判断机会，先回到全部，等这一集的数据回来再决定。
   * 只在「本集」范围下做：全项目 / 全部项目看到的行不随集变，
   * 这时去抢用户自己点过的筛选就违背了「用户点过就不再抢」。
   * 首帧跳过（mount 时 effect 316 已经拉过一轮，不必再拉一次）。
   */
  const firstRunRef = useRef(true);
  useEffect(() => {
    if (firstRunRef.current) {
      firstRunRef.current = false;
      return;
    }
    if (scopeRef.current !== "episode") return;
    autoFilterRef.current = true;
    setFilter("all");
    setOpenId("");
    // 重读一轮：既拿到这一集的最新任务，也让上面的自动筛选按这一集重新判一次
    void load();
  }, [episodeId, load]);

  // 有活跃任务时轮询，让「执行中」真的会变
  useEffect(() => {
    const hasActive = rows.some((r) => ACTIVE.has(String(r.status ?? "")));
    if (!hasActive) return;
    const t = window.setInterval(() => void load(), 3000);
    return () => window.clearInterval(t);
  }, [rows, load]);

  /** 每行归属（集 / 镜 / 项目 / 是否跨项目） */
  const resolved = useMemo(
    () => resolveAll(rows, mapsRef.current, projectId),
    // metaVersion 变化 = 索引变了，必须重算归属
    [rows, metaVersion, projectId],
  );

  /** 范围过滤后的任务（自动筛选与统计都以它为口径） */
  const scopedRows = useMemo(
    () => applyScope(rows, resolved, scope, episodeId, projectId),
    [rows, resolved, scope, episodeId, projectId],
  );

  const filtered = useMemo(() => {
    if (filter === "all") return scopedRows;
    if (filter === "active") return scopedRows.filter((r) => ACTIVE.has(String(r.status ?? "")));
    if (filter === "problem") return scopedRows.filter((r) => PROBLEM.has(String(r.status ?? "")));
    return scopedRows.filter((r) => String(r.status ?? "") === "completed");
  }, [scopedRows, filter]);

  const stat: JobsStat = useMemo(() => {
    const n = (k: string) => scopedRows.filter((r) => String(r.status ?? "") === k).length;
    return { running: n("running") + n("queued"), done: n("completed"), failed: n("failed"), action: n("action_required") };
  }, [scopedRows]);

  /** 拉全项目 active 变更台账（不按集过滤：世界观是项目级的）；失败静默降级为空，绝不阻塞任务表 */
  const loadWc = useCallback(async () => {
    try {
      setWcRows(await api.wcList({ status: "active" }));
    } catch {
      setWcRows([]);
    }
  }, []);

  useEffect(() => {
    // 切集也重拉一次：世界观等项目级变更可能刚在别的页面产生
    void loadWc();
  }, [loadWc, episodeId]);

  return {
    // 上下文
    episode,
    episodeId,
    projectId,
    projects,
    reloadAll,
    // 状态
    tab,
    setTab,
    scope,
    setScope,
    filter,
    setFilter,
    openId,
    setOpenId,
    err,
    setErr,
    wcOpen,
    setWcOpen,
    autoFilterRef,
    assetNames,
    wcRows,
    setWcRows,
    // 数据
    rows,
    resolved,
    scopedRows,
    filtered,
    stat,
    // 加载
    loadMeta,
    load,
    loadWc,
  };
}

export type JobsData = ReturnType<typeof useJobsData>;
export type { RowMeta };