/**
 * 生成（剧集级）：任务表视图。
 *
 * 这里显示的是 media 命令真正落库的任务行（job 表），不再是"只写一行没人执行"的假队列：
 * 每一行都有作用域（哪一集 / 哪一镜）、状态、耗时、三层错误；
 * 失败或需人工处理的任务可以按 request_json 原参数重试。
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { Loader2, RefreshCw, RotateCcw, XCircle } from "lucide-react";
import { api, type Shot } from "../lib/api";
import { useApp } from "../store";
import { Badge, Button, Card, EmptyState, SectionTitle } from "../components/ui";
import { fmtTime } from "../lib/utils";

interface TaskRow {
  id: string;
  kind?: string;
  status?: string;
  scope_episode_id?: string | null;
  scope_shot_id?: string | null;
  episode_id?: string | null;
  shot_id?: string | null;
  provider?: string | null;
  model?: string | null;
  request_json?: string | null;
  result_path?: string | null;
  output_path?: string | null;
  error_code?: string | null;
  error_message?: string | null;
  error_detail?: string | null;
  attempt?: number | null;
  started_at?: string | null;
  finished_at?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}

const KIND_LABEL: Record<string, string> = { image: "出图", video: "生视频", tts: "配音", compose: "合成" };
const STATUS_LABEL: Record<string, string> = {
  queued: "排队中",
  running: "执行中",
  action_required: "需处理",
  completed: "已完成",
  failed: "失败",
  cancelled: "已取消",
};
const ACTIVE = new Set(["queued", "running"]);
const RETRYABLE = new Set(["failed", "action_required", "cancelled"]);

function statusTone(s: string): "neutral" | "accent" | "ok" | "err" | "warn" {
  if (s === "completed") return "ok";
  if (s === "failed") return "err";
  if (s === "action_required") return "warn";
  if (ACTIVE.has(s)) return "accent";
  return "neutral";
}

function elapsed(row: TaskRow): string {
  const start = row.started_at ?? row.created_at;
  if (!start) return "—";
  const t0 = Date.parse(start);
  if (!Number.isFinite(t0)) return "—";
  const end = row.finished_at ? Date.parse(row.finished_at) : Date.now();
  if (!Number.isFinite(end)) return "—";
  const sec = Math.max(0, Math.round((end - t0) / 1000));
  return sec >= 60 ? `${Math.floor(sec / 60)}m${sec % 60}s` : `${sec}s`;
}

export function JobsView() {
  const { episode, episodeId, reloadEpisodes } = useApp();
  const [rows, setRows] = useState<TaskRow[]>([]);
  const [shots, setShots] = useState<Shot[]>([]);
  const [busyId, setBusyId] = useState("");
  const [err, setErr] = useState("");
  const [filter, setFilter] = useState<"all" | "active" | "problem" | "done">("all");
  const [openId, setOpenId] = useState("");
  /** 资产 id → 名称（资产类任务的「作用域」列要显示成「项目级 · 角色:林渡 · 正面」） */
  const [assetNames, setAssetNames] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    try {
      // 拉全量再前端过滤：资产任务是「项目级」（scope_episode_id 为空），
      // 只按集过滤会把它们全丢掉，用户就看不到自己点的资产出图。
      const list = (await api.taskList(undefined, 200)) as unknown as TaskRow[];
      const scoped = list.filter((r) => {
        const ep = String(r.scope_episode_id ?? r.episode_id ?? "");
        if (!episodeId) return true;
        return !ep || ep === episodeId;
      });
      setRows(scoped);
      setErr("");
    } catch (e) {
      setErr(String(e));
    }
    if (episodeId) {
      try {
        const s = await api.list<Shot>("shot", "episode_id", episodeId);
        s.sort((a, b) => Number(a.index_no) - Number(b.index_no));
        setShots(s);
      } catch {
        setShots([]);
      }
    } else {
      setShots([]);
    }
  }, [episodeId]);

  useEffect(() => {
    void load();
  }, [load]);

  /** 拉角色/道具/场景名称，供资产任务显示可读作用域 */
  useEffect(() => {
    void (async () => {
      const map: Record<string, string> = {};
      for (const t of ["character", "prop", "location"] as const) {
        try {
          const rows = await api.list<{ id: string; name?: string }>(t);
          for (const r of rows) map[String(r.id)] = String(r.name ?? "");
        } catch {
          /* 取不到就退化显示 id 后缀 */
        }
      }
      setAssetNames(map);
    })();
  }, []);

  // 有活跃任务时轮询，让「执行中」真的会变
  useEffect(() => {
    const hasActive = rows.some((r) => ACTIVE.has(String(r.status ?? "")));
    if (!hasActive) return;
    const t = window.setInterval(() => void load(), 3000);
    return () => window.clearInterval(t);
  }, [rows, load]);

  const shotIndex = useMemo(() => {
    const m = new Map<string, number>();
    for (const s of shots) m.set(String(s.id), Number(s.index_no));
    return m;
  }, [shots]);

  const filtered = useMemo(() => {
    if (filter === "all") return rows;
    if (filter === "active") return rows.filter((r) => ACTIVE.has(String(r.status ?? "")));
    if (filter === "problem") return rows.filter((r) => ["failed", "action_required"].includes(String(r.status ?? "")));
    return rows.filter((r) => String(r.status ?? "") === "completed");
  }, [rows, filter]);

  const stat = useMemo(() => {
    const n = (k: string) => rows.filter((r) => String(r.status ?? "") === k).length;
    return { running: n("running") + n("queued"), done: n("completed"), failed: n("failed"), action: n("action_required") };
  }, [rows]);

  async function retry(row: TaskRow) {
    setBusyId(row.id);
    setErr("");
    try {
      await api.taskRetry(row.id);
      await load();
      await reloadEpisodes(String(row.scope_episode_id ?? row.episode_id ?? ""));
    } catch (e) {
      setErr(`重试失败：${String(e)}`);
    } finally {
      setBusyId("");
    }
  }

  async function cancel(row: TaskRow) {
    setBusyId(row.id);
    setErr("");
    try {
      await api.taskCancel(row.id);
      await load();
    } catch (e) {
      setErr(`取消失败：${String(e)}`);
    } finally {
      setBusyId("");
    }
  }

  const VIEW_LABEL: Record<string, string> = {
    front: "正面",
    side: "3/4 侧",
    back: "背面",
    face: "面部特写",
    detail: "细节特写",
  };
  const TYPE_LABEL: Record<string, string> = { character: "角色", prop: "道具", location: "场景" };

  const scopeText = (row: TaskRow) => {
    // 资产类任务：request_json 里带 asset_type / asset_id / view
    try {
      const req = JSON.parse(String(row.request_json ?? "{}")) as {
        asset_type?: string;
        asset_id?: string;
        view?: string;
      };
      if (req.asset_id) {
        const name = assetNames[String(req.asset_id)] || String(req.asset_id).slice(-6);
        const type = TYPE_LABEL[String(req.asset_type ?? "")] ?? "资产";
        const view = VIEW_LABEL[String(req.view ?? "")] ?? (req.view ? String(req.view) : "整资产");
        return `项目级 · ${type}:${name} · ${view}`;
      }
    } catch {
      /* 不是 JSON 就按镜头走 */
    }
    const sid = String(row.scope_shot_id ?? row.shot_id ?? "");
    const epNo = episode ? Number(episode.index_no) : 0;
    const parts: string[] = [];
    if (epNo) parts.push(`第${epNo}集`);
    if (sid) {
      const idx = shotIndex.get(sid);
      parts.push(idx ? `第${idx}镜` : `镜头 ${sid.slice(-6)}`);
    } else if (String(row.kind ?? "") === "compose") {
      parts.push("整集");
    }
    return parts.length ? parts.join(" · ") : "—";
  };

  return (
    <div className="space-y-3">
      <SectionTitle
        extra={
          <span className="text-[12px] text-ink-500">
            {episode ? `第${Number(episode.index_no)}集 · ${String(episode.title ?? "")}` : "未选剧集"}（剧集级 · 只列本集任务）
          </span>
        }
      >
        任务
      </SectionTitle>

      {err ? (
        <div className="rounded-md border border-[#7a3b2e]/70 bg-[#2a1a16]/40 px-3 py-2 text-[12px] leading-5 text-[#e8a68c]">{err}</div>
      ) : null}

      <Card className="flex flex-wrap items-center gap-2 p-3">
        {(
          [
            { k: "all", label: `全部 ${rows.length}` },
            { k: "active", label: `进行中 ${stat.running}` },
            { k: "problem", label: `需处理 ${stat.failed + stat.action}` },
            { k: "done", label: `已完成 ${stat.done}` },
          ] as const
        ).map((it) => (
          <Button
            key={it.k}
            size="sm"
            variant={filter === it.k ? "primary" : "outline"}
            onClick={() => setFilter(it.k)}
            title={`只看${it.label.split(" ")[0]}`}
          >
            {it.label}
          </Button>
        ))}
        <Button size="sm" className="ml-auto" onClick={() => void load()} title="重新读取任务表">
          <RefreshCw size={13} /> 刷新
        </Button>
      </Card>

      {filtered.length === 0 ? (
        <EmptyState
          title="还没有任务记录"
          desc="到「分镜」页点「批量出本集图」/「全部配本集音」，或到「成片」页合成，任务会自动记录在这里（含失败原因与可重试入口）。"
        />
      ) : (
        <Card className="overflow-hidden">
          <table className="w-full text-[12.5px]">
            <thead className="bg-ink-850/80 text-[12px] text-ink-500">
              <tr>
                <th className="px-3 py-2 text-left font-medium">类型</th>
                <th className="px-3 py-2 text-left font-medium">作用域</th>
                <th className="px-3 py-2 text-left font-medium">状态</th>
                <th className="px-3 py-2 text-left font-medium">耗时</th>
                <th className="px-3 py-2 text-left font-medium">说明</th>
                <th className="px-3 py-2 text-right font-medium">操作</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((row) => {
                const st = String(row.status ?? "");
                const active = ACTIVE.has(st);
                const detail = String(row.error_detail ?? "");
                return (
                  <>
                    <tr key={row.id} className="border-t border-ink-800/70 align-top hover:bg-ink-850/40">
                      <td className="px-3 py-2 text-ink-100">{KIND_LABEL[String(row.kind ?? "")] ?? String(row.kind ?? "")}</td>
                      <td className="px-3 py-2 text-ink-400">{scopeText(row)}</td>
                      <td className="px-3 py-2">
                        <Badge tone={statusTone(st)}>
                          {active ? <Loader2 size={10} className="mr-1 inline animate-spin" /> : null}
                          {STATUS_LABEL[st] ?? st}
                        </Badge>
                      </td>
                      <td className="px-3 py-2 font-mono text-ink-400">{elapsed(row)}</td>
                      <td className="max-w-[360px] px-3 py-2 text-ink-400">
                        <div className="truncate" title={String(row.error_message ?? row.result_path ?? "")}>
                          {st === "completed"
                            ? String(row.result_path ?? row.output_path ?? "已产出")
                            : String(row.error_message ?? "—")}
                        </div>
                        <div className="mt-0.5 text-[11px] text-ink-600">
                          {row.provider ? `${String(row.provider)} · ${String(row.model ?? "")}` : ""}
                          {" "}
                          {fmtTime(row.finished_at ?? row.created_at)}
                        </div>
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap">
                        <Button
                          size="sm"
                          variant="ghost"
                          title={detail ? "展开请求快照与错误原文" : "这条任务没有错误详情"}
                          onClick={() => setOpenId(openId === row.id ? "" : row.id)}
                        >
                          详情
                        </Button>
                        {RETRYABLE.has(st) ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={busyId === row.id}
                            title="按这条任务留下的 request_json 原参数重放"
                            onClick={() => void retry(row)}
                          >
                            {busyId === row.id ? <Loader2 size={12} className="animate-spin" /> : <RotateCcw size={12} />} 重试
                          </Button>
                        ) : null}
                        {active || st === "action_required" ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={busyId === row.id}
                            title={st === "running" ? "执行中的任务只能标记取消，上游可能已计费" : "取消这条任务"}
                            onClick={() => void cancel(row)}
                          >
                            <XCircle size={12} /> 取消
                          </Button>
                        ) : null}
                      </td>
                    </tr>
                    {openId === row.id ? (
                      <tr key={`${row.id}-d`} className="border-t border-ink-800/40 bg-ink-950/40">
                        <td colSpan={6} className="px-3 py-2">
                          <div className="space-y-1 text-[11.5px] leading-5 text-ink-400">
                            <div>
                              <span className="text-ink-500">错误码：</span>
                              {String(row.error_code ?? "—")}
                              {"　"}
                              <span className="text-ink-500">尝试：</span>第 {Number(row.attempt ?? 1)} 次
                            </div>
                            <div>
                              <span className="text-ink-500">请求快照：</span>
                              <code className="break-all text-ink-300">{String(row.request_json ?? "—").slice(0, 600)}</code>
                            </div>
                            {detail ? (
                              <div>
                                <span className="text-ink-500">错误原文（含存档路径）：</span>
                                <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-all rounded border border-ink-800 bg-ink-900/60 p-2 text-ink-300">
                                  {detail}
                                </pre>
                              </div>
                            ) : null}
                            {row.result_path || row.output_path ? (
                              <div className="break-all">
                                <span className="text-ink-500">产物：</span>
                                {String(row.result_path ?? row.output_path)}
                              </div>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    ) : null}
                  </>
                );
              })}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}