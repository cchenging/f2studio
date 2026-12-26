/**
 * G-11 一键成片的「步骤总数 + 已完成数」进度与 ETA（纯逻辑，可单测）。
 *
 * 口径：
 *  - 单位按自然个计数（拆一镜 / 回填一条 / 出一张图 / 生一条视频），
 *    进度百分比与 ETA 再按「每单位预计耗时（秒）」折算。
 *  - 总步数先按确认卡上的预案值（hint）给，进入每个阶段时用实际目标数校正（plan）。
 *  - 执行中封顶 99%，全部单位完成后才到 100%；没有可估的总量时 percent=null。
 *  - 权重已用真实样本标定（2026-12-25），样本与来源见 UNIT_WEIGHT 注释；
 *    剩余时间 = 剩余权重（秒），不再用「已耗/已完成」的当前吞吐外推，
 *    避免等待用户确认、拆镜模型调用等非单位耗时把剩余时间放大。
 */
import { fmtDur } from "../eta";

export type UnitKind = "split" | "rebind" | "cast" | "image" | "video";

/**
 * 各步骤的单位预计耗时（秒/单位），由真实样本标定（2026-12-25）：
 *  - image：313 条已完成出图任务（job 表 started_at→finished_at）均值 31.68s / 中位 30.89s；
 *  - video：7 条已完成生视频任务均值 60.11s / 中位 53.34s；
 *  - split / rebind：各是一次镜头 upsert，桌面端真实 IPC 实测 20 次均值 1.69ms（中位 1.2ms），取 0.002s；
 *  - cast：未采集到真实文本判定耗时（job 表不记录文本调用，日志也无耗时字段），
 *    暂保留保守估算值 10s，等有真实样本再替换。
 */
export const UNIT_WEIGHT: Record<UnitKind, number> = {
  split: 0.002,
  rebind: 0.002,
  cast: 10,
  image: 31.7,
  video: 60.1,
};

export interface ProgressHint {
  /** 预计拆出镜数 */
  split?: number;
  /** 需要回填关联的条数 */
  rebind?: number;
  /** 是否存在模型判定清单这一步 */
  cast?: boolean;
  /** 需要出图的镜数 */
  images?: number;
  /** 需要生视频的镜数 */
  videos?: number;
}

export interface OneTakeProgress {
  /** 已完成单位数（自然个） */
  doneSteps: number;
  /** 总单位数（自然个） */
  totalSteps: number;
  /** 0-100 整数百分比；还没有总量时为 null */
  percent: number | null;
  /** 已耗时毫秒 */
  elapsedMs: number;
  /** 预计还需毫秒：剩余权重（秒）×1000；还没有总量时为 null */
  etaMs: number | null;
  /** 当前步骤文案 */
  label: string;
  /** 执行已失败或手动停止：不再显示剩余耗时估算（避免报错后还挂着「预计还需」） */
  halted?: boolean;
}

const hintUnits = (h?: ProgressHint): Partial<Record<UnitKind, number>> => {
  if (!h) return {};
  return {
    split: Math.max(0, Number(h.split ?? 0)),
    rebind: Math.max(0, Number(h.rebind ?? 0)),
    cast: h.cast ? 1 : 0,
    image: Math.max(0, Number(h.images ?? 0)),
    video: Math.max(0, Number(h.videos ?? 0)),
  };
};

export class OneTakeTracker {
  private startedAt: number;
  private planned: Partial<Record<UnitKind, number>> = {};
  private doneBy: Partial<Record<UnitKind, number>> = {};
  private totalW = 0;
  private totalN = 0;
  private doneW = 0;
  private doneN = 0;
  private label = "准备中…";

  constructor(hint?: ProgressHint, startedAt: number = Date.now()) {
    this.startedAt = startedAt;
    const h = hintUnits(hint);
    for (const k of Object.keys(h) as UnitKind[]) this.plan(k, h[k] ?? 0);
  }

  /** 设定某步骤的目标数量（可反复校正；只调整总量，不改变已完成数） */
  plan(kind: UnitKind, count: number) {
    const next = Math.max(0, Number.isFinite(count) ? Math.floor(count) : 0);
    const prev = this.planned[kind] ?? 0;
    const delta = next - prev;
    this.planned[kind] = next;
    this.totalN += delta;
    this.totalW += delta * UNIT_WEIGHT[kind];
  }

  /** 完成一个单位 */
  done(kind: UnitKind, n: number = 1) {
    if (!(n > 0)) return;
    this.doneBy[kind] = (this.doneBy[kind] ?? 0) + n;
    this.doneN += n;
    this.doneW += n * UNIT_WEIGHT[kind];
  }

  setLabel(label: string) {
    this.label = label;
  }

  snapshot(now: number = Date.now()): OneTakeProgress {
    const elapsedMs = Math.max(0, now - this.startedAt);
    let percent: number | null = null;
    if (this.totalW > 0) {
      if (this.doneW >= this.totalW) percent = 100;
      else percent = Math.min(99, Math.max(0, Math.round((this.doneW / this.totalW) * 100)));
    }
    let etaMs: number | null = null;
    const remainingW = this.totalW - this.doneW;
    // 权重已标定为秒/单位：剩余预计耗时就是剩余权重（不含尚未完成单位之外的等待，如用户确认）
    if (this.totalW > 0) etaMs = Math.max(0, Math.round(remainingW * 1000));
    return {
      doneSteps: this.doneN,
      totalSteps: Math.max(this.totalN, this.doneN),
      percent,
      elapsedMs,
      etaMs,
      label: this.label,
    };
  }
}

/** 进度行文案：已完成 x/y 步 · N% · 预计还需 T（或「估算剩余中」/「已中止」） */
export function progressLine(p: OneTakeProgress): string {
  const parts: string[] = [];
  if (p.totalSteps > 0) parts.push(`已完成 ${p.doneSteps}/${p.totalSteps} 步`);
  if (p.percent !== null) parts.push(`${p.percent}%`);
  if (p.halted) parts.push("已中止");
  else if (p.etaMs !== null && p.etaMs > 0) parts.push(`预计还需 ${fmtDur(Math.max(1, Math.ceil(p.etaMs / 1000)))}`);
  else if (p.percent !== null && p.percent < 100) parts.push("估算剩余中");
  return parts.join(" · ");
}
