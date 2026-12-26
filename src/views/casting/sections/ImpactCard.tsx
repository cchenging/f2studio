// 抽屉·参考图影响面：这一版参考图有没有真的进到出场镜头的图里。
// P3 拆分自 views/CastingView.tsx，只移动不改逻辑。
import { Loader2, Wand2 } from "lucide-react";
import { type CastingImpact } from "../../../lib/api";
import { cn } from "../../../lib/utils";
import { Badge, Button, Card } from "../../../components/ui";

export type ImpactCardProps = {
  impact: CastingImpact | null;
  impactBusy: boolean;
  impactErr: string;
  regenBusy: boolean;
  regenProg: string;
  onRecalc: () => void;
  onRegen: () => void;
};

export function ImpactCard(p: ImpactCardProps) {
  const impact = p.impact;
  const behind = impact ? impact.counts.stale + impact.counts.no_image : 0;
  return (
    <Card className="space-y-2 p-3">
      <div className="flex flex-wrap items-center gap-2 pb-2">
        <span className="text-body font-semibold text-ink-100">参考图影响面</span>
        <span className="text-micro text-ink-500">
          这一版参考图换过以后，出场镜头的图有没有跟上（当前图片通道只走文字出图，一致性靠提示词锁死外观）
        </span>
        {p.impactBusy ? <Loader2 size={13} className="animate-spin text-ink-500" /> : null}
        <div className="ml-auto flex items-center gap-1.5">
          <Button variant="ghost" onClick={p.onRecalc} disabled={p.impactBusy || !impact}>
            重算
          </Button>
          {behind > 0 ? (
            <Button variant="primary" onClick={p.onRegen} disabled={p.regenBusy}>
              {p.regenBusy ? <Loader2 size={13} className="animate-spin" /> : <Wand2 size={13} />}
              {p.regenBusy ? `重出中 ${p.regenProg}` : `重出落后 ${behind} 镜`}
            </Button>
          ) : null}
        </div>
      </div>

      {p.impactErr ? (
        <p className="text-micro leading-5 text-amber-400">影响面读取失败：{p.impactErr}</p>
      ) : !impact ? (
        <p className="text-micro leading-5 text-ink-500">
          {p.impactBusy ? "正在统计出场镜头…" : "这个角色还没有可统计的出场镜头。"}
        </p>
      ) : (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge tone="neutral">出场 {impact.counts.total} 镜</Badge>
            <Badge tone="ok">已跟上 {impact.counts.ok}</Badge>
            {impact.counts.text > 0 ? <Badge tone="neutral">文字锚定 {impact.counts.text}</Badge> : null}
            {impact.counts.stale > 0 ? <Badge tone="warn">落后 {impact.counts.stale}</Badge> : null}
            {impact.counts.no_image > 0 ? <Badge tone="warn">还没图 {impact.counts.no_image}</Badge> : null}
            {impact.counts.unknown > 0 ? <Badge tone="neutral">拿不准 {impact.counts.unknown}</Badge> : null}
          </div>
          {impact.counts.text > 0 ? (
            <p className="text-micro leading-5 text-ink-500">
              「文字锚定」= 这些镜头的图是纯文生图出的：通道不支持参考图，人物一致性由提示词里的外观硬约束保证。
              只要参考图没再改，就不必重出。
            </p>
          ) : null}
          {behind === 0 && impact.counts.unknown === 0 ? (
            <p className="text-micro leading-5 text-emerald-400/90">
              {impact.counts.text > 0
                ? "出场镜头都已按这一版参考图出图，人物外观已用提示词锁住，不需要重出。"
                : "出场镜头都已按这一版参考图出图，不需要重出。"}
            </p>
          ) : null}
          {behind === 0 && impact.counts.unknown > 0 ? (
            <p className="text-micro leading-5 text-ink-500">
              没有确认落后的镜头；「拿不准」是缺埋点的老图，看不出来就别重出，重出会覆盖现有图。
            </p>
          ) : null}
          {[...impact.shots.filter((s) => s.status === "stale" || s.status === "no_image")].length > 0 ? (
            <div className="max-h-[188px] space-y-1 overflow-auto pr-1">
              {impact.shots
                .filter((s) => s.status === "stale" || s.status === "no_image")
                .map((s) => (
                  <div key={s.shot_id} className="flex items-start gap-2 rounded px-2 py-1 bg-ink-850">
                    <span className="shrink-0 text-micro text-ink-400">
                      {s.episode_index}·{s.index_no ?? "?"}镜
                    </span>
                    <span className="min-w-0 flex-1 truncate text-micro text-ink-300" title={s.description}>
                      {String(s.description ?? "").trim() || "（无描述）"}
                    </span>
                    <span
                      className={cn("shrink-0 text-micro", s.status === "stale" ? "text-amber-400" : "text-ink-500")}
                      title={s.reason}
                    >
                      {s.status === "stale" ? "落后" : "还没图"}
                    </span>
                  </div>
                ))}
            </div>
          ) : null}
          {impact.counts.unknown > 0 && impact.shots.some((s) => s.status === "unknown") ? (
            <details className="rounded px-2 py-1 bg-ink-850">
              <summary className="cursor-pointer text-micro text-ink-500">
                拿不准的 {impact.counts.unknown} 镜（缺埋点，需人工看）
              </summary>
              <div className="mt-1 max-h-[140px] space-y-1 overflow-auto pr-1">
                {impact.shots
                  .filter((s) => s.status === "unknown")
                  .map((s) => (
                    <div key={s.shot_id} className="flex items-start gap-2">
                      <span className="shrink-0 text-micro text-ink-500">
                        {s.episode_index}·{s.index_no ?? "?"}镜
                      </span>
                      <span className="min-w-0 flex-1 truncate text-micro text-ink-400" title={s.description}>
                        {String(s.description ?? "").trim() || "（无描述）"}
                      </span>
                    </div>
                  ))}
              </div>
            </details>
          ) : null}
        </div>
      )}
    </Card>
  );
}