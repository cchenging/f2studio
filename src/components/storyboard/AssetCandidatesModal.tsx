import { useEffect, useMemo, useState } from "react";
import { Button, Modal } from "../ui";
import { api } from "../../lib/api";
import { rankCandidates, type CandidateLike } from "../../lib/candidateRank";
import { cn } from "../../lib/utils";

/** 产物候选面板（从 StoryboardView 外提）：按镜列出候选出图 / 生视频产物，选中即回填到镜头。 */
export interface AssetCandidatesModalProps {
  assetsPanel: any;
  setAssetsPanel: any;
  adoptAsset: any;
  assetUrl: any;
}

export function AssetCandidatesModal(props: AssetCandidatesModalProps) {
  const {
    assetsPanel,
    setAssetsPanel,
    adoptAsset,
    assetUrl,
  } = props;

  const [ranked, setRanked] = useState<Record<string, string>>({});

  // G-29：按镜分组确定性打分（状态/清晰度/大小/尺寸/重复），纯本地计算。
  const groupKey = useMemo(
    () => (assetsPanel ?? []).map((g: any) => `${g.shot?.id}:${g.rows.map((a: any) => `${a.id}|${a.path}`).join(",")}`).join(";"),
    [assetsPanel],
  );
  useEffect(() => {
    const out: Record<string, string> = {};
    for (const g of assetsPanel ?? []) {
      const r = rankCandidates((g.rows ?? []) as CandidateLike[]);
      if (r.recommended_id) out[String(g.shot?.id ?? "")] = r.recommended_id;
    }
    setRanked(out);
    if (typeof api.candidateRank === "function") {
      void Promise.all(
        (assetsPanel ?? []).map(async (g: any) => {
          try {
            const r = await api.candidateRank((g.rows ?? []) as Array<Record<string, unknown>>);
            if (r.recommended_id) out[String(g.shot?.id ?? "")] = r.recommended_id;
          } catch {
            // 预览模式或文件不可读：保留本地确定性结果
          }
        }),
      ).then(() => setRanked({ ...out }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupKey]);

  return (
  <Modal
    size="full"
    open={!!assetsPanel}
    title={`产物候选 · ${assetsPanel?.reduce((n: any, g: any) => n + g.rows.length, 0) ?? 0} 个`}
    onClose={() => setAssetsPanel(null)}
    footer={
      <Button variant="ghost" onClick={() => setAssetsPanel(null)}>
        关闭
      </Button>
    }
  >
    <p className="mb-2 text-note leading-relaxed text-ink-500">
      生成只会追加候选，不会覆盖当前采用；点「采用」才更新镜头上的产物路径。
      有多个候选时，未被采用的会一直留在这里。
    </p>
    {assetsPanel && assetsPanel.length > 0 ? (
      <div className="space-y-2">
        {assetsPanel.map((g: any) => (
          <div key={String(g.shot.id)} className="rounded-md border border-ink-800 bg-ink-950/40 p-2">
            <div className="mb-1 text-note text-ink-300">
              第{Number(g.shot.index_no)}镜 · {String(g.shot.description ?? "").slice(0, 24)}
            </div>
            {/* T2-1：候选按 9:16 竖图卡展示（和成片画幅一致），采用状态用角标常显 */}
            <div className="flex flex-wrap gap-2">
              {g.rows.map((a: any) => {
                const adopted = Number(a.adopted ?? 0) === 1;
                const isVideo = /^(video|audio)$/i.test(String(a.kind ?? ""));
                return (
                  <div
                    key={String(a.id)}
                    className={cn(
                      "w-[104px] overflow-hidden rounded-md border bg-ink-950/40",
                      adopted ? "border-emerald-700/70 ring-1 ring-emerald-800/40" : "border-ink-800",
                    )}
                  >
                    <div className="relative">
                      {isVideo ? (
                        <div className="flex aspect-[9/16] w-full items-center justify-center rounded-t bg-black/40 text-micro text-ink-400">
                          {String(a.kind ?? "")}
                        </div>
                      ) : (
                        <img
                          src={assetUrl(String(a.path ?? ""))}
                          alt=""
                          className="aspect-[9/16] w-full rounded-t object-cover"
                        />
                      )}
                      <span
                        className={cn(
                          "absolute left-1 top-1 rounded px-1 text-micro",
                          adopted ? "bg-emerald-600/90 text-white" : "bg-black/70 text-ink-200",
                        )}
                      >
                        {adopted ? "采用中" : "候选"}
                      </span>
                      {ranked[String(g.shot?.id ?? "")] === String(a.id) ? (
                        <span
                          className="absolute bottom-1 left-1 rounded bg-emerald-500/90 px-1 text-micro text-white"
                          title="确定性规则评分最高：状态/清晰度/大小/尺寸/非重复"
                        >
                          推荐
                        </span>
                      ) : null}
                      {a.draft ? (
                        <span
                          className="absolute right-1 top-1 rounded bg-amber-600/90 px-1 text-micro text-white"
                          title={`图为草案：${String(a.draft)}（出图时没取到参考图，不进合成）`}
                        >
                          草案
                        </span>
                      ) : null}
                    </div>
                    <div className="space-y-1 p-1">
                      <div className="truncate text-micro text-ink-500" title={String(a.path ?? "")}>
                        {String(a.kind ?? "")} · {String(a.path ?? "").split(/[\\/]/).pop()}
                      </div>
                      <Button
                        size="sm"
                        className="h-6 w-full text-micro"
                        variant={adopted ? "outline" : "primary"}
                        disabled={adopted}
                        title={adopted ? "这就是当前采用的产物" : "把这个候选设为当前采用"}
                        onClick={() => void adoptAsset(String(g.shot.id), String(a.id))}
                      >
                        {adopted ? "已采用" : "采用"}
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    ) : (
      <p className="text-note text-ink-500">本集还没有候选产物：先批量出图或全部配音。</p>
    )}
  </Modal>
  );
}
