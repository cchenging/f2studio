/** ShotCard：导演拍摄表卡片（2026-12-28 重排版）。左视觉区 16:9 预览 + 悬浮操作；右栏控件由父组件以 children 注入（ShotControls） */
import type { ReactNode } from "react";
import { ImageIcon, Play, SlidersHorizontal, Video } from "lucide-react";
import { assetUrl, type Episode, type Shot } from "../../lib/api";
import { Badge, Button } from "../ui";
import { cn } from "../../lib/utils";
import { ReasonChip } from "../health/UnavailableReason";
import type { Badge as QcBadge } from "./shotView";

/** 左栏宽 268，预览 256×144（16:9，2026-12-28 用户拍板：视频封面/静帧统一横版展示） */
export const PREVIEW_W = 256;
export const PREVIEW_H = 144;

const TONE: Record<QcBadge["tone"], "neutral" | "warn" | "ok"> = {
  neutral: "neutral",
  warn: "warn",
  ok: "ok",
};

export type ShotCardProps = {
  shot: Shot;
  /** 0-based，显示时 +1 补两位 */
  index: number;
  episode: Episode | null;
  badges: QcBadge[];
  /** 当前选中高亮 */
  focused?: boolean;
  /** 出图中 */
  recasting?: boolean;
  onRecast: () => void;
  onAdvanced: () => void;
  onGenerateVideo: () => void;
  /** 已有视频时点击封面打开预览弹窗（不再内嵌原生 controls） */
  onPlayVideo?: () => void;
  /** 头行右侧 ⋮ 下拉内容（删除本镜 / 上移 / 下移），由父组件传入 */
  menu?: ReactNode;
  /** 右栏控件 */
  children?: ReactNode;
};

function shotNo(index: number): string {
  return String(index + 1).padStart(2, "0");
}

export function ShotCard({
  shot,
  index,
  episode,
  badges,
  focused = false,
  recasting = false,
  onRecast,
  onAdvanced,
  onGenerateVideo,
  onPlayVideo,
  menu,
  children,
}: ShotCardProps) {
  const hasVideo = String(shot.video_path ?? "").trim() !== "";
  const hasImage = String(shot.image_path ?? "").trim() !== "";
  const size = String(shot.shot_size ?? "").trim();
  const secs = Number(shot.duration_sec ?? 0);

  return (
    <div
      data-sb-card={String(shot.id)}
      className={cn(
        "rounded-card border border-ink-800/60 bg-ink-900 p-4 transition-colors",
        focused ? "border-ember-500/40 bg-ink-850/60" : "",
      )}
    >
      <div className="grid max-w-[980px] gap-4" style={{ gridTemplateColumns: "268px minmax(0, 1fr)" }}>
        {/* 左：9:16 预览 + 底部主按钮 */}
        <div className="flex min-w-0 flex-col gap-2">
          <div
            className="group relative shrink-0 overflow-hidden rounded-card border border-ink-800 bg-ink-950"
            style={{ width: PREVIEW_W, height: PREVIEW_H }}
          >
            {hasVideo ? (
              <button
                type="button"
                className="group/vid relative block h-full w-full"
                onClick={onPlayVideo}
                title="点击在大播放器里预览"
              >
                {hasImage ? (
                  <img
                    className="h-full w-full object-cover"
                    src={assetUrl(shot.image_path)}
                    alt={`第${index + 1}镜画面`}
                    loading="lazy"
                  />
                ) : (
                  <span className="flex h-full w-full items-center justify-center bg-ink-900 text-micro text-ink-500">
                    已有视频
                  </span>
                )}
                <span className="absolute inset-0 flex items-center justify-center bg-black/30 opacity-0 transition-opacity group-hover/vid:opacity-100">
                  <span className="flex h-10 w-10 items-center justify-center rounded-full bg-white/90 text-ink-950 shadow">
                    <Play size={16} className="ml-0.5" />
                  </span>
                </span>
                <span className="absolute bottom-1 left-1 rounded bg-black/60 px-1 text-micro text-ink-100">视频</span>
              </button>
            ) : hasImage ? (
              <img
                className="h-full w-full object-cover"
                src={assetUrl(shot.image_path)}
                alt={`第${index + 1}镜画面`}
                loading="lazy"
              />
            ) : (
              <div className="flex h-full w-full flex-col items-center justify-center gap-1 border border-dashed border-ink-800 text-ink-600">
                <ImageIcon size={18} />
                <span className="text-note">还没有画面</span>
              </div>
            )}

            {/* 悬浮浮层：重画画面 / 高级详情 */}
            <div className="pointer-events-none absolute inset-x-0 top-0 flex justify-end gap-1 p-1.5 opacity-0 transition-opacity duration-150 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:opacity-100">
              <Button
                size="sm"
                variant="outline"
                className="h-6 gap-1 bg-ink-950/80 px-1.5 text-note backdrop-blur"
                onClick={onRecast}
                disabled={recasting}
                title="按当前描述与提示词出这一镜的画面"
              >
                <ImageIcon size={11} />
                {recasting ? "出图中…" : "出图"}
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-6 gap-1 bg-ink-950/80 px-1.5 text-note backdrop-blur"
                onClick={onAdvanced}
                title="打开高级详情：提示词、技术字段、接受变更 / 回滚"
              >
                <SlidersHorizontal size={11} />
                高级详情
              </Button>
            </div>
          </div>

          <Button
            size="sm"
            variant={hasVideo ? "outline" : "primary"}
            className="w-full gap-1 text-note"
            onClick={onGenerateVideo}
            title="用本镜绑定的角色/场景/道具资产作为参考生成动态视频：不依赖本镜静帧"
            style={{ width: PREVIEW_W }}
          >
            <Video size={12} />
            {hasVideo ? "重新生视频" : "生视频"}
          </Button>
        </div>

        {/* 右：头行 + 控件（父注入） */}
        <div className="flex min-w-0 flex-col gap-3">
          <div className="flex items-center gap-2">
            <span className="font-mono text-note tabular-nums text-ink-400">镜号 {shotNo(index)}</span>
            <span className="truncate text-note text-ink-500">
              {`第 ${index + 1} 镜`}
              {size ? ` · 景别 ${size}` : ""}
              {secs > 0 ? ` · ${secs.toFixed(1)}s` : ""}
              {episode?.id ? "" : ""}
            </span>
            <span className="flex shrink-0 items-center gap-1">
              {badges.map((b, i) =>
                b.code ? (
                  // G-14：带状态码的徽章可点，点开全站同一个「不可用原因」解释面板
                  <ReasonChip
                    key={`${b.kind}-${i}`}
                    code={b.code}
                    items={b.items}
                    label={b.text}
                    title={b.title}
                    tone={b.tone === "warn" ? "warn" : "neutral"}
                  />
                ) : (
                  <Badge key={`${b.kind}-${i}`} tone={TONE[b.tone]} title={b.title}>
                    {b.text}
                  </Badge>
                ),
              )}
            </span>
            <span className="ml-auto shrink-0">{menu}</span>
          </div>
          {children}
        </div>
      </div>
    </div>
  );
}
