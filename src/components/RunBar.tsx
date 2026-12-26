import { barPct, etaOfJob, etaSuffix, fmtDur, jobElapsedSec, type JobRow } from "../lib/jobctx";
import { cn } from "../lib/utils";

/**
 * 运行中细条：卡片下方那条 2px 的发丝条 + 秒级耗时 + 预计还需。
 *
 * 口径固定在 jobctx / eta：
 * - 排队：条子停在 0，文字「排队中」；
 * - 跑着且有同类历史均值：条子按已用/均值走，封顶 96%，文字给「还需 X」估算；
 * - 跑着但没有历史：不定量呼吸条，不编长度、不编时间。
 * 细条本身不写百分比数字，完成即整条消失（所以永远看不到 100%）。
 */
export function RunBar({
  job,
  avgSec,
  now,
  className,
  verb = "出图中",
  showText = true,
}: {
  job: JobRow | null;
  avgSec?: Record<string, number>;
  now?: number;
  className?: string;
  /** 文字前缀：出图中 / 生成中 / 配音中 */
  verb?: string;
  /** 调用方已经把秒级文字放在别处时关掉，避免同一行说两遍 */
  showText?: boolean;
}) {
  if (!job) return null;
  const at = now && now > 0 ? now : Date.now();
  const st = String(job.status ?? "");
  const running = st === "running";
  const pct = barPct(job, avgSec ?? {}, at);
  const sec = jobElapsedSec(job, at);
  const eta = etaOfJob(job, avgSec ?? {}, at);
  const text = running
    ? sec === null
      ? verb
      : `${verb} · ${fmtDur(sec)}${etaSuffix(eta)}`
    : eta.sec != null
      ? `排队中 · 约 ${fmtDur(eta.sec)}`
      : "排队中";
  return (
    <div className={cn("space-y-1", className)}>
      {/* 细条只画宽度，不写数字；用 scaleX 走 transform，不动 layout 属性 */}
      <div className="relative h-[2px] w-full overflow-hidden rounded-full bg-white/10">
        <div
          className={cn(
            "absolute inset-y-0 left-0 w-full origin-left rounded-full",
            pct === null
              ? "bg-ink-400/70"
              : "bg-ink-100/80 transition-transform duration-700 ease-linear",
          )}
          style={pct === null ? { transform: "scaleX(0.28)" } : { transform: `scaleX(${pct / 100})` }}
        />
      </div>
      <div className="flex items-center gap-1 text-micro leading-none text-ink-400 tabular-nums">
        {showText ? <span className="truncate">{text}</span> : null}
      </div>
    </div>
  );
}