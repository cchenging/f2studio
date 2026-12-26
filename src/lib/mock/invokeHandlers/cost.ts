/**
 * 浏览器预览（无 Tauri）下的费用命令回退（B2-08）。
 * 口径与 src-tauri/src/cost.rs 一致：单价只读 provider_config 的 price_in / price_out，
 * 缺失即「未知」（只计次、不计金额、不阻断），0 是「已知免费」。
 * 折算全部复用 lib/crew/costPure，不在 mock 里另写一套算法。
 */
import { loadMock, saveMock } from "../db";
import {
  amountOf,
  amountOfText,
  budgetAllows,
  isPriceKind,
  priceFromRow,
  priceKnown,
  quoteLabel,
  round4,
  unitLabel,
  unitPrice,
} from "../../crew/costPure";

/** 一条通道行的单价（mock 里的通道可能一个价都没填） */
const priceOf = (row: Record<string, unknown> | null | undefined) => priceFromRow(row);

/** 按 id 或优先级挑通道：enabled=0 跳过，priority 小的优先（同后端 pick_enabled） */
function pickProvider(rows: Record<string, unknown>[], kind: string, id?: string): Record<string, unknown> | null {
  if (id) {
    const hit = rows.find((r) => String(r.id) === id);
    return hit ?? null;
  }
  const cands = rows
    .filter((r) => String(r.kind ?? "") === kind && Number(r.enabled ?? 1) !== 0)
    .sort((a, b) => Number(a.priority ?? 10) - Number(b.priority ?? 10));
  return cands[0] ?? null;
}

/** 任务表里按集 / 按项目统计调用次数与估算费用 */
function tally(jobs: Record<string, unknown>[], projectId: string, episodeId?: string) {
  const eps = loadMock()["episode"] ?? [];
  const epIds = new Set(
    eps.filter((e) => String(e.project_id ?? "") === projectId).map((e) => String(e.id ?? "")),
  );
  const scope = jobs.filter((j) => {
    if (episodeId) return String(j.episode_id ?? "") === episodeId;
    const pid = String(j.project_id ?? "");
    if (pid) return pid === projectId;
    return epIds.has(String(j.episode_id ?? ""));
  });
  let cost = 0;
  let completed = 0;
  let failed = 0;
  let cancelled = 0;
  let running = 0;
  let unpriced = 0;
  for (const j of scope) {
    const status = String(j.status ?? "");
    const c = Number(j.cost ?? 0);
    if (status === "completed") {
      completed += 1;
      if (Number.isFinite(c) && c > 0) cost += c;
      else unpriced += 1;
    } else if (status === "failed") failed += 1;
    else if (status === "cancelled") cancelled += 1;
    else running += 1;
  }
  return { calls: scope.length, completed, failed, cancelled, running, unpriced, cost: round4(cost) };
}

/** 汇总 JSON：字段名与后端 summary_json 完全对齐，前端规整函数不必分两套 */
function summaryJson(
  scope: "episode" | "project",
  id: string,
  t: ReturnType<typeof tally>,
  budget: number,
): Record<string, unknown> {
  const unlimited = !(budget > 0);
  return {
    scope,
    id,
    calls: t.calls,
    completed: t.completed,
    failed: t.failed,
    cancelled: t.cancelled,
    running: t.running,
    unpriced_calls: t.unpriced,
    estimated_cost: t.cost,
    cost_label: `¥${t.cost.toFixed(2)}`,
    estimate: true,
    episode_budget: round4(budget),
    budget_unlimited: unlimited,
    budget_used: t.cost,
    budget_remaining: unlimited ? null : round4(budget - t.cost),
    over_budget: !unlimited && t.cost > budget + 1e-9,
    note: "估算值：单价取自通道配置的 price_in / price_out，实际以供应商账单为准",
  };
}

const budgetLabel = (budget: number) =>
  budget > 0 ? `单集预算上限 ¥${budget.toFixed(2)}（估算值）` : "单集预算不限";

export function hitCost<T>(cmd: string, args?: Record<string, unknown>): Promise<T> | null {
  const a = args ?? {};

  if (cmd === "cost_quote") {
    const kind = String(a.kind ?? "").trim();
    const rows = (loadMock()["provider_config"] ?? []) as Record<string, unknown>[];
    if (!isPriceKind(kind)) {
      // 本地合成这类动作不计费：明确返回 0，别让界面显示「未知」
      return Promise.resolve({
        kind,
        known: true,
        amount: 0,
        unit_price: 0,
        units: 0,
        unit_label: "",
        estimate: true,
        label: "本动作不产生通道调用费用（估算值 0）",
        basis: "本地合成 / 不上云，不计费",
      } as unknown as T);
    }
    const row = pickProvider(rows, kind, String(a.provider_id ?? "").trim() || undefined);
    const units = Number(a.units ?? 1);
    if (!row) {
      return Promise.resolve({
        kind,
        known: false,
        amount: null,
        unit_price: null,
        units: Number.isFinite(units) ? units : 0,
        unit_label: unitLabel(kind),
        estimate: true,
        label: "花费未知（该类型还没有可用通道）",
        basis: "没有可用通道，无法报价",
      } as unknown as T);
    }
    const price = priceOf(row);
    const res = String(a.resolution ?? "");
    const amount =
      kind === "text"
        ? amountOfText(price, Number(a.input_tokens ?? 0), units)
        : amountOf(kind, price, units, res);
    const known = priceKnown(price);
    const up = unitPrice(kind, price, res) ?? price.output ?? null;
    const basis =
      up == null
        ? "该通道 price_in / price_out 都为空，金额未知"
        : kind === "tts"
          ? `${up} 元/万字 × ${units} 字（估算值）`
          : kind === "text"
            ? `${up} 元/百万输出 Token × ${units} Token（估算值）`
            : kind === "video"
              ? `${up} 元/秒 × ${units} 秒（${res.toLowerCase().includes("720") ? "720p 档" : "480p 档"}；估算值）`
              : `${up} 元/${unitLabel(kind)} × ${units} ${unitLabel(kind)}`;
    return Promise.resolve({
      kind,
      provider_id: row.id ?? null,
      provider_name: row.name ?? null,
      model: row.model ?? null,
      units,
      unit_label: unitLabel(kind),
      unit_price: up,
      amount,
      known,
      estimate: true,
      label: quoteLabel(known, amount),
      basis,
    } as unknown as T);
  }

  if (cmd === "cost_episode_summary" || cmd === "cost_project_summary") {
    const db = loadMock();
    const jobs = (db["job"] ?? []) as Record<string, unknown>[];
    const projects = (db["project"] ?? []) as Record<string, unknown>[];
    const episodes = (db["episode"] ?? []) as Record<string, unknown>[];
    if (cmd === "cost_episode_summary") {
      const eid = String(a.episode_id ?? "").trim();
      if (!eid) return Promise.reject(new Error("episode_id 不能为空"));
      const ep = episodes.find((e) => String(e.id ?? "") === eid);
      const pid = String(ep?.project_id ?? "");
      const budget = pid ? Number(projects.find((p) => String(p.id ?? "") === pid)?.episode_budget ?? 0) : 0;
      return Promise.resolve(summaryJson("episode", eid, tally(jobs, pid, eid), budget) as unknown as T);
    }
    const pid = String(a.project_id ?? "").trim();
    if (!pid) return Promise.reject(new Error("project_id 不能为空"));
    const row = projects.find((p) => String(p.id ?? "") === pid);
    if (!row) return Promise.reject(new Error("项目不存在，可能已被删除"));
    const budget = Number(row.episode_budget ?? 0);
    return Promise.resolve(summaryJson("project", pid, tally(jobs, pid), budget) as unknown as T);
  }

  if (cmd === "cost_budget_get") {
    const pid = String(a.project_id ?? "").trim();
    const row = ((loadMock()["project"] ?? []) as Record<string, unknown>[]).find((p) => String(p.id ?? "") === pid);
    if (!row) return Promise.reject(new Error("项目不存在，可能已被删除"));
    const budget = Number(row.episode_budget ?? 0);
    return Promise.resolve({
      project_id: pid,
      episode_budget: round4(budget),
      unlimited: !(budget > 0),
      label: budgetLabel(budget),
    } as unknown as T);
  }

  if (cmd === "cost_budget_set") {
    const pid = String(a.project_id ?? "").trim();
    const budget = Number(a.episode_budget ?? 0);
    if (!Number.isFinite(budget) || budget < 0) {
      return Promise.reject(new Error("单集预算上限必须是不小于 0 的数字（0 表示不限）"));
    }
    const db = loadMock();
    const rows = (db["project"] ??= []) as Record<string, unknown>[];
    const row = rows.find((p) => String(p.id ?? "") === pid);
    if (!row) return Promise.reject(new Error("项目不存在，可能已被删除"));
    row.episode_budget = budget;
    saveMock(db);
    return Promise.resolve({
      ok: true,
      project_id: pid,
      episode_budget: round4(budget),
      unlimited: !(budget > 0),
      label: budgetLabel(budget),
    } as unknown as T);
  }

  if (cmd === "cost_guard_check") {
    const amount = Number(a.amount ?? 0);
    if (!Number.isFinite(amount) || amount < 0) {
      return Promise.reject(new Error("amount 必须是不小于 0 的数字"));
    }
    const db = loadMock();
    const pid = String(a.project_id ?? "").trim();
    const row = ((db["project"] ?? []) as Record<string, unknown>[]).find((p) => String(p.id ?? "") === pid);
    if (!row) return Promise.reject(new Error("项目不存在，可能已被删除"));
    const budget = Number(row.episode_budget ?? 0);
    const eid = String(a.episode_id ?? "").trim();
    const used = tally((db["job"] ?? []) as Record<string, unknown>[], pid, eid || undefined).cost;
    const unlimited = !(budget > 0);
    const allowed = budgetAllows(budget, used, amount);
    return Promise.resolve({
      allowed,
      unlimited,
      budget: round4(budget),
      used: round4(used),
      amount: round4(amount),
      projected: round4(used + amount),
      remaining: unlimited ? null : round4(budget - used),
      estimate: true,
      reason: unlimited
        ? "未设置单集预算上限，不阻断"
        : allowed
          ? `估算 ¥${amount.toFixed(2)} 未超单集上限 ¥${budget.toFixed(2)}（已用 ¥${used.toFixed(2)}）`
          : `估算费用超单集预算上限：已用 ¥${used.toFixed(2)} + 本次 ¥${amount.toFixed(2)} > 上限 ¥${budget.toFixed(2)}，已阻断执行`,
    } as unknown as T);
  }

  if (cmd === "cost_price_baseline_apply") {
    // 预览模式不写库：别假装落价成功，直接说清「去通道设置里填」
    return Promise.resolve({
      ok: false,
      total: 0,
      changed: 0,
      items: [],
      note: "浏览器预览模式不落库：单价基准请在桌面版应用，或到「设置 - 通道」里手工填写 price_in / price_out",
    } as unknown as T);
  }

  return null;
}
