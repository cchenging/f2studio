/**
 * ShotOverviewModal：镜头总览（2026-12-28 用户拍板）。
 *
 * 卡片流一镜一屏太宽太长，查找定位困难——这里给一个整集缩略图总览：
 * 网格每格 = 镜号 + 缩略图（有视频用视频封面，否则静帧，都没有给虚线槽）
 * + 状态徽章（与卡片 badgesOf 同源）+ 已配参考数（只读 shot.video_refs 手动清单，
 * 不为总览逐镜发请求）。点一格 → 关闭弹窗并滚动定位到对应镜头卡/格子。
 */
import { Clapperboard, ImageIcon } from "lucide-react";
import { assetUrl, type Episode, type Shot } from "../../lib/api";
import { Badge, Modal } from "../ui";
import { cn } from "../../lib/utils";
import { badgesOf, type Badge as QcBadge } from "./shotView";

const TONE: Record<QcBadge["tone"], "neutral" | "warn" | "ok"> = {
  neutral: "neutral",
  warn: "warn",
  ok: "ok",
};

function has(v: unknown): boolean {
  return String(v ?? "").trim() !== "";
}

function shotNo(index: number): string {
  return String(index + 1).padStart(2, "0");
}

/** 已配参考数：手动清单 video_refs 直接数；未手动配置的不发请求，显示「自动」 */
function refCount(s: Shot): { text: string; auto: boolean } {
  const text = String(s.video_refs ?? "").trim();
  if (!text) return { text: "自动", auto: true };
  try {
    const arr = JSON.parse(text);
    if (Array.isArray(arr)) return { text: String(arr.length), auto: false };
  } catch {
    /* 解析失败按 0 计，不影响总览 */
  }
  return { text: "0", auto: false };
}

export function ShotOverviewModal({
  open,
  shots,
  episode,
  onClose,
  onJump,
}: {
  open: boolean;
  shots: Shot[];
  episode: Episode | null;
  onClose: () => void;
  /** 点一格：父负责关闭弹窗并滚动定位到 `#shot-<id>` */
  onJump: (shotId: string) => void;
}) {
  return (
    <Modal open={open} title="镜头总览 · 点一格定位" size="full" onClose={onClose}>
      {shots.length === 0 ? (
        <div className="py-10 text-center text-note text-ink-500">本集还没有镜头：先用「AI 自动分镜」或「加镜」。</div>
      ) : (
        <div
          className="grid gap-2.5"
          style={{ gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))" }}
          data-shot-overview-grid
        >
          {shots.map((s, i) => {
            const id = String(s.id);
            const vid = String(s.video_path ?? "").trim();
            const img = String(s.image_path ?? "").trim();
            const badges = badgesOf(s, episode).slice(0, 2);
            const refs = refCount(s);
            return (
              <button
                key={id}
                type="button"
                data-shot-overview-item={id}
                title={`第${i + 1}镜${has(s.description) ? " · " + String(s.description).slice(0, 60) : ""}`}
                className="f2-focus group relative block w-full cursor-pointer overflow-hidden rounded-card border border-ink-800 bg-ink-950 text-left transition-colors hover:border-emerald-700"
                style={{ aspectRatio: "9 / 16" }}
                onClick={() => onJump(id)}
              >
                {vid ? (
                  <video className="h-full w-full object-cover" src={assetUrl(vid)} preload="metadata" muted />
                ) : img ? (
                  <img className="h-full w-full object-cover" src={assetUrl(img)} alt={`第${i + 1}镜`} loading="lazy" />
                ) : (
                  <span className="flex h-full w-full flex-col items-center justify-center gap-1 text-ink-600">
                    <ImageIcon size={16} />
                    <span className="font-mono text-title tabular-nums">{shotNo(i)}</span>
                  </span>
                )}
                {/* 镜号（左上）+ 已配参考数（右上） */}
                <span className="absolute left-1 top-1 rounded bg-black/65 px-1 font-mono text-micro leading-4 text-ink-100 tabular-nums">
                  {shotNo(i)}
                </span>
                <span
                  className="absolute right-1 top-1 rounded bg-black/65 px-1 text-micro leading-4 text-ink-300 tabular-nums"
                  title={refs.auto ? "参考图按资产自动推导（未手动配置）" : `手动已配参考 ${refs.text} 张`}
                >
                  参{refs.text}
                </span>
                {/* 状态徽章（左下）+ 视频标记（右下） */}
                <span className="absolute bottom-1 left-1 flex max-w-[calc(100%-8px)] flex-wrap items-end gap-1">
                  {badges.map((b, k) => (
                    <Badge key={`${b.kind}-${k}`} tone={TONE[b.tone]} title={b.title}>
                      {b.text}
                    </Badge>
                  ))}
                </span>
                {vid ? (
                  <span
                    className="absolute bottom-1 right-1 flex items-center gap-0.5 rounded bg-black/65 px-1 text-micro leading-4 text-emerald-300"
                    title="已有视频"
                  >
                    <Clapperboard size={9} /> 片
                  </span>
                ) : null}
                <span
                  className={cn(
                    "pointer-events-none absolute inset-0 border-2 border-transparent transition-colors",
                    "group-hover:border-emerald-600/50",
                  )}
                />
              </button>
            );
          })}
        </div>
      )}
    </Modal>
  );
}
