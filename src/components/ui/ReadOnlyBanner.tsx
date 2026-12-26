/**
 * G-07 双窗口只读提示：检测到同一 project.db 被另一实例占用时常驻显示。
 * 只读是后端强制的（SQLITE_OPEN_READ_ONLY），这里只负责把原因与恢复动作说明白。
 */
import { readOnlyHint } from "../../lib/readonly";

export function ReadOnlyBanner({ hint }: { hint?: string }) {
  return (
    <div
      role="alert"
      className="flex shrink-0 items-center gap-2 border-b border-red-500/30 bg-red-950/40 px-4 py-1.5 text-micro text-red-300"
    >
      <span className="font-semibold text-red-400">只读模式</span>
      <span className="min-w-0 flex-1 truncate" title={hint || readOnlyHint()}>
        {hint || readOnlyHint()}
      </span>
    </div>
  );
}
