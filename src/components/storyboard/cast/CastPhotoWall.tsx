import { assetUrl } from "../../../lib/api";
import { cn } from "../../../lib/utils";

/** 角色照片墙：单击选中待定妆的图，双击看大图。 */
export function CastPhotoWall({
  photos,
  picked,
  charId,
  charName,
  setCastPick,
  setCastNote,
  setZoom,
}: {
  photos: any;
  picked: any;
  charId: any;
  charName: any;
  setCastPick: any;
  setCastNote: any;
  setZoom: any;
}) {
  return (
    <>
              {photos.length > 0 ? (
                <div className="flex flex-wrap gap-1">
                  {photos.map((p: any) => {
                    const path = String(p.path ?? "");
                    const adopted = Number(p.adopted ?? 0) === 1;
                    return (
                      <button
                        key={String(p.id ?? path)}
                        type="button"
                        className={cn(
                          "relative h-16 w-16 overflow-hidden rounded border",
                          picked === path ? "border-emerald-500 ring-1 ring-emerald-500" : "border-ink-700 hover:border-ink-500",
                        )}
                        title={`${String(p.name ?? p.view_key ?? "照片")}${adopted ? " · 当前参考图" : ""}｜单击选中，双击看大图`}
                        onClick={() => {
                          setCastPick((m: any) => ({ ...m, [charId]: path }));
                          setCastNote(`已选中「${charName}」的这张（${path.split(/[\\/]/).pop()}），点「设为参考图」生效`);
                        }}
                        onDoubleClick={() => {
                          // 整面墙一起进 Lightbox：双击哪张就定位到哪张，左右可翻
                          const list = photos
                            .map((x: any) => {
                              const p2 = String(x.path ?? "");
                              return {
                                src: assetUrl(p2),
                                caption: `${charName} · ${String(x.name ?? x.view_key ?? "参考图")}`,
                              };
                            })
                            .filter((x: any) => x.src);
                          const at = list.findIndex((x: any) => x.src === assetUrl(path));
                          setZoom({ items: list, index: at >= 0 ? at : 0 });
                        }}
                      >
                        <img src={assetUrl(path)} alt={String(p.name ?? "")} className="h-full w-full object-cover" />
                        {adopted ? (
                          <span className="absolute left-0 top-0 rounded-br bg-emerald-600/90 px-1 text-micro text-white">
                            已采用
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="text-micro text-ink-600">还没有照片：先「出三视图」或「补参考图」。</div>
              )}
    </>
  );
}
