/** ShotGrid：故事板网格（方案 A 第二视图）。160px 最小列宽自动填充、9:16 单元、徽章左上、镜号右上、缺图虚线槽、生成中底部 2px 进度条；点任意位置开 480 抽屉 */
import { ImageIcon, Video } from "lucide-react";
import { assetUrl, type Shot } from "../../lib/api";
import { Badge } from "../ui";
import { cn } from "../../lib/utils";
import { ReasonChip } from "../health/UnavailableReason";
import type { Badge as QcBadge } from "./shotView";

const TONE: Record<QcBadge["tone"], "neutral" | "warn" | "ok"> = {
  neutral: "neutral",
  warn: "warn",
  ok: "ok",
};

export type ShotGridProps = {
  shots: Shot[];
  /** 当前聚焦镜（J/K 切格高亮） */
  focusId?: string;
  /** 正在出图 / 生视频的镜 id */
  busyIds?: Record<string, boolean>;
  /** 派生徽章；不传则用 badges 映射 */
  badgesOf?: (shot: Shot) => QcBadge[];
  badges?: Record<string, QcBadge[]>;
  onOpen: (shot: Shot) => void;
  onFocus?: (shot: Shot) => void;
};

function shotNo(index: number): string {
  return String(index + 1).padStart(2, "0");
}

export function ShotGrid({ shots, focusId = "", busyIds, badgesOf, badges, onOpen, onFocus }: ShotGridProps) {
  return (
    <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(160px, 1fr))" }}>
      {shots.map((s, i) => {
        const id = String(s.id);
        const hasVideo = String(s.video_path ?? "").trim() !== "";
        const hasImage = String(s.image_path ?? "").trim() !== "";
        const busy = !!busyIds?.[id];
        const list = (badgesOf ? badgesOf(s) : badges?.[id] ?? []).slice(0, 2);
        const focused = focusId === id;
        return (
          <div
            key={id}
            id={`shot-${id}`}
            data-sb-grid={id}
            role="button"
            tabIndex={0}
            title={`第${i + 1}镜${String(s.description ?? "").trim() ? " · " + String(s.description).slice(0, 50) : ""}`}
            className={cn(
              "f2-focus group relative block w-full cursor-pointer overflow-hidden rounded-card border bg-ink-950 text-left transition-colors",
              focused ? "border-ember-500/60" : "border-ink-800 hover:border-ink-700",
            )}
            style={{ aspectRatio: "9 / 16" }}
            onClick={() => {
              onFocus?.(s);
              onOpen(s);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onFocus?.(s);
                onOpen(s);
              }
            }}
          >
            {hasVideo ? (
              <video className="h-full w-full object-cover" src={assetUrl(s.video_path)} preload="metadata" muted />
            ) : hasImage ? (
              <img
                className="h-full w-full object-cover"
                src={assetUrl(s.image_path)}
                alt={`第${i + 1}镜`}
                loading="lazy"
              />
            ) : (
              <span className="flex h-full w-full flex-col items-center justify-center gap-1 border border-dashed border-ink-800 text-ink-600">
                <ImageIcon size={16} />
                <span className="font-mono text-title tabular-nums">{shotNo(i)}</span>
              </span>
            )}

            {/* 左上徽章（最多 2）：带状态码的可点开统一「不可用原因」解释面板 */}
            {(hasImage || hasVideo) && list.length > 0 ? (
              <span className="absolute left-1 top-1 flex max-w-[calc(100%-8px)] flex-wrap items-start gap-1">
                {list.map((b, k) =>
                  b.code ? (
                    <ReasonChip
                      key={`${b.kind}-${k}`}
                      code={b.code}
                      items={b.items}
                      label={b.text}
                      title={b.title}
                      tone={b.tone === "warn" ? "warn" : "neutral"}
                    />
                  ) : (
                    <Badge key={`${b.kind}-${k}`} tone={TONE[b.tone]} title={b.title}>
                      {b.text}
                    </Badge>
                  ),
                )}
              </span>
            ) : null}

            {/* 右上镜号 */}
            {(hasImage || hasVideo) ? (
              <span className="absolute right-1 top-1 rounded bg-ink-950/70 px-1 font-mono text-note tabular-nums text-ink-300 backdrop-blur">
                {shotNo(i)}
              </span>
            ) : null}

            {/* 视频角标 */}
            {hasVideo ? (
              <span className="absolute bottom-1 left-1 flex items-center gap-0.5 rounded bg-ink-950/70 px-1 text-note text-emerald-300 backdrop-blur">
                <Video size={10} /> 动态
              </span>
            ) : null}

            {/* 生成中：底部 2px 进度条 */}
            {busy ? (
              <span className="absolute inset-x-0 bottom-0 h-[2px] bg-ink-800">
                <span className="block h-full w-2/5 bg-ember-500" />
              </span>
            ) : null}

            {/* 悬停：景别 · 时长 */}
            <span className="pointer-events-none absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-ink-950/90 to-transparent px-1.5 pb-1 pt-3 text-note text-ink-300 opacity-0 transition-opacity duration-150 group-hover:opacity-100">
              {String(s.shot_size ?? "").trim() || "未设景别"} · {Number(s.duration_sec ?? 0).toFixed(1)}s
            </span>
          </div>
        );
      })}
    </div>
  );
}