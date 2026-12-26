// 抽屉·候选图并排对比条：同一视角多版并排、可选中设为参考图、可删单张。
// P3 拆分自 views/CastingView.tsx，只移动不改逻辑，全部状态由父层注入。
import { ChevronDown, ChevronRight } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { assetUrl, api, type AssetFrameFit, type AssetPhoto } from "../../../lib/api";
import { rankCandidates, type CandidateLike } from "../../../lib/candidateRank";
import { cn } from "../../../lib/utils";
import { Button, Thumb } from "../../../components/ui";

export type PhotoCompareProps = {
  currentName: string;
  photoGroups: [string, AssetPhoto[]][];
  fallbackRefs: string[];
  fromShotPhotos: AssetPhoto[];
  showFromShot: boolean;
  onToggleFromShot: () => void;
  selPhoto: string;
  onSelectPhoto: (id: string) => void;
  selPath: string;
  selCaption: string;
  selIsBase: boolean;
  selPhotoId?: string;
  adoptedPath: string;
  fits: Record<string, AssetFrameFit | null>;
  delBusy: string;
  viewLabel: (key: string) => string;
  onRemovePhoto: (p: AssetPhoto, label: string) => void;
  onAdopt: (path: string, photoId?: string) => void;
  onZoom: (src: string, caption: string) => void;
  /** G-29：一键采纳推荐候选（沿用现有 setCasting 链路） */
  onAdoptRecommended?: (photo: AssetPhoto, viewKey: string) => void;
};

export function PhotoCompare(props: PhotoCompareProps) {
  const {
    currentName,
    photoGroups,
    fallbackRefs,
    fromShotPhotos,
    showFromShot,
    onToggleFromShot,
    selPhoto,
    onSelectPhoto,
    selPath,
    selCaption,
    selIsBase,
    selPhotoId,
    adoptedPath,
    fits,
    delBusy,
    viewLabel,
    onRemovePhoto,
    onAdopt,
    onZoom,
    onAdoptRecommended,
  } = props;

  // G-29：按视角分组本地打分，纯计算不调外部模型；后端可读真实文件再校准清晰度与重复。
  const [ranked, setRanked] = useState<Record<string, string>>({});
  const groupKey = useMemo(
    () => photoGroups.map(([vk, list]) => `${vk}:${list.map((p) => `${p.id}|${p.path}|${p.adopted}`).join(",")}`).join(";"),
    [photoGroups],
  );
  useEffect(() => {
    const out: Record<string, string> = {};
    for (const [vk, list] of photoGroups) {
      const r = rankCandidates(list as CandidateLike[]);
      if (r.recommended_id) out[vk] = r.recommended_id;
    }
    setRanked(out);
    if (typeof api.candidateRank === "function") {
      void Promise.all(
        photoGroups.map(async ([vk, list]) => {
          try {
            const r = await api.candidateRank(list as unknown as Array<Record<string, unknown>>);
            if (r.recommended_id) out[vk] = r.recommended_id;
          } catch {
            // 预览模式或文件不可读：保留本地确定性结果
          }
        }),
      ).then(() => setRanked({ ...out }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupKey]);
  const recommendedPhoto = useMemo(() => {
    for (const [vk, list] of photoGroups) {
      const id = ranked[vk];
      const p = list.find((x) => String(x.id) === id);
      if (p) return { photo: p, viewKey: vk };
    }
    return null;
  }, [photoGroups, ranked]);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2 pb-2">
        <span className="text-body font-semibold text-ink-100">候选图</span>
        <span className="text-micro text-ink-500">同一视角多版并排；每版留档，不要的点卡片右上角 × 删掉</span>
        {recommendedPhoto && onAdoptRecommended ? (
          <Button
            size="sm"
            variant="outline"
            className="h-6 text-micro"
            title={`按清晰度/大小/尺寸/重复/状态打分推荐：${viewLabel(recommendedPhoto.viewKey)}`}
            onClick={() => onAdoptRecommended(recommendedPhoto.photo, recommendedPhoto.viewKey)}
          >
            一键采纳推荐
          </Button>
        ) : null}
      </div>
      {photoGroups.length === 0 && fallbackRefs.length === 0 ? (
        <p className="text-micro leading-5 text-ink-500">
          还没有候选图：出三视图或追加参考图后，这里会按视角并排列出（含分镜回流草案）。
        </p>
      ) : (
        <div className="space-y-2">
          {photoGroups.map(([vk, list]) => (
            <div key={vk} className="space-y-1">
              <div className="text-micro text-ink-400">
                {viewLabel(vk)} · {list.length} 版
              </div>
              <div className="flex flex-wrap gap-1.5">
                {list.map((p) => {
                  const path = String(p.path ?? "");
                  const pid = String(p.id);
                  const isAdopted = Number(p.adopted ?? 0) === 1 || adoptedPath === path;
                  const isSel = selPhoto === pid;
                  return (
                    <div
                      key={pid}
                      role="button"
                      tabIndex={0}
                      className={cn(
                        "relative w-[78px] cursor-pointer space-y-0.5 rounded p-1 transition",
                        isSel ? "bg-ink-700" : "hover:bg-ink-850",
                      )}
                      onClick={() => onSelectPhoto(pid)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") onSelectPhoto(pid);
                      }}
                    >
                      <button
                        type="button"
                        title="删掉这张（图片文件一起删）"
                        aria-label={`删除${viewLabel(vk)}这张图`}
                        disabled={delBusy === pid}
                        className={cn(
                          "f2-focus absolute right-0.5 top-0.5 z-10 rounded px-1 text-body leading-4",
                          "bg-ink-900/80 text-ink-500 transition hover:bg-ink-900 hover:text-red-400",
                          delBusy === pid && "opacity-40",
                        )}
                        onClick={(e) => {
                          e.stopPropagation();
                          onRemovePhoto(p, viewLabel(vk));
                        }}
                      >
                        ×
                      </button>
                      <Thumb
                        src={assetUrl(path)}
                        width={68}
                        height={96}
                        mockLabel={viewLabel(vk)}
                        onExpand={() => onZoom(assetUrl(path), `${currentName} · ${viewLabel(vk)}`)}
                      />
                      <div className="flex items-center gap-1">
                        {ranked[vk] === pid ? (
                          <span className="text-micro text-emerald-300" title="本地确定性评分最高">推荐</span>
                        ) : null}
                        {isAdopted ? (
                          <span className="text-micro text-emerald-400/90">已采用</span>
                        ) : String(p.source ?? "") === "from_shot" ? (
                          <span className="text-micro text-ink-600">来自分镜</span>
                        ) : (
                          <span className="text-micro text-ink-600">gen</span>
                        )}
                        {fits[path] ? (
                          fits[path]!.full_body ? (
                            <span className="text-micro text-emerald-400/80">全身</span>
                          ) : (
                            <span className="text-micro text-amber-400/90">{fits[path]!.top_cut ? "头顶被裁" : "未全身"}</span>
                          )
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
          {fallbackRefs.length > 0 ? (
            <div className="space-y-1">
              <div className="text-micro text-ink-400">旧参考图 · {fallbackRefs.length} 张</div>
              <div className="flex flex-wrap gap-1.5">
                {fallbackRefs.map((path) => {
                  const isAdopted = adoptedPath === path;
                  const isSel = selPhoto === path;
                  return (
                    <div
                      key={path}
                      role="button"
                      tabIndex={0}
                      className={cn(
                        "w-[78px] cursor-pointer space-y-0.5 rounded p-1 transition",
                        isSel ? "bg-ink-700" : "hover:bg-ink-850",
                      )}
                      onClick={() => onSelectPhoto(path)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") onSelectPhoto(path);
                      }}
                    >
                      <Thumb
                        src={assetUrl(path)}
                        width={68}
                        height={96}
                        mockLabel="参考图"
                        onExpand={() => onZoom(assetUrl(path), `${currentName} · 旧参考图`)}
                      />
                      <div className="flex items-center gap-1">
                        {isAdopted ? (
                          <span className="text-micro text-emerald-400/90">已采用</span>
                        ) : (
                          <span className="text-micro text-ink-600">旧图</span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}
          {selPath ? (
            <div className="flex flex-wrap items-center gap-1.5 rounded bg-ink-950/40 px-2 py-1.5">
              <span className="text-micro text-ink-300">已选：{selCaption}</span>
              {selPath && fits[selPath] && !fits[selPath]!.full_body ? (
                <span className="text-micro text-amber-400/90" title="人物贴到画面边缘，脚或头顶被裁掉；出图会以这张为基准，建议换一张整身的">
                  {fits[selPath]!.top_cut ? "头顶贴边、疑似被裁" : "人物未整身入画、脚疑似被裁"}
                </span>
              ) : null}
              <span className="min-w-4 flex-1" />
              <Button size="sm" variant="primary" onClick={() => onAdopt(selPath, selPhotoId)}>
                {selIsBase ? "设为参考图" : "采用此视角"}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => onZoom(assetUrl(selPath), `${currentName} · ${selCaption}`)}>
                放大
              </Button>
            </div>
          ) : (
            <p className="text-micro text-ink-500">单击候选图选中，再「设为参考图」；正面基准会二次确认防误伤，侧面/背面按下「采用此视角」各留一张，不动正面基准。</p>
          )}
          {fromShotPhotos.length > 0 ? (
            <div className="rounded bg-ink-850">
              <button
                type="button"
                className="flex w-full items-center gap-1.5 px-2 py-1.5 text-left text-micro text-ink-400 hover:text-ink-200"
                onClick={onToggleFromShot}
              >
                {showFromShot ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                分镜回流 · {fromShotPhotos.length} 张
                <span className="text-micro text-ink-600">采用镜头画面时留档，不算参考图候选</span>
              </button>
              {showFromShot ? (
                <div className="flex flex-wrap gap-1.5 px-2 pb-2">
                  {fromShotPhotos.map((p) => {
                    const path = String(p.path ?? "");
                    return (
                      <div key={String(p.id)} className="w-[78px] space-y-0.5">
                        <Thumb
                          src={assetUrl(path)}
                          width={68}
                          height={96}
                          mockLabel={String(p.name ?? "分镜")}
                          onExpand={() => onZoom(assetUrl(path), `${currentName} · ${String(p.name ?? "分镜回流")}`)}
                        />
                        <div className="truncate text-micro text-ink-600" title={String(p.name ?? "")}>
                          {String(p.name ?? "分镜")}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
