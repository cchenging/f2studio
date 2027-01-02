// 图片展示：当前定妆图 / 三视图 / 局部细节 4-6 格，按比例完整展示（contain 不裁切）；真实操作出图、上传、设为参考。
import { useEffect, useState } from "react";
import { ImagePlus, Loader2, Plus, Upload, Wand2 } from "lucide-react";
import { assetUrl } from "../../../../lib/api";
import { Button, Card, Thumb } from "../../../../components/ui";
import type { CastSheetCardProps } from "./types";

export function CastSheetCard(p: CastSheetCardProps) {
  const slots = p.slots.filter((it) => !!it.path);
  const main = slots.find((it) => it.adopted) ?? slots[0] ?? null;
  const mainSrc = main?.path ? assetUrl(main.path) : "";
  const [mainErr, setMainErr] = useState(false);
  useEffect(() => {
    setMainErr(false);
  }, [mainSrc]);
  return (
    <Card id="cast-casting-card" className="space-y-2 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-body font-semibold text-ink-100">图片展示</span>
        <span className="text-micro text-ink-500">
          {main ? `${main.label}${main.adopted ? " · 已采用参考图" : ""}` : "暂无定妆图"}
        </span>
        {p.castingProg ? <span className="text-micro text-ink-500">出图中 {p.castingProg}</span> : null}
      </div>

      {/* 主操作与次级操作放在图片区顶部，打开抽屉一眼可见（真调 asset_sheet_generate / asset_image_generate） */}
      <div className="flex flex-wrap gap-1.5">
        <Button
          size="sm"
          variant="primary"
          disabled={p.castingBusy || p.sheetBusy || !!p.lookBlock}
          title={
            p.lookBlock ||
            `按当前 ${p.viewCount || 3} 个视角出图，使用左栏图片生成设置（模型/参考图/比例/质量/负向）`
          }
          onClick={p.onGenCasting}
        >
          {p.castingBusy ? <Loader2 size={12} className="animate-spin" /> : <Wand2 size={12} />}
          {p.castingBusy ? "出图中…" : "出三视图 / 生成角色图"}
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
        <Button size="sm" variant="ghost" title="从本地挑一张实拍图，直接当正面参考图基准" onClick={p.onUploadStill}>
          <Upload size={12} /> 上传实拍图
        </Button>
        <Button size="sm" variant="ghost" title="补面部特写、服饰细节等更多视角" onClick={p.onOpenViews}>
          <Plus size={12} /> 补视角
        </Button>
      </div>

      {main ? (
        <button
          type="button"
          className="relative flex h-[420px] w-full cursor-zoom-in items-center justify-center overflow-hidden rounded bg-ink-950"
          title="点击放大查看完整图片"
          onClick={() => p.onZoom(mainSrc, `${p.name} · ${main.label}`)}
        >
          {mainSrc.startsWith("mock://") ? (
            <div className="flex flex-col items-center gap-1 text-ember-300/90">
              <span className="text-body font-semibold">{main.label}</span>
              <span className="text-micro text-ink-500">预览占位图</span>
            </div>
          ) : mainErr ? (
            <span className="text-micro text-ink-400">图片加载失败（文件可能已移动）</span>
          ) : (
            <img
              src={mainSrc}
              alt={`${p.name} · ${main.label}`}
              className="h-full w-full object-contain"
              onError={() => setMainErr(true)}
            />
          )}
        </button>
      ) : (
        <div className="flex h-[220px] items-center justify-center rounded border border-dashed border-ink-700 px-4 text-center text-micro leading-5 text-ink-500">
          还没有定妆图：点上方「出三视图 / 生成角色图」，或上传实拍图
        </div>
      )}

      {p.lookBlock ? (
        <p
          id="cast-look-block"
          className="rounded border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-micro leading-5 text-amber-200"
        >
          {p.lookBlock}
        </p>
      ) : null}

      {slots.length > 0 ? (
        <div className="flex gap-2 overflow-x-auto pb-1">
          {slots.map((it) => {
            const src = assetUrl(it.path as string);
            return (
              <div key={it.key} className="w-[84px] shrink-0 space-y-1">
                <Thumb
                  src={src}
                  width={84}
                  height={120}
                  mockLabel={it.label}
                  onExpand={() => p.onZoom(src, `${p.name} · ${it.label}`)}
                />
                <div className="flex items-center gap-1">
                  <span className="truncate text-micro text-ink-500" title={it.label}>{it.label}</span>
                  {it.adopted ? (
                    <span className="ml-auto shrink-0 text-micro text-emerald-400/90">参考图</span>
                  ) : (
                    <button
                      type="button"
                      className="f2-focus ml-auto shrink-0 rounded bg-ink-850 px-1 text-micro text-ink-300 hover:text-emerald-300"
                      title={
                        it.key === "front"
                          ? "把这张设为正面参考图基准（镜头出图带它当参考）"
                          : `把这张采用为${it.label}视角（各视角各留一张，正面基准不变）`
                      }
                      onClick={() => p.onAdopt(it.path as string, it.key)}
                    >
                      {it.key === "front" ? "设为参考图" : "采用"}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : null}
    </Card>
  );
}
