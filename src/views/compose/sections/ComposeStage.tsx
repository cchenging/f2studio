/**
 * 合成页主舞台：成片预览 + 镜头定位条、合成失败提示、成片结果卡与提示行。
 * 渲染区：props 进 props 出，不直接调用 api。
 */
import { AlertTriangle, Clapperboard, Film, FolderOpen } from "lucide-react";
import { assetUrl, isTauri, type ComposeResult, type Shot } from "../../../lib/api";
import { Button, Card } from "../../../components/ui";
import { ReasonChip } from "../../../components/health/UnavailableReason";
import { SHOT_ITEM_DETAIL, type HealthItem } from "../../../lib/health/report";
import { healthWordText } from "../../../lib/health/tokens";
import { cn, fmtDuration, fmtSize } from "../../../lib/utils";
import { dirOf, fileNameOf } from "../shared";

/** 页面内的滚动锚点：只需要一个可被 ref 赋值的 current */
export type AnchorRef = { current: HTMLDivElement | null };

export interface ComposeStageProps {
  previewAnchor: AnchorRef;
  resultAnchor: AnchorRef;
  flash: "audio" | "final" | null;
  result: ComposeResult | null;
  previewUrl: string;
  active: Shot[];
  focusShotId: string;
  onFocusShot: (id: string) => void;
  err: string;
  busy: boolean;
  imagedCount: number;
  includeVoice: boolean;
  silentShots: Shot[];
  onOpenDirectory: (dir: string) => void;
}

export function ComposeStage({
  previewAnchor,
  resultAnchor,
  flash,
  result,
  previewUrl,
  active,
  focusShotId,
  onFocusShot,
  err,
  busy,
  imagedCount,
  includeVoice,
  silentShots,
  onOpenDirectory,
}: ComposeStageProps) {
  return (
    <>
      {/* 主舞台：大屏成片播放器（PRD 页面 6 —— 成片视频是第一视觉中心，不再是右下角小窗）
          下方单行镜头缩略图定位条：点一下跳回该镜在「逐镜设置」里的那一行并高亮 */}
      <div ref={previewAnchor} className="h-0" aria-hidden="true" />
      <Card className={cn("p-3", flash === "final" && "bg-ember-500/12")}>
        <div className="mb-1.5 flex items-center justify-between">
          <span className="flex items-center gap-1.5 text-micro font-medium text-ink-300">
            <Film size={12} className="text-ink-400" /> 成片预览
          </span>
          {result ? <span className="text-micro text-ink-500">{fmtDuration(result.duration_sec)}</span> : null}
        </div>
        <div className="flex h-[56vh] max-h-[700px] min-h-[320px] w-full flex-col items-center justify-center overflow-hidden rounded bg-black">
          {previewUrl ? (
            <video src={previewUrl} controls playsInline preload="metadata" className="h-full w-full object-contain" />
          ) : (
            <>
              <Clapperboard size={36} className="text-ink-700" />
              <p className="mt-2 px-3 text-center text-micro leading-4 text-ink-500">
                {result ? "成片已生成，桌面版可用播放器预览" : "尚未合成：合成后此处显示成片画面"}
              </p>
            </>
          )}
        </div>
        {active.length > 0 ? (
          <div className="mt-2 flex gap-1.5 overflow-x-auto pb-1">
            {active.map((sn, i2) => {
              const on = focusShotId === String(sn.id);
              return (
                <button
                  key={sn.id}
                  type="button"
                  title={`第 ${i2 + 1} 镜：点一下定位到下方逐镜设置`}
                  onClick={() => onFocusShot(String(sn.id))}
                  className={cn(
                    "relative h-16 w-10 shrink-0 overflow-hidden rounded bg-ink-950 transition",
                    on ? "ring-2 ring-ember-400" : "opacity-80 hover:opacity-100",
                  )}
                >
                  {sn.image_path ? (
                    <img src={assetUrl(String(sn.image_path))} alt="" className="h-full w-full object-cover" />
                  ) : (
                    <span className="flex h-full w-full items-center justify-center text-micro text-ink-600">{i2 + 1}</span>
                  )}
                </button>
              );
            })}
          </div>
        ) : null}
      </Card>

      {/* 合成失败常驻：放在最上面，失败一眼看见 */}
      {err ? (
        <Card className="bg-ink-950/40 p-3">
          <div className="flex items-start gap-2 text-micro leading-5 text-ink-200">
            <AlertTriangle size={13} className="mt-0.5 shrink-0" />
            <span className="whitespace-pre-wrap break-all">{err}</span>
          </div>
        </Card>
      ) : null}

      {/* 成片结果卡（标注 7、8）：成片路径放最前面，提示行收进卡内；「成品预览」的聚焦落点 */}
      <div ref={resultAnchor} className="h-0" aria-hidden="true" />
      <Card className={cn("p-3", flash === "final" && "bg-ember-500/12")}>
        {result ? (
          <div>
            <div className="rounded bg-ink-950/60 px-2 py-1.5">
              <div className="mb-1 text-micro uppercase tracking-[0.1em] text-ink-500">成片</div>
              <p className="text-micro leading-4 text-ink-200">{fileNameOf(result.path)}</p>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={!isTauri() || !dirOf(result.path)}
                  title={isTauri() ? "在资源管理器里打开成片所在目录" : "浏览器预览模式无法打开本地目录，请在桌面版使用"}
                  onClick={() => onOpenDirectory(dirOf(result.path))}
                >
                  <FolderOpen size={12} /> 打开目录
                </Button>
              </div>
            </div>

            <p className="mt-1.5 text-micro text-ink-200">
              合成完成 · {result.shots} 段（视频 {result.videos ?? 0} / 静帧 {result.images ?? 0}）/ {fmtDuration(result.duration_sec)}
            </p>

            {/* 编码/流数/字幕等审计信息默认折叠：需要核对时再展开，不抢路径的位置 */}
            <details className="mt-1.5 text-left">
              <summary className="cursor-pointer text-micro text-ink-500 hover:text-ink-300">编码与流数细节</summary>
              <div className="mt-1 space-y-0.5 pl-0.5">
                <p className="text-micro text-ink-400">
                  流 {result.nb_streams ?? "-"} · {result.video_codec ?? "-"} + {result.audio_codec ?? "-"} · 配音 {result.voice_shots ?? 0} 段
                  {result.mean_volume_db != null ? ` · ${result.mean_volume_db.toFixed(1)} dB` : ""}
                  {result.bytes ? ` · ${fmtSize(result.bytes)}` : ""}
                  {result.width && result.height ? ` · ${result.width}×${result.height}` : ""}
                  {result.fps ? ` @${result.fps}fps` : ""}
                </p>
                {result.subtitle_burned ? <p className="text-micro text-emerald-400">字幕已合成进画面</p> : null}
                <p className="text-micro text-ink-400">
                  {result.transition === "fade" ? `淡入淡出 ${result.fade_sec ?? 0}s` : "硬切"}
                  {result.timeline_sec != null && result.transition === "fade" ? ` · 各段合计 ${result.timeline_sec.toFixed(1)}s − 重叠` : ""}
                </p>
                {result.duration_synced ? (
                  <p className="text-micro text-emerald-400">已把 {result.duration_synced} 个镜头的时长列对齐到配音口径</p>
                ) : null}
                {Number(result.draft_excluded_count ?? 0) > 0 ? (
                  <div className="rounded bg-amber-950/25 px-2 py-1 text-micro leading-4 text-amber-300">
                    <ReasonChip
                      code="draft_image"
                      items={(result.draft_excluded ?? []).map(
                        (d): HealthItem => ({
                          code: "draft_image",
                          object: `第${String(Number(d.index_no)).padStart(2, "0")}镜`,
                          detail: SHOT_ITEM_DETAIL.draft_image,
                        }),
                      )}
                      label={`已排除 ${result.draft_excluded_count} 个${healthWordText("draft_image")}的镜头（不进合成）`}
                      tone="warn"
                    />
                    <span className="ml-1">
                      {(result.draft_excluded ?? []).slice(0, 8).map((d) => `第${String(Number(d.index_no)).padStart(2, "0")}镜`).join("、")}
                      {(result.draft_excluded ?? []).length > 8 ? " …" : ""}
                    </span>
                  </div>
                ) : null}
                {result.subtitle_file ? <p className="break-all font-mono text-micro leading-4 text-ink-600">字幕: {result.subtitle_file}</p> : null}
              </div>
            </details>
          </div>
        ) : (
          <div className="py-2 text-center">
            <Clapperboard size={26} className="mx-auto text-ink-700" />
            <p className="mt-2 text-micro text-ink-500">{busy ? "正在调用 ffmpeg 合成…" : "顺序预览：合成后此处显示产出路径"}</p>
            <p className="mt-1 text-micro text-ink-400">{imagedCount}/{active.length} 个镜头已有静帧</p>
          </div>
        )}

        {/* 提示行（标注 8）：静音镜号 + 已排除草案数，合成前最后一眼 */}
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 pt-2 text-micro text-ink-400">
          {includeVoice && silentShots.length > 0 ? (
            <span>
              {silentShots.length} 镜无配音将静音
              <span className="ml-1 font-mono text-ink-500">
                {silentShots.slice(0, 8).map((s) => String(Number(s.index_no)).padStart(2, "0")).join(" ")}
              </span>
              {silentShots.length > 8 ? " …" : ""}
            </span>
          ) : null}
          {Number(result?.draft_excluded_count ?? 0) > 0 ? (
            <span>已排除 {Number(result?.draft_excluded_count ?? 0)} 个图为草案的镜头</span>
          ) : null}
        </div>
      </Card>
    </>
  );
}