// ① 封面概览：参考图 + 状态 + 视角刻度（P3 拆分自 sections/CastDetailCards.tsx，只移动不改逻辑）。
import { assetUrl } from "../../../../lib/api";
import { cn } from "../../../../lib/utils";
import { Card, Thumb } from "../../../../components/ui";
import type { CoverCardProps } from "./types";

export function CoverCard(p: CoverCardProps) {
  return (
    <Card className="flex gap-3 p-3">
      <div className="relative w-[120px] shrink-0 overflow-hidden rounded-card bg-ink-950" style={{ aspectRatio: "4 / 5" }}>
        <Thumb
          src={p.adoptedPath ? assetUrl(p.adoptedPath) : undefined}
          fill
          rounded="rounded-card"
          className={cn("border-0", !p.adoptedPath && "opacity-0")}
          mockLabel=""
        />
        {!p.adoptedPath ? (
          <div className="absolute inset-0 flex items-center justify-center rounded-card border border-dashed border-white/12 px-2 text-center text-micro text-ink-600">
            还没有参考图
          </div>
        ) : null}
      </div>
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex items-center gap-1.5">
          <span className="text-body font-semibold text-ink-100">{p.adoptedPath ? "已采用参考图" : "未采用参考图"}</span>
          <span className={cn("h-1.5 w-1.5 rounded-full", p.adoptedPath ? "bg-emerald-400" : "bg-amber-400")} />
        </div>
        <p className="text-micro leading-5 text-ink-500">
          {p.role.trim() || "未填定位"} · {p.viewN}/{p.viewM} 视角有图 · 提示词 {p.anchorReady ? "已填" : "未填"}
          {typeof p.lookFilled === "number" ? (
            <>
              {" · "}
              <span className={p.lookFilled >= (p.lookTotal ?? 6) ? "text-emerald-300" : "text-amber-300"}>
                造型 {p.lookFilled}/{p.lookTotal ?? 6}
              </span>
            </>
          ) : null}
        </p>
        <div className="flex items-center gap-1">
          {Array.from({ length: p.viewM }).map((_, i) => (
            <span key={i} className={cn("h-1 w-1 rounded-full", i < p.viewN ? "bg-ink-200" : "bg-white/[0.14]")} />
          ))}
        </div>
      </div>
    </Card>
  );
}