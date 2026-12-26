/** 美术组配乐分类：只读音频卡网格 + 空态（从 AssetsView 抽出，逻辑零改动）。 */
import { Button, EmptyState } from "../../../components/ui";

export type BgmRow = { id: string; name?: string | null; path?: string | null; note?: string | null };

export function AssetsBgmGrid({ rows }: { rows: BgmRow[] }) {
  if (!rows.length) {
    return (
      <EmptyState
        title="还没有配乐"
        desc="配乐在合成页上传：上传后会出现在这里，合成时可直接选它当背景音乐。"
        action={
          <Button
            size="sm"
            variant="primary"
            title="去合成页的「配乐」区上传一段音频"
            onClick={() => window.dispatchEvent(new CustomEvent("f2-goto", { detail: "compose" }))}
          >
            去配乐地址（合成页）
          </Button>
        }
      />
    );
  }
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,190px),1fr))] gap-3">
      {rows.map((m) => (
        <div key={m.id} className="flex flex-col overflow-hidden rounded-card bg-ink-900">
          <div className="flex aspect-[4/3] items-center justify-center bg-ink-950 text-micro text-ink-600">
            配乐
          </div>
          <div className="space-y-0.5 p-2">
            <div className="truncate text-micro font-medium text-ink-100">{String(m.name ?? "未命名")}</div>
            <div className="truncate text-micro text-ink-600">
              {String(m.path ?? "").split(/[\\/]/).pop() || m.note || "—"}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}