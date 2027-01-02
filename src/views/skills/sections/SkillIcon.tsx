/**
 * 技能头像：本地内置彩色圆角方形 logo（public/skill-logos/*.svg），
 * 资源缺失时回退到同色渐变底座 + 白色线性图标；自定义 emoji 显示于圆角底座上。
 */
import { useEffect, useState } from "react";
import {
  BookOpen, Bot, Boxes, Briefcase, CalendarRange, Clapperboard,
  Image, ListChecks, Mic, Palette, PenLine, Scissors, ShieldCheck,
  Sparkles, Video, type LucideIcon,
} from "lucide-react";
import { skillLogoFallback, skillLogoUrl, type SkillIconKey } from "../../../lib/skills/skillIcons";
import { cn } from "../../../lib/utils";

const ICONS: Record<SkillIconKey, LucideIcon> = {
  sparkles: Sparkles,
  pen: PenLine,
  book: BookOpen,
  calendar: CalendarRange,
  list: ListChecks,
  clapperboard: Clapperboard,
  image: Image,
  video: Video,
  mic: Mic,
  scissors: Scissors,
  shield: ShieldCheck,
  palette: Palette,
  boxes: Boxes,
  briefcase: Briefcase,
  bot: Bot,
};

export function SkillIcon({
  icon,
  size = 14,
  className,
}: {
  icon: string;
  size?: number;
  className?: string;
}) {
  if (icon.startsWith("emoji:")) {
    return (
      <span className={cn("inline-flex items-center justify-center leading-none", className)} style={{ fontSize: size }} aria-hidden="true">
        {icon.slice(6)}
      </span>
    );
  }
  const Cmp = ICONS[icon as SkillIconKey] ?? Sparkles;
  return <Cmp size={size} strokeWidth={1.75} className={className} aria-hidden="true" />;
}

export function SkillAvatar({
  icon,
  size = "md",
  className,
}: {
  icon: string;
  size?: "sm" | "md";
  className?: string;
}) {
  const url = skillLogoUrl(icon);
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [url]);

  const box = cn(
    "inline-flex shrink-0 items-center justify-center overflow-hidden rounded-lg border border-white/10",
    size === "sm" ? "h-7 w-7" : "h-8 w-8",
    className,
  );

  if (url && !broken) {
    return (
      <span className={box}>
        <img src={url} alt="" className="h-full w-full object-cover" onError={() => setBroken(true)} />
      </span>
    );
  }

  if (url) {
    // 坏路径 / 资源缺失：用对应彩色渐变底座 + 白色线性图标回退
    return (
      <span className={box} style={{ background: skillLogoFallback(icon) }}>
        <SkillIcon icon={icon} size={size === "sm" ? 14 : 16} className="text-white" />
      </span>
    );
  }

  return (
    <span className={cn(box, "bg-ink-800")}>
      <SkillIcon icon={icon} size={size === "sm" ? 14 : 16} />
    </span>
  );
}
