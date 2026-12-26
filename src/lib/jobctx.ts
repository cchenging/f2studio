import { useEffect, useState } from "react";
import { api, assetUrl } from "./api";
import { etaOfJob, type JobEta } from "./eta";

export { etaOfJob, etaSuffix, etaText, estimatePct, fmtDur, etaSec } from "./eta";
export type { JobEta } from "./eta";

/**
 * job 表行在前端的公共口径（消息中心 / 人物卡 / 资产卡 / 镜头卡共用一份）。
 *
 * 三件事只在这里算，页面不再各写一套：
 *  1) **耗时**：起止都取真实时间戳，秒级；跑起来就用「现在 - 开始」逐秒走。
 *  2) **进度与 ETA**：job 表没有上游进度字段；细条只画宽度（同类历史平均耗时折算，封顶 96%），
 *     G-11 起按同类历史均值给「约 X%」与「预计还需」估算（eta.ts 统一口径，执行中封顶 95%），
 *     没有历史就不给数字。
 *  3) **归属文字**：项目 / 集 / 镜 / 人物名全部取后端 enrich 过的 ctx_* 字段，
 *     取不到就写「—」，不猜。
 */
export type JobRow = Record<string, unknown>;

export const JOB_ACTIVE = new Set(["queued", "running"]);
export const JOB_PENDING = new Set(["action_required", "awaiting_review", "pending"]);
export const JOB_DONE = new Set(["completed"]);

const iso = (v: unknown) => {
  const t = Date.parse(String(v ?? ""));
  return Number.isFinite(t) ? t : 0;
};

/** 排序键：结束 > 开始 > 创建 */
export function jobTs(r: JobRow): number {
  return iso(r.finished_at) || iso(r.started_at) || iso(r.created_at);
}

/** 耗时（秒）：完成的按起止算，跑着的按「现在 - 开始」算，没开始返回 null */
export function jobElapsedSec(r: JobRow, now: number = Date.now()): number | null {
  const st = String(r.status ?? "");
  if (!JOB_ACTIVE.has(st) && !JOB_DONE.has(st) && st !== "failed") return null;
  const a = iso(r.started_at) || (st === "queued" ? 0 : iso(r.created_at));
  if (!a) return null;
  const b = iso(r.finished_at) || (JOB_DONE.has(st) || st === "failed" ? 0 : now);
  if (!b || b < a) return null;
  return Math.max(0, Math.round((b - a) / 1000));
}

/** 单条任务的估算 ETA / 百分比（委托 eta.ts；avgSec 为按 kind 的历史均值） */
export function jobEta(r: JobRow, avgSec: Record<string, number>, now: number = Date.now()): JobEta {
  return etaOfJob(r, avgSec, now);
}

/** 同类任务的历史平均耗时（只用真正跑完、起止齐全的行） */
export function avgSecByKind(rows: JobRow[]): Record<string, number> {
  const acc: Record<string, { sum: number; n: number }> = {};
  for (const r of rows) {
    if (!JOB_DONE.has(String(r.status ?? ""))) continue;
    const a = iso(r.started_at) || iso(r.created_at);
    const b = iso(r.finished_at);
    if (!a || !b || b <= a) continue;
    const k = String(r.kind ?? "");
    const slot = (acc[k] ??= { sum: 0, n: 0 });
    slot.sum += b - a;
    slot.n += 1;
  }
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(acc)) out[k] = v.sum / v.n / 1000;
  return out;
}

/**
 * 细条宽度百分比：仅用于「画多长」，不用于显示数字。
 * 有同类均值 → 已用/均值，封顶 96；没有均值 → null（调用方画不定量呼吸条）。
 */
export function barPct(r: JobRow, avgSec: Record<string, number>, now: number = Date.now()): number | null {
  const st = String(r.status ?? "");
  if (st === "queued") return 0;
  if (!JOB_ACTIVE.has(st)) return null;
  const a = iso(r.started_at) || iso(r.created_at);
  const mean = avgSec[String(r.kind ?? "")];
  if (!a || !mean || mean <= 0) return null;
  const used = Math.max(0, (now - a) / 1000);
  return Math.min(96, Math.max(3, Math.round((used / mean) * 100)));
}

/** 归属行：只管「哪个项目 · 哪一集」，目标由 targetLine 单独一行说，不重复 */
export function ctxPath(r: JobRow): string {
  const parts: string[] = [];
  const proj = String(r.ctx_project ?? "").trim();
  const ep = String(r.ctx_episode ?? "").trim();
  const no = Number(r.ctx_episode_no ?? 0);
  if (proj) parts.push(proj);
  if (ep) parts.push(no > 0 ? `第${no}集 ${ep}` : ep);
  return parts.join(" · ");
}

/** 「项目 · 第2集 麻辣烫闯剑仙洞 · 第4镜」，缺项自动省掉；全缺给空串 */
export function ctxLine(r: JobRow): string {
  const parts: string[] = [];
  const proj = String(r.ctx_project ?? "").trim();
  const ep = String(r.ctx_episode ?? "").trim();
  const no = Number(r.ctx_episode_no ?? 0);
  if (proj) parts.push(proj);
  if (ep) parts.push(no > 0 ? `第${no}集 ${ep}` : ep);
  const target = String(r.ctx_target ?? "").trim();
  const kind = String(r.ctx_target_kind ?? "").trim();
  if (target) parts.push(kind === "镜头" ? target : target);
  else if (kind === "整集") parts.push("整集");
  return parts.join(" · ");
}

/** 目标那一行的主标题：人物 / 场景 / 道具 / 第4镜 / 整集合成 */
export function targetLine(r: JobRow): string {
  const target = String(r.ctx_target ?? "").trim();
  const kind = String(r.ctx_target_kind ?? "").trim();
  if (!target) return kind || "";
  return kind && kind !== "镜头" && kind !== "整集" ? `${kind} · ${target}` : target;
}

/** 缩略图地址（后端已挑好：本次产物，或该镜的静帧） */
export function thumbUrl(r: JobRow): string | null {
  const p = String(r.ctx_thumb ?? "").trim();
  return p ? assetUrl(p) : null;
}

/** 轮询一份任务快照；页面隐藏时停摆，回来自动续上 */
export function useJobFeed(intervalMs = 6000, enabled = true): JobRow[] {
  const [rows, setRows] = useState<JobRow[]>([]);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const load = async () => {
      if (document.hidden) return;
      try {
        const r = await api.taskList(undefined, 200);
        if (alive) setRows(Array.isArray(r) ? (r as JobRow[]) : []);
      } catch {
        /* 取不到就保持上一份快照，不打扰 */
      }
    };
    void load();
    const t = window.setInterval(() => void load(), intervalMs);
    const onVis = () => {
      if (!document.hidden) void load();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      alive = false;
      window.clearInterval(t);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [intervalMs, enabled]);
  return rows;
}

/** 每秒走一次的「现在」：跑着的耗时和细条要真的往上走 */
export function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [active]);
  return now;
}

/** 某个镜头 / 某个人物当前在跑的任务（同目标多个时取最新那条） */
export function runningJobFor(
  rows: JobRow[],
  key: { shotId?: string; assetId?: string; kinds?: string[] },
): JobRow | null {
  let best: JobRow | null = null;
  let bestTs = 0;
  for (const r of rows) {
    const st = String(r.status ?? "");
    if (!JOB_ACTIVE.has(st)) continue;
    if (key.kinds && !key.kinds.includes(String(r.kind ?? ""))) continue;
    const hitShot = key.shotId && [r.scope_shot_id, r.shot_id].some((v) => String(v ?? "") === key.shotId);
    const hitAsset = key.assetId && [r.scope_asset_id, r.asset_id].some((v) => String(v ?? "") === key.assetId);
    if (!hitShot && !hitAsset) continue;
    const ts = iso(r.started_at) || iso(r.created_at);
    if (ts >= bestTs) {
      best = r;
      bestTs = ts;
    }
  }
  return best;
}