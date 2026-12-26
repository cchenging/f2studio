/** 美术组产物卡：封面（点大图/翻看本类封面）+ 名称与类型行（从 AssetsView 抽出，逻辑零改动）。 */
import { Maximize2 } from "lucide-react";
import { assetUrl } from "../../../lib/api";
import type { LightboxItem } from "../../../components/ui";
import { fmtTime, isReady, type AssetRow, type Kind } from "../shared";

export function AssetCard({
  r,
  k,
  coverItems,
  onOpen,
  onZoom,
}: {
  r: AssetRow;
  k: Kind;
  coverItems: LightboxItem[];
  onOpen: (id: string, kind: Kind) => void;
  onZoom: (items: LightboxItem[], target?: string) => void;
}) {
            const ready = isReady(r, k);
            const cover = String(r.adopted_path ?? "").trim();
            const nm = String(r.name ?? "").trim() || "未命名";
            return (
              <div
                key={`${k}:${r.id}`}
                title={`${nm} · ${ready ? "就绪" : "缺项"}`}
                className="group flex flex-col overflow-hidden rounded-card bg-white/[0.03] text-left transition-colors duration-300 hover:-translate-y-[3px] hover:bg-white/[0.07]"
              >
                <button
                  type="button"
                  title={cover ? `看大图 · 可左右连续翻看本类全部封面` : "还没有采用图：进详情补图"}
                  onClick={() => {
                    if (!cover) {
                      onOpen(r.id, k);
                      return;
                    }
                    const list: LightboxItem[] = coverItems.length
                      ? coverItems
                      : [
                          {
                            src: assetUrl(cover),
                            caption: `${nm} · ${k === "location" ? "场景参考图" : "道具参考图"}`,
                          },
                        ];
                    onZoom(list, assetUrl(cover));
                  }}
                  className="f2-focus relative block aspect-[16/10] max-h-[148px] w-full shrink-0 cursor-zoom-in overflow-hidden bg-ink-900"
                >
                  {cover ? (
                    <img
                      src={assetUrl(cover)}
                      alt={nm}
                      loading="lazy"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <span className="flex h-full w-full items-center justify-center text-body text-ink-600">
                      未出图
                    </span>
                  )}
                  <span className="absolute left-2.5 top-2 rounded-full bg-black/55 px-2 py-[3px] text-micro leading-tight text-ink-200">
                    {k === "location" ? "场景参考图" : "道具参考图"}
                  </span>
                  {r.photo_count ? (
                    <span className="absolute bottom-2.5 left-2.5 rounded bg-black/55 px-1 py-0.5 text-micro leading-none text-ink-300">
                      {r.photo_count} 张候选
                    </span>
                  ) : null}
                  {/* 状态徽标常显在封面右上（aid cover-badge 位），hover 时换成跳转指示 */}
                  <span className="absolute right-2.5 top-2 flex items-center gap-1 rounded-full bg-black/55 px-2 py-[3px] text-micro leading-tight text-ink-200 transition-opacity group-hover:opacity-0">
                    <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${ready ? "bg-emerald-400" : "bg-ink-600"}`} />
                    {ready ? "就绪" : "缺项"}
                  </span>
                  <span className="absolute right-2.5 top-2 flex h-8 w-8 items-center justify-center rounded-full bg-ink-950/85 text-ink-200 opacity-0 transition-opacity group-hover:opacity-100">
                    <Maximize2 size={15} />
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => onOpen(r.id, k)}
                  title={`${nm} · 打开详情（出图 / 采用 / 提示词）`}
                  className="f2-focus flex h-[68px] flex-col justify-center gap-[6px] px-3 text-left transition-colors hover:bg-white/[0.04]"
                >
                  <span className="truncate text-title font-semibold leading-[1.35] text-ink-100">{nm}</span>
                  <span className="flex items-center gap-2 text-micro leading-none">
                    <span className="shrink-0 text-ink-500">类型: {k === "location" ? "场景" : "道具"}</span>
                    <span className="ml-auto shrink-0 text-ink-500">{fmtTime(r.updated_at ?? r.created_at)}</span>
                  </span>
                </button>
              </div>
            );
}
