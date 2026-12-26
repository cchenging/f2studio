/**
 * 分镜制作页 · 区块 4 · 候选产物 Modal（P3 拆分：只做代码移动）
 *
 * 纯展示，props 进 props 出，无 api 调用。
 */
import { Check, Loader2, RefreshCw } from "lucide-react";
import { assetUrl } from "../../../lib/api";
import { Button, Modal, toast } from "../../../components/ui";
import { cn } from "../../../lib/utils";
import { isMediaKind } from "../shared";
import type { ShootData } from "../useShootData";
import type { ShootActions } from "../useShootActions";
import type { ShootDerived } from "../useShootDerived";

type Props = Pick<ShootData, 
    "assetsOpen"
    | "busy"
    | "openZoom"
    | "setAssetsOpen"
    | "zoom"
  > &
  Pick<ShootActions, "adoptAsset" | "reloadAssets">;

export function AssetPickerModal(p: Props) {
  const { assetsOpen, busy, openZoom, setAssetsOpen, zoom, adoptAsset, reloadAssets } = p;

  return (
    <>
      <Modal
        open={!!assetsOpen}
        size="full"
        title={`第${assetsOpen ? assetsOpen.indexNo : "—"}镜 · 产物候选${
          assetsOpen && !assetsOpen.loading ? `（${assetsOpen.rows.length}）` : ""
        }`}
        onClose={() => setAssetsOpen(null)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setAssetsOpen(null)}>
              关闭
            </Button>
            <Button
              variant="ghost"
              disabled={!assetsOpen}
              onClick={() => {
                if (assetsOpen) void reloadAssets(assetsOpen.shotId);
              }}
            >
              <RefreshCw size={14} /> 刷新
            </Button>
          </>
        }
      >
        {assetsOpen?.loading ? (
          <div className="flex items-center gap-2 px-2 py-6 text-micro text-ink-500">
            <Loader2 size={13} className="animate-spin" /> 正在读取候选产物…
          </div>
        ) : !assetsOpen || assetsOpen.rows.length === 0 ? (
          <div className="rounded px-2 py-6 text-center text-micro text-ink-500 bg-ink-850">
            这一镜还没有产物候选：点镜头行上的「出图 / 视频 / 配音」提交一次后，每一版都会留在这里。
          </div>
        ) : (
          <>
            <p className="text-micro leading-5 text-ink-500">
              每一版产物都保留在候选里，采用只切换「当前用哪一版」，不删除其它版本。
              图为草案（没取到参考图）的静帧不进合成。
            </p>
            <div className="flex flex-wrap gap-2">
              {assetsOpen.rows.map((a) => {
                const adopted = Number(a.adopted ?? 0) === 1;
                const kind = String(a.kind ?? "");
                const path = String(a.path ?? "");
                const isMedia = isMediaKind(kind);
                const adoptKey = `adopt:${String(a.id)}`;
                return (
                  <div
                    key={String(a.id)}
                    className={cn(
                      "w-[140px] overflow-hidden rounded-md bg-ink-950/40",
                      adopted ? "bg-emerald-950/70" : "",
                    )}
                  >
                    <div className="relative">
                      {isMedia ? (
                        <div className="flex aspect-[9/16] w-full items-center justify-center rounded-t bg-black/40 text-micro text-ink-400">
                          {kind}
                        </div>
                      ) : (
                        <img
                          src={assetUrl(path)}
                          alt=""
                          className="aspect-[9/16] w-full cursor-zoom-in rounded-t object-cover"
                          onClick={() =>
                            openZoom(
                              assetsOpen.rows
                                .filter((r0) => !isMediaKind(String(r0.kind ?? "")) && String(r0.path ?? "").trim())
                                .map((r0) => ({
                                  src: assetUrl(String(r0.path)),
                                  caption: `第${Number(assetsOpen.indexNo)}镜候选 · ${String(r0.kind ?? "")}`,
                                })),
                              assetUrl(path),
                              `第${Number(assetsOpen.indexNo)}镜候选`,
                            )
                          }
                        />
                      )}
                      <span
                        className={cn(
                          "absolute left-1 top-1 rounded px-1 text-micro",
                          adopted ? "bg-emerald-600/90 text-white" : "bg-black/70 text-ink-200",
                        )}
                      >
                        {adopted ? "已采用" : "候选"}
                      </span>
                      {a.draft ? (
                        <span
                          className="absolute right-1 top-1 rounded bg-amber-600/90 px-1 text-micro text-white"
                          title={`图为草案：${String(a.draft)}（出图时没取到参考图，不进合成）`}
                        >
                          草案
                        </span>
                      ) : null}
                    </div>
                    <div className="flex flex-col gap-1 p-1.5">
                      <button
                        type="button"
                        className="break-all text-left text-micro leading-snug text-ink-400 hover:text-ember-300"
                        title={`${path}（点击复制）`}
                        onClick={() => {
                          void Promise.resolve(navigator.clipboard?.writeText(path))
                            .then(() => toast({ text: "路径已复制", tone: "info" }))
                            .catch(() => toast({ text: "复制失败：请手动选中路径", tone: "warn" }));
                        }}
                      >
                        {path || "（无路径）"}
                      </button>
                      <Button
                        size="sm"
                        className="h-6 text-micro"
                        variant={adopted ? "outline" : "primary"}
                        disabled={adopted || busy.has(adoptKey)}
                        title={adopted ? "这就是当前采用的产物" : "把这个候选设为当前采用"}
                        onClick={() => void adoptAsset(assetsOpen.shotId, String(a.id))}
                      >
                        {busy.has(adoptKey) ? (
                          <Loader2 size={12} className="animate-spin" />
                        ) : adopted ? (
                          <Check size={12} />
                        ) : null}
                        {adopted ? "已采用" : "采用"}
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </Modal>
    </>
  );
}
