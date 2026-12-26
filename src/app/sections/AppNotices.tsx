/** 内容区顶部提示条：notice（可关闭）/ error。纯渲染，不含业务判断。 */
import type { AppShell } from "../useAppShell";

type Props = Pick<AppShell, "notice" | "error" | "clearNotice">;

export function AppNotices({ notice, error, clearNotice }: Props) {
  return (
    <>
      {notice ? (
        <div className="mt-2 flex items-center gap-2 rounded-card bg-amber-950/30 px-3 py-1.5 text-micro text-amber-300">
          <span className="min-w-0 flex-1">{notice}</span>
          <button className="shrink-0 text-ink-400 underline" onClick={clearNotice}>
            知道了
          </button>
        </div>
      ) : null}

      {error ? (
        <div className="mt-2 rounded-card bg-red-950/40 px-3 py-1.5 text-micro text-red-300">{error}</div>
      ) : null}
    </>
  );
}