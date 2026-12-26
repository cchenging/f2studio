// 定妆（三视图）：出图/追加参考图/补视角/上传实拍图 + 槽位采用（P3 拆分自 sections/CastDetailCards.tsx，只移动不改逻辑）。
import { ImagePlus, Loader2, Plus, Upload, Wand2 } from "lucide-react";
import { assetUrl } from "../../../../lib/api";
import { Badge, Button, Card, Thumb } from "../../../../components/ui";
import { SubmitForecast } from "../../../../components/SubmitForecast";
import { ACTIONS } from "../../../../lib/actions";
import type { CastSheetCardProps } from "./types";

export function CastSheetCard(p: CastSheetCardProps) {
  const n = p.slots.filter((it) => !!it.path).length;
  return (
    <Card id="cast-casting-card" className="space-y-2 p-3">
      <div className="flex flex-wrap items-center gap-2 pb-2">
        <span className="text-body font-semibold text-ink-100">参考图</span>
        <Badge tone={p.adopted ? "ok" : "warn"}>{p.adopted ? "已采用参考图" : "未采用参考图"}</Badge>
        <span className="text-micro text-ink-600">按提示词出多视角，挑一张当基准</span>
        {p.castingProg ? <span className="text-micro text-ink-500">出图中 {p.castingProg}</span> : null}
      </div>
      {p.lookBlock ? (
        <p
          id="cast-look-block"
          className="rounded border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-micro leading-5 text-amber-200"
        >
          {p.lookBlock}
        </p>
      ) : null}
      <SubmitForecast
        kind="image"
        tasks={p.castingBusy ? null : p.viewCount || 3}
        unit="张"
        note={`按当前 ${p.viewCount || 3} 个视角各出一张；视角数量与名字在「补视角」里改`}
      />
      <div className="flex flex-wrap gap-1.5">
        <Button
          size="sm"
          variant="primary"
          disabled={p.castingBusy || p.sheetBusy || !!p.lookBlock}
          title={
            p.lookBlock ||
            `按当前 ${p.viewCount || 3} 个视角逐张出图，正面图自动成为参考图基准（视角数量可在「补视角」里改）`
          }
          onClick={p.onGenCasting}
        >
          {p.castingBusy ? <Loader2 size={12} className="animate-spin" /> : <Wand2 size={12} />}
          {p.castingBusy ? "出图中…" : ACTIONS.cast.label}
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={p.refBusy || !!p.lookBlock}
          title={p.lookBlock || "按现有提示词追加一张参考图（不出三视图）"}
          onClick={p.onGenRef}
        >
          {p.refBusy ? <Loader2 size={12} className="animate-spin" /> : <ImagePlus size={12} />} 追加参考图
        </Button>
        <Button size="sm" variant="ghost" title="补面部特写、服饰细节等更多视角" onClick={p.onOpenViews}>
          补视角
        </Button>
        <Button size="sm" variant="ghost" title="从本地挑一张实拍图，直接当正面参考图基准" onClick={p.onUploadStill}>
          <Upload size={12} /> 上传实拍图
        </Button>
      </div>
      <div className="flex flex-wrap gap-2">
        {n === 0 ? (
          <p className="text-micro leading-5 text-ink-500">还没有参考图：先点「{ACTIONS.cast.label}」，出完在这里选一张当参考图。</p>
        ) : (
          p.slots.map((it) =>
            it.path ? (
              <div key={it.key} className="w-[92px] space-y-1">
                <Thumb
                  src={assetUrl(it.path)}
                  width={92}
                  height={132}
                  mockLabel={it.label}
                  onExpand={() => p.onZoom(assetUrl(it.path as string), `${p.name} · ${it.label}`)}
                />
                <div className="flex items-center gap-1">
                  <span className="text-micro text-ink-500">{it.label}</span>
                  {it.refMode === "edits" ? (
                    <span className="text-micro text-emerald-400/80" title={`出图时带了参考图：${it.refFrom || "参考图"}`}>
                      锁基准
                    </span>
                  ) : it.refMode === "text_only" && it.key !== "front" ? (
                    <span className="text-micro text-ink-500" title="该视角按提示词文字出图，人物外观由角色描述硬约束锁定">
                      {ACTIONS.genImage.label}
                    </span>
                  ) : null}
                  {it.adopted ? (
                    <span className="ml-auto text-micro text-emerald-400/90">采用</span>
                  ) : (
                    <button
                      type="button"
                      className="f2-focus ml-auto rounded px-1 text-micro text-ink-300 hover:text-emerald-300 bg-ink-850"
                      title={
                        it.key === "front"
                          ? "把这张设为正面参考图基准（镜头出图带它当参考）"
                          : `把这张采用为${it.label}视角（各视角各留一张，正面基准不变）`
                      }
                      onClick={() => p.onAdopt(it.path as string, it.photoId)}
                    >
                      {it.key === "front" ? "设为参考图" : "采用此视角"}
                    </button>
                  )}
                </div>
              </div>
            ) : null,
          )
        )}
        <button
          type="button"
          className="flex h-[132px] w-[92px] flex-col items-center justify-center gap-1 rounded text-ink-500 transition hover:text-ink-300 bg-ink-850"
          onClick={p.onOpenViews}
        >
          <Plus size={14} />
          <span className="text-micro">补视角</span>
        </button>
      </div>
    </Card>
  );
}