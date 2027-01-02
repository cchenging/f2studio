/**
 * VideoCover：视频封面/缩略图槽位统一组件（取真实视频首帧）。
 *
 * 2027-01-01：老板反馈「生成了视频，但封面与视频里不一样」→ 多个缩略图槽位
 * 有 video_path 时仍渲染 image_path（出图静帧），而视频是按资产参考生成的，
 * 与静帧不是同一张图。随后老板追问「没有生成视频的，为什么还有不知道哪里生成的图片」→
 * 无 video_path 时一律显示明确「未生成视频」中性占位，**绝不拿 shot.image_path
 * 静帧冒充视频封面**；静帧如需展示，必须放在独立位置并标注「分镜静帧（非视频封面）」。
 */
import { useEffect, useState } from "react";
import { VideoOff } from "lucide-react";
import { assetUrl } from "../../lib/api";
import { cn } from "../../lib/utils";

/** 有视频解码真实首帧；无视频显示「未生成视频」；加载失败显示「视频暂不可读」 */
export function VideoCover({
  videoPath,
  className,
  compact = false,
}: {
  videoPath?: string | null;
  className?: string;
  compact?: boolean;
}) {
  const src = assetUrl(videoPath);
  const [failed, setFailed] = useState(false);
  // 换片/重新生成后必须清掉上一次的失败态，否则新视频一直显示「视频暂不可读」
  useEffect(() => setFailed(false), [src]);
  if (!src || failed) {
    return (
      <span
        className={cn(
          "flex h-full w-full flex-col items-center justify-center gap-1 bg-ink-900 text-micro text-ink-500",
          className,
        )}
        data-sb-video-cover-empty="1"
      >
        <VideoOff size={compact ? 12 : 16} />
        <span>{src ? "视频暂不可读" : "未生成视频"}</span>
      </span>
    );
  }
  return (
    <video
      key={src}
      src={src}
      className={cn("h-full w-full bg-black object-cover", className)}
      muted
      playsInline
      preload="metadata"
      aria-hidden
      // 只取首帧：metadata 到达后微seek 触发解码并把这一帧画出来（比 0s 更可靠）
      onLoadedMetadata={(e) => {
        const v = e.currentTarget;
        const t = Math.min(0.05, (v.duration || 0) / 2);
        if (t > 0) v.currentTime = t;
      }}
      onError={() => setFailed(true)}
    />
  );
}
