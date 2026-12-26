/** 美术组顶部提示条：全局 notice、页面 err 两条微条 + 统一体检条（B2-03：资产页并入同一份清单与词表）。 */
import { HealthCenter } from "../../../components/health/HealthCenter";
import type { HealthItem } from "../../../lib/health/report";

export function AssetsNotices({
  notice,
  err,
  items,
  onClearNotice,
  onClearErr,
}: {
  notice?: string | null;
  err?: string;
  /** 统一体检清单（report.ts 的 buildAssetHealthItems），词形来自 lib/health/tokens.ts */
  items?: readonly HealthItem[];
  onClearNotice: () => void;
  onClearErr: () => void;
}) {
  return (
    <>
      {items && items.length > 0 ? (
        <HealthCenter items={items} variant="bar" title="资产体检" />
      ) : null}
      {notice ? (
        <div className="flex shrink-0 items-center gap-2 rounded-md bg-ink-900 px-3 py-1 text-micro text-ink-300">
          <span className="min-w-0 flex-1 break-all">{notice}</span>
          <button type="button" className="shrink-0 text-ink-500 hover:text-ink-200" onClick={onClearNotice}>
            ×
          </button>
        </div>
      ) : null}
      {err ? (
        <div className="flex shrink-0 items-center gap-2 rounded-md bg-ink-900 px-3 py-1 text-micro text-ink-300">
          <span className="min-w-0 flex-1 break-all">{err}</span>
          <button type="button" className="shrink-0 text-ink-500 hover:text-ink-200" onClick={onClearErr}>
            ×
          </button>
        </div>
      ) : null}
    </>
  );
}