/** ShotDrawer：故事板网格用的 480px 右侧编辑抽屉。头行镜号 + 徽章，内容复用 ShotControls（父注入 children），底部「高级详情」入口 */
import type { ReactNode } from "react";
import { SlidersHorizontal, X } from "lucide-react";
import type { Episode, Shot } from "../../lib/api";
import { Badge, Button } from "../ui";
import { ReasonChip } from "../health/UnavailableReason";
import type { Badge as QcBadge } from "./shotView";

const TONE: Record<QcBadge["tone"], "neutral" | "warn" | "ok"> = {
  neutral: "neutral",
  warn: "warn",
  ok: "ok",
};

export type ShotDrawerProps = {
  open: boolean;
  shot: Shot | null;
  /** 0-based */
  index: number;
  episode: Episode | null;
  badges: QcBadge[];
  /** 右栏控件（ShotControls） */
  children?: ReactNode;
  onClose: () => void;
  onAdvanced: () => void;
};

function shotNo(index: number): string {
  return String(index + 1).padStart(2, "0");
}

export function ShotDrawer({ open, shot, index, episode, badges, children, onClose, onAdvanced }: ShotDrawerProps) {
  if (!open || !shot) return null;
  const size = String(shot.shot_size ?? "").trim();
  const secs = Number(shot.duration_sec ?? 0);

  return (
    <aside
      data-sb-drawer="1"
      className="fixed bottom-0 right-0 top-9 z-40 flex w-[480px] max-w-[92vw] flex-col overflow-hidden rounded-tl-card bg-ink-900 shadow-2xl ring-1 ring-white/10"
    >
      <div className="flex shrink-0 items-center gap-2 border-b border-white/5 px-3 py-2">
        <span className="font-mono text-note tabular-nums text-ink-400">镜号 {shotNo(index)}</span>
        <span className="min-w-0 flex-1 truncate text-title font-semibold text-ink-100">
          {`第 ${index + 1} 镜`}
          {size ? ` · ${size}` : ""}
          {secs > 0 ? ` · ${secs.toFixed(1)}s` : ""}
          {String(episode?.title ?? "").trim() ? ` · ${String(episode?.title)}` : ""}
        </span>
        <span className="flex shrink-0 items-center gap-1">
          {badges.map((b, i) =>
            b.code ? (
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
        <button
          type="button"
          aria-label="关闭抽屉"
          title="关闭（Esc）"
          className="f2-focus flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-white/8 text-ink-200 hover:bg-white/16 hover:text-ink-50"
          onClick={onClose}
        >
          <X size={14} />
        </button>
      </div>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">{children}</div>

      <div className="flex shrink-0 items-center gap-2 border-t border-white/5 px-3 py-2">
        <Button
          size="sm"
          variant="outline"
          className="gap-1 text-note"
          onClick={onAdvanced}
          title="打开高级详情：提示词、技术字段、转场字幕、接受变更 / 回滚"
        >
          <SlidersHorizontal size={12} /> 高级详情
        </Button>
        <span className="ml-auto text-note text-ink-600">改完即时生效，可直接关抽屉</span>
      </div>
    </aside>
  );
}