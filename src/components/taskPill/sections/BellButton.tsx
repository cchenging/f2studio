/** 铃铛入口：未读数角标，无未读且有运行时退回呼吸白点 */
import { Bell } from "lucide-react";
import { cn } from "../../../lib/utils";

export function BellButton({
  open,
  unread,
  running,
  queued,
  onToggle,
}: {
  open: boolean;
  unread: number;
  running: number;
  queued: number;
  onToggle: () => void;
}) {
  return (
      <button
        type="button"
        onClick={onToggle}
        aria-label="消息中心"
        aria-expanded={open}
        title={unread > 0 ? `消息中心：${unread} 条未读` : "消息中心"}
        className={cn(
          "f2-focus relative flex h-7 w-7 shrink-0 items-center justify-center rounded-md transition-colors",
          open ? "bg-white/12 text-ink-100" : "text-ink-400 hover:bg-white/10 hover:text-ink-200",
        )}
      >
        <Bell size={14} strokeWidth={1.8} />
        {unread > 0 ? (
          <span className="absolute -right-0.5 -top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-signal-err-deep px-[3px] text-micro font-semibold leading-none text-white tabular-nums">
            {unread > 99 ? "99+" : unread}
          </span>
        ) : running + queued > 0 ? (
          <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-ink-300 shadow-[0_0_0_2px_var(--color-ink-950)]" />
        ) : null}
      </button>
  );
}
