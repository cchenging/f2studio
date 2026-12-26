import { assetUrl } from "../../../lib/api";
import { cn } from "../../../lib/utils";

/** 参考集预览：用本集第一张用到该角色的镜头做代表，点缩略图看大图。 */
export function RefPreview({ refPrev, setZoom }: { refPrev: any; setZoom: any }) {
  return (
    <>
              {refPrev ? (
                <div className="rounded border border-ink-700 bg-ink-900/40 px-2 py-1.5 text-micro">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-micro text-ink-500">参考集预览（代表镜头）</span>
                    <span
                      className={cn(
                        "rounded border px-1.5 py-0.5 text-micro",
                        refPrev.can_go ? "border-emerald-900/60 text-emerald-400/90" : "border-amber-900/70 text-amber-400",
                      )}
                    >
                      {refPrev.can_go ? `可出正式图 · ${refPrev.paths.length} 张` : "参考集为空"}
                    </span>
                    {refPrev.block_reason ? <span className="text-amber-400">{refPrev.block_reason}</span> : null}
                  </div>
                  {refPrev.paths.length > 0 ? (
                    <div className="mt-1 flex flex-wrap gap-1">
                      {refPrev.paths.map((p: any, i: any) => (
                        <button
                          key={`${p}-${i}`}
                          type="button"
                          className="h-12 w-12 overflow-hidden rounded border border-ink-700 hover:border-ink-500"
                          onClick={() => {
                            // 参考集整组进 Lightbox，点哪张定位哪张，可左右翻
                            const list = refPrev.paths
                              .map((p2: any, j: number) => ({ src: assetUrl(p2), caption: refPrev.labels[j] ?? "参考图" }))
                              .filter((x: any) => x.src);
                            const at = list.findIndex((x: any) => x.src === assetUrl(p));
                            setZoom({ items: list, index: at >= 0 ? at : 0 });
                          }}
                          title={refPrev.labels[i] ?? ""}
                        >
                          <img src={assetUrl(p)} alt="" className="h-full w-full object-cover" />
                        </button>
                      ))}
                    </div>
                  ) : null}
                  {refPrev.dropped.length > 0 ? (
                    <div className="mt-1 text-micro leading-4 text-amber-400/90">
                      被丢弃：{refPrev.dropped.join("；")}
                    </div>
                  ) : null}
                </div>
              ) : null}
    </>
  );
}
