/** T2-1 体检条：正文 / 提示词 / 定妆 / 合成四个节点，unknown 必须显示「未知 · 需确认」，不许写「正常」。 */
import { ChevronDown, Loader2, RefreshCw } from "lucide-react";
import { Button } from "../../ui";
import { cn } from "../../../lib/utils";
import { HealthCenter } from "../../health/HealthCenter";

/**
 * 节点 → 该节点下要看的统一体检词（lib/health/tokens.ts 的 code）。
 * 只有这四段与词表的对应关系写在这里，具体词形与文案全部来自体检中心。
 */
const SEG_CODES: Record<string, string[]> = {
  content: ["stale_image"],
  anchor: [],
  casting: ["unbound", "no_ref", "draft_image"],
  compose: ["stale_image", "draft_image", "no_video", "no_voice"],
};

export function HealthBar({
  shots,
  health,
  healthBusy,
  healthOpen,
  setHealthOpen,
  setGateNonce,
  healthSegments,
  healthStateText,
  healthItems,
  castMissing,
  stale,
}: {
  shots: any;
  health: any;
  healthBusy: any;
  healthOpen: any;
  setHealthOpen: any;
  setGateNonce: any;
  healthSegments: any;
  healthStateText: any;
  /** 本集统一体检清单（lib/health/report.ts），展开区按节点过滤后由体检中心渲染 */
  healthItems?: any[];
  castMissing: any;
  stale: any;
}) {
  return (
    <>
  {/* T2-1 体检条：正文 / 提示词 / 定妆 / 合成。unknown 必须显示「未知 · 需确认」，不许写「正常」 */}
  <div className="rounded-md border border-ink-800 bg-ink-950/40 px-2 py-1.5">
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="mr-1 text-micro font-medium tracking-wider text-ink-500">素材检查</span>
      {healthSegments().map((seg: any) => {
        const open = healthOpen === seg.key;
        const plainState = seg.state === "fresh" ? "已就绪" : seg.state === "stale" ? "需更新" : "无法自动判断";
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
            className={cn("f2-focus flex items-center gap-1.5 rounded border px-2 py-1 text-micro", tone)}
            title={seg.detail}
            onClick={() => setHealthOpen(open ? "" : seg.key)}
          >
            <span className="text-ink-200">{seg.label}</span>
            <span>{plainState}</span>
            {seg.state === "stale" ? <span className="text-micro">（点开看原因）</span> : null}
            <ChevronDown size={11} className={open ? "rotate-180 transition-transform" : "transition-transform"} />
          </button>
        );
      })}
      <Button
        size="sm"
        variant="ghost"
        className="ml-auto h-6 px-1.5 text-micro"
        disabled={healthBusy}
        onClick={() => setGateNonce((n: any) => n + 1)}
        title="重新计算本集逐节点过期状态（写库操作后也可用）"
      >
        {healthBusy ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />} 刷新
      </Button>
    </div>
    {healthOpen ? (
      <div className="mt-1.5 space-y-1 border-t border-ink-800 pt-1.5 text-micro leading-5">
        {(() => {
          const seg = healthSegments().find((x: any) => x.key === healthOpen);
          if (!seg) return null;
          return (
            <>
              <div className="text-ink-300">
                {seg.label}：{seg.state === "fresh" ? "已就绪" : seg.state === "stale" ? "需更新" : "无法自动判断"}
              </div>
              <div className="break-words text-ink-500">{seg.detail}</div>
              {/* 统一体检中心：同一份清单、同一套词，展开即可看到「谁、为什么、怎么修」 */}
              {(() => {
                const codes = SEG_CODES[seg.key] ?? [];
                const rows = (healthItems ?? []).filter((it: any) => codes.includes(String(it?.code ?? "")));
                if (rows.length === 0) return null;
                return <HealthCenter items={rows} title={`${seg.label} · 逐项`} className="bg-ink-950/20" />;
              })()}
              {seg.key === "casting" && castMissing.length > 0 ? (
                <Button
                  size="sm"
                  variant="outline"
                  className="mt-1"
                  onClick={() => window.dispatchEvent(new CustomEvent("f2-goto", { detail: "assets" }))}
                >
                  去角色与场景
                </Button>
              ) : null}
              {health ? (
                <div className="text-micro text-ink-600">
                  报告时间 {health.checked_at} · 新鲜 {health.summary.fresh} / 过期 {health.summary.stale} / 未知{" "}
                  {health.summary.unknown}（节点：setting → outline → script → shots → images → videos → compose）
                </div>
              ) : (
                <div className="text-micro text-ink-600">
                  没取到过期报告：所有节点按「未知 · 需确认」显示，不代表一致
                </div>
              )}
            </>
          );
        })()}
      </div>
    ) : null}
  </div>
    </>
  );
}
